// Statistiques d'utilisation : nombre de requêtes API et MCP par jour et par agent (nom du jeton ou du client MCP).
// Rangées dans .agent-base-memory/stats.json, gardées 90 jours, jamais le contenu des requêtes.
import fs from 'node:fs/promises';
import fssync from 'node:fs';
import path from 'node:path';
import { APP_DIR } from './store.js';

const KEEP_DAYS = 90;
export const WEB = 'web'; // l'appli dans ton navigateur

const pad = (n) => String(n).padStart(2, '0');
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export class StatsStore {
  constructor(root, { log = console, now = () => new Date() } = {}) {
    this.file = path.join(root, APP_DIR, 'stats.json');
    this.log = log;
    this.now = now;
    this.data = { days: {}, agents: {} };
    this._timer = null;
  }

  async init() {
    const raw = await fs.readFile(this.file, 'utf8').catch(() => null);
    if (raw) {
      try { const d = JSON.parse(raw); if (d && typeof d.days === 'object') this.data = { days: d.days || {}, agents: d.agents || {} }; } catch { /* fichier abîmé : on repart de zéro */ }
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

  prune() {
    const keys = Object.keys(this.data.days).sort();
    while (keys.length > KEEP_DAYS) delete this.data.days[keys.shift()];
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
    this.data = { days: {}, agents: {} };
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
        const a = agents.get(name) || { name, total: 0, api: 0, mcp: 0, errors: 0, actions: {}, days: Object.fromEntries(list.map((k) => [k, 0])) };
        a.total += v.total; a.api += v.api; a.mcp += v.mcp; a.errors += v.errors;
        a.days[day] = v.total;
        for (const [k, n] of Object.entries(v.actions || {})) a.actions[k] = (a.actions[k] || 0) + n;
        agents.set(name, a);
      }
      return { day, total };
    });
    const out = [...agents.values()].map((a) => ({
      name: a.name, web: a.name === WEB, kind: this.data.agents[a.name]?.kind || 'token', last: this.data.agents[a.name]?.last || null,
      total: a.total, api: a.api, mcp: a.mcp, errors: a.errors,
      perDay: list.map((k) => a.days[k]),
      top: Object.entries(a.actions).sort((x, y) => y[1] - x[1]).slice(0, 6),
    })).sort((x, y) => (x.web - y.web) || (y.total - x.total));
    return { days: perDay, agents: out, total: perDay.reduce((s, d) => s + d.total, 0) };
  }
}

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
