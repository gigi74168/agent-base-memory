// llama.cpp (llama-server, dépôt ggml-org/llama.cpp) : ce que le serveur dit de lui-même.
// L'API de discussion est compatible OpenAI (/v1/…) ; à côté, il donne ses vraies valeurs :
//   /health (chargement ou prêt), /props (contexte par slot, capacités, modèle), /v1/models (taille,
//   paramètres, contexte d'entraînement, liste en mode routeur), /slots (occupation), /metrics (moyennes),
//   « timings » et « prompt_progress » dans les réponses en flux, /infill (code avant et après le curseur).
// Rien n'est deviné : une valeur que le serveur ne donne pas reste à null. On ne recopie que les champs
// utiles : /slots contient les messages des autres clients, /props un code de connexion et le chemin du modèle.
// Doc : https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md
import { HttpError } from './errors.js';

const PROBE_MS = 5000;
const TTL_MS = 30_000;
const TTL_BAD_MS = 5000;
const FULL_MARGIN = 2; // llama-server s'arrête quand il ne reste plus qu'une place dans le contexte

const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
const int = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : null);
const text = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const flag = (v) => (typeof v === 'boolean' ? v : null);
const base = (p) => text(p, 1000).split(/[\\/]/).pop();

// L'adresse se donne avec ou sans /v1 : /props, /slots, /infill… sont à la racine.
export const llamaRoot = (url) => String(url || '').trim().replace(/\/+$/, '').replace(/\/v1$/i, '').replace(/\/+$/, '');

// ---------- réponses ----------

// « timings » : { cache_n, prompt_n, prompt_ms, prompt_per_second, predicted_n, predicted_ms, predicted_per_second }
// contexte occupé = prompt_n + cache_n + predicted_n (doc, « Timings and context usage »)
export function readTimings(t) {
  if (!t || typeof t !== 'object' || int(t.predicted_n) === null) return null;
  const prompt = (int(t.prompt_n) || 0) + (int(t.cache_n) || 0);
  return {
    out: int(t.predicted_n),
    in: prompt,
    genNs: Math.max(0, Number(t.predicted_ms) || 0) * 1e6,
    tps: num(t.predicted_per_second),
    cached: int(t.cache_n) || 0,
    promptTps: int(t.prompt_n) ? num(t.prompt_per_second) : null,
    ctxUsed: prompt + int(t.predicted_n),
  };
}

// « prompt_progress » : { total, cache, processed, time_ms } ; processed compte aussi le cache.
export function readProgress(p) {
  if (!p || typeof p !== 'object' || !num(p.total)) return null;
  const total = int(p.total);
  return { total, done: Math.min(total, int(p.processed) || 0), cached: int(p.cache) || 0, ms: int(p.time_ms) || 0 };
}

// Contexte dépassé : { type: 'exceed_context_size_error', n_prompt_tokens, n_ctx } chez llama.cpp,
// { code: 'context_length_exceeded' } chez les API compatibles OpenAI. Rend null pour une autre erreur.
export function contextError(raw) {
  let e = raw;
  if (typeof raw === 'string') { try { e = JSON.parse(raw); } catch { return null; } }
  if (e?.error && typeof e.error === 'object') e = e.error;
  if (!e || typeof e !== 'object') return null;
  const known = e.type === 'exceed_context_size_error' || e.code === 'context_length_exceeded' || /^Context size has been exceeded|maximum context length/i.test(e.message || '');
  if (!known) return null;
  const need = int(e.n_prompt_tokens); const max = int(e.n_ctx);
  const err = new HttpError(502, 'ai_context', 'La discussion est trop longue pour le contexte du modèle : compacte-la, retire des fichiers ou commence une nouvelle discussion.',
    { expose: true, detail: need && max ? `${need} / ${max} tokens` : text(e.message, 300) });
  return Object.assign(err, { need, max }); // pour raccourcir et réessayer (context-fit.js)
}

// Modèle sans images (pas de --mmproj) : « image input is not supported ».
export const noImages = (raw) => /image input is not supported/i.test(typeof raw === 'string' ? raw : JSON.stringify(raw || ''));
const imageError = (status, raw) => (noImages(raw) ? new HttpError(502, 'ai_no_images', 'Ce modèle ne sait pas lire les images : choisis-en un autre, ou lance llama-server avec son fichier --mmproj.', { expose: true, upstreamStatus: status, detail: 'image input is not supported' }) : null);

// Les erreurs de llama-server qui ont leur propre message (null sinon).
export const knownError = (status, raw, json) => contextError(json) || loadingError(status, raw) || imageError(status, raw);

