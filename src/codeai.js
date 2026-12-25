// Prédiction de code par IA : le texte grisé proposé dans l'éditeur de code (Tab pour l'accepter).
// Le navigateur envoie le code autour du curseur à /api/v1/code-ai/complete ; le serveur appelle le
// fournisseur choisi (Ollama, llama.cpp, OpenAI, ElephantPool, OpenRouter, OpenCode ou une autre API compatible OpenAI).
// Réglages dans .agent-base-memory/code-ai.json (mode 600). La clé n'est jamais renvoyée au navigateur.
// Si CODE_AI_PROVIDER est posé dans l'environnement, c'est lui qui décide et l'appli ne modifie rien.
import fs from 'node:fs/promises';
import path from 'node:path';
import { APP_DIR } from './store.js';
import { writeJsonAtomic } from './json-file.js';
import { badRequest, conflict, HttpError } from './errors.js';
import { estimateTokens } from './stats.js';
import { LlamaServer, llamaRoot, readTimings, readProgress, contextError, knownError, noImages, contextFull, ollamaContext } from './llamacpp.js';
import { stableStart } from './context-fit.js';
import { assertServiceUrl } from './web-guard.js';
import { SecretBox, SECRET_FIELDS, isSealed } from './secrets.js';

export const PROVIDERS = {
  ollama: { name: 'Ollama', url: 'http://ollama:11434', key: false, kind: 'ollama' },
  // v0.18.5 : llama-server (ggml-org/llama.cpp) ; compatible OpenAI, et ses vraies valeurs à côté (src/llamacpp.js)
  llamacpp: { name: 'llama.cpp', url: 'http://llamacpp:8080', key: false, kind: 'openai', llama: true },
  openai: { name: 'OpenAI', url: 'https://api.openai.com/v1', key: true, kind: 'openai' },
  elephantpool: { name: 'ElephantPool', url: 'https://app.elephantpool.ai/api/gateway/v1', key: true, kind: 'openai' },
  openrouter: { name: 'OpenRouter', url: 'https://openrouter.ai/api/v1', key: true, kind: 'openai', headers: { 'HTTP-Referer': 'https://github.com/gigi74168/agent-base-memory', 'X-Title': 'Agent Base Memory' } },
  opencode: { name: 'OpenCode', url: 'https://opencode.ai/inference/openai/v1', key: true, kind: 'openai', modelsUrl: 'https://opencode.ai/inference/v1/models' },
  // v0.20 : Claude et Gemini par leur point d'accès compatible OpenAI officiel, et les serveurs locaux courants
  anthropic: { name: 'Anthropic (Claude)', url: 'https://api.anthropic.com/v1', key: true, kind: 'openai', keyHeader: 'x-api-key', headers: { 'anthropic-version': '2023-06-01' }, noTemp: true },
  gemini: { name: 'Google Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai', key: true, kind: 'openai' },
  lmstudio: { name: 'LM Studio', url: 'http://lmstudio:1234/v1', key: false, kind: 'openai' },
  vllm: { name: 'vLLM / SGLang', url: 'http://vllm:8000/v1', key: false, kind: 'openai' },
  litellm: { name: 'LiteLLM', url: 'http://litellm:4000/v1', key: false, kind: 'openai' },
  custom: { name: 'Autre (compatible OpenAI)', url: '', key: false, kind: 'openai' },
};

// v0.20 : nouvel essai automatique quand le fournisseur est surchargé (429, 502, 503, 504, 529) ou injoignable,
// en suivant son en-tête Retry-After (20 s au plus), 2 fois au plus. Seulement avant que la réponse commence.
const RETRY_STATUS = new Set([429, 502, 503, 504, 529]);
export function retryDelay(res, attempt) {
  const ra = res?.headers?.get?.('retry-after');
  let ms = ra ? (/^\d+(\.\d+)?$/.test(ra) ? Number(ra) * 1000 : Date.parse(ra) - Date.now()) : NaN;
  if (!Number.isFinite(ms) || ms < 0) ms = 800 * 2 ** attempt + Math.floor(Math.random() * 300);
  return Math.min(ms, Number(process.env.ABM_AI_RETRY_MAX_MS) || 20_000);
}

// longueur de la fin de t qui peut être le début d'une des balises (pour ne pas couper « <thi » + « nk> »)
function partial(t, tags) {
  let best = 0;
  for (const tag of tags) for (let k = Math.min(tag.length - 1, t.length); k > best; k--) if (t.endsWith(tag.slice(0, k))) { best = k; break; }
  return best;
}

// Comment demander la réflexion selon le fournisseur (compatible OpenAI). On envoie les formes courantes :
// reasoning_effort (Ollama en mode OpenAI, la plupart des passerelles), think (passerelles devant Ollama),
// chat_template_kwargs.enable_thinking (vLLM, SGLang). Un fournisseur qui les refuse (400/422) est relancé sans.
const THINK_PARAMS = {
  openrouter: { reasoning: { effort: 'medium' } },
  elephantpool: { reasoning_effort: 'medium', think: true, chat_template_kwargs: { enable_thinking: true } },
  opencode: { reasoning_effort: 'medium' },
  gemini: { reasoning_effort: 'medium' },
  vllm: { chat_template_kwargs: { enable_thinking: true } },
  litellm: { reasoning_effort: 'medium' },
  llamacpp: { chat_template_kwargs: { enable_thinking: true } },
  custom: { reasoning_effort: 'medium', think: true, chat_template_kwargs: { enable_thinking: true } },
};

// Si le fournisseur refuse (400/422) tous ces paramètres, on essaie d'abord avec le seul
// chat_template_kwargs (llama.cpp, vLLM), puis sans rien.
const THINK_LIGHT = { chat_template_kwargs: { enable_thinking: true } };
// Gemma 4 : la réflexion s'allume avec la balise <|think|> au début du message système (doc de Google).
// Utile quand la passerelle ignore les paramètres. Essayée par « Tester », puis gardée si elle marche.
export const GEMMA4 = /gemma[-_ .]?4/i;
export const GEMMA_THINK = '<|think|>';
// Passerelles qui listent leurs modèles avec leurs capacités (« reasoning ») sans clé.
const CAPS_URL = { elephantpool: (base) => `${base}/public/models` };
const CAPS_TTL = 10 * 60_000;

// fournisseurs qui donnent les tokens à la fin d'une réponse en flux si on le demande
const USAGE_IN_STREAM = new Set(['openai', 'openrouter', 'llamacpp']);

// Tokens produits et vitesse (tok/s) d'un appel. Si le fournisseur ne donne rien, on estime
// les tokens à partir du texte (estimated: true) et la vitesse à partir du premier morceau reçu.
export function usageOf(use = {}, { text = '', ms = 0, end = Date.now(), start = null } = {}) {
  let out = Math.max(0, Math.round(Number(use.out) || 0));
  const estimated = !out;
  if (!out) out = estimateTokens(text);
  let genMs = use.genNs ? use.genNs / 1e6 : use.first ? end - use.first : ms;
  // Réponse arrivée d'un bloc (passerelle qui met le flux en tampon, ou pas de flux du tout) :
  // le temps entre le 1er et le dernier morceau ne veut rien dire, on prend la durée totale.
  if (!use.genNs && use.first && ms > 0 && genMs < ms * 0.1) genMs = ms;
  if (!(genMs > 0)) genMs = ms;
  genMs = Math.max(1, Math.round(genMs));
  // vitesse donnée par le serveur (llama.cpp), sinon calculée
  const tps = !estimated && use.tps ? Math.round(use.tps * 10) / 10 : out ? Math.round((out / genMs) * 10000) / 10 : 0;
  const usage = { out, in: Math.max(0, Math.round(Number(use.in) || 0)), genMs, ms: Math.max(0, Math.round(ms)), tps, estimated };
  // valeurs que seuls certains serveurs donnent : cache, vitesse de lecture, contexte occupé et maximum
  if (!estimated) {
    if (use.cached) usage.cached = use.cached;
    if (use.promptTps) usage.promptTps = Math.round(use.promptTps * 10) / 10;
    if (use.ctxUsed) usage.ctxUsed = use.ctxUsed;
  }
  if (use.ctxMax) usage.ctxMax = use.ctxMax;
  if (contextFull(usage.ctxUsed, usage.ctxMax)) usage.ctxFull = true;
  return usage;
}

