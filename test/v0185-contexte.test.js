// v0.18.5 : la discussion tient dans le vrai contexte (context-fit.js), son début reste stable pour le cache de
// llama-server, budget de réflexion, images, modèles chargés ou déchargés. Faux serveur : test/fake-llama.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, tmpDir, quiet } from './helpers.js';
import { fakeLlama } from './fake-llama.js';
import { CodeAI } from '../src/codeai.js';
import { CodeAgent } from '../src/code-tools.js';
import { buildConversation } from '../src/assistant.js';
import { stableStart, SteadyTools, shrink, ContextFit, LIVE, ASK, ADDED } from '../src/context-fit.js';

const lines = (t) => t.trim().split('\n').map((l) => JSON.parse(l));
const M = '/models/qwen2.5-coder-7b-Q4_K_M.gguf';
const tool = (name) => ({ type: 'function', function: { name, parameters: { type: 'object', properties: {} } } });
const chats = (f) => f.calls.filter((c) => c.path === '/v1/chat/completions').map((c) => c.body);
async function setup(over, data = {}) {
  const f = fakeLlama(over);
  const url = await f.listen();
  const ai = await new CodeAI(await tmpDir(), { env: {}, log: quiet }).init();
  Object.assign(ai.data, { enabled: true, chatEnabled: true, provider: 'llamacpp', url, model: M, ...data });
  return { f, ai };
}
async function app(over) {
  const f = fakeLlama(over);
  const url = await f.listen();
  const s = await startServer();
  await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'llamacpp', url, model: M, chatEnabled: true, webOff: true } });
  return { f, s, close: async () => { await s.close(); await f.close(); } };
}

