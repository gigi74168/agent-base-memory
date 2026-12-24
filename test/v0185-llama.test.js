// v0.18.5 : fournisseur llama.cpp (llama-server). Contexte réel, vitesses, cache, slots, mode routeur,
// /infill, erreurs claires ; et le vrai contexte d'Ollama. Le faux serveur suit la doc et les réponses
// relevées sur un vrai llama-server (test/fake-llama.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer, tmpDir, quiet } from './helpers.js';
import { fakeLlama } from './fake-llama.js';
import { CodeAI, PROVIDERS } from '../src/codeai.js';
import { llamaRoot, readTimings, readProgress, contextError, readMetrics, contextFull } from '../src/llamacpp.js';
import { totp } from '../src/totp.js';

const lines = (t) => t.trim().split('\n').map((l) => JSON.parse(l));
const M = '/models/qwen2.5-coder-7b-Q4_K_M.gguf';
async function setup(over, data = {}) {
  const f = fakeLlama(over);
  const url = await f.listen();
  const ai = await new CodeAI(await tmpDir(), { env: {}, log: quiet }).init();
  Object.assign(ai.data, { enabled: true, chatEnabled: true, provider: 'llamacpp', url, model: M, ...data });
  return { f, url, ai, chat: (o = {}) => ai.chat([{ role: 'user', content: 'salut' }], o) };
}
const got = (f, path) => f.calls.filter((c) => c.path === path);

test('petites fonctions : adresse avec ou sans /v1, timings, progression, erreurs', () => {
  assert.equal(PROVIDERS.llamacpp.key, false);
  for (const u of ['http://nas:8080', 'http://nas:8080/', 'http://nas:8080/v1', 'http://nas:8080/v1/']) assert.equal(llamaRoot(u), 'http://nas:8080');
  assert.equal(llamaRoot('http://nas/llm/v1'), 'http://nas/llm');
  // exemple de la doc (« Timings and context usage ») : contexte = prompt_n + cache_n + predicted_n
  const t = readTimings({ cache_n: 236, prompt_n: 1, prompt_ms: 30.958, prompt_per_second: 32.3, predicted_n: 35, predicted_ms: 661.064, predicted_per_second: 52.94 });
  assert.equal(t.ctxUsed, 272); assert.equal(t.in, 237); assert.equal(t.cached, 236); assert.equal(t.tps, 52.94);
  assert.equal(readTimings(undefined), null);
  assert.equal(readTimings({}), null);
  assert.deepEqual(readProgress({ total: 100, cache: 20, processed: 60, time_ms: 7 }), { total: 100, done: 60, cached: 20, ms: 7 });
  assert.equal(readProgress(null), null);
  assert.equal(contextError('{"error":{"message":"autre","type":"invalid_request_error"}}'), null);
  assert.equal(contextError('pas du json'), null);
  assert.equal(contextError({ error: { type: 'exceed_context_size_error', n_prompt_tokens: 9, n_ctx: 8 } }).detail, '9 / 8 tokens');
  assert.equal(contextError({ error: { code: 'context_length_exceeded', message: 'too long' } }).code, 'ai_context');
  assert.equal(readMetrics('rien'), null);
  assert.equal(contextFull(4095, 4096), true);
  assert.equal(contextFull(4000, 4096), false);
  assert.equal(contextFull(10, null), false);
});

test('chat : vraies vitesses, cache, contexte utilisé et maximum, progression du prompt', async () => {
  const { f, url, ai, chat } = await setup({ prompt: 3000, cached: 1000 }, { key: 'k' });
  ai.data.url = `${url}/v1`;
  try {
    const prog = [];
    const out = await chat({ onProgress: (p) => prog.push(p) });
    assert.equal(out.text, 'Bonjour Paul');
    assert.equal(out.provider, 'llamacpp');
    const u = out.usage;
    assert.equal(u.estimated, false);
    assert.deepEqual([u.out, u.in, u.cached, u.tps, u.promptTps, u.ctxUsed, u.ctxMax, u.ctxFull], [8, 3000, 1000, 33.3, 20000, 3008, 4096, undefined]);
    assert.deepEqual(prog.map((p) => p.done), [1000, 1500, 3000]);
    const c = got(f, '/v1/chat/completions')[0];
    assert.equal(c.auth, 'Bearer k');
    assert.equal(c.body.return_progress, true);
    assert.deepEqual(c.body.chat_template_kwargs, { enable_thinking: true });
    // 4 096 - 3 000 - 1 : la réponse ne dépasse pas la place restante
    assert.equal(c.body.max_tokens, 1095);
    // un petit appel « sans réflexion » le dit au serveur
    await chat({ think: false });
    assert.deepEqual(got(f, '/v1/chat/completions')[1].body.chat_template_kwargs, { enable_thinking: false });
    // regarder le contexte ne lit ni /slots ni /metrics
    assert.equal(got(f, '/slots').length + got(f, '/metrics').length, 0);
  } finally { await f.close(); }
});

