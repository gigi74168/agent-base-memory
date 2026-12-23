// Partage par lien : un fichier ou un dossier, en lecture seule ou en lecture et modification.
// La personne qui ouvre le lien donne son nom et le code PIN à 4 chiffres choisi par le propriétaire.
// Le lien est bloqué après 5 PIN faux (le propriétaire le débloque dans Réglages → Partages).
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { APP_DIR } from './store.js';
import { hashPassword, verifyPassword, RateLimiter } from './auth.js';
import { cleanRelPath, NOTE_EXT, IMAGE_TYPES } from './paths.js';
import { createJsonSaver } from './json-file.js';
import { badRequest, notFound, HttpError } from './errors.js';

export const SHARE_COOKIE_PREFIX = 'abm_share_';
export const MAX_PIN_FAILS = 5;
const SESSION_DAYS = 30;
const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
// Identifiant court d'un lien : 8 caractères sans ceux qu'on confond (0/O, 1/l/I), ~46 bits.
// Le lien seul ne suffit pas : il faut aussi le code PIN, bloqué après quelques essais ratés.
const ALPHABET = '23456789abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';
function shortId(len = 8) {
  let out = '';
  while (out.length < len) for (const b of crypto.randomBytes(len * 2)) if (b < 224 && out.length < len) out += ALPHABET[b % 56];
  return out;
}

const MAX_EXPIRY_MS = 10 * 365 * 86400000;

// Date de fin d'un lien : null = sans limite. Accepte une date ISO (ou un nombre de ms depuis 1970).
function parseExpiry(v) {
  if (v === null || v === '' || v === 'never') return null;
  const t = typeof v === 'number' ? v : Date.parse(String(v));
  if (!Number.isFinite(t)) throw badRequest('Date de fin du lien invalide.', 'bad_expiry');
  if (t <= Date.now()) throw badRequest('La date de fin du lien doit être dans le futur.', 'bad_expiry');
  if (t > Date.now() + MAX_EXPIRY_MS) throw badRequest('La date de fin du lien est trop lointaine (10 ans au plus).', 'bad_expiry');
  return new Date(t).toISOString();
}
export const isExpired = (s) => !!s.expiresAt && Date.parse(s.expiresAt) <= Date.now();

const cleanName = (v) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);

function toShareRel(s, vaultPath) {
  if (s.type === 'file') return vaultPath === s.path ? s.path.split('/').pop() : null;
  if (!s.path) return vaultPath;
  return vaultPath.startsWith(`${s.path}/`) ? vaultPath.slice(s.path.length + 1) : null;
}

// Pièces jointes (images intégrées) hors du partage. La liste suit les images que le propriétaire ajoute ;
// celles ajoutées par un visiteur restent refusées (voir followEmbeds) jusqu'à « Actualiser les images ».
export function shareAttachments(store, s) {
  const out = new Set();
  for (const [noteVp, meta] of store.notes) {
    if (toShareRel(s, noteVp) == null) continue;
    for (const l of meta.rawLinks || []) {
      if (l.embed !== true) continue;
      const vp = store.resolveLink(l.target, noteVp);
      if (!vp || !store.files.has(vp)) continue;
      if (toShareRel(s, vp) != null) continue;
      if (!IMAGE_TYPES[path.posix.extname(vp).toLowerCase()]) continue;
      out.add(vp);
    }
  }
  return [...out].sort();
}

const MAX_DENIED = 2000;

// Une note a de nouvelles images : ajoutées par le propriétaire, elles rejoignent le partage ; par un visiteur, elles
// sont notées comme refusées (sinon il lui suffirait d'écrire ![[photo privée.png]] pour la voir). Renvoie true si changé.
export function followEmbeds(store, s, { path: p, from = null, targets, visitor }) {
  if (toShareRel(s, p) == null) return false;
  const allowed = Array.isArray(s.attachments) ? s.attachments : null;
  let changed = false;
  if (visitor) {
    const denied = new Set(s.denied || []);
    for (const t of targets) {
      const vp = store.resolveLink(t, p);
      if (vp && (toShareRel(s, vp) != null || allowed?.includes(vp))) continue;
      denied.add(`lien:${t.toLowerCase()}`);
      if (vp) denied.add(vp);
    }
    if (denied.size > MAX_DENIED) s.frozen = true;
    else if (denied.size !== (s.denied || []).length) s.denied = [...denied];
    else return false;
    return true;
  }
  if (!allowed || s.frozen) return false;
  if (from && toShareRel(s, from) != null) return false; // simple déplacement : rien de nouveau
  for (const t of targets) {
    const vp = store.resolveLink(t, p);
    if (!vp || !store.files.has(vp) || allowed.includes(vp) || toShareRel(s, vp) != null) continue;
    if (!IMAGE_TYPES[path.posix.extname(vp).toLowerCase()]) continue;
    if (s.denied?.includes(vp) || s.denied?.includes(`lien:${t.toLowerCase()}`)) continue;
    allowed.push(vp);
    changed = true;
  }
  if (changed) allowed.sort();
  return changed;
}