test('début stable : consignes identiques, contexte devant la question, autres messages intacts', () => {
  const conv = (notes, q) => [{ role: 'system', content: `Consignes.\n\n${notes}`, [LIVE]: { text: notes, body: notes } }, { role: 'user', content: 'avant' }, { role: 'assistant', content: 'réponse' }, { role: 'user', content: q, [ASK]: true }];
  const a = conv('# Notes $& $1\nA', 'un');
  const [x, y] = [stableStart(a), stableStart(conv('# Notes\nB', 'deux'))];
  assert.deepEqual(x.slice(0, 3).map((m) => m.content), y.slice(0, 3).map((m) => m.content));
  assert.equal(x[0].content, 'Consignes.');
  assert.match(x[3].content, /# Notes \$& \$1\nA[\s\S]*---\n\nun$/);
  assert.match(a[0].content, /# Notes/, 'la liste de départ n\'est pas modifiée');
  assert.doesNotMatch(JSON.stringify(x), /LIVE|ASK/);
  const plain = [{ role: 'user', content: 'x' }];
  assert.equal(stableStart(plain), plain);
});

test('outils stables : un outil épuisé reste dans la liste tant que le modèle ne le redemande pas', () => {
  const s = new SteadyTools();
  const names = (l) => (l || []).map((t) => t.function.name);
  assert.deepEqual(names(s.next([tool('a'), tool('b')])), ['a', 'b']);
  s.called(['a']);
  assert.deepEqual(names(s.next([tool('b')])), ['a', 'b']);
  s.called(['b']);
  assert.deepEqual(names(s.next([tool('b')])), ['a', 'b']);
  s.called(['a']); // redemandé alors qu'il est épuisé
  assert.deepEqual(names(s.next([tool('b')])), ['b']);
  assert.equal(new SteadyTools().next(null), null);
});

test('raccourcir : du moins utile au plus utile, jamais les consignes ni la question', () => {
  const make = () => {
    const notes = `NOTES${'n'.repeat(8000)}`; const web = `WEB${'w'.repeat(6000)}`;
    return [
      { role: 'system', content: `Consignes.\n\n${notes}`, [LIVE]: { text: notes, body: notes } },
      { role: 'user', content: `vieux ${'v'.repeat(3000)}` }, { role: 'assistant', content: 'vieille réponse' },
      { role: 'user', content: `Ma question${web}`, [ASK]: true, [ADDED]: web },
      { role: 'assistant', content: null, reasoning_content: 'r'.repeat(2000), tool_calls: [{ id: '1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'a.js', content: 'c'.repeat(3000) }) } }] },
      { role: 'tool', tool_call_id: '1', content: `[1] Un titre\n${'t'.repeat(5000)}` },
      { role: 'assistant', content: null, reasoning_content: 'dernière', tool_calls: [{ id: '2', type: 'function', function: { name: 'x', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: '2', content: `DEBUT${'d'.repeat(9000)}FIN` },
    ];
  };
  let m = make();
  shrink(m, 1000);
  assert.equal(m[4].reasoning_content, undefined);
  assert.ok(m[5].content.length > 5000, 'le reste attend');
  m = make(); shrink(m, 6500);
  assert.match(m[5].content, /^\[1\] Un titre\n\[… 5\d+ characters/);
  assert.equal(m.length, 8);
  m = make(); shrink(m, 9500);
  const args = JSON.parse(m[4].tool_calls[0].function.arguments);
  assert.equal(args.path, 'a.js'); // les arguments restent du JSON valide
  assert.ok(args.content.length < 300);
  m = make(); shrink(m, 11500);
  assert.deepEqual(m.map((x) => x.role), ['system', 'user', 'assistant', 'tool', 'assistant', 'tool'], 'question et réponse partent ensemble');
  m = make(); shrink(m, 1e6);
  assert.match(m[0].content, /^Consignes\.\n\nNOTES/);
  assert.match(m[1].content, /^Ma questionWEB/);
  assert.match(m.at(-1).content, /^DEBUT[\s\S]*FIN$/);
  assert.equal(m.at(-2).reasoning_content, 'dernière');
  assert.ok(JSON.stringify(m).length < 7500);
  assert.equal(stableStart(m)[0].content, 'Consignes.', 'les notes raccourcies se déplacent toujours');
  assert.deepEqual(shrink([{ role: 'user', content: 'x'.repeat(9000) }], 100), { saved: 0, n: 0 });
});

test('historique : les plus vieux messages partent par 6, pour que le cache serve plusieurs fois', async () => {
  const store = { listNotes: () => [], search: async () => [], list: () => [] };
  const first = async (n) => {
    const messages = Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i}` }));
    return (await buildConversation(store, { messages, context: { off: true } })).messages[1].content;
  };
  const got = [];
  for (const n of [19, 21, 23, 25, 27, 29]) got.push(await first(n));
  assert.deepEqual(got, ['m0', 'm6', 'm6', 'm6', 'm12', 'm12']);
});

test('chat : même début d\'une question à l\'autre avec llama.cpp', async () => {
  const { f, s, close } = await app({ nCtx: 65536, nTrain: 65536 });
  try {
    await s.req('PUT', '/api/v1/notes/Serveurs.md', { body: { content: '# Serveurs\n\nMon NAS à la maison.' } });
    await s.req('PUT', '/api/v1/notes/Recette.md', { body: { content: '# Recette\n\nTarte aux pommes.' } });
    const history = [{ role: 'user', content: 'Parle de mes serveurs' }];
    await s.req('POST', '/api/v1/ai/chat', { body: { messages: history } });
    await s.req('POST', '/api/v1/ai/chat', { body: { messages: [...history, { role: 'assistant', content: 'ok' }, { role: 'user', content: 'Et la recette de tarte ?' }] } });
    const [a, b] = chats(f);
    assert.equal(a.messages[0].content, b.messages[0].content);
    assert.match(a.messages.at(-1).content, /Mon NAS[\s\S]*Parle de mes serveurs$/);
    assert.match(b.messages.at(-1).content, /Tarte aux pommes[\s\S]*Et la recette de tarte \?$/);
    assert.deepEqual(b.messages[1], { role: 'user', content: 'Parle de mes serveurs' });
    assert.deepEqual(a.tools, b.tools);
  } finally { await close(); }
});

test('longue réponse à outils : raccourcie avant de déborder, et la question reste entière', async () => {
  const reply = (body) => {
    const n = body.messages.filter((m) => m.role === 'tool').length;
    return n < 8 && body.tools ? { tools: [{ name: 'read_file', args: { path: `src/f${n}.js` } }] } : { text: 'Fini.' };
  };
  const { f, s, close } = await app({ nCtx: 16384, perToken: 3.5, replies: reply, thinkText: 'je lis ce fichier' });
  try {
    for (let i = 0; i < 8; i++) await s.req('PUT', `/api/v1/files/src/f${i}.js`, { body: { content: `// fichier ${i}\n${`const x${i} = 1;\n`.repeat(900)}` } });
    const r = await s.req('POST', '/api/v1/ai/chat', { body: { mode: 'code', context: { path: 'src/f0.js', language: 'javascript', content: 'const a = 1;\n' }, messages: [{ role: 'user', content: 'Lis tout le projet QUESTION' }] } });
    const end = lines(r.text).at(-1);
    assert.equal(end.type, 'done', r.text.slice(-300));
    assert.ok(end.usage.trimmed > 0);
    const all = chats(f);
    assert.ok(all.length >= 6, `${all.length} appels`);
    for (const b of all) {
      assert.match(b.messages.find((m) => m.role === 'user').content, /QUESTION$/);
      const used = JSON.stringify([b.messages, b.tools || '']).length / 3.5;
      assert.ok(used < 16384 * 0.8, `appel trop long : ${Math.round(used)}`);
    }
    // la réflexion revient au modèle pendant la réponse
    assert.ok(all[1].messages.some((m) => m.role === 'assistant' && m.reasoning_content === 'je lis ce fichier'));
    // pages et fichiers lus : annoncés comme libérés au prochain message
    assert.ok(end.usage.ctxTemp > 0 && end.usage.ctxTemp < end.usage.ctxUsed);
  } finally { await close(); }
});

test('« trop long » malgré tout : un seul nouvel essai avec les chiffres du serveur', async () => {
  // le comptage est coupé et le contexte annoncé est faux : seul le refus donne la vraie limite
  const { f, ai } = await setup({ nCtx: 4096, perToken: 2, count: false });
  try {
    ai.contextInfo = async () => ({ max: 100000 });
    ai.countChat = async () => null;
    const notes = 'n'.repeat(20000);
    const msgs = [{ role: 'system', content: `C\n\n${notes}`, [LIVE]: { text: notes, body: notes } }, { role: 'user', content: 'Q', [ASK]: true }];
    const fit = new ContextFit({ codeAI: ai });
    await fit.before(msgs, null);
    assert.equal(fit.trimmed, 0);
    const e = await ai.chat(msgs).then(() => null, (x) => x);
    assert.equal(e.code, 'ai_context');
    assert.equal(e.max, 4096);
    assert.equal(await fit.refused(e, msgs, null), true);
    assert.equal((await ai.chat(msgs)).text, 'Bonjour Paul');
    assert.equal(await fit.refused(e, msgs, null), false, 'jamais en boucle');
    assert.equal(await new ContextFit({ codeAI: ai }).refused(Object.assign(new Error('x'), { code: 'ai_error' }), msgs, null), false);
  } finally { await f.close(); }
});

test('contexte plein en pleine réponse : fait de la place et continue, une fois', async () => {
  const { f, s, close } = await app({ nCtx: 8192, perToken: 4, out: 'full', replies: (b, n) => { f2.opt.stop = n === 1 ? 'length' : 'stop'; f2.opt.out = 8; return { text: n === 1 ? 'Début ' : 'et fin.' }; } });
  const f2 = f;
  try {
    const old = Array.from({ length: 6 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `${i} ${'z'.repeat(2500)}` }));
    const r = await s.req('POST', '/api/v1/ai/chat', { body: { messages: [...old, { role: 'user', content: 'raconte' }] } });
    const ev = lines(r.text);
    assert.equal(ev.filter((o) => o.type === 'delta').map((o) => o.text).join(''), 'Début et fin.');
    assert.equal(ev.at(-1).usage.ctxFull, undefined);
    assert.ok(ev.at(-1).usage.trimmed > 0);
    assert.equal(chats(f).length, 2);
  } finally { await close(); }
});

test('réflexion : budget envoyé, et rendue au modèle seulement à llama.cpp et Ollama', async () => {
  const { f, ai } = await setup({ nCtx: 4096, prompt: 2000 });
  try {
    await ai.chat([{ role: 'user', content: 'x' }]);
    const b = chats(f)[0];
    assert.ok(b.thinking_budget_tokens > 0 && b.thinking_budget_tokens < b.max_tokens);
    assert.ok(b.max_tokens - b.thinking_budget_tokens >= Math.floor(b.max_tokens / 2));
    assert.ok(b.reasoning_budget_message);
    await ai.chat([{ role: 'user', content: 'x' }], { think: false });
    assert.equal(chats(f)[1].thinking_budget_tokens, undefined);
    const call = [{ id: '1', name: 'x', args: { a: 1 } }];
    assert.equal(ai.toolTurn('', call, 'idée').reasoning_content, 'idée');
    ai.data.provider = 'ollama';
    assert.equal(ai.toolTurn('', call, 'idée').thinking, 'idée');
    ai.data.provider = 'openai';
    assert.doesNotMatch(JSON.stringify(ai.toolTurn('', call, 'idée')), /idée/);
  } finally { await f.close(); }
});

test('images : le serveur dit s\'il les voit ; sinon message clair, sans retirer outils ni réflexion', async () => {
  const { f, ai } = await setup({});
  const agent = () => { const a = Object.create(CodeAgent.prototype); Object.assign(a, { codeAI: ai, model: '' }); return a; };
  try {
    assert.equal(await ai.seesImages(), false);
    assert.equal(await agent().vision(), false);
    await assert.rejects(ai.chat([{ role: 'user', content: 'x', images: ['data:image/jpeg;base64,AAAA'] }], { tools: [tool('x')] }), (e) => e.code === 'ai_no_images' && /--mmproj/.test(e.message));
    assert.equal(ai.noThink.size + ai.noTools.size, 0);
    f.opt.vision = true; ai.llama.forget();
    assert.equal(await agent().vision(), true);
    assert.equal((await ai.chat([{ role: 'user', content: 'x', images: ['data:image/jpeg;base64,AAAA'] }])).text, 'Bonjour Paul');
  } finally { await f.close(); }
});

test('mode routeur : charger et décharger, réservé au propriétaire, modèles du serveur seulement', async () => {
  const { f, s, close } = await app({ router: true });
  const set = (body, o = {}) => s.req('POST', '/api/v1/code-ai/server/model', { body, ...o });
  try {
    assert.equal((await set({ target: 'gemma-vision', load: true })).status, 200);
    assert.equal(f.opt.status['gemma-vision'], 'loaded');
    assert.equal((await set({ target: 'gemma-vision', load: true })).status, 200, 'déjà chargé : rien à dire');
    assert.equal((await set({ target: 'gemma-vision', load: false })).status, 200);
    assert.equal(f.opt.status['gemma-vision'], 'unloaded');
    assert.equal((await set({ target: '../autre', load: true })).status, 400);
    assert.equal((await set({ target: 'qwen-coder' }, { useCookie: false })).status, 401);
    f.opt.router = false;
    assert.equal((await set({ target: 'qwen-coder', load: true })).status, 400);
  } finally { await close(); }
});