const MAX_PREFIX = 6000;
const MAX_SUFFIX = 2000;
const MAX_OUT = 2000;
const TIMEOUT_MS = 20_000;
const CHAT_IDLE_MS = 90_000;
const LLAMA_IDLE_MS = 290_000; // llama.cpp : un modèle à charger ou un long prompt à lire prend du temps
const MAX_CHAT_OUT = 200_000;
const THINK_BUDGET = 6144; // tokens en plus pour la réflexion du modèle (v0.17.6)

const SYSTEM_PROMPT = [
  'You are a code completion engine inside a code editor.',
  'The user sends a file with the marker <CURSOR> where the caret is.',
  'Reply with ONLY the text to insert at <CURSOR>: no explanation, no markdown fences, no repetition of the code before or after the cursor.',
  'Keep it short: finish the current line or the current block. If nothing useful fits, reply with an empty message.',
].join(' ');

const str = (v, max) => (typeof v === 'string' ? v : '').slice(0, max);
const cleanUrl = (u) => String(u || '').trim().replace(/\/+$/, '');

export function validUrl(u) {
  try {
    const x = new URL(u);
    return (x.protocol === 'http:' || x.protocol === 'https:') && !x.username && !x.password;
  } catch { return false; }
}

// Nettoie la réponse du modèle : réflexion, blocs ```, ligne courante répétée, texte déjà après le curseur.
export function cleanCompletion(raw, { prefix = '', suffix = '' } = {}) {
  let t = String(raw ?? '');
  t = t.replace(/<think>[\s\S]*?(<\/think>|$)/gi, '').replace(/<\|channel>thought[\s\S]*?(<channel\|>|$)/g, '');
  const fence = t.match(/```[^\n]*\n([\s\S]*?)(```|$)/);
  if (fence) t = fence[1];
  t = t.replace(/<CURSOR>/g, '');
  // le modèle recopie parfois le début de la ligne en cours
  const line = prefix.slice(prefix.lastIndexOf('\n') + 1);
  if (line.trim() && t.startsWith(line)) t = t.slice(line.length);
  else if (line.trim() && t.trimStart().startsWith(line.trim()) && line.trim().length > 2) t = t.trimStart().slice(line.trim().length);
  // le curseur est déjà après une espace (ou dans l'indentation) : pas d'espace en double
  if (/[ \t]$/.test(prefix)) t = t.replace(/^[ \t]+/, '');
  // ou ce qui suit déjà le curseur (une parenthèse fermante, la fin de la ligne…)
  t = t.replace(/\s+$/, '');
  const head = suffix.replace(/^[ \t]+/, '');
  for (let k = Math.min(t.length, head.length, 400); k > 0; k--) {
    const part = head.slice(0, k);
    if (part.trim() && t.endsWith(part)) { t = t.slice(0, t.length - k).replace(/[ \t]+$/, ''); break; }
  }
  return t.slice(0, MAX_OUT);
}

// v0.17.8 : images jointes à un message (data:image/…;base64,…). Ollama les veut dans « images »
// (base64 seul), les API compatibles OpenAI dans un contenu en morceaux (texte + image_url).
export function withImages(messages, ollama) {
  if (!messages.some((m) => Array.isArray(m.images) && m.images.length)) return messages;
  return messages.map((m) => {
    if (!Array.isArray(m.images) || !m.images.length) return m;
    const { images, ...rest } = m;
    if (ollama) return { ...rest, images: images.map((u) => String(u).replace(/^data:[^,]*,/, '')) };
    return { ...rest, content: [{ type: 'text', text: String(m.content || '') }, ...images.map((url) => ({ type: 'image_url', image_url: { url } }))] };
  });
}

export class CodeAI {
  constructor(root, { env = process.env, log = console, fetchImpl = globalThis.fetch } = {}) {
    this.file = path.join(root, APP_DIR, 'code-ai.json');
    this.secretEnv = env;
    this.log = log;
    this.fetch = fetchImpl;
    this.llama = new LlamaServer(fetchImpl);
    this.onUsage = null; // (u) => … : chaque appel à l'IA (stats tok/s par fournisseur et modèle)
    this.managedByEnv = Boolean(env.CODE_AI_PROVIDER);
    this.envSettings = this.managedByEnv ? {
      enabled: true,
      provider: env.CODE_AI_PROVIDER,
      url: env.CODE_AI_URL || '',
      model: env.CODE_AI_MODEL || '',
      key: env.CODE_AI_KEY || '',
      keyFile: env.CODE_AI_KEY_FILE || '',
      maxTokens: Number(env.CODE_AI_MAX_TOKENS) || 128,
      chatEnabled: !/^(0|false|non|no)$/i.test(env.CODE_AI_CHAT || ''),
      chatModel: env.CODE_AI_CHAT_MODEL || '',
      chatFallbackModel: env.CODE_AI_CHAT_FALLBACK_MODEL || '',
      chatMaxTokens: Number(env.CODE_AI_CHAT_MAX_TOKENS) || 2048,
      webUrl: cleanUrl(env.CODE_AI_WEB_URL || ''),
      webOff: /^(0|false|off|non|no)$/i.test(env.CODE_AI_WEB || ''),
      webKey: env.CODE_AI_WEB_KEY || '',
      webEngine: /^keenable$/i.test(env.CODE_AI_WEB_ENGINE || '') ? 'keenable' : '',
      keenableKey: env.CODE_AI_KEENABLE_KEY || '',
    } : null;
    this.data = { enabled: false, provider: 'ollama', url: '', model: '', key: '', maxTokens: 128, chatEnabled: false, chatModel: '', chatMaxTokens: 2048, chatThink: true, webUrl: '', webKey: '', webEngine: '', keenableKey: '' };
  }

  async init() {
    if (this.managedByEnv) {
      if (!PROVIDERS[this.envSettings.provider]) this.log.warn?.(`CODE_AI_PROVIDER inconnu : ${this.envSettings.provider}`);
      if (!this.envSettings.key && this.envSettings.keyFile) this.envSettings.key = (await fs.readFile(this.envSettings.keyFile, 'utf8').catch(() => '')).trim();
      return this;
    }
    this.box = await new SecretBox(path.dirname(this.file), { env: this.secretEnv }).init();
    const raw = await fs.readFile(this.file, 'utf8').catch(() => null);
    let plain = false;
    if (raw) {
      try {
        const disk = JSON.parse(raw);
        for (const k of SECRET_FIELDS) {
          if (!disk[k]) continue;
          if (!isSealed(disk[k])) { plain = true; continue; }
          const v = this.box.open(disk[k]);
          if (v == null) { this.log.warn?.(`code-ai.json : la clé « ${k} » ne peut pas être déchiffrée (ABM_SECRET_KEY changée ?) : remets-la dans les Réglages.`); disk[k] = ''; } else disk[k] = v;
        }
        this.data = { ...this.data, ...disk };
      } catch { this.log.warn?.('code-ai.json illisible : prédiction IA désactivée'); }
    }
    if (plain) await this.save().catch(() => {}); // anciennes clés en clair : chiffrées tout de suite
    return this;
  }

