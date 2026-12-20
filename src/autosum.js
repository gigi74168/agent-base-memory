// v0.17.6 : résumés automatiques. Pour les dossiers choisis (Réglages › IA et chatbot › Résumés
// automatiques), l'IA écrit un petit résumé en bas de chaque note, entre deux repères invisibles :
//   <!-- abm-resume v=<empreinte> -->
//   > **Résumé IA** : …
//   <!-- /abm-resume -->
// L'empreinte est celle du texte de la note (sans le résumé) : une note modifiée depuis est
// résumée à nouveau, une note inchangée n'est jamais refaite. Réglages gardés dans la base.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { APP_DIR } from './store.js';
import { badRequest } from './errors.js';

const FILE = 'autosum.json';
export const AUTO_MAX_FOLDERS = 20;
export const AUTO_BATCH = 10; // notes résumées par passage au plus
const MIN_CHARS = 280; // une note plus courte n'a pas besoin de résumé
const BLOCK = /\n*<!-- abm-resume v=([0-9a-f]{6,40}) -->\n[\s\S]*?\n<!-- \/abm-resume -->\n?/;

export const stripAuto = (content) => String(content ?? '').replace(BLOCK, '\n').replace(/\n+$/, '\n');
export const autoHash = (content) => crypto.createHash('sha1').update(stripAuto(content).trim()).digest('hex').slice(0, 12);
export const autoVersion = (content) => String(content ?? '').match(BLOCK)?.[1] || null;
export function withAuto(content, summary, label = 'Résumé IA') {
  const body = stripAuto(content).replace(/\n+$/, '');
  const quote = `> **${label}** : ${String(summary).trim().split('\n').join('\n> ')}`;
  return `${body}\n\n<!-- abm-resume v=${autoHash(content)} -->\n${quote}\n<!-- /abm-resume -->\n`;
}
// la note a-t-elle besoin d'un (nouveau) résumé ?
export const needsAuto = (content) => stripAuto(content).trim().length >= MIN_CHARS && autoVersion(content) !== autoHash(content);

const cleanFolders = (v) => {
  if (!Array.isArray(v)) throw badRequest('Liste de dossiers attendue.', 'bad_folders');
  const out = [...new Set(v.filter((x) => typeof x === 'string').map((x) => x.trim().replace(/^\/+|\/+$/g, '')).filter((x) => x !== null))]
    .filter((x) => !x.split('/').includes('..'));
  if (out.length > AUTO_MAX_FOLDERS) throw badRequest(`${AUTO_MAX_FOLDERS} dossiers au plus.`, 'too_many_folders');
  return out;
};

export class AutoSummary {
  constructor(store) { this.store = store; this.file = path.join(store.root, APP_DIR, FILE); this.running = null; }
  async get() {
    try { const j = JSON.parse(await fs.readFile(this.file, 'utf8')); return { enabled: j.enabled === true, folders: Array.isArray(j.folders) ? j.folders : [], lastRun: j.lastRun || null, done: Number(j.done) || 0 }; } catch { return { enabled: false, folders: [], lastRun: null, done: 0 }; }
  }
  async set(patch = {}) {
    const cur = await this.get();
    const next = { ...cur };
    if ('enabled' in patch) next.enabled = patch.enabled === true;
    if ('folders' in patch) next.folders = cleanFolders(patch.folders);
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await fs.writeFile(this.file, JSON.stringify(next, null, 2));
    return next;
  }
  // notes des dossiers choisis qui attendent un résumé ('' = toute la base)
  async pending(folders) {
    const all = await this.store.list();
    const inFolder = (n) => folders.some((f) => f === '' || n.path.startsWith(`${f}/`));
    const out = [];
    for (const n of all.filter(inFolder).filter((x) => !/\.slides\.md$/i.test(x.path))) {
      const note = await this.store.get(n.path).catch(() => null);
      if (note && needsAuto(note.content)) out.push(note);
    }
    return out;
  }
  // summarize(note) → texte du résumé (ou '' pour passer). Un seul passage à la fois.
  async run(summarize, { limit = AUTO_BATCH, author = 'ia' } = {}) {
    if (this.running) return this.running;
    this.running = (async () => {
      const cfg = await this.get();
      if (!cfg.folders.length) return { done: [], left: 0, errors: [] };
      const todo = await this.pending(cfg.folders);
      const done = []; const errors = [];
      for (const note of todo.slice(0, limit)) {
        try {
          const summary = String(await summarize(note) || '').trim();
          if (!summary) { errors.push({ path: note.path, error: 'empty' }); continue; }
          // la note a pu changer pendant que l'IA écrivait : on relit et on vérifie l'empreinte
          const fresh = await this.store.get(note.path);
          if (autoHash(fresh.content) !== autoHash(note.content)) continue;
          await this.store.write(note.path, withAuto(fresh.content, summary), { mode: 'update', expectedVersion: fresh.version, author });
          done.push(note.path);
        } catch (e) { errors.push({ path: note.path, error: e.message }); }
      }
      const now = await this.get();
      await fs.mkdir(path.dirname(this.file), { recursive: true }).catch(() => {});
      await fs.writeFile(this.file, JSON.stringify({ ...now, lastRun: new Date().toISOString(), done: (now.done || 0) + done.length }, null, 2)).catch(() => {});
      return { done, left: Math.max(0, todo.length - done.length - errors.length), errors };
    })();
    try { return await this.running; } finally { this.running = null; }
  }
}