test('chat : serveur plus ancien (compte par /apply-template et /tokenize) ou qui ne compte pas', async () => {
  const { f, chat, ai } = await setup({ prompt: 4000, count: false });
  try {
    await chat();
    assert.equal(got(f, '/v1/chat/completions')[0].body.max_tokens, 95);
    assert.equal(got(f, '/tokenize').length, 1);
    // grand contexte : inutile de compter
    f.opt.nCtx = 131072; f.opt.nTrain = 131072; ai.llama.forget(); f.calls.length = 0;
    await chat({ maxTokens: 500 });
    assert.equal(got(f, '/v1/chat/completions')[0].body.max_tokens, 500);
    assert.equal(f.calls.filter((c) => /tokens|tokenize/.test(c.path)).length, 0);
  } finally { await f.close(); }
});

test('contexte dépassé : message clair, sans retirer la réflexion ni les outils', async () => {
  const { f, chat, ai } = await setup({ prompt: 5000 });
  const tools = [{ type: 'function', function: { name: 'x', parameters: {} } }];
  try {
    await assert.rejects(chat({ tools }), (e) => e.code === 'ai_context' && /trop longue/.test(e.message) && e.detail === '5000 / 4096 tokens');
    assert.equal(got(f, '/v1/chat/completions').length, 1);
    assert.equal(ai.noThink.size + ai.noTools.size, 0);
    // la même chose au milieu du flux
    Object.assign(f.opt, { prompt: 20, failMid: true });
    await assert.rejects(chat(), (e) => e.code === 'ai_context');
    f.opt.failMid = false;
    // contexte rempli par la réponse : pas de « continue » qui échouerait
    Object.assign(f.opt, { prompt: 4000, out: 95, stop: 'length' });
    const out = await chat();
    assert.equal(out.usage.ctxFull, true);
    assert.equal(out.truncated, false);
    f.opt.out = 20;
    assert.equal((await chat()).truncated, true);
  } finally { await f.close(); }
});

test('état du serveur : valeurs, points d\'accès coupés, clé, chargement, injoignable', async () => {
  const { f, url, ai } = await setup({ busy: 1 });
  try {
    let i = await ai.serverInfo();
    assert.equal(i.state, 'ready');
    assert.deepEqual([i.ctx, i.ctxTrain, i.model.quant, i.model.params, i.model.size], [4096, 32768, 'Q4_K - Medium', 7615616512, 4683073536]);
    assert.deepEqual([i.vision, i.tools, i.think], [false, true, true]);
    assert.deepEqual([i.slots.total, i.slots.busy, i.slots.list[1].used], [2, 1, 2000]);
    assert.deepEqual([i.metrics.promptTps, i.metrics.genTps], [900, 50]);
    // rien de privé : prompts des slots, chemin du modèle, code de connexion
    assert.doesNotMatch(JSON.stringify(i), /privé|\/home\/paul|CODE-SECRET/);
    Object.assign(f.opt, { slots: false, metrics: false });
    i = await ai.serverInfo();
    assert.deepEqual(i.endpoints, { props: 'ok', slots: 'off', metrics: 'off' });
    assert.equal(i.slots.total, 2);
    assert.equal(i.slots.busy, null);
    // /props coupé : le contexte vient de la liste des modèles, les capacités restent inconnues
    Object.assign(f.opt, { props: false, slots: true });
    i = await ai.serverInfo();
    assert.deepEqual([i.state, i.ctx, i.tools, i.endpoints.props, i.endpoints.metrics], ['ready', 4096, null, 'off', 'off']);
    Object.assign(f.opt, { props: true, sleeping: true }); f.calls.length = 0;
    i = await ai.serverInfo();
    assert.equal(i.state, 'sleeping');
    assert.equal(got(f, '/slots').length, 0, 'lire /slots réveillerait le modèle');
    f.opt.loading = true;
    assert.equal((await ai.serverInfo()).state, 'loading');
    await assert.rejects(ai.chat([{ role: 'user', content: 'x' }]), (e) => e.code === 'ai_loading');
    Object.assign(f.opt, { loading: false, sleeping: false, key: 'bonne' });
    assert.equal((await ai.serverInfo()).state, 'auth');
    assert.equal((await ai.serverInfo({ url, key: 'bonne' })).state, 'ready');
    assert.equal((await ai.serverInfo({ url: 'http://127.0.0.1:9' })).state, 'unreachable');
    await assert.rejects(ai.serverInfo({ provider: 'ollama' }), (e) => e.status === 400);
  } finally { await f.close(); }
  const other = http.createServer((q, r) => { r.writeHead(404); r.end('non'); });
  await new Promise((r) => other.listen(0, '127.0.0.1', r));
  assert.equal((await ai.serverInfo({ url: `http://127.0.0.1:${other.address().port}` })).state, 'not_llama');
  other.close();
});

