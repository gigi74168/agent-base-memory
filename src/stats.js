// Statistiques d'utilisation : nombre de requêtes API et MCP par jour et par agent (nom du jeton ou du client MCP).
// Rangées dans .agent-base-memory/stats.json, gardées 90 jours, jamais le contenu des requêtes.
import fs from 'node:fs/promises';
import fssync from 'node:fs';
import path from 'node:path';
import { APP_DIR } from './store.js';

const KEEP_DAYS = 90;
const KEEP_TOKEN_DAYS = 400; // pour la grille de l'année
const KEEP_TOKEN_HOURS = 8 * 24; // pour la grille de la semaine (heure par heure)
export const WEB = 'web'; // l'appli dans ton navigateur

const pad = (n) => String(n).padStart(2, '0');
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hourKey = (d = new Date()) => `${dayKey(d)}T${pad(d.getHours())}`;
const emptyTok = () => ({ total: 0, input: 0, output: 0, days: {}, hours: {}, agents: {} });

// « Tokens » à la façon des modèles d'IA, sans tokenizer : chaque mot compte pour un token
// par morceau de 3 caractères (« bonjour » = 3, « le » = 1).
export function estimateTokens(text) {
  let n = 0;
  for (const w of String(text || '').split(/\s+/)) if (w) n += Math.ceil(w.length / 3);
  return n;
}

export class StatsStore {
  constructor(root, { log = console, now = () => new Date() } = {}) {
    this.file = path.join(root, APP_DIR, 'stats.json');
    this.log = log;
    this.now = now;
    this.data = { days: {}, agents: {}, tok: emptyTok() };
    this._timer = null;
  }

  async init() {
    const raw = await fs.readFile(this.file, 'utf8').catch(() => null);
    if (raw) {
      try { const d = JSON.parse(raw); if (d && typeof d.days === 'object') this.data = { days: d.days || {}, agents: d.agents || {}, tok: { ...emptyTok(), ...(d.tok || {}) } }; } catch { /* fichier abîmé : on repart de zéro */ }
    }
    this.prune();
    return this;
  }

  // who : nom de l'agent ; kind : token | session | share ; via : api | mcp ; action : « GET notes », « read_note »…
  record({ who, kind = 'token', via = 'api', action = '', error = false }) {
    if (!who) return;
    const name = kind === 'session' ? WEB : String(who).slice(0, 80);
    const day = dayKey(this.now());
    const d = (this.data.days[day] ||= {});
    const a = (d[name] ||= { total: 0, api: 0, mcp: 0, errors: 0, actions: {} });
    a.total++;
    a[via === 'mcp' ? 'mcp' : 'api']++;
    if (error) a.errors++;
    const act = String(action || '?').slice(0, 60);
    if (Object.keys(a.actions).length < 200 || a.actions[act]) a.actions[act] = (a.actions[act] || 0) + 1;
    const info = (this.data.agents[name] ||= { kind: kind === 'session' ? 'session' : kind, first: this.now().toISOString() });
    info.last = this.now().toISOString();
    info.via = via;
    this.schedule();
  }

  // Tokens échangés par un appel MCP (demande + réponse), par jour, par heure et par agent.
  tokens({ who, kind = 'token', input = 0, output = 0 }) {
    if (!who) return;
    const n = Math.max(0, Math.round(input) || 0) + Math.max(0, Math.round(output) || 0);
    if (!n) return;
    const name = kind === 'session' ? WEB : String(who).slice(0, 80);
    const now = this.now();
    const t = this.data.tok;
    t.total += n; t.input += input; t.output += output;
    t.days[dayKey(now)] = (t.days[dayKey(now)] || 0) + n;
    t.hours[hourKey(now)] = (t.hours[hourKey(now)] || 0) + n;
    const a = (t.agents[name] ||= { total: 0, days: {} });
    a.total += n;
    a.days[dayKey(now)] = (a.days[dayKey(now)] || 0) + n;
    const d = this.data.days[dayKey(now)]?.[name];
    if (d) d.tokens = (d.tokens || 0) + n;
    this.schedule();
  }

  prune() {
    const keys = Object.keys(this.data.days).sort();
    while (keys.length > KEEP_DAYS) delete this.data.days[keys.shift()];
    const t = this.data.tok;
    const cut = (obj, keep) => { const k = Object.keys(obj).sort(); while (k.length > keep) delete obj[k.shift()]; };
    cut(t.days, KEEP_TOKEN_DAYS);
    cut(t.hours, KEEP_TOKEN_HOURS);
    for (const a of Object.values(t.agents)) cut(a.days, KEEP_TOKEN_DAYS);
  }

  schedule() {
    if (this._timer) return;
    this._timer = setTimeout(() => { this._timer = null; this.flush().catch((e) => this.log.warn?.(`stats: ${e.message}`)); }, 3000);
    this._timer.unref?.();
  }

