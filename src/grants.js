// Partage d'un document précis entre deux comptes du même serveur (0.16).
// La personne qui partage garde le document dans sa base ; l'autre l'ouvre tel quel (pas de copie),
// en lecture ou en modification. Ses agents IA (MCP) le voient aussi. Rien d'autre de la base n'est visible.
// Rangé dans <données>/.agent-base-memory/grants.json.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { APP_DIR } from './store.js';
import { baseKey, SHARED } from './bases.js';
import { cleanRelPath } from './paths.js';
import { shareAttachments, followEmbeds, followFile, refreshAttachments as refreshImages } from './shares.js';
import { createJsonSaver } from './json-file.js';
import { badRequest, notFound, HttpError } from './errors.js';

const ID_RE = /^[A-Za-z0-9_-]{8,40}$/;
const MODES = ['read', 'edit'];
const nameOf = (p) => p.split('/').pop().replace(/\.slides\.md$/i, '').replace(/\.md$/i, '');

export class GrantStore {
  constructor(root, { bases, auth, log = console } = {}) {
    this.file = path.join(root, APP_DIR, 'grants.json');
    this.bases = bases;
    this.auth = auth;
    this.log = log;
    this.data = { version: 1, grants: [] };
    this._saver = createJsonSaver(this.file, () => this.data);
  }

  async init() {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const raw = await fs.readFile(this.file, 'utf8').catch(() => null);
    if (raw) { try { this.data = { ...this.data, ...JSON.parse(raw) }; } catch { this.log.warn?.('grants.json illisible : partages entre comptes ignorés'); } }
    this.data.grants ||= [];
    // un document déplacé ou renommé : le partage le suit ; supprimé : il est retiré
    this.bases.onOpen((store, key) => {
      const follow = (fn) => {
        const mine = this.data.grants.filter((g) => baseKey(g.from, 'me') === key);
        if (mine.map((g) => this.withShare(g, fn)).some(Boolean)) this.save().catch(() => {});
      };
      store.on('embeds', (ev) => follow((s) => followEmbeds(store, s, ev)));
      store.on('file-added', (ev) => follow((s) => followFile(store, s, ev.path)));
      store.on('moved', ({ from, to }) => { this.followMove(key, from, to).catch(() => {}); });
      store.on('deleted', ({ path: p, kind }) => { this.followDelete(key, p, kind).catch(() => {}); });
    });
    return this;
  }

  save() {
    return this._saver.save();
  }

  // Un partage entre comptes se comporte comme un lien vers un fichier : mêmes règles pour ses images.
  withShare(g, fn) {
    const s = { type: 'file', path: g.path, attachments: g.attachments, denied: g.denied, frozen: g.frozen };
    const out = fn(s);
    for (const k of ['attachments', 'denied', 'frozen']) { if (s[k] === undefined) delete g[k]; else g[k] = s[k]; }
    return out;
  }

  refresh(store, g) { this.withShare(g, (s) => refreshImages(store, s)); }

  // ---------- comptes ----------

  // id du compte (« owner » ou l'id d'une personne invitée) -> identifiant, ou null s'il n'existe plus
  username(id) {
    const u = this.auth.userRecord(id);
    if (!u || (id !== 'owner' && !u.totpEnabled)) return null;
    return u.username;
  }

  alive(g) { return !!(this.username(g.from) && this.username(g.to)); }

  // Les autres comptes actifs du serveur, à qui on peut partager.
  people(me) {
    const out = [];
    const owner = this.auth.userRecord('owner');
    if (owner && me !== 'owner') out.push({ username: owner.username, avatar: owner.avatar || null });
    for (const m of this.auth.listMembers()) if (m.active && m.id !== me) out.push({ username: m.username, avatar: m.avatar || null });
    return out;
  }

  // ---------- côté personne qui partage ----------

  find(id) {
    if (typeof id !== 'string' || !ID_RE.test(id)) return null;
    return this.data.grants.find((g) => g.id === id) || null;
  }

  async docInfo(g) {
    const store = await this.bases.get(baseKey(g.from, 'me'));
    await store.ensureFresh();
    const note = store.notes.get(g.path);
    if (note) return { kind: /\.slides\.md$/i.test(g.path) ? 'slides' : 'note', missing: false };
    const f = store.files.get(g.path);
    if (f) return { kind: store.fileMeta(g.path, f).kind, missing: false };
    return { kind: null, missing: true };
  }

  async view(g, me) {
    const doc = await this.docInfo(g);
    return {
      id: g.id, path: g.from === me ? g.path : undefined, name: nameOf(g.path), mode: g.mode, createdAt: g.createdAt,
      from: this.username(g.from), to: this.username(g.to), mine: g.from === me, lastOpened: g.lastOpened || null, ...doc,
    };
  }