  get settings() { return this.managedByEnv ? this.envSettings : this.data; }

  // Réglages du chatbot : même fournisseur, modèle à part si choisi (sinon celui de la prédiction).
  noteUsage(u) {
    try { this.onUsage?.(u); } catch (e) { this.log.warn?.(`stats IA: ${e.message}`); }
  }

  chatSettings(s = this.settings) { return { ...s, model: s.chatModel || s.model }; }

  provider(s = this.settings) { return PROVIDERS[s.provider] || null; }

  baseUrl(s = this.settings) {
    const u = cleanUrl(s.url || this.provider(s)?.url);
    return this.provider(s)?.llama ? llamaRoot(u) : u; // llama.cpp : adresse acceptée avec ou sans /v1
  }

  // racine des chemins compatibles OpenAI (/chat/completions, /models)
  apiUrl(s = this.settings) { return this.provider(s)?.llama ? `${this.baseUrl(s)}/v1` : this.baseUrl(s); }

  llamaConf(s) { return { url: this.baseUrl(s), key: s.key || '', model: s.model || '' }; }

  // Carte d'état du serveur llama.cpp (Réglages), avec les valeurs du formulaire pas encore enregistrées.
  async serverInfo(draft = {}) {
    const s = this.draft(draft);
    if (!this.provider(s)?.llama) throw badRequest('Ce fournisseur ne donne pas son état.', 'no_server_info');
    if (!validUrl(this.baseUrl(s))) throw badRequest('Adresse invalide : elle doit commencer par http:// ou https://.', 'bad_url');
    await assertServiceUrl(this.baseUrl(s));
    return this.llama.probe(this.llamaConf(s), { light: draft.light === true });
  }

  // Mode routeur : charger ou décharger un des modèles du serveur (carte des Réglages, propriétaire).
  async serverModel(draft = {}) {
    const info = await this.serverInfo({ ...draft, light: true });
    const id = String(draft.target || '');
    if (!info.router || !info.models.some((m) => m.id === id)) throw badRequest('Ce modèle n\'est pas sur le serveur.', 'bad_model');
    await this.llama.setModel(this.llamaConf(this.draft(draft)), id, draft.load === true);
    return { ok: true };
  }

  // Nombre exact de tokens d'une conversation (llama.cpp) ; null si le fournisseur ne sait pas compter.
  async countChat(messages, { tools = null, model = '', signal } = {}) {
    const s = this.chatSettings();
    if (model) s.model = model;
    if (!this.provider(s)?.llama) return null;
    return this.llama.countTokens(this.llamaConf(s), { model: s.model, messages: withImages(stableStart(messages), false), ...(tools?.length ? { tools } : {}) }, { signal }).catch((e) => { if (e.code === 'aborted') throw e; return null; });
  }

  // Le modèle voit-il les images ? true, false, ou null si le serveur ne le dit pas (llama.cpp : /props › modalities).
  async seesImages(model = '') {
    const s = this.chatSettings();
    if (model) s.model = model;
    return this.provider(s)?.llama ? (await this.llama.known(this.llamaConf(s)))?.vision ?? null : null;
  }

  // Le vrai contexte du modèle de discussion, pour la jauge : { max, train, state } ou max null si le
  // fournisseur ne le donne pas. Rien d'autre (les personnes invitées le reçoivent aussi).
  async contextInfo(model = '') {
    const s = this.chatSettings();
    if (model) s.model = model;
    const p = this.provider(s);
    if (!this.configured(s)) return { max: null, train: null, state: null };
    if (p.llama) {
      const i = await this.llama.known(this.llamaConf(s));
      return { max: i?.ctx || null, train: i?.ctxTrain || null, state: i?.state || null };
    }
    if (p.kind === 'ollama') {
      const i = await ollamaContext(this.llama, { url: this.baseUrl(s), key: s.key, model: s.model });
      return { max: i.ctx, train: i.ctxTrain, state: i.state };
    }
    return { max: null, train: null, state: null };
  }

  configured(s = this.settings) {
    const p = this.provider(s);
    return Boolean(p && validUrl(this.baseUrl(s)) && s.model && (!p.key || s.key));
  }

  status() {
    const s = this.settings;
    return {
      source: this.managedByEnv ? 'env' : 'app',
      enabled: Boolean(s.enabled),
      ready: Boolean(s.enabled) && this.configured(),
      provider: s.provider,
      url: this.baseUrl(),
      model: s.model,
      hasKey: Boolean(s.key),
      maxTokens: s.maxTokens,
      chatEnabled: Boolean(s.chatEnabled),
      chatReady: Boolean(s.chatEnabled) && this.configured(this.chatSettings(s)),
      chatModel: s.chatModel || '',
      chatFallbackModel: s.chatFallbackModel || '',
      chatMaxTokens: s.chatMaxTokens || 2048,
      // mode réflexion des modèles qui savent « penser » (Gemma 4, Qwen 3, DeepSeek R1…)
      chatThink: s.chatThink !== false,
      // recherche web du chat : moteur intégré, ou un SearXNG à soi si une adresse est réglée
      webUrl: s.webUrl || '',
      webOff: s.webOff === true,
      // clé Tavily : jamais renvoyée, on dit seulement s'il y en a une
      hasWebKey: Boolean(s.webKey),
      // v0.18.6 : le moteur utilisé : builtin (Tavily), keenable ou searxng
      webEngine: s.webEngine === 'keenable' ? 'keenable' : s.webUrl ? 'searxng' : 'builtin',
      hasKeenableKey: Boolean(s.keenableKey),
      webReady: Boolean(s.chatEnabled) && this.configured(this.chatSettings(s)) && s.webOff !== true,
      providers: Object.entries(PROVIDERS).map(([id, p]) => ({ id, name: p.name, url: p.url, needsKey: p.key })),
    };
  }