// Une image arrive après la note qui l'affiche (agent qui écrit la note d'abord, image restaurée de la corbeille).
export function followFile(store, s, vp) {
  if (!IMAGE_TYPES[path.posix.extname(vp).toLowerCase()] || toShareRel(s, vp) != null) return false;
  let changed = false;
  for (const [noteVp, meta] of store.notes) {
    if (toShareRel(s, noteVp) == null) continue;
    const targets = (meta.rawLinks || []).filter((l) => l.embed === true && store.resolveLink(l.target, noteVp) === vp).map((l) => l.target);
    if (targets.length && followEmbeds(store, s, { path: noteVp, targets, visitor: false })) changed = true;
  }
  return changed;
}

// « Actualiser les images » : le propriétaire accepte tout ce que ses notes affichent maintenant.
export function refreshAttachments(store, s) {
  s.attachments = shareAttachments(store, s);
  delete s.denied;
  delete s.frozen;
}

export class ShareStore {
  constructor(root, { store, log = console } = {}) {
    this.file = path.join(root, APP_DIR, 'shares.json');
    this.store = store;
    this.log = log;
    this.data = { version: 1, secret: null, shares: [] };
    this._saver = createJsonSaver(this.file, () => this.data);
    this.inFlight = new Map();
    this.ipLimiter = new RateLimiter({ max: 20, windowMs: 15 * 60 * 1000 });
  }

  async init() {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const raw = await fs.readFile(this.file, 'utf8').catch(() => null);
    if (raw) { try { this.data = { ...this.data, ...JSON.parse(raw) }; } catch { this.log.warn?.('shares.json illisible : partages ignorés'); } }
    this.data.shares ||= [];
    if (!this.data.secret) { this.data.secret = crypto.randomBytes(32).toString('base64'); await this.save(); }
    // liens créés avant la 0.18 : ils n'ont pas encore de liste d'images
    const old = this.store ? this.data.shares.filter((s) => !Array.isArray(s.attachments)) : [];
    if (old.length) {
      await this.store.ensureFresh();
      for (const s of old) s.attachments = shareAttachments(this.store, s);
      await this.save();
    }
    const follow = (fn) => { if (this.data.shares.map(fn).some(Boolean)) this.save().catch(() => {}); };
    this.store?.on?.('embeds', (ev) => follow((s) => followEmbeds(this.store, s, ev)));
    this.store?.on?.('file-added', (ev) => follow((s) => followFile(this.store, s, ev.path)));
    this.store?.on?.('moved', ({ from, to }) => { this.followMove(from, to).catch(() => {}); });
    this.store?.on?.('deleted', ({ path: p, kind }) => { this.followDelete(p, kind).catch(() => {}); });
    return this;
  }

  save() {
    return this._saver.save();
  }

  find(id) {
    if (typeof id !== 'string' || !ID_RE.test(id)) return null;
    return this.data.shares.find((s) => s.id === id) || null;
  }

  // ---------- côté propriétaire ----------

  publicView(s) {
    return {
      id: s.id, path: s.path, type: s.type, mode: s.mode, createdAt: s.createdAt,
      locked: !!s.locked, fails: s.fails || 0, lastUsed: s.lastUsed || null,
      expiresAt: s.expiresAt || null, expired: isExpired(s),
      visitors: (s.visitors || []).slice(-20),
    };
  }

  list() { return this.data.shares.map((s) => this.publicView(s)); }

  async checkTarget(type, rawPath) {
    await this.store.ensureFresh();
    if (type === 'folder') {
      const p = rawPath ? cleanRelPath(rawPath) : '';
      const folders = await this.store.folders();
      if (p && !folders.includes(p)) throw notFound(`Dossier introuvable : ${p}`, 'folder_not_found');
      return p;
    }
    const p = cleanRelPath(rawPath);
    if (!this.store.notes.has(p) && !this.store.files.has(p)) throw notFound(`Fichier introuvable : ${p}`, 'file_not_found');
    return p;
  }

  async create({ path: rawPath, type = 'file', mode = 'read', pin, expiresAt = null } = {}) {
    if (!['file', 'folder'].includes(type)) throw badRequest('type : file ou folder');
    if (!['read', 'edit'].includes(mode)) throw badRequest('mode : read ou edit');
    if (!/^\d{4}$/.test(String(pin ?? ''))) throw badRequest('Le code PIN doit faire 4 chiffres.', 'bad_pin');
    const exp = parseExpiry(expiresAt);
    const p = await this.checkTarget(type, rawPath);
    let id = shortId();
    while (this.data.shares.some((x) => x.id === id)) id = shortId();
    const s = {
      id,
      path: p, type, mode,
      pinHash: await hashPassword(String(pin)),
      gen: 1, fails: 0, locked: false, expiresAt: exp,
      attachments: shareAttachments(this.store, { type, path: p }),
      createdAt: new Date().toISOString(), lastUsed: null, visitors: [],
    };
    this.data.shares.push(s);
    await this.save();
    return this.publicView(s);
  }

