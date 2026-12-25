// Statistiques d'utilisation : nombre de requêtes API et MCP par jour et par agent (nom du jeton ou du client MCP).
// Rangées dans .agent-base-memory/stats.json, gardées 90 jours, jamais le contenu des requêtes.
import fs from 'node:fs/promises';
import fssync from 'node:fs';
import path from 'node:path';
import { APP_DIR } from './store.js';
import { writeJsonAtomic } from './json-file.js';

const KEEP_DAYS = 90;
const KEEP_TOKEN_DAYS = 400; // pour la grille de l'année
const KEEP_TOKEN_HOURS = 8 * 24; // pour la grille de la semaine (heure par heure)
export const WEB = 'web'; // l'appli dans ton navigateur

const pad = (n) => String(n).padStart(2, '0');
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hourKey = (d = new Date()) => `${dayKey(d)}T${pad(d.getHours())}`;
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const safeMap = (src) => {
  const out = Object.create(null);
  if (src && typeof src === 'object') {
    for (const k of Object.keys(src)) if (!BAD_KEYS.has(k)) out[k] = src[k];
  }
  return out;
};
const safeNestedMap = (src, mapVal) => {
  const out = Object.create(null);
  if (src && typeof src === 'object') {
    for (const k of Object.keys(src)) if (!BAD_KEYS.has(k) && src[k] && typeof src[k] === 'object') out[k] = mapVal(src[k]);
  }
  return out;
};
const emptyTok = () => ({ total: 0, input: 0, output: 0, days: Object.create(null), hours: Object.create(null), agents: Object.create(null) });
// Appels à l'IA (v0.13.2) : par fournisseur et modèle, et les notes 👍/👎 laissées sous les réponses.
// v0.17.5 : nps = l'avis de chaque compte sur l'appli (note de 0 à 10 + un mot), le dernier compte.
const emptyAi = () => ({ models: Object.create(null), ratings: Object.create(null), nps: Object.create(null) });
// Temps de réponse (v0.14) : seuils des cases (ms) pour estimer le 95e centile sans tout garder.
export const LAT_EDGES = [25, 50, 100, 250, 500, 1000, 2500, 5000, Infinity];
const MAX_RECENT = 200;
const emptyLat = () => ({ n: 0, sum: 0, max: 0, b: LAT_EDGES.map(() => 0) });
function addLat(l, ms) {
  l.n++; l.sum += ms; if (ms > l.max) l.max = ms;
  const i = LAT_EDGES.findIndex((e) => ms < e);
  l.b ||= LAT_EDGES.map(() => 0);
  l.b[i === -1 ? LAT_EDGES.length - 1 : i]++;
}
function mergeLat(into, l) {
  if (!l) return into;
  into.n += l.n; into.sum += l.sum; if (l.max > into.max) into.max = l.max;
  (l.b || []).forEach((v, i) => { into.b[i] += v; });
  return into;
}
// 95e centile : la case où tombe la 95e requête sur 100 (sa borne haute, pas plus que le max vu).
export function p95(l) {
  if (!l?.n) return 0;
  const want = Math.ceil(l.n * 0.95);
  let seen = 0;
  for (let i = 0; i < LAT_EDGES.length; i++) { seen += l.b[i] || 0; if (seen >= want) return Math.min(l.max, LAT_EDGES[i] === Infinity ? l.max : LAT_EDGES[i]); }
  return l.max;
}
const latOut = (l) => ({ n: l.n, avg: l.n ? Math.round((l.sum / l.n) * 10) / 10 : 0, p95: p95(l), max: Math.round(l.max * 10) / 10 });
const MAX_RATINGS = 2000;
const MAX_COMMENT = 1000;
const clip = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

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
    this.data = { days: Object.create(null), agents: Object.create(null), tok: emptyTok(), ai: emptyAi(), recent: [] };
    this._timer = null;
  }

  async init() {
    const raw = await fs.readFile(this.file, 'utf8').catch(() => null);
    if (raw) {
      try {
        const d = JSON.parse(raw);
        if (d && typeof d.days === 'object' && d.days !== null) {
          const dt = d.tok && typeof d.tok === 'object' ? d.tok : {};
          const dai = d.ai && typeof d.ai === 'object' ? d.ai : {};
          this.data = {
            days: safeNestedMap(d.days, (day) => safeNestedMap(day, (v) => ({
              ...v,
              actions: safeMap(v.actions),
              at: safeMap(v.at),
            }))),
            agents: safeMap(d.agents),
            tok: {
              ...emptyTok(),
              total: Number(dt.total) || 0,
              input: Number(dt.input) || 0,
              output: Number(dt.output) || 0,
              days: safeMap(dt.days),
              hours: safeMap(dt.hours),
              agents: safeNestedMap(dt.agents, (a) => ({ ...a, days: safeMap(a.days) })),
            },
            ai: {
              ...emptyAi(),
              models: safeNestedMap(dai.models, (m) => ({ ...m, days: safeMap(m.days) })),
              ratings: safeMap(dai.ratings),
              nps: safeMap(dai.nps),
            },
            recent: Array.isArray(d.recent) ? d.recent.slice(-MAX_RECENT) : [],
          };
        }
      } catch { /* fichier abîmé : on repart de zéro */ }
    }
    this.prune();
    return this;
  }

  // who : nom de l'agent ; kind : token | session | share ; via : api | mcp ; action : « GET notes », « read_note »…
  // ms : temps de réponse de l'appli (de l'arrivée de la requête à la fin de la réponse) ; status : code HTTP.
  record({ who, kind = 'token', via = 'api', action = '', error = false, ms = null, status = null }) {
    if (!who) return;
    const name = kind === 'session' ? WEB : String(who).slice(0, 80);
    const day = dayKey(this.now());
    const d = Object.hasOwn(this.data.days, day) ? this.data.days[day] : (this.data.days[day] = Object.create(null));
    const a = Object.hasOwn(d, name) ? d[name] : (d[name] = { total: 0, api: 0, mcp: 0, errors: 0, actions: Object.create(null) });
    a.total++;
    a[via === 'mcp' ? 'mcp' : 'api']++;
    if (error) a.errors++;
    const act = String(action || '?').slice(0, 60);
    a.actions ||= Object.create(null);
    const prevAct = Object.hasOwn(a.actions, act) ? a.actions[act] : 0;
    if (Object.keys(a.actions).length < 200 || prevAct) a.actions[act] = prevAct + 1;
    if (Number.isFinite(ms) && ms >= 0) {
      const t = Math.round(ms * 10) / 10;
      addLat((a.lat ||= emptyLat()), t);
      a.at ||= Object.create(null);
      const hasAt = Object.hasOwn(a.at, act);
      if (Object.keys(a.at).length < 200 || hasAt) {
        if (!hasAt) a.at[act] = emptyLat();
        addLat(a.at[act], t);
      }
      this.data.recent ||= [];
      this.data.recent.push({ at: this.now().toISOString(), who: name, via: via === 'mcp' ? 'mcp' : 'api', action: act, ms: t, status: Number(status) || null, error: !!error });
      if (this.data.recent.length > MAX_RECENT) this.data.recent.splice(0, this.data.recent.length - MAX_RECENT);
    }
    const info = Object.hasOwn(this.data.agents, name) ? this.data.agents[name] : (this.data.agents[name] = { kind: kind === 'session' ? 'session' : kind, first: this.now().toISOString() });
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
    const dk = dayKey(now);
    const hk = hourKey(now);
    t.total += n; t.input += input; t.output += output;
    t.days[dk] = (Object.hasOwn(t.days, dk) ? t.days[dk] : 0) + n;
    t.hours[hk] = (Object.hasOwn(t.hours, hk) ? t.hours[hk] : 0) + n;
    const a = Object.hasOwn(t.agents, name) ? t.agents[name] : (t.agents[name] = { total: 0, days: Object.create(null) });
    a.total += n;
    a.days[dk] = (Object.hasOwn(a.days, dk) ? a.days[dk] : 0) + n;
    const d = Object.hasOwn(this.data.days, dk) && Object.hasOwn(this.data.days[dk], name) ? this.data.days[dk][name] : null;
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
    for (const m of Object.values(this.data.ai?.models || {})) cut(m.days || Object.create(null), KEEP_TOKEN_DAYS);
  }

  schedule() {
    if (this._timer) return;
    this._timer = setTimeout(() => { this._timer = null; this.flush().catch((e) => this.log.warn?.(`stats: ${e.message}`)); }, 3000);
    this._timer.unref?.();
  }

  async flush() {
    clearTimeout(this._timer); this._timer = null;
    this.prune();
    await writeJsonAtomic(this.file, this.data, { mode: 0o600, space: 0 });
  }

  // À l'arrêt : écrit tout de suite ce qui attend (sans attendre la minuterie).
  flushSync() {
    if (!this._timer) return;
    clearTimeout(this._timer); this._timer = null;
    try {
      this.prune();
      fssync.mkdirSync(path.dirname(this.file), { recursive: true });
      // v0.20 : écrit à côté puis renomme (un arrêt brutal ne laisse pas un fichier à moitié), lisible du seul serveur
      const tmp = `${this.file}.${process.pid}.tmp`;
      fssync.writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 });
      fssync.renameSync(tmp, this.file);
    } catch (e) { this.log.warn?.(`stats: ${e.message}`); }
  }

  // Un appel à l'IA : kind chat | complete ; out = tokens produits ; genMs = temps d'écriture.
  // ttfbMs : temps avant le premier morceau de réponse du fournisseur.
  aiCall({ kind = 'chat', provider = '', model = '', out = 0, genMs = 0, ms = 0, ttfbMs = null, estimated = false } = {}) {
    model = clip(model, 120);
    provider = clip(provider, 40);
    if (!model) return;
    const key = `${provider}|${model}`;
    const m = Object.hasOwn(this.data.ai.models, key)
      ? this.data.ai.models[key]
      : (this.data.ai.models[key] = { provider, model, calls: 0, chat: 0, complete: 0, out: 0, genMs: 0, ms: 0, estimated: 0, days: Object.create(null), last: null });
    m.calls++;
    m[kind === 'complete' ? 'complete' : 'chat']++;
    m.out += Math.max(0, Math.round(out) || 0);
    m.genMs += Math.max(0, Math.round(genMs) || 0);
    m.ms += Math.max(0, Math.round(ms) || 0);
    if (estimated) m.estimated++;
    const day = dayKey(this.now());
    m.days ||= Object.create(null);
    const d = Object.hasOwn(m.days, day) ? m.days[day] : (m.days[day] = { calls: 0, out: 0, genMs: 0 });
    d.calls++; d.out += Math.max(0, Math.round(out) || 0); d.genMs += Math.max(0, Math.round(genMs) || 0);
    d.ms = (d.ms || 0) + Math.max(0, Math.round(ms) || 0);
    if (Number.isFinite(ttfbMs) && ttfbMs >= 0) { d.ttfb = (d.ttfb || 0) + Math.round(ttfbMs); d.ttfbN = (d.ttfbN || 0) + 1; }
    addLat((m.lat ||= emptyLat()), Math.max(0, Math.round(ms) || 0));
    this.data.recent ||= [];
    this.data.recent.push({ at: this.now().toISOString(), who: provider || 'IA', via: 'ia', action: `${kind === 'complete' ? 'complétion' : 'chat'} · ${model}`, ms: Math.max(0, Math.round(ms) || 0), ttfb: Number.isFinite(ttfbMs) ? Math.round(ttfbMs) : null, status: 200, error: false });
    if (this.data.recent.length > MAX_RECENT) this.data.recent.splice(0, this.data.recent.length - MAX_RECENT);
    m.last = this.now().toISOString();
    this.schedule();
  }

  // Note d'une réponse : rating up | down | null (retire la note), avec un commentaire pour 👎.
  // id : la réponse notée (une seule note par réponse : la nouvelle remplace l'ancienne).
  aiRate({ id, rating, comment = '', provider = '', model = '', who = '' } = {}) {
    id = clip(id, 120);
    if (!id) return null;
    const r = this.data.ai.ratings;
    if (rating !== 'up' && rating !== 'down') { delete r[id]; this.schedule(); return null; }
    const entry = { rating, provider: clip(provider, 40), model: clip(model, 120), who: clip(who, 80), at: this.now().toISOString() };
    const c = rating === 'down' ? clip(comment, MAX_COMMENT) : '';
    if (c) entry.comment = c;
    delete r[id];
    r[id] = entry;
    const keys = Object.keys(r);
    if (keys.length > MAX_RATINGS) {
      keys.sort((a, b) => String(r[a].at).localeCompare(String(r[b].at)));
      for (const k of keys.slice(0, keys.length - MAX_RATINGS)) delete r[k];
    }
    this.schedule();
    return entry;
  }

  // Avis sur l'appli (Réglages › À propos) : une note de 0 à 10 par compte, la nouvelle remplace l'ancienne.
  feedback({ who = '', score, comment = '' } = {}) {
    const n = Number(score);
    if (!Number.isInteger(n) || n < 0 || n > 10) return null;
    const key = clip(who, 80) || 'web';
    const entry = { score: n, at: this.now().toISOString() };
    const c = clip(comment, MAX_COMMENT);
    if (c) entry.comment = c;
    this.data.ai.nps ||= Object.create(null);
    this.data.ai.nps[key] = entry;
    this.schedule();
    return entry;
  }

  // Score NPS (% de fans − % de pas convaincus), moyenne et derniers mots.
  npsSummary() {
    const all = Object.entries(this.data.ai.nps || {}).map(([who, v]) => ({ who, ...v }));
    const n = all.length;
    const fans = all.filter((v) => v.score >= 9).length;
    const low = all.filter((v) => v.score <= 6).length;
    return {
      n, nps: n ? Math.round(((fans - low) / n) * 100) : null, avg: n ? Math.round((all.reduce((a, v) => a + v.score, 0) / n) * 10) / 10 : null,
      fans, mid: n - fans - low, low,
      recent: all.sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 20),
    };
  }

  // Pour la carte « IA » des stats : vitesse (tok/s) par fournisseur et modèle, notes et derniers commentaires.
  aiSummary({ days = 30 } = {}) {
    days = Math.min(KEEP_TOKEN_DAYS, Math.max(1, Number(days) || 30));
    const end = this.now();
    const since = dayKey(new Date(end.getFullYear(), end.getMonth(), end.getDate() - (days - 1)));
    const rated = Object.create(null);
    for (const v of Object.values(this.data.ai.ratings)) {
      const k = `${v.provider}|${v.model}`;
      const x = Object.hasOwn(rated, k) ? rated[k] : (rated[k] = { up: 0, down: 0 });
      if (v.rating === 'up' || v.rating === 'down') x[v.rating]++;
    }
    const models = Object.entries(this.data.ai.models).map(([k, m]) => {
      let calls = 0; let out = 0; let genMs = 0; let ms = 0; let ttfb = 0; let ttfbN = 0;
      for (const [day, d] of Object.entries(m.days || {})) if (day >= since) { calls += d.calls; out += d.out; genMs += d.genMs; ms += d.ms || 0; ttfb += d.ttfb || 0; ttfbN += d.ttfbN || 0; }
      return {
        provider: m.provider, model: m.model, calls, out,
        avgMs: calls ? Math.round(ms / calls) : 0, ttfbMs: ttfbN ? Math.round(ttfb / ttfbN) : 0, maxMs: Math.round(m.lat?.max || 0),
        tps: genMs ? Math.round((out / genMs) * 10000) / 10 : 0,
        total: { calls: m.calls, out: m.out, tps: m.genMs ? Math.round((m.out / m.genMs) * 10000) / 10 : 0, chat: m.chat, complete: m.complete },
        estimated: m.calls ? m.estimated / m.calls > 0.5 : false,
        up: Object.hasOwn(rated, k) ? rated[k].up : 0, down: Object.hasOwn(rated, k) ? rated[k].down : 0,
        last: m.last,
      };
    });
    // un modèle noté mais plus appelé (stats remises à zéro entre-temps) apparaît quand même
    for (const [k, x] of Object.entries(rated)) {
      if (Object.hasOwn(this.data.ai.models, k)) continue;
      const [provider, ...rest] = k.split('|');
      models.push({ provider, model: rest.join('|'), calls: 0, out: 0, tps: 0, avgMs: 0, ttfbMs: 0, maxMs: 0, total: { calls: 0, out: 0, tps: 0, chat: 0, complete: 0 }, estimated: false, up: x.up, down: x.down, last: null });
    }
    models.sort((a, b) => (b.calls - a.calls) || (b.total.calls - a.total.calls) || a.model.localeCompare(b.model));
    const providers = Object.create(null);
    for (const m of models) {
      const p = Object.hasOwn(providers, m.provider)
        ? providers[m.provider]
        : (providers[m.provider] = { provider: m.provider, calls: 0, out: 0, genMs: 0, up: 0, down: 0 });
      p.calls += m.calls; p.out += m.out; p.up += m.up; p.down += m.down;
      p.genMs += m.tps ? m.out / m.tps * 1000 : 0;
    }
    const byProvider = Object.values(providers).map((p) => ({ provider: p.provider, calls: p.calls, out: p.out, up: p.up, down: p.down, tps: p.genMs ? Math.round((p.out / p.genMs) * 10000) / 10 : 0 }))
      .sort((a, b) => b.calls - a.calls);
    const all = Object.values(this.data.ai.ratings);
    const comments = all.filter((v) => v.comment).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 20)
      .map(({ comment, provider, model, who, at }) => ({ comment, provider, model, who, at }));
    return { days, models, providers: byProvider, ratings: { up: all.filter((v) => v.rating === 'up').length, down: all.filter((v) => v.rating === 'down').length }, comments, nps: this.npsSummary() };
  }

  async reset() {
    this.data = { days: Object.create(null), agents: Object.create(null), tok: emptyTok(), ai: emptyAi(), recent: [] };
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
      const d = Object.hasOwn(this.data.days, day) ? this.data.days[day] : {};
      let total = 0;
      for (const [name, v] of Object.entries(d)) {
        total += v.total;
        const a = agents.get(name) || { name, total: 0, api: 0, mcp: 0, errors: 0, tokens: 0, actions: Object.create(null), days: Object.assign(Object.create(null), Object.fromEntries(list.map((k) => [k, 0]))) };
        a.total += v.total; a.api += v.api; a.mcp += v.mcp; a.errors += v.errors; a.tokens += v.tokens || 0;
        a.days[day] = v.total;
        for (const [k, n] of Object.entries(v.actions || {})) a.actions[k] = (Object.hasOwn(a.actions, k) ? a.actions[k] : 0) + n;
        agents.set(name, a);
      }
      return { day, total };
    });
    const out = [...agents.values()].map((a) => {
      const ag = Object.hasOwn(this.data.agents, a.name) ? this.data.agents[a.name] : null;
      return {
        name: a.name, web: a.name === WEB, kind: ag?.kind || 'token', last: ag?.last || null,
        total: a.total, api: a.api, mcp: a.mcp, errors: a.errors, tokens: a.tokens,
        perDay: list.map((k) => a.days[k]),
        top: Object.entries(a.actions).sort((x, y) => y[1] - x[1]).slice(0, 6),
        actions: a.actions,
      };
    }).sort((x, y) => (x.web - y.web) || (y.total - x.total));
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
  for (let i = 370; i >= 0; i--) { const k = dayKey(new Date(end.getFullYear(), end.getMonth(), end.getDate() - i)); days.push({ day: k, n: Object.hasOwn(t.days, k) ? t.days[k] : 0 }); }
  const hours = [];
  for (let i = 7 * 24 - 1; i >= 0; i--) { const k = hourKey(new Date(end.getTime() - i * 3600e3)); hours.push({ hour: k, n: Object.hasOwn(t.hours, k) ? t.hours[k] : 0 }); }
  const since = days[days.length - 365].day;
  const agents = Object.entries(t.agents).map(([name, a]) => ({ name, web: name === WEB, total: a.total, year: Object.entries(a.days).filter(([k]) => k >= since).reduce((s, [, n]) => s + n, 0) }))
    .sort((x, y) => y.year - x.year || y.total - x.total);
  return { total: t.total, input: t.input, output: t.output, days, hours, agents };
};

