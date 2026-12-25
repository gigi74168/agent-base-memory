// Discussions du chatbot IA, gardées sur le serveur : chaque compte a les siennes (même s'il
// travaille dans l'espace « Partagé »), rangées dans des dossiers de discussions.
// Stockage : <base du compte>/.agent-base-memory/chats/<id>.json, et folders.json pour les dossiers vides.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { badRequest, notFound, HttpError } from './errors.js';
import { writeJsonAtomic } from './json-file.js';

const MAX_CHATS = 500;
const MAX_MESSAGES = 200;
const MAX_MSG = 60_000; // caractères par message gardé
const MAX_FOLDERS = 100;
const MAX_CONTEXT = 10; // dossiers et notes donnés à lire
const MAX_MEMORY = 200; // souvenirs de l'IA
const MAX_IMPORT = 200;
const ID = /^[a-f0-9]{16}$/;

const str = (v, max) => (typeof v === 'string' ? v : '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);

// Nom de dossier de discussions : un seul niveau, sans / ni caractères bizarres.
export function cleanFolder(v) {
  const s = str(v, 60).replace(/[/\\]+/g, '-');
  if (s === '.' || s === '..') throw badRequest('Nom de dossier invalide.', 'bad_folder');
  return s;
}

function cleanContext(c) {
  const list = (v) => [...new Set((Array.isArray(v) ? v : []).map((x) => str(x, 400).replace(/^\/+|\/+$/g, '')).filter((x) => x && !x.split('/').includes('..')))].slice(0, MAX_CONTEXT);
  return { folders: list(c?.folders), notes: list(c?.notes) };
}

const MAX_ATTACH = 3;
// une étape de « Réfléchi pendant… » : un texte (v0.10) ou { text, state, chips, sub } (v0.12)
function cleanStep(x) {
  if (typeof x === 'string') return str(x, 200) || null;
  if (!x || typeof x !== 'object') return null;
  const text = str(x.text, 200);
  if (!text) return null;
  const out = { text };
  if (x.state === 'stop') out.state = 'stop';
  if (Array.isArray(x.chips)) {
    const chips = x.chips.slice(0, 12).map((c) => ({ label: str(c?.label, 80), title: str(c?.title, 400), icon: /^[a-z-]{2,30}$/.test(c?.icon || '') ? c.icon : 'paper' })).filter((c) => c.label);
    if (chips.length) out.chips = chips;
  }
  if (Array.isArray(x.sub)) {
    const sub = x.sub.slice(0, 6).map((t) => str(t, 200)).filter(Boolean);
    if (sub.length) out.sub = sub;
  }
  return out;
}

function cleanMessages(v, depth = 0) {
  if (!Array.isArray(v)) throw badRequest('Liste de messages attendue.', 'bad_messages');
  return v.filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-MAX_MESSAGES)
    .map((m) => {
      const out = { role: m.role, content: m.content.slice(0, MAX_MSG) };
      if (m.error) out.error = str(m.error, 300);
      if (Array.isArray(m.sources)) out.sources = m.sources.slice(0, 12).map((s) => ({ path: str(s?.path, 400), title: str(s?.title, 200) })).filter((s) => s.path);
      // pages web citées (v0.11) : seulement des adresses http(s)
      if (Array.isArray(m.web)) {
        const web = m.web.slice(0, 40).map((w) => ({ title: str(w?.title, 200), url: str(w?.url, 600), ...(Number.isInteger(w?.n) && w.n > 0 && w.n < 1000 ? { n: w.n } : {}) })).filter((w) => /^https?:\/\//i.test(w.url));
        if (web.length) out.web = web;
      }
      // fichiers créés par l'IA dans la base (v0.11)
      if (Array.isArray(m.created)) out.created = m.created.slice(0, 20).map((x) => str(x, 400)).filter(Boolean);
      if (Array.isArray(m.applied)) out.applied = m.applied.slice(0, 50).map((x) => str(x, 400));
      if (m.at) out.at = str(m.at, 40);
      // v0.17.8 : images envoyées avec le message (réduites par l'appli, 4 au plus)
      if (Array.isArray(m.images)) {
        const imgs = m.images.filter((u) => typeof u === 'string' && u.length < 2_000_000 && /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(u)).slice(0, 4);
        if (imgs.length) out.images = imgs;
      }
      if (m.sameImages === true && !out.images) out.sameImages = true; // v0.20 : voir plus bas (alts)
      if (m.role === 'assistant' && m.outside === true) out.outside = true; // v0.20 : réponse faite avec le web ou un outil MCP
      // « Réfléchi pendant 3,2 s » et ses étapes (v0.10)
      if (m.thought && typeof m.thought === 'object' && Array.isArray(m.thought.steps)) {
        const ms = Math.max(0, Math.min(Number(m.thought.ms) || 0, 3600000));
        const steps = m.thought.steps.slice(0, 50).map(cleanStep).filter(Boolean).slice(0, 16);
        const said = typeof m.thought.text === 'string' ? m.thought.text.slice(0, 20000) : '';
        if (steps.length) out.thought = { ms: Math.round(ms), steps, ...(said.trim() ? { text: said } : {}) };
      }
      // recherches web faites pour cette réponse et leurs sources (v0.12)
      if (m.search && typeof m.search === 'object' && Array.isArray(m.search.queries)) {
        const queries = m.search.queries.slice(0, 60).map((q) => ({ q: str(q?.q, 200), n: Math.max(0, Math.min(Number(q?.n) || 0, 999)) })).filter((q) => q.q);
        const sources = (Array.isArray(m.search.sources) ? m.search.sources : []).slice(0, 120)
          .map((w) => ({ title: str(w?.title, 200), url: str(w?.url, 600), ...(w?.q ? { q: str(w.q, 200) } : {}) })).filter((w) => /^https?:\/\//i.test(w.url));
        // pages ouvertes et lues par l'IA (v0.18.5) ; at : après combien de recherches
        const pages = (Array.isArray(m.search.pages) ? m.search.pages : []).slice(0, 40)
          .map((p) => ({ url: str(p?.url, 600), title: str(p?.title, 200), at: Math.max(0, Math.min(Math.trunc(Number(p?.at)) || 0, queries.length)), ...(p?.error ? { error: str(p.error, 200) } : {}) })).filter((p) => /^https?:\/\//i.test(p.url));
        if (queries.length || pages.length) out.search = { queries, sources, ...(pages.length ? { pages } : {}) };
      }
      // fichiers joints à un message (v0.12) : du texte seulement
      if (m.role === 'user' && Array.isArray(m.attach)) {
        const attach = m.attach.slice(0, MAX_ATTACH).map((f) => ({ name: str(f?.name, 160), size: Math.max(0, Number(f?.size) || 0), text: typeof f?.text === 'string' ? f.text.slice(0, MAX_MSG) : '' })).filter((f) => f.name);
        if (attach.length) out.attach = attach;
      }
      if (m.effort === 'low' || m.effort === 'high') out.effort = m.effort;
      // v0.13.2 : vitesse de la réponse, note 👍/👎 (+ commentaire), document à modifier
      if (m.role === 'assistant' && m.usage && typeof m.usage === 'object') {
        const n = (v, max) => Math.max(0, Math.min(Number(v) || 0, max));
        out.usage = { tokens: Math.round(n(m.usage.tokens, 1e7)), ms: Math.round(n(m.usage.ms, 36e5)), genMs: Math.round(n(m.usage.genMs, 36e5)), tps: Math.round(n(m.usage.tps, 1e5) * 10) / 10 };
        if (m.usage.estimated) out.usage.estimated = true;
        // v0.18.5 : valeurs données par le serveur (llama.cpp, Ollama)
        for (const [k, max] of [['prompt', 1e8], ['cached', 1e8], ['promptTps', 1e6], ['ctxUsed', 1e8], ['ctxMax', 1e8], ['ctxTemp', 1e8], ['trimmed', 1e4]]) {
          const v = Math.round(n(m.usage[k], max) * 10) / 10;
          if (v) out.usage[k] = v;
        }
        if (m.usage.ctxFull === true) out.usage.ctxFull = true;
      }
      if (m.role === 'assistant' && typeof m.model === 'string' && m.model) out.model = str(m.model, 120);
      if (m.role === 'assistant' && typeof m.provider === 'string' && m.provider) out.provider = str(m.provider, 40);
      if (m.role === 'assistant' && (m.rating === 'up' || m.rating === 'down')) {
        out.rating = m.rating;
        if (m.rating === 'down' && typeof m.comment === 'string' && m.comment.trim()) out.comment = str(m.comment, 1000);
      }
      if (m.role === 'user' && m.doc && typeof m.doc === 'object' && typeof m.doc.path === 'string') {
        const p = str(m.doc.path, 400);
        if (p && !p.split('/').includes('..')) out.doc = { path: p, text: typeof m.doc.text === 'string' ? m.doc.text.slice(0, MAX_MSG) : '' };
      }
      if (typeof m.make === 'string' && /^[a-z]{2,10}$/.test(m.make)) out.make = m.make;
      // v0.17.6 : « Compacter » : messages résumés, et le résumé qui les remplace pour l'IA
      if (m.compacted === true) out.compacted = true;
      // v0.20 : autres versions de la suite (relancer / modifier ne perd plus rien), 8 au plus, 2 niveaux
      if (depth < 2 && Array.isArray(m.alts) && m.alts.length) {
        const alts = m.alts.slice(-8).filter(Array.isArray).map((t) => { try { return cleanMessages(t, depth + 1); } catch { return []; } }).filter((t) => t.length);
        // v0.20 : une version qui reprend les mêmes images que le message affiché ne les recopie pas (relancer 8 fois
        // ne stocke plus 8 fois les photos) : « sameImages » dit à l'appli de remettre celles du message affiché
        const mine = out.images ? JSON.stringify(out.images) : '';
        for (const t of alts) {
          const head = t[0];
          if (mine && head?.images && JSON.stringify(head.images) === mine) { delete head.images; head.sameImages = true; }
        }
        if (alts.length) { out.alts = alts; out.alti = Math.max(0, Math.min(Number.isInteger(m.alti) ? m.alti : alts.length, alts.length)); }
      }
      if (m.role === 'assistant' && Number.isInteger(m.compact) && m.compact > 0) out.compact = Math.min(m.compact, MAX_MESSAGES * 10);
      return out;
    });
}

const fileName = (t) => (String(t || 'chat').replace(/[\\/:*?"<>|#\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'chat');
const isoOf = (v) => { const d = typeof v === 'number' ? new Date(v < 1e12 ? v * 1000 : v) : new Date(v); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };

// Reconnaît plusieurs formats d'export et rend [{ title, created, updated, folder, messages }].
export function toChats(data) {
  const arr = Array.isArray(data) ? data : data && typeof data === 'object' ? (data.abm === 'chat' ? [data.chat] : Array.isArray(data.chats) ? data.chats : [data]) : [];
  const out = [];
  for (const c of arr) {
    if (!c || typeof c !== 'object') continue;
    // le nôtre
    if (Array.isArray(c.messages) && c.messages.every((m) => m && typeof m.content === 'string')) {
      out.push({ title: c.title, created: isoOf(c.created), updated: isoOf(c.updated), folder: c.folder, messages: c.messages });
      continue;
    }
    // ChatGPT : { title, create_time, mapping: { id: { message: { author: { role }, content: { parts } }, parent, children } }, current_node }
    if (c.mapping && typeof c.mapping === 'object') {
      const chain = [];
      let node = c.current_node && c.mapping[c.current_node];
      for (let guard = 0; node && guard < 5000; guard++) { chain.push(node); node = node.parent ? c.mapping[node.parent] : null; }
      const messages = chain.reverse().map((n) => n.message).filter((m) => m && (m.author?.role === 'user' || m.author?.role === 'assistant'))
        .map((m) => ({ role: m.author.role, content: (Array.isArray(m.content?.parts) ? m.content.parts : []).filter((x) => typeof x === 'string').join('\n').trim() }))
        .filter((m) => m.content);
      out.push({ title: c.title, created: isoOf(c.create_time), updated: isoOf(c.update_time), messages });
      continue;
    }
    // Claude : { name, created_at, chat_messages: [{ sender: 'human'|'assistant', text | content: [{ text }] }] }
    if (Array.isArray(c.chat_messages)) {
      const messages = c.chat_messages.map((m) => ({ role: m.sender === 'human' ? 'user' : 'assistant', content: String(m.text || (Array.isArray(m.content) ? m.content.map((x) => x?.text || '').join('\n') : '') || '').trim() })).filter((m) => m.content);
      out.push({ title: c.name, created: isoOf(c.created_at), updated: isoOf(c.updated_at), messages });
    }
  }
  return out;
}

const autoTitle = (msgs) => {
  const first = msgs.find((m) => m.role === 'user')?.content || '';
  const t = first.replace(/\s+/g, ' ').trim();
  return t.length > 60 ? `${t.slice(0, 57).trimEnd()}…` : t;
};

// Texte comparé sans majuscules ni accents, à longueur gardée (pour couper l'extrait au bon endroit).
const plain = (t) => Array.from(String(t || ''), (c) => { const x = c.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); return x.length === c.length ? x : c; }).join('');
const sameTalk = (a, b) => a.length === b.length && a.every((m, i) => m.role === b[i].role && m.content === b[i].content);

export class ChatStore {
  constructor(dir) {
    this.dir = dir;
    this.lock = Promise.resolve();
    // v0.20 : chats lus une fois, relus seulement s'ils ont changé sur le disque (date et taille)
    this.cache = new Map(); // id → { mtimeMs, size, chat }
  }

  withLock(fn) {
    const run = this.lock.then(fn, fn);
    this.lock = run.catch(() => {});
    return run;
  }

  file(id) {
    if (!ID.test(String(id || ''))) throw notFound('Discussion introuvable', 'chat_not_found');
    return path.join(this.dir, `${id}.json`);
  }

  async readAll() {
    const names = await fs.readdir(this.dir).catch(() => []);
    const out = [];
    const seen = new Set();
    for (const n of names) {
      if (!/^[a-f0-9]{16}\.json$/.test(n)) continue;
      const id = n.slice(0, 16);
      seen.add(id);
      try {
        const f = path.join(this.dir, n);
        const st = await fs.stat(f);
        const hit = this.cache.get(id);
        if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) { out.push(hit.chat); continue; }
        const c = JSON.parse(await fs.readFile(f, 'utf8'));
        if (c && typeof c === 'object' && !Array.isArray(c) && c.id) {
          // v0.20 : en mémoire, une copie légère (le texte seul, sans images ni pièces jointes ni versions)
          const { messages = [], ...meta } = c;
          const light = { ...meta, messages: (Array.isArray(messages) ? messages : []).map((m) => ({ role: m?.role, content: String(m?.content || '').slice(0, 20_000) })) };
          this.cache.set(id, { mtimeMs: st.mtimeMs, size: st.size, chat: light });
          out.push(light);
        }
      } catch { /* fichier abîmé : ignoré */ }
    }
    for (const id of this.cache.keys()) if (!seen.has(id)) this.cache.delete(id);
    return out;
  }

  async folderNames() {
    try { const f = JSON.parse(await fs.readFile(path.join(this.dir, 'folders.json'), 'utf8')); return Array.isArray(f) ? f.filter((x) => typeof x === 'string') : []; } catch { return []; }
  }

  async saveFolders(list) {
    await fs.mkdir(this.dir, { recursive: true });
    // v0.20 : écriture atomique (un arrêt au mauvais moment ne vide plus la liste)
    await writeJsonAtomic(path.join(this.dir, 'folders.json'), [...new Set(list)].sort((a, b) => a.localeCompare(b, 'fr')), { mode: 0o600, space: 0 });
  }

  async list() {
    const chats = (await this.readAll())
      .map((c) => ({ id: c.id, title: c.title || '', folder: c.folder || '', mode: c.mode || 'notes', updated: c.updated, created: c.created, pinned: c.pinned === true, archived: c.archived === true, rev: c.rev || 0, count: (c.messages || []).length, context: c.context || { folders: [], notes: [] } }))
      .sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
    const folders = new Set(await this.folderNames());
    for (const c of chats) if (c.folder) folders.add(c.folder);
    return { chats, folders: [...folders].sort((a, b) => a.localeCompare(b, 'fr')) };
  }

  // v0.18.6 : chats dont le titre ou un message contient tous les mots cherchés, avec un court extrait.
  async search(text, max = 50) {
    const words = plain(str(text, 200)).split(/\s+/).filter(Boolean).slice(0, 8);
    if (!words.length) return [];
    const out = [];
    for (const c of await this.readAll()) {
      const title = plain(c.title);
      if (words.every((w) => title.includes(w))) { out.push({ id: c.id, updated: c.updated, inTitle: true, snippet: '' }); continue; }
      for (const m of c.messages || []) {
        const said = String(m.content || '').replace(/\s+/g, ' ');
        const low = plain(said);
        if (!words.every((w) => low.includes(w))) continue;
        const from = Math.max(0, low.indexOf(words[0]) - 30);
        out.push({ id: c.id, updated: c.updated, inTitle: false, snippet: `${from ? '…' : ''}${said.slice(from, from + 110).trim()}${from + 110 < said.length ? '…' : ''}` });
        break;
      }
    }
    return out.sort((a, b) => b.inTitle - a.inTitle || String(b.updated).localeCompare(String(a.updated))).slice(0, max).map(({ id, snippet }) => ({ id, snippet }));
  }

  async get(id) {
    try { return JSON.parse(await fs.readFile(this.file(id), 'utf8')); } catch (e) {
      if (e.status) throw e;
      throw notFound('Discussion introuvable', 'chat_not_found');
    }
  }

  async write(chat, { bump = true } = {}) {
    // v0.20 : numéro de version des messages, pour repérer deux onglets qui écrivent (épingler, renommer, ranger
    // ne le changent pas : l'onglet ouvert peut continuer à enregistrer)
    if (bump || !chat.rev) chat.rev = (Number(chat.rev) || 0) + 1;
    await writeJsonAtomic(this.file(chat.id), chat, { mode: 0o600, space: 0 });
    this.cache.delete(chat.id);
    return chat;
  }

  create(body = {}) {
    return this.withLock(async () => {
      const names = (await fs.readdir(this.dir).catch(() => [])).filter((n) => /^[a-f0-9]{16}\.json$/.test(n));
      if (names.length >= MAX_CHATS) throw badRequest(`Trop de discussions (${MAX_CHATS} au plus) : supprime les anciennes.`, 'too_many_chats');
      const now = new Date().toISOString();
      const messages = body.messages ? cleanMessages(body.messages) : [];
      const chat = {
        id: crypto.randomBytes(8).toString('hex'),
        title: str(body.title, 120) || autoTitle(messages),
        folder: body.folder ? cleanFolder(body.folder) : '',
        mode: body.mode === 'code' ? 'code' : 'notes',
        context: cleanContext(body.context),
        created: now, updated: now,
        messages,
      };
      return this.write(chat);
    });
  }

  update(id, body = {}) {
    return this.withLock(async () => {
      const chat = await this.get(id);
      // v0.20 : deux onglets sur le même chat : celui qui a une version dépassée est prévenu au lieu d'écraser
      if ('messages' in body && Number.isInteger(body.rev) && body.rev !== (chat.rev || 0)) {
        throw new HttpError(409, 'chat_changed', 'Ce chat a changé dans un autre onglet : recharge-le.', { rev: chat.rev || 0 });
      }
      if ('title' in body) chat.title = str(body.title, 120);
      if ('archived' in body) { if (body.archived === true) chat.archived = true; else delete chat.archived; }
      if ('folder' in body) chat.folder = body.folder ? cleanFolder(body.folder) : '';
      if ('context' in body) chat.context = cleanContext(body.context);
      if ('pinned' in body) { if (body.pinned === true) chat.pinned = true; else delete chat.pinned; }
      if ('messages' in body) {
        const before = chat.messages || [];
        chat.messages = cleanMessages(body.messages);
        // la date ne bouge que si on a vraiment discuté : renommer, ranger, épingler ou noter ne remonte pas le chat
        if (!sameTalk(before, chat.messages)) chat.updated = new Date().toISOString();
        if (!chat.title) chat.title = autoTitle(chat.messages);
      }
      return this.write(chat, { bump: 'messages' in body });
    });
  }

  remove(id) {
    return this.withLock(async () => {
      await fs.rm(this.file(id), { force: true });
      return { deleted: id };
    });
  }

  addFolder(name) {
    return this.withLock(async () => {
      const n = cleanFolder(name);
      if (!n) throw badRequest('Donne un nom au dossier.', 'bad_folder');
      const list = await this.folderNames();
      if (!list.includes(n)) {
        if (list.length >= MAX_FOLDERS) throw badRequest('Trop de dossiers de discussions.', 'too_many_folders');
        list.push(n);
        await this.saveFolders(list);
      }
      return { folder: n };
    });
  }

  // ---------- v0.20 : projets ----------
  // Un dossier de chats peut devenir un projet : des consignes et des dossiers ou notes à lire, donnés à
  // l'IA dans chaque chat du dossier. Gardé dans projects.json.
  async projects() {
    try { const p = JSON.parse(await fs.readFile(path.join(this.dir, 'projects.json'), 'utf8')); return p && typeof p === 'object' && !Array.isArray(p) ? p : {}; } catch { return {}; }
  }
  async project(name) {
    const n = cleanFolder(name || '');
    return n ? ((await this.projects())[n] || null) : null;
  }
  setProject(name, body = {}) {
    return this.withLock(async () => {
      const n = cleanFolder(name);
      if (!n) throw badRequest('Dossier manquant.', 'bad_folder');
      const all = await this.projects();
      const instructions = typeof body.instructions === 'string' ? body.instructions.slice(0, 8000).trim() : (all[n]?.instructions || '');
      const context = 'context' in body ? cleanContext(body.context) : (all[n]?.context || { folders: [], notes: [] });
      if (!instructions && !context.folders.length && !context.notes.length) delete all[n];
      else all[n] = { instructions, context, updated: new Date().toISOString() };
      await fs.mkdir(this.dir, { recursive: true });
      await writeJsonAtomic(path.join(this.dir, 'projects.json'), all, { mode: 0o600, space: 0 });
      const folders = await this.folderNames();
      if (!folders.includes(n)) await this.saveFolders([...folders, n]);
      return { folder: n, project: all[n] || null };
    });
  }

  // ---------- v0.20 : mémoire de l'IA (ce qu'elle retient d'un chat à l'autre, visible et modifiable) ----------
  async memory() {
    try { const m = JSON.parse(await fs.readFile(path.join(this.dir, 'memory.json'), 'utf8')); return Array.isArray(m) ? m : []; } catch { return []; }
  }
  remember(text, { by = 'ia' } = {}) {
    return this.withLock(async () => {
      const t = str(text, 400);
      if (!t) throw badRequest('Rien à retenir.', 'bad_memory');
      const list = await this.memory();
      if (!list.some((x) => plain(x.text) === plain(t))) list.push({ id: crypto.randomBytes(6).toString('hex'), text: t, by: by === 'user' ? 'user' : 'ia', at: new Date().toISOString() });
      const keep = list.slice(-MAX_MEMORY);
      await fs.mkdir(this.dir, { recursive: true });
      await writeJsonAtomic(path.join(this.dir, 'memory.json'), keep, { mode: 0o600, space: 0 });
      return { memory: keep };
    });
  }
  forget(id) {
    return this.withLock(async () => {
      const keep = (await this.memory()).filter((x) => x.id !== id && id !== '*');
      await writeJsonAtomic(path.join(this.dir, 'memory.json'), keep, { mode: 0o600, space: 0 });
      return { memory: keep };
    });
  }

  // ---------- v0.20 : export et import ----------
  async exportChat(id, format = 'md') {
    const c = await this.get(id);
    if (format === 'json') return { name: `${fileName(c.title)}.json`, type: 'application/json', body: `${JSON.stringify({ abm: 'chat', version: 1, chat: { ...c, messages: cleanMessages(c.messages || []) } }, null, 2)}\n` };
    const lines = [`# ${c.title || 'Chat'}`, '', `_${c.created || ''}_`, ''];
    for (const m of c.messages || []) {
      if (m.compacted) continue;
      lines.push(`## ${m.role === 'user' ? 'Moi' : 'IA'}${m.model ? ` (${m.model})` : ''}`, '', m.content || '', '');
      for (const f of m.attach || []) lines.push(`> Fichier joint : ${f.name}`, '');
      if (m.web?.length) lines.push(...m.web.map((w) => `- [${w.title || w.url}](${w.url})`), '');
    }
    return { name: `${fileName(c.title)}.md`, type: 'text/markdown; charset=utf-8', body: lines.join('\n') };
  }

  // Notre export, une liste de nos chats, ou l'export de ChatGPT (conversations.json) ou de Claude.
  importChats(data) {
    return this.withLock(async () => {
      const list = toChats(data).slice(0, MAX_IMPORT);
      if (!list.length) throw badRequest('Aucun chat reconnu dans ce fichier (export d\'Agent Base Memory, de ChatGPT ou de Claude attendu).', 'bad_import');
      const have = (await fs.readdir(this.dir).catch(() => [])).filter((n) => /^[a-f0-9]{16}\.json$/.test(n)).length;
      if (have + list.length > MAX_CHATS) throw badRequest(`Trop de discussions (${MAX_CHATS} au plus) : supprime les anciennes.`, 'too_many_chats');
      const out = [];
      for (const x of list) {
        const now = new Date().toISOString();
        const messages = cleanMessages(x.messages);
        if (!messages.length) continue;
        const chat = { id: crypto.randomBytes(8).toString('hex'), title: str(x.title, 120) || autoTitle(messages), folder: x.folder ? cleanFolder(x.folder) : '', mode: 'notes', context: { folders: [], notes: [] }, created: x.created || now, updated: x.updated || now, messages };
        await this.write(chat);
        out.push({ id: chat.id, title: chat.title });
        if (out.length >= MAX_IMPORT) break;
      }
      return { imported: out.length, chats: out };
    });
  }

  // Renomme un dossier (to) ou le supprime (to = null : ses discussions reviennent hors dossier).
  renameFolder(from, to) {
    return this.withLock(async () => {
      const a = cleanFolder(from);
      const b = to == null ? '' : cleanFolder(to);
      if (!a) throw badRequest('Dossier manquant.', 'bad_folder');
      if (to != null && !b) throw badRequest('Donne un nom au dossier.', 'bad_folder');
      for (const light of await this.readAll()) {
        if (light.folder !== a) continue;
        const c = await this.get(light.id); // la copie entière, pas celle de la mémoire
        c.folder = b;
        await this.write(c, { bump: false });
      }
      const list = (await this.folderNames()).filter((x) => x !== a);
      if (b) list.push(b);
      await this.saveFolders(list);
      // le projet suit son dossier
      const all = await this.projects();
      if (all[a]) {
        if (b) all[b] = all[a];
        delete all[a];
        await writeJsonAtomic(path.join(this.dir, 'projects.json'), all, { mode: 0o600, space: 0 });
      }
      return { folder: b || null };
    });
  }
}