  async update(id, { mode, pin, unlock, ...rest } = {}) {
    const s = this.find(id);
    if (!s) throw notFound('Partage introuvable', 'share_not_found');
    if (mode != null) {
      if (!['read', 'edit'].includes(mode)) throw badRequest('mode : read ou edit');
      s.mode = mode;
    }
    if (pin != null) {
      if (!/^\d{4}$/.test(String(pin))) throw badRequest('Le code PIN doit faire 4 chiffres.', 'bad_pin');
      s.pinHash = await hashPassword(String(pin));
      s.gen = (s.gen || 1) + 1; // les personnes déjà entrées doivent retaper le nouveau PIN
      s.fails = 0; s.locked = false;
    }
    if (unlock) { s.fails = 0; s.locked = false; }
    if (Object.prototype.hasOwnProperty.call(rest, 'expiresAt')) s.expiresAt = parseExpiry(rest.expiresAt);
    if (rest.refreshAttachments === true) {
      await this.store.ensureFresh();
      refreshAttachments(this.store, s);
    }
    await this.save();
    return this.publicView(s);
  }

  async remove(id) {
    const i = this.data.shares.findIndex((s) => s.id === id);
    if (i < 0) throw notFound('Partage introuvable', 'share_not_found');
    this.data.shares.splice(i, 1);
    await this.save();
    return { id, deleted: true };
  }

  // Un fichier ou dossier déplacé : le partage le suit. Supprimé : le partage reste mais ne montre plus rien.
  async followMove(from, to) {
    let changed = false;
    for (const s of this.data.shares) {
      if (s.type === 'file' && s.path === from) { s.path = to; changed = true; }
      else if (s.type === 'folder' && from && (s.path === from || s.path.startsWith(`${from}/`))) { s.path = to + s.path.slice(from.length); changed = true; }
      if (Array.isArray(s.attachments)) {
        const next = s.attachments.map((a) => (a === from ? to : (from && a.startsWith(`${from}/`) ? to + a.slice(from.length) : a)));
        if (next.some((a, i) => a !== s.attachments[i])) {
          s.attachments = [...new Set(next)].sort();
          changed = true;
        }
      }
    }
    if (changed) await this.save();
  }

  async followDelete(p, kind) {
    const before = this.data.shares.length;
    let changed = false;
    this.data.shares = this.data.shares.filter((s) => {
      if (s.type === 'file') return !(s.path === p || (kind === 'folder' && p && s.path.startsWith(`${p}/`)));
      if (s.type === 'folder' && kind === 'folder' && p) return !(s.path === p || s.path.startsWith(`${p}/`));
      return true;
    });
    if (this.data.shares.length !== before) changed = true;
    for (const s of this.data.shares) {
      if (!Array.isArray(s.attachments)) continue;
      const next = s.attachments.filter((a) => !(a === p || (kind === 'folder' && p && a.startsWith(`${p}/`))));
      if (next.length !== s.attachments.length) { s.attachments = next; changed = true; }
    }
    if (changed) await this.save();
  }

  // ---------- côté visiteur ----------

  info(id) {
    const s = this.find(id);
    if (!s) throw notFound('Ce lien de partage n\'existe pas ou a été supprimé.', 'share_not_found');
    const name = s.type === 'folder' ? (s.path.split('/').pop() || 'Mémoire') : s.path.split('/').pop().replace(/\.md$/i, '');
    if (isExpired(s)) throw new HttpError(410, 'share_expired', 'Ce lien de partage a expiré. Demande un nouveau lien à la personne qui l\'a partagé.');
    return { type: s.type, mode: s.mode, name, locked: !!s.locked, expiresAt: s.expiresAt || null };
  }