// 503 « Loading model » : le modèle se charge encore.
export function loadingError(status, raw) {
  if (status !== 503 || !/loading model/i.test(String(raw || ''))) return null;
  return new HttpError(503, 'ai_loading', 'llama.cpp charge encore le modèle : réessaie dans un instant.', { expose: true });
}

// Ce que l'interface reçoit en plus dans « usage » : seulement des nombres donnés par le fournisseur.
export function serverUsage(u) {
  if (!u) return {};
  const out = {};
  if (u.in > 0) out.prompt = u.in;
  for (const k of ['cached', 'promptTps', 'ctxUsed', 'ctxMax', 'ctxTemp', 'trimmed']) if (u[k] > 0) out[k] = u[k];
  if (u.ctxFull) out.ctxFull = true;
  return out;
}

// ---------- état du serveur ----------

function pickArch(m) {
  const list = m?.architecture?.input_modalities;
  return Array.isArray(list) ? list.map(String) : null;
}

function pickModel(m) {
  const meta = m?.meta && typeof m.meta === 'object' ? m.meta : {};
  const st = m?.status && typeof m.status === 'object' ? m.status : null;
  const arch = pickArch(m);
  let progress = null;
  if (st?.progress && typeof st.progress === 'object') {
    // un téléchargement peut avoir plusieurs fichiers : { url: { done, total } }
    const parts = Object.values(st.progress).filter((x) => x && typeof x === 'object' && num(x.total));
    const total = parts.reduce((a, x) => a + x.total, 0);
    if (total) progress = Math.round((parts.reduce((a, x) => a + (Number(x.done) || 0), 0) / total) * 100);
  }
  return {
    id: text(m?.id, 300),
    status: st ? text(st.value, 40) || null : null, // absent hors mode routeur
    failed: st?.failed === true,
    progress,
    // chargé : meta.n_ctx est le contexte du slot ; sinon context_length n'est qu'une annonce
    ctx: num(meta.n_ctx) || num(m?.context_length),
    ctxTrain: num(meta.n_ctx_train),
    params: num(meta.n_params),
    size: num(meta.size),
    quant: text(meta.ftype, 60),
    vision: arch ? arch.includes('image') : null,
  };
}

// Le modèle sait-il réfléchir ? Le serveur ne le dit pas d'un mot : on lit les capacités du gabarit de
// discussion et la présence de l'option « enable_thinking ».
function canThink(props) {
  const caps = props?.chat_template_caps;
  if (caps?.supports_preserve_reasoning === true || caps?.supports_reasoning_effort === true || caps?.reasoning_effort_levels?.length) return true;
  if (typeof props?.chat_template !== 'string' || !props.chat_template) return null;
  return /enable_thinking|reasoning_effort|thinking_budget|reasoning_content|<think>|<\|channel>thought|<\|think\|>|<seed:think/.test(props.chat_template);
}

// Exposition Prometheus → { nom: valeur } pour les compteurs llamacpp:*
export function readMetrics(raw) {
  const out = {};
  for (const l of String(raw || '').split('\n')) {
    const m = l.match(/^llamacpp:([a-z_]+)\s+([0-9.eE+-]+)\s*$/);
    if (m) out[m[1]] = Number(m[2]);
  }
  if (!Object.keys(out).length) return null;
  // les jauges « *_seconds » repartent à zéro à chaque lecture : la moyenne se calcule sur les totaux
  const avg = (n, s) => (out[s] > 0 ? Math.round((out[n] / out[s]) * 10) / 10 : null);
  return {
    promptTps: avg('prompt_tokens_total', 'prompt_seconds_total'),
    genTps: avg('tokens_predicted_total', 'tokens_predicted_seconds_total'),
    promptTokens: int(out.prompt_tokens_total),
    genTokens: int(out.tokens_predicted_total),
    processing: int(out.requests_processing),
    deferred: int(out.requests_deferred),
    maxCtx: int(out.n_tokens_max),
  };
}

export class LlamaServer {
  constructor(fetchImpl = globalThis.fetch) {
    this.fetch = fetchImpl;
    this.cache = new Map();
    this.noInfill = new Set();
    this.gen = 0;
  }

  forget() { this.cache.clear(); this.noInfill.clear(); this.gen++; }