test('mode routeur : liste et états, sans charger de modèle ; vrai contexte après la 1re réponse', async () => {
  const { f, ai, chat } = await setup({ router: true }, { model: 'gemma-vision' });
  try {
    let i = await ai.serverInfo();
    assert.deepEqual([i.router, i.state, i.vision, i.maxLoaded], [true, 'unloaded', true, 4]);
    assert.deepEqual(i.models.map((m) => [m.id, m.status, m.ctx]), [['qwen-coder', 'loaded', 4096], ['gemma-vision', 'unloaded', 32768]]);
    assert.doesNotMatch(JSON.stringify(i), /secret-du-routeur/);
    assert.deepEqual(await ai.modelStates(), { 'qwen-coder': 'loaded', 'gemma-vision': 'unloaded' });
    assert.equal(f.opt.status['gemma-vision'], 'unloaded');
    assert.deepEqual((await ai.models()).models, ['gemma-vision', 'qwen-coder']);
    const out = await chat();
    assert.equal(out.usage.ctxMax, 4096);
    assert.equal((await ai.contextInfo()).max, 4096);
    i = await ai.serverInfo();
    assert.equal(i.state, 'ready');
    assert.equal(i.slots.total, 2);
    for (const c of f.calls.filter((x) => x.method === 'GET' && x.query)) assert.match(c.query, /autoload=false/);
  } finally { await f.close(); }
});

test('prédiction : /infill, ou repli sur le chat (retenu) si le modèle ne sait pas', async () => {
  const { f, ai } = await setup({});
  const ask = () => ai.complete({ prefix: 'const s = ', suffix: '\n}', file: 'a.js' });
  try {
    let u = null; ai.onUsage = (x) => { u = x; };
    assert.equal((await ask()).text, 'a + b;');
    const b = got(f, '/infill')[0].body;
    assert.deepEqual([b.input_prefix, b.input_suffix, b.n_predict, b.stream], ['const s = ', '\n}', 128, false]);
    assert.equal(u.estimated, false);
    assert.equal(u.tps, 33.3);
    f.opt.infill = false;
    assert.equal((await ask()).text, 'a - b;');
    assert.deepEqual(got(f, '/v1/chat/completions')[0].body.chat_template_kwargs, { enable_thinking: false });
    await ask();
    assert.equal(got(f, '/infill').length, 2, 'le refus est retenu');
    assert.equal((await ai.serverInfo()).infill, false);
  } finally { await f.close(); }
});

