// v0.17.6 : résumés automatiques. Pour les dossiers choisis (Réglages › IA et chatbot › Résumés
// automatiques), l'IA écrit un petit résumé en bas de chaque note, entre deux repères invisibles :
//   <!-- abm-resume v=<empreinte> -->
//   > **Résumé IA** : …
//   <!-- /abm-resume -->
// L'empreinte est celle du texte de la note (sans le résumé) : une note modifiée depuis est
// résumée à nouveau, une note inchangée n'est jamais refaite. Réglages gardés dans la base.
// v0.17.8 : plus d'attente de 30 min. Dès qu'on active (ou qu'on ajoute un dossier), le serveur
// résume TOUTES les notes en attente en tâche de fond, et refait une note quelques secondes après
// qu'on l'a modifiée. L'appli suit l'avancement en direct (GET /ai/auto-summary → job).
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { APP_DIR } from './store.js';
import { badRequest } from './errors.js';

const FILE = 'autosum.json';
export const AUTO_MAX_FOLDERS = 20;
export const AUTO_BATCH = 10; // notes résumées par appel synchrone (API) au plus
export const AUTO_DEBOUNCE = 8000; // une note modifiée est refaite 8 s après la dernière frappe
export const MIN_CHARS = 120; // une note plus courte n'a pas besoin de résumé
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
  // limit : nombre de notes au plus (Infinity = toutes). onStep : avancement (pour la tâche de fond).
  async run(summarize, { limit = AUTO_BATCH, author = 'ia', onStep = () => {} } = {}) {
    if (this.running) return this.running;
    this.running = (async () => {
      const cfg = await this.get();
      if (!cfg.folders.length) return { done: [], left: 0, errors: [] };
      const todo = await this.pending(cfg.folders);
      const list = todo.slice(0, limit);
      onStep({ total: list.length, done: 0, current: null });
      const done = []; const errors = [];
      for (const note of list) {
        if (this.stopped) break;
        onStep({ current: note.path });
        try {
          const summary = String(await summarize(note) || '').trim();
          if (!summary) { errors.push({ path: note.path, error: 'L\'IA a répondu vide.' }); onStep({ errors }); continue; }
          // la note a pu changer pendant que l'IA écrivait : on relit et on vérifie l'empreinte
          const fresh = await this.store.get(note.path);
          if (autoHash(fresh.content) !== autoHash(note.content)) continue;
          await this.store.write(note.path, withAuto(fresh.content, summary), { mode: 'update', expectedVersion: fresh.version, author });
          done.push(note.path);
          onStep({ done: done.length });
        } catch (e) { errors.push({ path: note.path, error: e.message }); onStep({ errors }); }
      }
      const now = await this.get();
      await fs.mkdir(path.dirname(this.file), { recursive: true }).catch(() => {});
      await fs.writeFile(this.file, JSON.stringify({ ...now, lastRun: new Date().toISOString(), done: (now.done || 0) + done.length }, null, 2)).catch(() => {});
      return { done, left: Math.max(0, todo.length - done.length - errors.length), errors };
    })();
    try { return await this.running; } finally { this.running = null; }
  }

  // ---------- v0.17.8 : tâche de fond ----------
  // job : ce que l'appli affiche (barre de progression, note en cours, erreurs du dernier passage)
  status() {
    const j = this.job;
    if (!j) return { running: false };
    return { running: j.running, total: j.total, done: j.done, current: j.current, errors: j.errors.slice(-5).map((e) => ({ path: e.path, error: String(e.error).slice(0, 200) })), errorCount: j.errors.length, startedAt: j.startedAt, finishedAt: j.finishedAt || null };
  }
  // Lance un passage sur toutes les notes en attente, sans l'attendre. Si un passage tourne déjà,
  // un autre est relancé juste après (pour les notes modifiées entre-temps).
  start(summarize, { author = 'IA (résumé auto)' } = {}) {
    if (this.job?.running) { this.again = summarize; return this.status(); }
    this.job = { running: true, total: 0, done: 0, current: null, errors: [], startedAt: new Date().toISOString() };
    const job = this.job;
    this.run(summarize, { limit: Infinity, author, onStep: (o) => Object.assign(job, o) })
      .catch((e) => { job.errors.push({ path: '', error: e.message }); })
      .finally(() => {
        job.running = false; job.current = null; job.finishedAt = new Date().toISOString();
        const next = this.again; this.again = null;
        if (next && !this.stopped) this.start(next, { author });
      });
    return this.status();
  }
  // Écoute les changements de la base : une note modifiée dans un dossier suivi est refaite
  // quelques secondes après (une seule fois, même si on tape beaucoup). ready() : l'IA est-elle prête ?
  watch(summarize, ready = () => true, { delay = Number(process.env.ABM_AUTOSUM_DELAY_MS) || AUTO_DEBOUNCE } = {}) {
    if (this.watching) return;
    this.watching = true;
    this.store.on?.('change', async ({ changes, author } = {}) => {
      if (/résumé/i.test(String(author || ''))) return; // nos propres écritures (et le bouton du panneau)
      const notes = (changes || []).filter((c) => c.kind === 'note' && !c.deleted);
      if (!notes.length) return;
      const cfg = await this.get().catch(() => null);
      if (!cfg?.enabled || !cfg.folders.length) return;
      const hit = notes.some((c) => cfg.folders.some((f) => f === '' || c.path.startsWith(`${f}/`)));
      if (!hit) return;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => { if (!this.stopped && ready()) this.start(summarize); }, delay);
      this.timer.unref?.();
    });
    this.store.on?.('closing', () => { this.stopped = true; clearTimeout(this.timer); });
  }
}