  // { path, to: identifiant de la personne, mode } depuis la base de `me` (pas depuis l'espace « Partagé »).
  async create(me, key, { path: rawPath, to, mode = 'read', refreshAttachments = false } = {}) {
    if (key === SHARED) throw new HttpError(409, 'grant_base', 'Ce document est déjà dans l\'espace « Partagé » : tout le monde le voit.');
    if (key !== baseKey(me, 'me')) throw new HttpError(403, 'forbidden', 'Tu ne peux partager que les documents de ta base.');
    if (!MODES.includes(mode)) throw badRequest('mode : read ou edit');
    const who = this.auth.findByName(to);
    if (!who || !this.username(who.id)) throw notFound('Ce compte n\'existe pas sur ce serveur.', 'user_not_found');
    if (who.id === me) throw badRequest('Ce document est déjà à toi.', 'grant_self');
    const p = cleanRelPath(rawPath);
    const store = await this.bases.get(key);
    await store.ensureFresh();
    if (!store.notes.has(p) && !store.files.has(p)) throw notFound(`Fichier introuvable : ${p}`, 'file_not_found');
    // déjà partagé avec cette personne : on change seulement le droit (on ne re-fige pas après un mode edit sans demande explicite)
    let g = this.data.grants.find((x) => x.from === me && x.to === who.id && x.path === p);
    if (g) {
      g.mode = mode;
      if (refreshAttachments === true) {
        this.refresh(store, g);
      }
    } else {
      g = {
        id: crypto.randomBytes(9).toString('base64url'),
        from: me, to: who.id, path: p, mode,
        attachments: shareAttachments(store, { type: 'file', path: p }),
        createdAt: new Date().toISOString(), lastOpened: null,
      };
      this.data.grants.push(g);
    }
    await this.save();
    return this.view(g, me);
  }

  async update(me, id, { mode, refreshAttachments = false } = {}) {
    const g = this.find(id);
    if (!g || g.from !== me) throw notFound('Partage introuvable', 'grant_not_found');
    if (!MODES.includes(mode)) throw badRequest('mode : read ou edit');
    g.mode = mode;
    if (refreshAttachments === true) {
      const store = await this.bases.get(baseKey(g.from, 'me'));
      await store.ensureFresh();
      this.refresh(store, g);
    }
    await this.save();
    return this.view(g, me);
  }

  // La personne qui partage le retire ; celle qui le reçoit peut aussi l'enlever de sa liste.
  async remove(me, id) {
    const i = this.data.grants.findIndex((g) => g.id === id && (g.from === me || g.to === me));
    if (i < 0) throw notFound('Partage introuvable', 'grant_not_found');
    this.data.grants.splice(i, 1);
    await this.save();
    return { id, deleted: true };
  }

  // Ce que `me` partage (out) et ce qu'on lui partage (in). path : seulement les partages d'un document.
  async list(me, { path: onlyPath } = {}) {
    const out = [];
    const inc = [];
    for (const g of this.data.grants) {
      if (!this.alive(g)) continue;
      if (g.from === me && (onlyPath == null || g.path === onlyPath)) out.push(await this.view(g, me));
      else if (g.to === me && onlyPath == null) inc.push(await this.view(g, me));
    }
    const by = (a, b) => b.createdAt.localeCompare(a.createdAt);
    return { out: out.sort(by), in: inc.sort(by) };
  }

  async followMove(key, from, to) {
    let changed = false;
    for (const g of this.data.grants) {
      if (baseKey(g.from, 'me') !== key) continue;
      if (g.path === from) { g.path = to; changed = true; }
      else if (from && g.path.startsWith(`${from}/`)) { g.path = to + g.path.slice(from.length); changed = true; }
      if (Array.isArray(g.attachments)) {
        const next = g.attachments.map((a) => (a === from ? to : (from && a.startsWith(`${from}/`) ? to + a.slice(from.length) : a)));
        if (next.some((a, i) => a !== g.attachments[i])) {
          g.attachments = [...new Set(next)].sort();
          changed = true;
        }
      }
    }
    if (changed) await this.save();
  }

  async followDelete(key, p, kind) {
    const before = this.data.grants.length;
    let changed = false;
    this.data.grants = this.data.grants.filter((g) => {
      if (baseKey(g.from, 'me') !== key) return true;
      const hit = g.path === p || (kind === 'folder' && p && g.path.startsWith(`${p}/`));
      return !hit;
    });
    if (this.data.grants.length !== before) changed = true;
    for (const g of this.data.grants) {
      if (baseKey(g.from, 'me') !== key || !Array.isArray(g.attachments)) continue;
      const next = g.attachments.filter((a) => !(a === p || (kind === 'folder' && p && a.startsWith(`${p}/`))));
      if (next.length !== g.attachments.length) { g.attachments = next; changed = true; }
    }
    if (changed) await this.save();
  }

  async removeUser(id) {
    const before = this.data.grants.length;
    this.data.grants = this.data.grants.filter((g) => g.from !== id && g.to !== id);
    if (this.data.grants.length !== before) await this.save();
  }

  // ---------- côté personne qui reçoit ----------

  // Le partage `id`, s'il est bien pour `me` -> { grant, store, share } (share : comme un lien vers un fichier).
  async access(me, id) {
    const g = this.find(id);
    if (!g || g.to !== me || !this.alive(g)) throw notFound('Ce document n\'est pas (ou plus) partagé avec toi.', 'grant_not_found');
    const store = await this.bases.get(baseKey(g.from, 'me'));
    if (!Array.isArray(g.attachments)) { // partage créé avant la 0.18
      await store.ensureFresh();
      this.refresh(store, g);
      await this.save();
    }
    return {
      grant: g,
      store,
      share: { id: g.id, type: 'file', path: g.path, mode: g.mode, attachments: g.attachments },
    };
  }

  async opened(g) {
    g.lastOpened = new Date().toISOString();
    await this.save();
  }

  stillAllowed(me, id, mode) {
    const g = this.find(id);
    return !!g && g.to === me && this.alive(g) && (mode == null || g.mode === mode);
  }
}