// Temps de réponse (v0.14), en millisecondes : pour tout, par agent, par action, et les dernières requêtes
// (API, MCP et appels à l'IA). avg = moyenne, p95 = 95 requêtes sur 100 vont plus vite, max = la plus lente.
StatsStore.prototype.latencySummary = function latencySummary({ days = 7, recent = 60 } = {}) {
  days = Math.min(KEEP_DAYS, Math.max(1, Number(days) || 7));
  const end = this.now();
  const since = dayKey(new Date(end.getFullYear(), end.getMonth(), end.getDate() - (days - 1)));
  const all = emptyLat();
  const api = emptyLat();
  const mcp = emptyLat();
  const agents = new Map();
  const actions = new Map();
  for (const [day, byAgent] of Object.entries(this.data.days)) {
    if (day < since) continue;
    for (const [name, v] of Object.entries(byAgent)) {
      if (!v.lat) continue;
      const a = agents.get(name) || { name, lat: emptyLat(), at: new Map() };
      mergeLat(a.lat, v.lat); mergeLat(all, v.lat);
      for (const [act, l] of Object.entries(v.at || {})) {
        mergeLat(a.at.get(act) || a.at.set(act, emptyLat()).get(act), l);
        mergeLat(actions.get(act) || actions.set(act, emptyLat()).get(act), l);
        mergeLat(/^(GET|POST|PUT|PATCH|DELETE|HEAD) /.test(act) ? api : mcp, l);
      }
      agents.set(name, a);
    }
  }
  const out = [...agents.values()].map((a) => ({
    name: a.name, web: a.name === WEB, ...latOut(a.lat),
    actions: [...a.at.entries()].map(([action, l]) => ({ action, ...latOut(l) })).sort((x, y) => y.avg - x.avg).slice(0, 12),
  })).sort((x, y) => (x.web - y.web) || (y.n - x.n));
  const acts = [...actions.entries()].map(([action, l]) => ({ action, ...latOut(l) })).sort((x, y) => y.avg - x.avg);
  const ai = this.aiSummary({ days }).models.filter((m) => m.calls).map((m) => ({ provider: m.provider, model: m.model, calls: m.calls, avgMs: m.avgMs, ttfbMs: m.ttfbMs, maxMs: m.maxMs }));
  const last = (this.data.recent || []).slice(-Math.min(MAX_RECENT, Math.max(1, Number(recent) || 60))).reverse();
  return { days, all: latOut(all), api: latOut(api), mcp: latOut(mcp), agents: out, actions: acts.slice(0, 40), ai, recent: last };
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