  // Champs absents : gardés. key: '' garde la clé ; clearKey: true l'efface.
  async update(body = {}) {
    if (this.managedByEnv) throw conflict('La prédiction de code est réglée par les variables CODE_AI_… du conteneur : change-les là-bas.');
    const next = { ...this.data };
    if ('provider' in body) {
      if (!PROVIDERS[body.provider]) throw badRequest('Fournisseur inconnu.', 'bad_provider');
      if (body.provider !== next.provider) { if (!('key' in body)) next.key = ''; if (!('url' in body)) next.url = ''; }
      next.provider = body.provider;
    }
    if ('url' in body) {
      const u = cleanUrl(str(body.url, 500));
      if (u && !validUrl(u)) throw badRequest('Adresse invalide : elle doit commencer par http:// ou https://.', 'bad_url');
      if (u) await assertServiceUrl(u); // v0.20 : pas de métadonnées d'hébergeur ni d'adresse réservée
      if (u !== cleanUrl(next.url) && !(typeof body.key === 'string' && body.key.trim())) next.key = '';
      next.url = u;
    }
    if ('model' in body) next.model = str(body.model, 200).trim();
    if (typeof body.key === 'string' && body.key.trim()) next.key = body.key.trim().slice(0, 1000);
    if (body.clearKey) next.key = '';
    if ('maxTokens' in body) next.maxTokens = Math.min(512, Math.max(16, Number(body.maxTokens) || 128));
    if ('enabled' in body) next.enabled = Boolean(body.enabled);
    if ('chatEnabled' in body) next.chatEnabled = Boolean(body.chatEnabled);
    if ('chatModel' in body) next.chatModel = str(body.chatModel, 200).trim();
    // v0.20 : modèle de secours, si le modèle du chat est surchargé ou ne répond pas
    if ('chatFallbackModel' in body) next.chatFallbackModel = str(body.chatFallbackModel, 200).trim();
    if ('chatThink' in body) next.chatThink = Boolean(body.chatThink);
    if ('webOff' in body) next.webOff = Boolean(body.webOff);
    if (typeof body.webKey === 'string' && body.webKey.trim()) next.webKey = body.webKey.trim().slice(0, 300);
    if (body.clearWebKey) next.webKey = '';
    if ('webEngine' in body) {
      if (!['builtin', 'keenable', 'searxng'].includes(body.webEngine)) throw badRequest('Moteur de recherche inconnu.', 'bad_web_engine');
      next.webEngine = body.webEngine === 'keenable' ? 'keenable' : '';
      if (body.webEngine === 'builtin' && !('webUrl' in body)) next.webUrl = '';
    }
    if (typeof body.keenableKey === 'string' && body.keenableKey.trim()) next.keenableKey = body.keenableKey.trim().slice(0, 300);
    if (body.clearKeenableKey) next.keenableKey = '';
    if ('webUrl' in body) {
      const u = cleanUrl(str(body.webUrl, 500));
      if (u && !validUrl(u)) throw badRequest('Adresse invalide : elle doit commencer par http:// ou https://.', 'bad_url');
      if (u) await assertServiceUrl(u);
      next.webUrl = u;
    }
    if ('chatMaxTokens' in body) next.chatMaxTokens = Math.min(8192, Math.max(256, Number(body.chatMaxTokens) || 2048));
    // fournisseur, adresse ou modèle changés : on oublie les refus de réflexion et les capacités
    // retenus (avant la v0.14, un refus restait en mémoire jusqu'au redémarrage : « ça ne rafraîchit pas »)
    if (['provider', 'url', 'model', 'chatModel', 'chatThink', 'key'].some((k) => next[k] !== this.data[k])) { this.noThink?.clear(); this.thinkLight?.clear(); this.noTools?.clear(); this.caps = null; this.llama.forget(); }
    this.data = next;
    await this.save();
    return this.status();
  }

  async save() {
    if (!this.box) this.box = await new SecretBox(path.dirname(this.file), { env: this.secretEnv }).init();
    const disk = { ...this.data };
    for (const k of SECRET_FIELDS) if (disk[k]) disk[k] = this.box.seal(disk[k]);
    await writeJsonAtomic(this.file, disk, { mode: 0o600, space: 2 });
  }

  headers(s) {
    const p = this.provider(s);
    return { 'Content-Type': 'application/json', ...(s.key ? { Authorization: `Bearer ${s.key}`, ...(p?.keyHeader ? { [p.keyHeader]: s.key } : {}) } : {}), ...(p?.headers || {}) };
  }

  // fetch avec nouvel essai (v0.20)
  async send(url, opts, signal) {
    const tries = Number(process.env.ABM_AI_RETRIES ?? 2);
    const aborted = () => signal?.aborted || opts.signal?.aborted;
    const abortErr = () => Object.assign(new Error('aborted'), { name: 'AbortError', code: 'aborted' });
    // v0.20 : l'attente entre deux essais s'arrête dès qu'on clique sur Arrêter
    const wait = (ms) => new Promise((ok) => {
      const sigs = [signal, opts.signal].filter(Boolean);
      const done = () => { clearTimeout(t); for (const x of sigs) x.removeEventListener('abort', done); ok(); };
      const t = setTimeout(done, ms);
      for (const x of sigs) x.addEventListener('abort', done, { once: true });
    });
    for (let attempt = 0; ; attempt++) {
      let res;
      try { res = await this.fetch(url, opts); } catch (e) {
        if (aborted() || attempt >= tries) throw e;
        await wait(retryDelay(null, attempt));
        if (aborted()) throw abortErr();
        continue;
      }
      if (!RETRY_STATUS.has(res.status) || attempt >= tries) return res;
      await res.text().catch(() => '');
      await wait(retryDelay(res, attempt));
      if (aborted()) throw abortErr();
    }
  }