  async login(id, { name, pin } = {}, ip = '') {
    const s = this.find(id);
    if (!s) throw notFound('Ce lien de partage n\'existe pas ou a été supprimé.', 'share_not_found');
    if (isExpired(s)) throw new HttpError(410, 'share_expired', 'Ce lien de partage a expiré. Demande un nouveau lien à la personne qui l\'a partagé.');
    if (s.locked) throw new HttpError(423, 'share_locked', 'Ce lien est bloqué après trop de codes faux. Demande à la personne qui l\'a partagé de le débloquer.');
    const who = cleanName(name);
    if (!who) throw badRequest('Indique ton nom.', 'name_required');
    if (!/^\d{4}$/.test(String(pin ?? ''))) throw badRequest('Le code PIN fait 4 chiffres.', 'bad_pin');
    this.ipLimiter.check(ip);
    const pending = this.inFlight.get(s.id) || 0;
    if ((s.fails || 0) + pending >= MAX_PIN_FAILS) {
      throw new HttpError(423, 'share_locked', 'Ce lien est bloqué après trop de codes faux. Demande à la personne qui l\'a partagé de le débloquer.');
    }
    this.inFlight.set(s.id, pending + 1);
    let ok;
    try {
      ok = await verifyPassword(String(pin), s.pinHash);
    } finally {
      const left = (this.inFlight.get(s.id) || 1) - 1;
      if (left <= 0) this.inFlight.delete(s.id);
      else this.inFlight.set(s.id, left);
    }
    if (!ok) {
      this.ipLimiter.fail(ip);
      s.fails = (s.fails || 0) + 1;
      if (s.fails >= MAX_PIN_FAILS) s.locked = true;
      await this.save();
      if (s.locked) throw new HttpError(423, 'share_locked', 'Code faux. Ce lien est maintenant bloqué : demande à la personne qui l\'a partagé de le débloquer.');
      throw new HttpError(401, 'bad_pin', `Code PIN faux. Encore ${MAX_PIN_FAILS - s.fails} essai(s) avant le blocage du lien.`, { left: MAX_PIN_FAILS - s.fails });
    }
    if (s.locked) throw new HttpError(423, 'share_locked', 'Ce lien est bloqué après trop de codes faux. Demande à la personne qui l\'a partagé de le débloquer.');
    s.fails = 0;
    s.lastUsed = new Date().toISOString();
    s.visitors = [...(s.visitors || []).filter((v) => v.name !== who), { name: who, at: s.lastUsed }].slice(-50);
    await this.save();
    // la connexion ne dure jamais plus longtemps que le lien
    const exp = Math.min(Date.now() + SESSION_DAYS * 86400000, s.expiresAt ? Date.parse(s.expiresAt) : Infinity);
    return { token: this.sign({ i: s.id, n: who, g: s.gen || 1, e: exp }), expires: new Date(exp), name: who };
  }

  sign(obj) {
    const payload = Buffer.from(JSON.stringify(obj)).toString('base64url');
    const sig = crypto.createHmac('sha256', this.data.secret).update(payload).digest('base64url');
    return `${payload}.${sig}`;
  }

  // Cookie du visiteur -> { share, name } ou null.
  verify(id, token) {
    const s = this.find(id);
    if (!s || s.locked || isExpired(s) || typeof token !== 'string') return null;
    const [payload, sig] = token.split('.');
    if (!payload || !sig) return null;
    const expected = crypto.createHmac('sha256', this.data.secret).update(payload).digest('base64url');
    if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    try {
      const p = JSON.parse(Buffer.from(payload, 'base64url').toString());
      if (p.i !== s.id || p.g !== (s.gen || 1) || p.e < Date.now()) return null;
      return { share: s, name: p.n };
    } catch { return null; }
  }

  // ---------- chemins vus par le visiteur (relatifs au partage, jamais le reste de la mémoire) ----------

  // Chemin relatif au partage -> chemin dans la mémoire, ou erreur s'il sort du partage.
  toVault(s, rel) {
    if (s.type === 'file') {
      if (rel && rel !== s.path.split('/').pop()) throw notFound('Hors du partage', 'outside_share');
      return s.path;
    }
    const r = cleanRelPath(rel);
    return s.path ? `${s.path}/${r}` : r;
  }

  // Chemin de la mémoire -> chemin relatif au partage, ou null s'il n'en fait pas partie.
  toShare(s, vaultPath) {
    return toShareRel(s, vaultPath);
  }

  // Ce que contient le partage : notes et fichiers, chemins relatifs.
  // store : la base du document (celle du propriétaire pour un lien ; celle de la personne qui partage, entre comptes)
  async items(s, store = this.store) {
    await store.ensureFresh();
    const out = [];
    for (const [p, m] of store.notes) {
      const rel = this.toShare(s, p); if (rel == null) continue;
      out.push({ path: rel, kind: /\.slides\.md$/i.test(p) ? 'slides' : 'note', title: m.title, size: m.size, mtime: m.mtime });
    }
    for (const [p, f] of store.files) {
      const rel = this.toShare(s, p); if (rel == null) continue;
      const meta = store.fileMeta(p, f);
      out.push({ path: rel, kind: meta.kind, title: meta.name, size: f.size, mtime: meta.mtime });
    }
    return out.sort((a, b) => a.path.localeCompare(b.path, 'fr'));
  }

  isNotePath(p) { return p.toLowerCase().endsWith(NOTE_EXT); }
}