  // Lecture courte : { status, json, raw } ; status 0 = injoignable, -1 = trop lent.
  async get(url, key, { body, ms = PROBE_MS, signal } = {}) {
    try {
      const t = AbortSignal.timeout(ms);
      const res = await this.fetch(url, {
        method: body ? 'POST' : 'GET',
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(key ? { Authorization: `Bearer ${key}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: signal ? AbortSignal.any([t, signal]) : t,
      });
      const raw = await res.text();
      let json = null;
      try { json = JSON.parse(raw); } catch { /* texte */ }
      return { status: res.status, json, raw };
    } catch (e) {
      if (signal?.aborted) throw new HttpError(499, 'aborted', 'Requête annulée.', { expose: true });
      return { status: e?.name === 'TimeoutError' ? -1 : 0, json: null, raw: '' };
    }
  }

  // Photo du serveur. light : sans /metrics (rafraîchissement en direct).
  // state : ready | loading | sleeping | unloaded | auth | unreachable | timeout | not_llama
  // endpoints : { props, slots, metrics } = ok | off | auth | error | skipped (pas demandé)
  async probe({ url, key = '', model = '' }, { light = false, slots = true } = {}) {
    const root = llamaRoot(url);
    const info = {
      state: 'ready', at: Date.now(), router: false, build: '', model: null, slots: null, metrics: null, models: [],
      ctx: null, ctxTrain: null, vision: null, tools: null, think: null, infill: null, maxLoaded: null, autoload: null,
      endpoints: { props: 'skipped', slots: 'skipped', metrics: 'skipped' },
    };
    const ep = (r) => (r.status === 200 && r.json ? 'ok' : r.status === 401 || r.status === 403 ? 'auth' : r.status === 404 || r.status === 501 ? 'off' : 'error');
    const [health, props, list] = await Promise.all([
      this.get(`${root}/health`, key),
      this.get(`${root}/props`, key),
      this.get(`${root}/v1/models`, key),
    ]);
    if ([health, props, list].every((r) => r.status <= 0)) { info.state = health.status === -1 ? 'timeout' : 'unreachable'; return info; }
    if ([health, props, list].some((r) => r.status === 503)) { info.state = 'loading'; return info; }
    if ([props, list].some((r) => r.status === 401 || r.status === 403)) { info.state = 'auth'; info.endpoints.props = ep(props); return info; }
    const rows = Array.isArray(list.json?.data) ? list.json.data.filter((m) => m && typeof m.id === 'string') : [];
    if (props.status !== 200 && !rows.length) { info.state = 'not_llama'; return info; }
    info.endpoints.props = ep(props);
    let p = props.json || {};
    info.build = text(p.build_info, 80);
    // sans /props, la liste des modèles d'un routeur se reconnaît à ses états
    info.router = p.role === 'router' || rows.some((m) => m.status && typeof m.status === 'object');
    info.models = rows.map(pickModel).filter((m) => m.status !== 'incomplete').slice(0, 200);
    let q = '';
    if (info.router) {
      info.maxLoaded = int(p.max_instances);
      info.autoload = flag(p.models_autoload);
      const row = rows.find((m) => m.id === model || (Array.isArray(m.aliases) && m.aliases.includes(model)));
      info.model = row ? pickModel(row) : null;
      p = {};
      if (!info.model) return info;
      info.ctx = info.model.ctx;
      info.ctxTrain = info.model.ctxTrain;
      info.vision = info.model.vision;
      const st = info.model.status;
      info.state = st === 'loaded' ? 'ready' : st === 'sleeping' ? 'sleeping' : st === 'loading' || st === 'downloading' ? 'loading' : 'unloaded';
      if (st !== 'loaded' && st !== 'sleeping') return info;
      // autoload=false : regarder l'état ne doit jamais charger un modèle
      q = `?model=${encodeURIComponent(info.model.id)}&autoload=false`;
      const own = await this.get(`${root}/props${q}`, key);
      info.endpoints.props = ep(own);
      p = own.json && own.status === 200 ? own.json : {};
    } else if (rows[0]) info.model = pickModel(rows[0]);
    const settings = p.default_generation_settings;
    const m = info.model || { id: '', status: null, failed: false, progress: null, ctx: null, ctxTrain: null, params: null, size: null, quant: '', vision: null };
    m.file = base(p.model_path) || '';
    m.id = m.id || text(p.model_alias, 300) || m.file;
    m.quant = m.quant || text(p.model_ftype, 60);
    info.model = m;
    info.ctx = num(settings?.n_ctx) || m.ctx;
    info.ctxTrain = m.ctxTrain;
    info.vision = flag(p.modalities?.vision) ?? m.vision;
    info.tools = flag(p.chat_template_caps?.supports_tools) ?? flag(p.chat_template_caps?.supports_tool_calls);
    info.think = canThink(p);
    info.infill = this.noInfill.has(`${root}|${model}`) ? false : null;
    if (p.is_sleeping === true) info.state = 'sleeping';
    const total = int(p.total_slots);
    if (total) info.slots = { total, busy: null, list: [] };
    // endormi (--sleep-idle-seconds) : lire /slots le réveillerait, on s'abstient
    const wantSlots = slots && info.state === 'ready' && p.endpoint_slots !== false;
    const wantMetrics = !light && p.endpoint_metrics !== false;
    const [sl, me] = await Promise.all([
      wantSlots ? this.get(`${root}/slots${q}`, key) : null,
      wantMetrics ? this.get(`${root}/metrics${q}`, key) : null,
    ]);
    if (p.endpoint_slots === false) info.endpoints.slots = 'off';
    if (sl) {
      info.endpoints.slots = ep(sl);
      if (Array.isArray(sl.json)) {
        const rowsS = sl.json.slice(0, 64).map((s) => {
          const next = Array.isArray(s?.next_token) ? s.next_token[0] : s?.next_token;
          const busy = s?.is_processing === true;
          // le slot garde le dernier prompt en cache ; n_decoded ne compte que la réponse en cours
          return { id: int(s?.id) ?? 0, busy, ctx: num(s?.n_ctx), used: int(s?.n_prompt_tokens), decoded: busy ? int(next?.n_decoded) : null };
        });
        info.slots = { total: total || rowsS.length, busy: rowsS.filter((s) => s.busy).length, list: rowsS };
        info.ctx = info.ctx || num(rowsS[0]?.ctx);
      }
    }
    if (p.endpoint_metrics === false) info.endpoints.metrics = 'off';
    if (me) {
      info.metrics = me.status === 200 ? readMetrics(me.raw) : null;
      info.endpoints.metrics = info.metrics ? 'ok' : ep(me);
      if (info.metrics && info.slots && info.slots.busy === null) info.slots.busy = info.metrics.processing;
    }
    return info;
  }

  // Ce dont la discussion a besoin (contexte, capacités), gardé un moment. Sans /slots ni /metrics.
  async known({ url, key = '', model = '' }) {
    const id = `${llamaRoot(url)}|${model}`;
    const hit = this.cache.get(id);
    if (hit && (hit.pending || Date.now() - hit.at < hit.ttl)) return hit.p;
    const entry = { at: Date.now(), ttl: TTL_BAD_MS, pending: true, p: null };
    entry.p = this.probe({ url, key, model }, { light: true, slots: false }).then((info) => {
      entry.pending = false; entry.at = Date.now();
      entry.ttl = info.state === 'ready' && info.ctx ? TTL_MS : TTL_BAD_MS;
      return info;
    }, () => { this.cache.delete(id); return null; });
    this.cache.set(id, entry);
    if (this.cache.size > 50) this.cache.delete(this.cache.keys().next().value);
    return entry.p;
  }

  // Un modèle de routeur vient peut-être d'être chargé : ses vraies valeurs sont à relire.
  refresh({ url, model = '' }) { this.cache.delete(`${llamaRoot(url)}|${model}`); }

  // Nombre exact de tokens d'une discussion : /v1/chat/completions/input_tokens, sinon (serveur plus
  // ancien) /apply-template puis /tokenize. null si le serveur ne sait pas compter.
  async countTokens({ url, key = '' }, body, { signal } = {}) {
    const root = llamaRoot(url);
    const { model, messages, tools, chat_template_kwargs: kwargs } = body;
    const ask = { model, messages, ...(tools ? { tools } : {}), ...(kwargs ? { chat_template_kwargs: kwargs } : {}) };
    const r = await this.get(`${root}/v1/chat/completions/input_tokens`, key, { body: ask, signal });
    if (r.status === 200) return int(r.json?.input_tokens);
    if (r.status !== 404 || messages.some((m) => Array.isArray(m.content))) return null;
    const t = await this.get(`${root}/apply-template`, key, { body: ask, signal });
    if (typeof t.json?.prompt !== 'string') return null;
    const k = await this.get(`${root}/tokenize`, key, { body: { model, content: t.json.prompt, add_special: true, parse_special: true }, signal });
    return Array.isArray(k.json?.tokens) ? k.json.tokens.length : null;
  }

  // La réponse tient dans ce qui reste du contexte réel. Compte les tokens seulement si c'est serré
  // (un token fait au moins un octet ; 1 024 de marge pour ce que le gabarit ajoute).
  async fitTokens(conf, body, max, { signal } = {}) {
    const info = await this.known(conf);
    const ctx = info?.ctx || null;
    // modèle pas encore chargé : son contexte n'est qu'annoncé, on le relira après la réponse
    if (!ctx || (info.state !== 'ready' && info.state !== 'sleeping')) return { ctx: null, max };
    if (info.state === 'sleeping') return { ctx, max: Math.min(max, ctx) };
    const bytes = Buffer.byteLength(JSON.stringify([body.messages, body.tools || '']));
    if (!body.messages.some((m) => Array.isArray(m.content)) && bytes + max + 1024 < ctx) return { ctx, max };
    const used = await this.countTokens(conf, body, { signal });
    // prompt déjà trop long : le serveur le dira lui-même, avec ses chiffres
    if (used === null || used >= ctx) return { ctx, max: Math.min(max, ctx) };
    return { ctx, max: Math.max(1, Math.min(max, ctx - used - 1)) };
  }

  // Mode routeur : charge un modèle en mémoire, ou l'en retire. Le serveur répond tout de suite, la carte suit l'état.
  async setModel({ url, key = '' }, model, load) {
    const r = await this.get(`${llamaRoot(url)}/models/${load ? 'load' : 'unload'}`, key, { body: { model }, ms: 15_000 });
    this.cache.clear();
    const said = text(r.json?.error?.message, 300);
    // déjà dans l'état voulu (quelqu'un d'autre l'a fait entre-temps)
    if ((r.status === 200 && r.json?.success !== false) || (r.status === 400 && /already running|not running/i.test(said))) return true;
    throw new HttpError(502, 'ai_error', load ? 'Le serveur n\'a pas chargé ce modèle.' : 'Le serveur n\'a pas déchargé ce modèle.', { expose: true, detail: said || `HTTP ${r.status}` });
  }

  // Code avant et après le curseur. Rend null si le modèle ne sait pas faire (on passe alors par le chat).
  // call(url, body) : appel avec les messages d'erreur habituels.
  async infill({ url, model }, { prefix, suffix, maxTokens }, call) {
    const root = llamaRoot(url);
    const id = `${root}|${model}`;
    if (this.noInfill.has(id)) return null;
    const gen = this.gen;
    try {
      const out = await call(`${root}/infill`, {
        model, input_prefix: prefix, input_suffix: suffix, input_extra: [], n_predict: maxTokens, cache_prompt: true, stream: false,
        // réglages de l'extension llama.vscode : le tri « infill » s'arrête quand la suite devient incertaine,
        // et une réponse lente s'arrête à la fin d'une ligne (le texte grisé n'attend pas)
        top_k: 40, top_p: 0.99, samplers: ['top_k', 'top_p', 'infill'], t_max_predict_ms: 3000,
      });
      if (typeof out.content !== 'string') return null;
      return { raw: out.content, use: readTimings(out.timings) || { out: int(out.tokens_predicted) || 0, in: int(out.tokens_evaluated) || 0 } };
    } catch (e) {
      // 501 « Infill is not supported by this model » ; 404 : serveur sans /infill (proxy, version ancienne)
      if (e.upstreamStatus === 501 || (e.upstreamStatus === 404 && !/model/i.test(e.detail || ''))) {
        if (gen === this.gen) this.noInfill.add(id);
        return null;
      }
      throw e;
    }
  }
}

export const contextFull = (used, max) => Boolean(used && max && used >= max - FULL_MARGIN);

// ---------- Ollama : le vrai contexte, quand il le donne ----------
// /api/ps : context_length du modèle chargé ; sinon « num_ctx » du Modelfile (/api/show → parameters).
// « <architecture>.context_length » (model_info) est le contexte d'entraînement, pas celui utilisé.
export async function ollamaContext(server, { url, key = '', model }) {
  const root = String(url || '').replace(/\/+$/, '');
  const same = (n) => n === model || n === `${model}:latest`;
  const ps = await server.get(`${root}/api/ps`, key);
  const run = (Array.isArray(ps.json?.models) ? ps.json.models : []).find((m) => same(m?.name) || same(m?.model));
  if (num(run?.context_length)) return { ctx: run.context_length, ctxTrain: null, state: 'ready' };
  const show = await server.get(`${root}/api/show`, key, { body: { model } });
  const set = String(show.json?.parameters || '').match(/^\s*num_ctx\s+(\d+)/m);
  const mi = show.json?.model_info && typeof show.json.model_info === 'object' ? show.json.model_info : {};
  const train = Object.entries(mi).find(([k]) => /^[^.]+\.context_length$/.test(k))?.[1];
  return { ctx: set ? Number(set[1]) : num(show.json?.serving_context_length), ctxTrain: num(train), state: run ? 'ready' : 'unloaded' };
}