  async call(url, { method = 'POST', body, s, signal }) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new Error('timeout')), TIMEOUT_MS);
    const onAbort = () => ctrl.abort(new Error('aborted'));
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      let res;
      try {
        res = await this.send(url, { method, headers: this.headers(s), body: body ? JSON.stringify(body) : undefined, signal: ctrl.signal }, signal);
      } catch (e) {
        if (signal?.aborted) throw new HttpError(499, 'aborted', 'Requête annulée.', { expose: true });
        if (ctrl.signal.aborted) throw new HttpError(504, 'ai_timeout', 'Le fournisseur d\'IA n\'a pas répondu à temps.', { expose: true });
        throw new HttpError(502, 'ai_unreachable', 'Impossible de joindre le fournisseur d\'IA : vérifie l\'adresse.', { expose: true, detail: e.cause?.code || e.message });
      }
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* réponse non JSON */ }
      if (!res.ok) {
        const known = knownError(res.status, text, json);
        if (known) throw known;
        const msg = json?.error?.message || json?.error || json?.message || text.slice(0, 200);
        const code = res.status === 401 || res.status === 403 ? 'ai_auth' : res.status === 404 ? 'ai_not_found' : res.status === 429 ? 'ai_rate_limited' : 'ai_error';
        const human = code === 'ai_auth' ? 'Le fournisseur d\'IA refuse la clé.' : code === 'ai_not_found' ? 'Modèle ou adresse introuvable chez le fournisseur d\'IA.' : code === 'ai_rate_limited' ? 'Trop de demandes : le fournisseur d\'IA demande d\'attendre.' : 'Le fournisseur d\'IA a renvoyé une erreur.';
        throw new HttpError(502, code, human, { expose: true, detail: String(msg).slice(0, 300), upstreamStatus: res.status });
      }
      if (!json) throw new HttpError(502, 'ai_error', 'Le fournisseur d\'IA a renvoyé une erreur.', { expose: true, detail: 'réponse illisible' });
      return json;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  chatBody(s, { prefix, suffix, file, language }) {
    return {
      model: s.model,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: `File: ${file || 'untitled'}${language ? ` (${language})` : ''}\n\n${prefix}<CURSOR>${suffix}` },
      ],
      ...(this.provider(s)?.noTemp ? {} : { temperature: 0.2 }),
      max_tokens: s.maxTokens || 128,
      stream: false,
    };
  }

  // prefix : le code avant le curseur ; suffix : le code après.
  // settings : pour « Tester » des réglages pas encore enregistrés.
  async complete({ prefix = '', suffix = '', file = '', language = '' } = {}, { signal, settings = null } = {}) {
    const s = settings || this.settings;
    if ((!s.enabled && !settings) || !this.configured(s)) throw new HttpError(409, 'ai_off', 'La prédiction de code par IA n\'est pas activée.');
    const input = { prefix: str(prefix, 200_000).slice(-MAX_PREFIX), suffix: str(suffix, 200_000).slice(0, MAX_SUFFIX), file: str(file, 200).split('/').pop(), language: str(language, 40) };
    const base = this.baseUrl(s);
    const t0 = Date.now();
    let raw = '';
    let use = {};
    if (this.provider(s).kind === 'ollama') {
      try {
        // « fill in the middle » : le modèle voit le code avant ET après le curseur (modèles de code : qwen2.5-coder, codellama, starcoder2…)
        const out = await this.call(`${base}/api/generate`, { s, signal, body: { model: s.model, prompt: input.prefix, suffix: input.suffix, stream: false, options: { temperature: 0.2, num_predict: s.maxTokens || 128 } } });
        raw = out.response ?? '';
        use = { out: Number(out.eval_count) || 0, in: Number(out.prompt_eval_count) || 0, genNs: Number(out.eval_duration) || 0 };
      } catch (e) {
        // modèle de discussion sans « insert » : on lui pose la question autrement
        if (!/insert|suffix/i.test(`${e.detail || ''}`)) throw e;
        const out = await this.call(`${base}/api/chat`, { s, signal, body: { model: s.model, messages: this.chatBody(s, input).messages, stream: false, options: { temperature: 0.2, num_predict: s.maxTokens || 128 } } });
        raw = out.message?.content ?? '';
        use = { out: Number(out.eval_count) || 0, in: Number(out.prompt_eval_count) || 0, genNs: Number(out.eval_duration) || 0 };
      }
    } else {
      const llama = this.provider(s).llama === true;
      // llama.cpp : /infill donne au modèle le code avant ET après le curseur ; sinon, repli sur le chat
      const fim = llama ? await this.llama.infill(this.llamaConf(s), { prefix: input.prefix, suffix: input.suffix, maxTokens: s.maxTokens || 128 }, (url, body) => this.call(url, { s, signal, body })) : null;
      const out = fim ? {} : await this.call(`${this.apiUrl(s)}/chat/completions`, { s, signal, body: { ...this.chatBody(s, input), ...(llama ? { chat_template_kwargs: { enable_thinking: false } } : {}) } });
      raw = fim ? fim.raw : out.choices?.[0]?.message?.content ?? out.choices?.[0]?.text ?? '';
      if (fim || (llama && readTimings(out.timings))) use = fim ? fim.use : readTimings(out.timings);
      else if (out.usage) use = { out: Number(out.usage.completion_tokens) || 0, in: Number(out.usage.prompt_tokens) || 0 };
    }
    const ms = Date.now() - t0;
    if (!settings) this.noteUsage({ kind: 'complete', provider: s.provider, model: s.model, ...usageOf(use, { text: raw, ms, end: Date.now() }) });
    return { text: cleanCompletion(raw, input), ms, model: s.model };
  }

  // Capacités des modèles chez les passerelles qui les publient (ElephantPool : /public/models).
  // Renvoie { reasoning: true|false|null, reasoningModels: [ids servis avec « reasoning »] } ou null.
  async reasoningCaps(s = this.chatSettings()) {
    const make = CAPS_URL[s.provider];
    if (!make) return null;
    const base = this.baseUrl(s);
    if (!this.caps || this.caps.base !== base || Date.now() - this.caps.at > CAPS_TTL) {
      try {
        const out = await this.call(make(base), { method: 'GET', s });
        const list = (out.data || out.models || []).filter((m) => m && m.id);
        this.caps = { base, at: Date.now(), list: list.map((m) => ({ id: String(m.id), live: Number(m.hosts_live ?? 1) > 0, caps: Array.isArray(m.capabilities) ? m.capabilities.map(String) : [] })) };
      } catch (e) { this.caps = { base, at: Date.now(), list: [], error: e.message }; }
    }
    const list = this.caps.list;
    if (!list.length) return null;
    const me = list.find((m) => m.id === s.model);
    return { reasoning: me ? me.caps.includes('reasoning') : null, reasoningModels: list.filter((m) => m.live && m.caps.includes('reasoning')).map((m) => m.id).slice(0, 12) };
  }

  // Messages à renvoyer au modèle après ses appels d'outils (format Ollama ou OpenAI).
  // thought : sa réflexion, rendue à llama.cpp et Ollama seulement (les gabarits la gardent jusqu'à la réponse
  // finale : le modèle ne perd pas le fil, et le cache reste bon).
  toolTurn(text, calls, thought = '') {
    const p = this.provider(this.chatSettings());
    const ollama = p.kind === 'ollama';
    return ollama
      ? { role: 'assistant', content: text || '', ...(thought ? { thinking: thought } : {}), tool_calls: calls.map((c) => ({ function: { name: c.name, arguments: c.args } })) }
      : { role: 'assistant', content: text || null, ...(thought && p.llama ? { reasoning_content: thought } : {}), tool_calls: calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) };
  }

  toolResult(call, content) {
    const ollama = this.provider(this.chatSettings()).kind === 'ollama';
    return ollama ? { role: 'tool', content, tool_name: call.name } : { role: 'tool', tool_call_id: call.id, content };
  }

  // Discussion (chatbot et assistant de code) : renvoie le texte morceau par morceau (onDelta).
  // messages : [{ role: 'system'|'user'|'assistant', content }]
  // onThink(texte) : la réflexion du modèle, en direct (think: false pour un petit appel sans réflexion).
  // tools : outils au format OpenAI ([{ type: 'function', function: { name, description, parameters } }]) ;
  // onProgress({ total, done, cached, ms }) : lecture du prompt, si le serveur la donne (llama.cpp).
  // la réponse a alors toolCalls ([{ id, name, args }]). Un fournisseur qui refuse les outils (400/422)
  // est relancé sans, et retenu : toolsRefused = true, l'appelant passe aux lignes « @search ».
  // withoutTools : () => messages à envoyer à la place dans ce cas (consignes sans outils, v0.18.5).
  // v0.20 : si le modèle échoue avant d'avoir écrit quoi que ce soit (surcharge, panne, délai), on passe
  // une fois au modèle de secours (Réglages › IA), du même fournisseur.
  async chat(messages, opts = {}) {
    const fb = (this.settings.chatFallbackModel || '').trim();
    let wrote = false;
    const onDelta = opts.onDelta || (() => {});
    const watched = { ...opts, onDelta: (t) => { wrote = true; onDelta(t); } };
    try { return await this.chatOnce(messages, watched); } catch (e) {
      const cur = (opts.model || this.chatSettings().model || '').trim();
      const retryable = ['ai_rate_limited', 'ai_unreachable', 'ai_timeout', 'ai_error', 'ai_not_found'].includes(e.code) && (e.code !== 'ai_error' || (e.upstreamStatus || 0) >= 500);
      if (!fb || fb === cur || wrote || opts.signal?.aborted || !retryable) throw e;
      this.log.warn?.(`IA : ${cur} indisponible (${e.code}), modèle de secours ${fb}`);
      const out = await this.chatOnce(messages, { ...watched, model: fb });
      return { ...out, fallback: { from: cur, to: fb, why: e.code } };
    }
  }

  async chatOnce(messages, { signal, onDelta = () => {}, onThink = () => {}, maxTokens = null, think = true, retryThink = false, tools = null, model = '', withoutTools = null, onProgress = null } = {}) {
    const s = this.chatSettings();
    // v0.17.8 : modèle choisi dans la barre de saisie (un des modèles du fournisseur)
    if (model && typeof model === 'string') s.model = model.trim().slice(0, 200);
    // llama.cpp : ce qui change à chaque question passe après la discussion, pour que son cache serve
    const shape = (list) => withImages(this.provider(s)?.llama ? stableStart(list) : list, this.provider(s)?.kind === 'ollama');
    messages = shape(messages);
    // modèles Ollama qui ont refusé « think » : on ne le redemande plus
    this.noThink ||= new Set();
    let askThink = think && this.settings.chatThink !== false;
    if (!this.settings.chatEnabled || !this.configured(s)) throw new HttpError(409, 'chat_off', 'Le chatbot IA n\'est pas activé.');
    const base = this.baseUrl(s);
    const ollama = this.provider(s).kind === 'ollama';
    let max = Math.min(8192, maxTokens || s.chatMaxTokens || 2048);
    const llama = this.provider(s).llama === true;
    const url = ollama ? `${base}/api/chat` : `${this.apiUrl(s)}/chat/completions`;
    const thinkKey = `${base}|${s.model}`;
    // « Tester » redemande la réflexion même si le modèle l'a refusée avant
    if (retryThink) this.noThink.delete(thinkKey);
    const cached = askThink && this.noThink.has(thinkKey);
    if (cached) askThink = false;
    // passerelle qui n'accepte que chat_template_kwargs (retenu au 2e essai) : on n'envoie plus que lui
    this.thinkLight ||= new Set();
    if (retryThink) this.thinkLight.delete(thinkKey);
    // Ollama : « think: false » dit explicitement au modèle de ne pas réfléchir (sans ce champ, les modèles
    // qui réfléchissent le font quand même et mangent la place de la réponse)
    const thinkExtra = askThink ? (ollama ? { think: true } : this.thinkLight.has(thinkKey) ? { ...THINK_LIGHT } : THINK_PARAMS[s.provider] || {}) : (ollama && !think && !this.noThink.has(thinkKey) ? { think: false } : llama && !cached && !this.noThink.has(thinkKey) ? { chat_template_kwargs: { enable_thinking: false } } : {});
    // Gemma 4 hors Ollama : balise <|think|> dans le message système, si « Tester » l'essaie ou si elle a déjà marché
    this.data.thinkTag ||= {};
    const tagState = this.data.thinkTag[thinkKey] || null;
    const useTag = think && this.settings.chatThink !== false && !ollama && GEMMA4.test(s.model || '') && (retryThink || tagState === 'ok');
    if (useTag) {
      const i = messages.findIndex((m) => m.role === 'system');
      messages = i === -1 ? [{ role: 'system', content: GEMMA_THINK }, ...messages]
        : messages.map((m, j) => (j === i && typeof m.content === 'string' && !m.content.startsWith(GEMMA_THINK) ? { ...m, content: `${GEMMA_THINK}\n${m.content}` } : m));
    }
    // ce qui s'est passé pour la réflexion, pour expliquer « pas de réflexion »
    const thinkInfo = { on: think && this.settings.chatThink !== false, asked: askThink && Object.keys(thinkExtra).length > 0, cached, params: askThink ? Object.keys(thinkExtra) : [], refused: null, got: false, fields: [], tag: useTag ? 'tried' : tagState, ignored: [], caps: null };
    if (retryThink) thinkInfo.caps = await this.reasoningCaps(s).catch(() => null);
    const seen = new Set();
    const note = (o) => { if (o && typeof o === 'object') for (const k of Object.keys(o)) if (seen.size < 12) seen.add(k); };
    // v0.17.6 : la réflexion compte dans la limite de tokens ; avec 2 048 au total, un modèle qui
    // réfléchit longtemps n'avait plus de place pour finir sa réponse (coupée en plein milieu)
    if (!maxTokens && (askThink || useTag)) max = Math.min(16384, max + THINK_BUDGET);
    const body = ollama
      ? { model: s.model, messages, stream: true, options: { temperature: 0.3, num_predict: max }, ...thinkExtra }
      : { model: s.model, messages, stream: true, ...(this.provider(s).noTemp ? {} : { temperature: 0.3 }), max_tokens: max, ...(USAGE_IN_STREAM.has(s.provider) ? { stream_options: { include_usage: true } } : {}), ...thinkExtra };
    this.noTools ||= new Set();
    let toolsRefused = false;
    const plain = () => { if (withoutTools) body.messages = shape(withoutTools()); };
    if (tools?.length) {
      if (this.noTools.has(thinkKey)) { toolsRefused = true; plain(); }
      else body.tools = tools;
    }
    // llama.cpp : progression de la lecture du prompt, et une réponse qui tient dans le vrai contexte
    let ctxMax = null;
    if (llama) {
      body.return_progress = true;
      const fit = await this.llama.fitTokens(this.llamaConf(s), body, max, { signal });
      ctxMax = fit.ctx;
      body.max_tokens = fit.max;
      // la réflexion s'arrête à temps pour laisser au moins la moitié (ou la longueur réglée) à la réponse ;
      // « thinking_budget_tokens » est compris par les serveurs récents, ignoré par les anciens
      if (askThink) {
        body.thinking_budget_tokens = Math.max(1, fit.max - Math.min(s.chatMaxTokens || 2048, Math.ceil(fit.max / 2)));
        body.reasoning_budget_message = '\n\nI have thought enough: I answer now.\n';
      }
    }
    // appels d'outils reçus (en morceaux chez OpenAI : on recolle les arguments par index)
    const calls = [];
    let stop = null; // pourquoi le fournisseur s'est arrêté (« length » = limite de tokens)
    const callAt = (i) => (calls[i] ||= { id: '', name: '', raw: '', args: null });
    const ctrl = new AbortController();
    let timer = null;
    // pas de nouvelles du fournisseur pendant CHAT_IDLE_MS : on abandonne
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => ctrl.abort(new Error('timeout')), llama ? LLAMA_IDLE_MS : CHAT_IDLE_MS); };
    const onAbort = () => ctrl.abort(new Error('aborted'));
    signal?.addEventListener('abort', onAbort, { once: true });
    arm();
    const t0 = Date.now();
    let text = '';
    let thought = '';
    // tokens et temps de génération, si le fournisseur les donne (sinon estimés)
    const use = { out: 0, in: 0, genNs: 0, first: 0, ctxMax };
    try {
      let res;
      try {
        res = await this.send(url, { method: 'POST', headers: this.headers(s), body: JSON.stringify(body), signal: ctrl.signal }, signal);
      } catch (e) {
        if (signal?.aborted) throw new HttpError(499, 'aborted', 'Requête annulée.', { expose: true });
        if (ctrl.signal.aborted) throw new HttpError(504, 'ai_timeout', 'Le fournisseur d\'IA n\'a pas répondu à temps.', { expose: true });
        throw new HttpError(502, 'ai_unreachable', 'Impossible de joindre le fournisseur d\'IA : vérifie l\'adresse.', { expose: true, detail: e.cause?.code || e.message });
      }
      if (!res.ok && body.tools && (res.status === 400 || res.status === 422)) {
        // modèle sans outils (« does not support tools ») : on relance sans, et on retient
        const raw = await res.text().catch(() => '');
        if (/tool|function/i.test(raw) && !contextError(raw) && !noImages(raw)) {
          this.noTools.add(thinkKey);
          toolsRefused = true;
          delete body.tools;
          plain();
          try {
            res = await this.fetch(url, { method: 'POST', headers: this.headers(s), body: JSON.stringify(body), signal: ctrl.signal });
          } catch (e) {
            if (signal?.aborted) throw new HttpError(499, 'aborted', 'Requête annulée.', { expose: true });
            throw new HttpError(502, 'ai_unreachable', 'Impossible de joindre le fournisseur d\'IA : vérifie l\'adresse.', { expose: true, detail: e.cause?.code || e.message });
          }
        } else { const st = res.status; const hd = res.headers; res = { ok: false, status: st, text: async () => raw, headers: hd }; }
      }
      if (!res.ok && Object.keys(thinkExtra).length && (res.status === 400 || res.status === 422)) {
        // modèle ou fournisseur sans mode réflexion : il refuse la demande, on relance sans (et on retient)
        const raw = await res.text().catch(() => '');
        // llama.cpp accepte toujours ces paramètres : un 400 vient d'autre chose, sauf si son message en parle
        if (!contextError(raw) && !noImages(raw) && (ollama ? /think/i.test(raw) : !llama || /think|reason|template|jinja/i.test(raw))) {
          this.noThink.add(thinkKey);
          let why = raw;
          try { const j = JSON.parse(raw); why = j?.error?.message || j?.error || j?.message || raw; } catch { /* texte */ }
          thinkInfo.refused = { status: res.status, detail: String(why).replace(/\s+/g, ' ').slice(0, 160) };
          for (const k of Object.keys(thinkExtra)) delete body[k];
          const send = async (b) => {
            try {
              return await this.fetch(url, { method: 'POST', headers: this.headers(s), body: JSON.stringify(b), signal: ctrl.signal });
            } catch (e) {
              if (signal?.aborted) throw new HttpError(499, 'aborted', 'Requête annulée.', { expose: true });
              throw new HttpError(502, 'ai_unreachable', 'Impossible de joindre le fournisseur d\'IA : vérifie l\'adresse.', { expose: true, detail: e.cause?.code || e.message });
            }
          };
          // 2e essai avec le seul chat_template_kwargs (llama.cpp, vLLM), sinon sans rien
          res = null;
          if (!ollama && Object.keys(thinkExtra).length > 1 && thinkExtra.chat_template_kwargs) {
            const r2 = await send({ ...body, ...THINK_LIGHT });
            if (r2.ok) { res = r2; this.noThink.delete(thinkKey); this.thinkLight.add(thinkKey); thinkInfo.params = Object.keys(THINK_LIGHT); thinkInfo.light = true; } else await r2.text().catch(() => '');
          }
          if (!res) res = await send(body);
        } else { const st = res.status; res = { ok: false, status: st, text: async () => raw, headers: res.headers }; }
      }
      if (!res.ok) {
        const raw = await res.text().catch(() => '');
        let json = null;
        try { json = JSON.parse(raw); } catch { /* texte */ }
        const known = knownError(res.status, raw, json);
        if (known) throw known;
        const msg = json?.error?.message || json?.error || json?.message || raw.slice(0, 200);
        const code = res.status === 401 || res.status === 403 ? 'ai_auth' : res.status === 404 ? 'ai_not_found' : res.status === 429 ? 'ai_rate_limited' : 'ai_error';
        const human = code === 'ai_auth' ? 'Le fournisseur d\'IA refuse la clé.' : code === 'ai_not_found' ? 'Modèle ou adresse introuvable chez le fournisseur d\'IA.' : code === 'ai_rate_limited' ? 'Trop de demandes : le fournisseur d\'IA demande d\'attendre.' : 'Le fournisseur d\'IA a renvoyé une erreur.';
        throw new HttpError(502, code, human, { expose: true, detail: String(msg).slice(0, 300), upstreamStatus: res.status });
      }
      const type = res.headers.get('content-type') || '';
      // ElephantPool nomme les paramètres qu'il ignore dans cet en-tête
      const ign = res.headers.get?.('x-elephantpool-ignored') || res.headers.get?.('x-ignored-params') || '';
      if (ign) thinkInfo.ignored = ign.split(/[,\s]+/).filter(Boolean).slice(0, 12);
      // réponse d'un coup (fournisseur qui ignore stream: true)
      if (/application\/json/i.test(type) && !ollama) {
        const json = await res.json();
        const msg = json.choices?.[0]?.message || {};
        note(msg);
        const why = msg.reasoning_content || msg.reasoning;
        if (typeof why === 'string' && why) { thought += why; onThink(why); }
        text = msg.content ?? '';
        for (const [i, c] of (Array.isArray(msg.tool_calls) ? msg.tool_calls : []).entries()) Object.assign(callAt(i), { id: c.id || '', name: c.function?.name || '', raw: typeof c.function?.arguments === 'string' ? c.function.arguments : '', args: typeof c.function?.arguments === 'object' ? c.function.arguments : null });
        if (json.usage) { use.out = Number(json.usage.completion_tokens) || 0; use.in = Number(json.usage.prompt_tokens) || 0; }
        Object.assign(use, readTimings(json.timings));
        if (text) { use.first = Date.now(); onDelta(text); }
      } else {
        const decoder = new TextDecoder();
        let buf = '';
        // réflexion du modèle écrite dans le texte : <think>…</think> ou <|channel>thought…<channel|> (Gemma 4)
        const TAGS = [['<think>', '</think>'], ['<|channel>thought', '<channel|>']];
        let thinking = null; // balise de fin attendue
        let pend = ''; // morceau qui finit peut-être par le début d'une balise
        const think1 = (t) => { if (t) { if (!use.first) use.first = Date.now(); thought += t; onThink(t); } };
        const push = (piece, flush = false) => {
          let rest = pend + (piece || '');
          pend = '';
          let out = '';
          while (rest) {
            if (thinking) {
              const end = rest.indexOf(thinking);
              if (end === -1) {
                const keep = flush ? 0 : partial(rest, [thinking]);
                think1(rest.slice(0, rest.length - keep)); pend = rest.slice(rest.length - keep); rest = '';
                break;
              }
              think1(rest.slice(0, end));
              rest = rest.slice(end + thinking.length); thinking = null;
            } else {
              let at = -1; let tag = null;
              for (const t of TAGS) { const i = rest.indexOf(t[0]); if (i !== -1 && (at === -1 || i < at)) { at = i; tag = t; } }
              if (at === -1) {
                const keep = flush ? 0 : partial(rest, TAGS.map((t) => t[0]));
                out += rest.slice(0, rest.length - keep); pend = rest.slice(rest.length - keep); rest = '';
              } else { out += rest.slice(0, at); rest = rest.slice(at + tag[0].length); thinking = tag[1]; }
            }
          }
          if (out) { if (!use.first) use.first = Date.now(); text += out; onDelta(out); }
        };
        const line = (l) => {
          const t = l.trim();
          if (!t) return;
          if (ollama) {
            let j; try { j = JSON.parse(t); } catch { return; }
            if (j.error) throw new HttpError(502, 'ai_error', 'Le fournisseur d\'IA a renvoyé une erreur.', { expose: true, detail: String(j.error).slice(0, 300) });
            note(j.message);
            if (j.message?.thinking) think1(j.message.thinking);
            for (const c of Array.isArray(j.message?.tool_calls) ? j.message.tool_calls : []) {
              const a = c.function?.arguments;
              calls.push({ id: c.id || '', name: c.function?.name || '', raw: typeof a === 'string' ? a : '', args: a && typeof a === 'object' ? a : null });
            }
            push(j.message?.content || '');
            if (j.done_reason) stop = j.done_reason;
            if (j.done) { use.out = Number(j.eval_count) || 0; use.in = Number(j.prompt_eval_count) || 0; use.genNs = Number(j.eval_duration) || 0; if (use.in) { use.ctxUsed = use.in + use.out; if (j.prompt_eval_duration > 0) use.promptTps = use.in / (j.prompt_eval_duration / 1e9); } }
            return;
          }
          if (!t.startsWith('data:')) return;
          const data = t.slice(5).trim();
          if (data === '[DONE]') return;
          let j; try { j = JSON.parse(data); } catch { return; }
          if (j.error) throw contextError(j) || new HttpError(502, 'ai_error', 'Le fournisseur d\'IA a renvoyé une erreur.', { expose: true, detail: String(j.error.message || j.error).slice(0, 300) });
          if (j.usage) { use.out = Number(j.usage.completion_tokens) || use.out; use.in = Number(j.usage.prompt_tokens) || use.in; }
          if (llama) {
            Object.assign(use, readTimings(j.timings));
            const p = onProgress && !use.first ? readProgress(j.prompt_progress) : null;
            if (p) onProgress(p);
          }
          if (j.choices?.[0]?.finish_reason) stop = j.choices[0].finish_reason;
          const d = j.choices?.[0]?.delta || j.choices?.[0]?.message || {};
          note(d);
          const why = d.reasoning_content ?? d.reasoning;
          if (typeof why === 'string' && why) think1(why);
          for (const c of Array.isArray(d.tool_calls) ? d.tool_calls : []) {
            const x = callAt(Number.isInteger(c.index) ? c.index : calls.length);
            if (c.id) x.id = c.id;
            if (c.function?.name) x.name += c.function.name;
            const a = c.function?.arguments;
            if (typeof a === 'string') x.raw += a; else if (a && typeof a === 'object') x.args = a;
          }
          push(d.content || '');
        };
        try {
          for await (const chunk of res.body) {
            arm();
            buf += decoder.decode(chunk, { stream: true });
            let i;
            while ((i = buf.indexOf('\n')) !== -1) { line(buf.slice(0, i)); buf = buf.slice(i + 1); }
            if (text.length > MAX_CHAT_OUT) break;
          }
          line(buf);
          push('', true);
        } catch (e) {
          if (e instanceof HttpError) throw e;
          if (signal?.aborted) throw new HttpError(499, 'aborted', 'Requête annulée.', { expose: true });
          if (ctrl.signal.aborted) throw new HttpError(504, 'ai_timeout', 'Le fournisseur d\'IA n\'a pas répondu à temps.', { expose: true });
          throw new HttpError(502, 'ai_unreachable', 'Impossible de joindre le fournisseur d\'IA : vérifie l\'adresse.', { expose: true, detail: e.cause?.code || e.message });
        }
      }
      const ms = Date.now() - t0;
      // modèle chargé à la demande par le routeur : ses vraies valeurs sont connues maintenant
      if (llama && !ctxMax) {
        this.llama.refresh(this.llamaConf(s));
        use.ctxMax = (await this.llama.known(this.llamaConf(s)))?.ctx || null;
      }
      const usage = usageOf(use, { text, ms, end: Date.now() });
      // finie toute seule pile à la limite, ou serveur qui décale son contexte (--context-shift) : pas « arrêtée »
      if (usage.ctxFull && ((stop && stop !== 'length') || usage.ctxUsed > usage.ctxMax)) { delete usage.ctxFull; usage.ctxUsed = Math.min(usage.ctxUsed, usage.ctxMax); }
      // temps avant le premier morceau (réflexion ou texte) : ce que met le fournisseur à « démarrer »
      usage.ttfbMs = use.first ? Math.max(0, use.first - t0) : ms;
      this.noteUsage({ kind: 'chat', provider: s.provider, model: s.model, ...usage });
      thinkInfo.got = !!thought;
      thinkInfo.fields = [...seen];
      // balise Gemma 4 : réflexion reçue = elle marche ; « thought » collé au texte = la passerelle efface les balises
      if (useTag) {
        const leak = !thought && /^\s*(<\|think\|>|thought\b)/i.test(text);
        const state = thought ? 'ok' : leak ? 'leak' : 'none';
        thinkInfo.tag = state;
        if (state !== tagState && !this.managedByEnv) { this.data.thinkTag[thinkKey] = state; this.save().catch(() => {}); }
        if (leak) { text = text.replace(/^\s*(<\|think\|>\s*)?thought\s*/i, ''); }
      }
      const toolCalls = calls.filter((c) => c?.name).map((c, i) => {
        let args = c.args;
        let broken = null; // arguments coupés par la limite de longueur : l'outil sauve ce qu'il peut
        if (!args) { try { args = JSON.parse(c.raw || '{}'); } catch { args = {}; broken = c.raw; } }
        return { id: c.id || `call_${i + 1}`, name: c.name, args: args && typeof args === 'object' ? args : {}, ...(broken ? { broken } : {}) };
      });
      // coupée par la limite de tokens (ou par la taille max du texte) : l'appelant peut demander la suite
      // … sauf si c'est le contexte qui est plein : demander la suite ne ferait qu'une erreur
      const truncated = !toolCalls.length && !usage.ctxFull && (stop === 'length' || stop === 'max_tokens' || text.length > MAX_CHAT_OUT);
      return { text, thought, ms, model: s.model, provider: s.provider, usage, thinkInfo, toolCalls, toolsRefused, truncated, stop };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  // Liste des modèles du fournisseur (pour le menu des réglages). Accepte des réglages pas encore enregistrés.
  // v0.17.8 : modèles du fournisseur pour le menu de la barre de saisie (gardés 5 min)
  async chatModels() {
    const s = this.chatSettings();
    const key = `${s.provider}|${s.url}|${s.model}|${s.key ? 1 : 0}`;
    if (this._models?.key === key && Date.now() - this._models.at < 300000) return this._models.list;
    let list = [];
    try { list = (await this.models({})).models || []; } catch { list = []; }
    const cur = s.model;
    if (cur && !list.includes(cur)) list.unshift(cur);
    this._models = { key, at: Date.now(), list: list.slice(0, 80) };
    return this._models.list;
  }

  // Mode routeur de llama.cpp : { modèle: 'loaded' | 'unloaded' | 'loading' | … } ; {} sinon.
  async modelStates() {
    const s = this.chatSettings();
    if (!this.provider(s)?.llama || !this.configured(s)) return {};
    const i = await this.llama.known(this.llamaConf(s));
    return i?.router ? Object.fromEntries(i.models.map((m) => [m.id, m.failed ? 'failed' : m.status])) : {};
  }

  async models(draft = {}) {
    const s = this.draft(draft);
    const p = this.provider(s);
    if (!p) throw badRequest('Fournisseur inconnu.', 'bad_provider');
    const base = this.baseUrl(s);
    if (!validUrl(base)) throw badRequest('Adresse invalide : elle doit commencer par http:// ou https://.', 'bad_url');
    await assertServiceUrl(base);
    if (p.kind === 'ollama') {
      const out = await this.call(`${base}/api/tags`, { method: 'GET', s });
      return { models: (out.models || []).map((m) => m.name || m.model).filter(Boolean).sort() };
    }
    const url = !s.url || cleanUrl(s.url) === cleanUrl(p.url) ? (p.modelsUrl || `${this.apiUrl(s)}/models`) : `${this.apiUrl(s)}/models`;
    const out = await this.call(url, { method: 'GET', s });
    return { models: (out.data || out.models || []).filter((m) => !p.llama || m?.status?.value !== 'incomplete').map((m) => (typeof m === 'string' ? m : m.id || m.name)).filter(Boolean).sort() };
  }

  // Réglages du formulaire (pas encore enregistrés) par-dessus ceux enregistrés, pour « Tester » et la liste des modèles.
  draft(body = {}) {
    if (this.managedByEnv) return this.envSettings;
    const s = { ...this.data };
    if (PROVIDERS[body.provider]) { if (body.provider !== s.provider) { s.key = ''; s.url = ''; } s.provider = body.provider; }
    if (typeof body.url === 'string') {
      const u = cleanUrl(body.url);
      if (u !== cleanUrl(s.url) && !(typeof body.key === 'string' && body.key.trim())) s.key = '';
      s.url = u;
    }
    if (typeof body.model === 'string') s.model = body.model.trim();
    if (typeof body.key === 'string' && body.key.trim()) s.key = body.key.trim();
    return s;
  }

  async test(draft = {}) {
    const s = this.draft(draft);
    const sample = { prefix: 'function add(a, b) {\n  return ', suffix: '\n}\n', file: 'test.js', language: 'javascript' };
    if (!this.configured(s)) throw badRequest(this.provider(s)?.key && !s.key ? 'Ce fournisseur demande une clé API.' : 'Choisis un modèle et une adresse.', 'ai_incomplete');
    await assertServiceUrl(this.baseUrl(s));
    return { ok: true, ...(await this.complete(sample, { settings: s })) };
  }
}