  async flush() {
    clearTimeout(this._timer); this._timer = null;
    this.prune();
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(this.data));
    await fs.rename(tmp, this.file);
  }

  // À l'arrêt : écrit tout de suite ce qui attend (sans attendre la minuterie).
  flushSync() {
    if (!this._timer) return;
    clearTimeout(this._timer); this._timer = null;
    try {
      this.prune();
      fssync.mkdirSync(path.dirname(this.file), { recursive: true });
      fssync.writeFileSync(this.file, JSON.stringify(this.data));
    } catch (e) { this.log.warn?.(`stats: ${e.message}`); }
  }

  async reset() {
    this.data = { days: {}, agents: {}, tok: emptyTok() };
    await this.flush();
    return { ok: true };
  }

  // Résumé sur les N derniers jours : total par jour, et par agent (total, API/MCP, erreurs, actions les plus appelées).
  summary({ days = 7 } = {}) {
    days = Math.min(KEEP_DAYS, Math.max(1, Number(days) || 7));
    const list = [];
    const end = this.now();
    for (let i = days - 1; i >= 0; i--) list.push(dayKey(new Date(end.getFullYear(), end.getMonth(), end.getDate() - i)));
    const agents = new Map();
    const perDay = list.map((day) => {
      const d = this.data.days[day] || {};
      let total = 0;
      for (const [name, v] of Object.entries(d)) {
        total += v.total;
        const a = agents.get(name) || { name, total: 0, api: 0, mcp: 0, errors: 0, tokens: 0, actions: {}, days: Object.fromEntries(list.map((k) => [k, 0])) };
        a.total += v.total; a.api += v.api; a.mcp += v.mcp; a.errors += v.errors; a.tokens += v.tokens || 0;
        a.days[day] = v.total;
        for (const [k, n] of Object.entries(v.actions || {})) a.actions[k] = (a.actions[k] || 0) + n;
        agents.set(name, a);
      }
      return { day, total };
    });
    const out = [...agents.values()].map((a) => ({
      name: a.name, web: a.name === WEB, kind: this.data.agents[a.name]?.kind || 'token', last: this.data.agents[a.name]?.last || null,
      total: a.total, api: a.api, mcp: a.mcp, errors: a.errors, tokens: a.tokens,
      perDay: list.map((k) => a.days[k]),
      top: Object.entries(a.actions).sort((x, y) => y[1] - x[1]).slice(0, 6),
      actions: a.actions,
    })).sort((x, y) => (x.web - y.web) || (y.total - x.total));
    // qui a fait quoi : un lien agent → action (pour le diagramme de flux)
    const flows = [];
    for (const a of out) for (const [action, n] of Object.entries(a.actions)) flows.push({ from: a.name, web: a.web, to: action, n });
    for (const a of out) delete a.actions;
    flows.sort((x, y) => y.n - x.n);
    return { days: perDay, agents: out, flows: flows.slice(0, 400), total: perDay.reduce((s, d) => s + d.total, 0) };
  }
}

// Tokens pour la carte « Tokens utilisés » : total depuis le début, un an jour par jour,
// la dernière semaine heure par heure, et la part de chaque agent sur l'année.
StatsStore.prototype.tokenSummary = function tokenSummary() {
  const t = this.data.tok;
  const end = this.now();
  const days = [];
  for (let i = 370; i >= 0; i--) { const k = dayKey(new Date(end.getFullYear(), end.getMonth(), end.getDate() - i)); days.push({ day: k, n: t.days[k] || 0 }); }
  const hours = [];
  for (let i = 7 * 24 - 1; i >= 0; i--) { const k = hourKey(new Date(end.getTime() - i * 3600e3)); hours.push({ hour: k, n: t.hours[k] || 0 }); }
  const since = days[days.length - 365].day;
  const agents = Object.entries(t.agents).map(([name, a]) => ({ name, web: name === WEB, total: a.total, year: Object.entries(a.days).filter(([k]) => k >= since).reduce((s, [, n]) => s + n, 0) }))
    .sort((x, y) => y.year - x.year || y.total - x.total);
  return { total: t.total, input: t.input, output: t.output, days, hours, agents };
};

// Nom lisible d'une requête de l'API : « GET notes », « POST files »…
export function apiAction(req) {
  const seg = String(req.originalUrl || '').split('?')[0].replace(/^\/api\/v1\/?/, '').split('/')[0] || 'racine';
  return `${req.method} ${seg}`;
}

// Actions d'un message MCP (JSON-RPC, éventuellement en lot) : nom de l'outil pour tools/call, sinon la méthode.
export function mcpActions(body) {
  const msgs = Array.isArray(body) ? body : body ? [body] : [];
  return msgs.filter((m) => m && typeof m.method === 'string' && m.id !== undefined)
    .map((m) => (m.method === 'tools/call' ? String(m.params?.name || 'tools/call') : m.method));
}