test('Ollama : vrai contexte lu dans /api/ps, sinon num_ctx du modèle', async () => {
  let ps = [{ name: 'llama3:latest', model: 'llama3:latest', context_length: 16384 }];
  let params = 'stop "x"\nnum_ctx                        8192';
  const srv = http.createServer((q, r) => {
    r.writeHead(200, { 'Content-Type': 'application/json' });
    r.end(JSON.stringify(q.url === '/api/ps' ? { models: ps } : { parameters: params, model_info: { 'general.architecture': 'llama', 'llama.context_length': 131072 } }));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const ai = await new CodeAI(await tmpDir(), { env: {}, log: quiet }).init();
  Object.assign(ai.data, { chatEnabled: true, provider: 'ollama', url: `http://127.0.0.1:${srv.address().port}`, model: 'llama3' });
  try {
    assert.deepEqual(await ai.contextInfo(), { max: 16384, train: null, state: 'ready' });
    ps = [];
    assert.deepEqual(await ai.contextInfo(), { max: 8192, train: 131072, state: 'unloaded' });
    params = '';
    assert.equal((await ai.contextInfo()).max, null, 'le contexte d\'entraînement n\'est pas celui utilisé');
    ai.data.provider = 'openai'; ai.data.key = 'k';
    assert.equal((await ai.contextInfo()).max, null);
  } finally { srv.close(); }
});

test('routes : /ai/chat, /ai/context, /code-ai/server ; droits et secrets', async () => {
  const f = fakeLlama({ key: 'ma-cle', prompt: 3000, cached: 1000, router: true });
  const url = await f.listen();
  const s = await startServer();
  try {
    let r = await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'llamacpp', url: `${url}/v1`, key: 'ma-cle', model: 'qwen-coder', chatEnabled: true, webOff: true } });
    assert.equal(r.status, 200);
    assert.equal(r.json.url, url);
    r = await s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'salut' }] } });
    const ev = lines(r.text);
    assert.equal(ev.filter((o) => o.type === 'prompt').length, 3);
    const { usage } = ev.at(-1);
    assert.deepEqual([usage.tokens, usage.tps, usage.prompt, usage.cached, usage.promptTps, usage.ctxUsed, usage.ctxMax, usage.estimated], [8, 33.3, 3000, 1000, 20000, 3008, 4096, false]);
    // gardé avec la discussion
    r = await s.req('POST', '/api/v1/chats', { body: { messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b', usage: { ...usage, ctxFull: true, autre: 1 } }] } });
    const kept = (await s.req('GET', `/api/v1/chats/${r.json.id}`)).json.messages[1].usage;
    assert.deepEqual([kept.ctxUsed, kept.ctxMax, kept.promptTps, kept.ctxFull, kept.autre], [3008, 4096, 20000, true, undefined]);
    assert.deepEqual((await s.req('GET', '/api/v1/ai/context')).json, { max: 4096, train: 32768, state: 'ready' });
    assert.equal((await s.req('GET', '/api/v1/ai/context?model=inconnu')).json.max, 4096);
    assert.equal((await s.req('GET', '/api/v1/ai/models')).json.states['gemma-vision'], 'unloaded');
    r = await s.req('POST', '/api/v1/code-ai/server', { body: {} });
    assert.equal(r.json.model.id, 'qwen-coder');
    assert.doesNotMatch(r.text, /ma-cle|CODE-SECRET|\/home\/paul/);
    // personne invitée : la jauge, rien d'autre
    const inv = await s.req('POST', '/api/v1/members', { body: { username: 'lea' } });
    const token = inv.json.invite;
    const st = await s.req('POST', '/api/auth/invite', { useCookie: false, body: { token, password: 'mot-de-passe-lea' } });
    const ok = await fetch(`${s.base}/api/auth/invite/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, code: totp(st.json.secret) }) });
    const headers = { Cookie: ok.headers.getSetCookie().find((c) => c.startsWith('abm_session=')).split(';')[0], 'X-ABM': '1' };
    const as = (m, u, body) => s.req(m, u, { useCookie: false, headers, body });
    assert.equal((await as('GET', '/api/v1/ai/context')).status, 403, 'IA pas ouverte à ce compte');
    await s.req('PUT', `/api/v1/members/${inv.json.id}`, { body: { ai: true } });
    assert.deepEqual((await as('GET', '/api/v1/ai/context')).json, { max: 4096, train: 32768, state: 'ready' });
    assert.equal((await as('GET', '/api/v1/ai/models')).json.states, undefined);
    assert.equal((await as('POST', '/api/v1/code-ai/server', {})).status, 403);
  } finally { await s.close(); await f.close(); }
});
