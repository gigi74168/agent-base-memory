// v0.13.2 : vitesse de l'IA (tok/s) par fournisseur et modèle, 👍 / 👎 sous les réponses (+ commentaire),
// documents de l'IA (aperçu + « Modifier avec l'IA ») gardés dans la discussion.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer, tmpDir, quiet } from './helpers.js';
import { usageOf, CodeAI } from '../src/codeai.js';
import { StatsStore } from '../src/stats.js';

const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`)));
const shut = (srv) => new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); });
const lines = (t) => t.trim().split('\n').map((l) => JSON.parse(l));

test('usageOf : tokens donnés par le fournisseur, ou estimés depuis le texte', () => {
  const given = usageOf({ out: 100, in: 20, genNs: 2e9 }, { text: 'x', ms: 2500 });
  assert.deepEqual(given, { out: 100, in: 20, genMs: 2000, ms: 2500, tps: 50, estimated: false });
  const est = usageOf({}, { text: 'Bonjour, voici une réponse assez longue pour compter.', ms: 1000 });
  assert.equal(est.estimated, true);
  assert.ok(est.out > 0);
  assert.equal(est.genMs, 1000);
  // sans temps de génération : depuis le premier morceau reçu
  const first = usageOf({ out: 30, first: 1000 }, { ms: 5000, end: 1600 });
  assert.equal(first.genMs, 600);
  assert.equal(first.tps, 50);
  // tout le texte arrivé d'un bloc (599 tokens en 5 ms sur 21,4 s) : on prend la durée totale
  const block = usageOf({ out: 599, first: 21395 }, { ms: 21400, end: 21400 });
  assert.equal(block.genMs, 21400);
  assert.equal(block.tps, 28);
  assert.equal(usageOf({}, { text: '', ms: 0 }).tps, 0);
});

// faux fournisseur : Ollama (NDJSON avec eval_count) ou OpenAI (SSE avec usage)
function fakeAI(kind) {
  const seen = [];
  const srv = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    seen.push({ path: req.url, body: JSON.parse(body || '{}') });
    if (kind === 'ollama') {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      res.write(`${JSON.stringify({ message: { content: 'Salut ' }, done: false })}\n`);
      res.write(`${JSON.stringify({ message: { content: 'Paul' }, done: false })}\n`);
      return res.end(`${JSON.stringify({ message: { content: '' }, done: true, eval_count: 40, prompt_eval_count: 12, eval_duration: 800e6 })}\n`);
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Salut' } }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ choices: [], usage: { completion_tokens: 25, prompt_tokens: 9 } })}\n\n`);
    res.end('data: [DONE]\n\n');
  });
  return { srv, seen };
}

test('chat Ollama : tokens et vitesse lus dans la réponse, envoyés aux stats', async () => {
  const { srv } = fakeAI('ollama');
  const url = await listen(srv);
  const dir = await tmpDir();
  try {
    const ai = await new CodeAI(dir, { env: {}, log: quiet }).init();
    Object.assign(ai.data, { enabled: true, provider: 'ollama', url, model: 'llama3', chatEnabled: true });
    const got = [];
    ai.onUsage = (u) => got.push(u);
    const out = await ai.chat([{ role: 'user', content: 'hey' }]);
    assert.equal(out.text, 'Salut Paul');
    assert.equal(out.provider, 'ollama');
    assert.equal(out.usage.out, 40);
    assert.equal(out.usage.in, 12);
    assert.equal(out.usage.genMs, 800);
    assert.equal(out.usage.tps, 50);
    assert.equal(out.usage.estimated, false);
    assert.equal(got.length, 1);
    assert.equal(got[0].kind, 'chat');
    assert.equal(got[0].model, 'llama3');
  } finally { await shut(srv); }
});

test('chat OpenAI : demande les tokens en flux (include_usage) et les lit', async () => {
  const { srv, seen } = fakeAI('openai');
  const url = await listen(srv);
  const dir = await tmpDir();
  try {
    const ai = await new CodeAI(dir, { env: {}, log: quiet }).init();
    Object.assign(ai.data, { enabled: true, provider: 'openai', url, model: 'gpt-x', key: 'k', chatEnabled: true });
    const got = [];
    ai.onUsage = (u) => got.push(u);
    const out = await ai.chat([{ role: 'user', content: 'hey' }]);
    assert.equal(out.text, 'Salut');
    assert.deepEqual(seen.at(-1).body.stream_options, { include_usage: true });
    assert.equal(out.usage.out, 25);
    assert.equal(out.usage.estimated, false);
    assert.ok(out.usage.tps > 0);
    assert.equal(got[0].provider, 'openai');
    // un fournisseur qui le refuserait n'en reçoit pas la demande
    Object.assign(ai.data, { provider: 'custom' });
    await ai.chat([{ role: 'user', content: 'hey' }]);
    assert.equal(seen.at(-1).body.stream_options, undefined);
    assert.equal(got.at(-1).out, 25);
  } finally { await shut(srv); }
});

test('stats IA : tok/s par modèle et par fournisseur, notes, commentaires', async () => {
  const dir = await tmpDir();
  const st = await new StatsStore(dir, { log: quiet }).init();
  st.aiCall({ kind: 'chat', provider: 'ollama', model: 'llama3', out: 100, genMs: 2000, ms: 2500 });
  st.aiCall({ kind: 'complete', provider: 'ollama', model: 'llama3', out: 50, genMs: 1000, ms: 1200 });
  st.aiCall({ kind: 'chat', provider: 'openai', model: 'gpt-x', out: 300, genMs: 3000, ms: 3200, estimated: true });
  st.aiCall({ kind: 'chat', provider: 'openai', model: '' }); // sans modèle : ignoré
  st.aiRate({ id: 'a', rating: 'up', provider: 'ollama', model: 'llama3' });
  st.aiRate({ id: 'b', rating: 'down', comment: 'Pas la bonne source', provider: 'openai', model: 'gpt-x', who: 'paul' });
  st.aiRate({ id: 'c', rating: 'up', comment: 'ignoré pour un 👍', provider: 'openai', model: 'gpt-x' });
  const s = st.aiSummary({ days: 30 });
  const llama = s.models.find((m) => m.model === 'llama3');
  assert.equal(llama.calls, 2);
  assert.equal(llama.out, 150);
  assert.equal(llama.tps, 50);
  assert.equal(llama.total.chat, 1);
  assert.equal(llama.total.complete, 1);
  assert.equal(llama.up, 1);
  const gpt = s.models.find((m) => m.model === 'gpt-x');
  assert.equal(gpt.tps, 100);
  assert.equal(gpt.estimated, true);
  assert.equal(gpt.up, 1);
  assert.equal(gpt.down, 1);
  assert.equal(s.models.length, 2);
  assert.deepEqual(s.providers.map((p) => p.provider).sort(), ['ollama', 'openai']);
  assert.equal(s.providers.find((p) => p.provider === 'openai').tps, 100);
  assert.deepEqual(s.ratings, { up: 2, down: 1 });
  assert.deepEqual(s.comments.map((c) => c.comment), ['Pas la bonne source']);
  // une nouvelle note remplace l'ancienne ; null la retire
  st.aiRate({ id: 'b', rating: 'up', comment: 'x', provider: 'openai', model: 'gpt-x' });
  assert.deepEqual(st.aiSummary().ratings, { up: 3, down: 0 });
  assert.equal(st.aiSummary().comments.length, 0);
  st.aiRate({ id: 'b', rating: null });
  assert.deepEqual(st.aiSummary().ratings, { up: 2, down: 0 });
  // plafond : les plus anciennes notes partent
  for (let i = 0; i < 2010; i++) st.aiRate({ id: `n${i}`, rating: 'up', provider: 'p', model: 'm' });
  assert.equal(Object.keys(st.data.ai.ratings).length, 2000);
  // remise à zéro
  await st.reset();
  assert.deepEqual(st.aiSummary().models, []);
});

test('API : noter une réponse (👍 / 👎 + commentaire) et voir la carte IA des stats', async () => {
  const s = await startServer();
  const { srv } = fakeAI('ollama');
  const url = await listen(srv);
  try {
    // sans session : refusé
    assert.equal((await s.req('POST', '/api/v1/ai/rating', { body: { id: 'x', rating: 'up' }, useCookie: false })).status, 401);
    assert.equal((await s.req('GET', '/api/v1/stats/ai', { useCookie: false })).status, 401);
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'llama3', chatEnabled: true, webOff: true } });
    // une réponse : le « done » donne la vitesse et le fournisseur
    const out = lines((await s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'Salut' }], notes: false } })).text);
    const done = out.find((o) => o.type === 'done');
    assert.equal(done.provider, 'ollama');
    assert.equal(done.usage.tokens, 40);
    assert.equal(done.usage.tps, 50);
    assert.equal(done.usage.estimated, false);
    // notes invalides
    let r = await s.req('POST', '/api/v1/ai/rating', { body: { id: 'chat1:1:t', rating: 'bof' } });
    assert.equal(r.status, 400); assert.equal(r.json.error, 'bad_rating');
    r = await s.req('POST', '/api/v1/ai/rating', { body: { id: '../../x y', rating: 'up' } });
    assert.equal(r.status, 400); assert.equal(r.json.error, 'bad_rating');
    // 👎 avec commentaire
    r = await s.req('POST', '/api/v1/ai/rating', { body: { id: 'chat1:1:t', rating: 'down', comment: 'Trop long', provider: 'ollama', model: 'llama3' } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { ok: true, rating: 'down', comment: 'Trop long' });
    let st = (await s.req('GET', '/api/v1/stats/ai?days=7')).json;
    assert.equal(st.days, 7);
    const m = st.models.find((x) => x.model === 'llama3');
    assert.equal(m.provider, 'ollama');
    assert.equal(m.calls, 1);
    assert.equal(m.tps, 50);
    assert.equal(m.down, 1);
    assert.deepEqual(st.comments.map((c) => [c.comment, c.who]), [['Trop long', 'paul']]);
    // on change d'avis : 👍 remplace le 👎 ; null retire la note
    await s.req('POST', '/api/v1/ai/rating', { body: { id: 'chat1:1:t', rating: 'up', provider: 'ollama', model: 'llama3' } });
    st = (await s.req('GET', '/api/v1/stats/ai')).json;
    assert.deepEqual(st.ratings, { up: 1, down: 0 });
    r = await s.req('POST', '/api/v1/ai/rating', { body: { id: 'chat1:1:t', rating: null } });
    assert.deepEqual(r.json, { ok: true, rating: null, comment: '' });
    assert.deepEqual((await s.req('GET', '/api/v1/stats/ai')).json.ratings, { up: 0, down: 0 });
    // la remise à zéro des stats vide aussi la carte IA
    await s.req('DELETE', '/api/v1/stats');
    assert.deepEqual((await s.req('GET', '/api/v1/stats/ai')).json.models, []);
  } finally { await s.close(); await shut(srv); }
});

test('discussion : vitesse, note, commentaire et document à modifier sont gardés (et nettoyés)', async () => {
  const s = await startServer();
  try {
    const c = (await s.req('POST', '/api/v1/chats', { body: { title: 'Test' } })).json;
    const messages = [
      { role: 'user', content: 'Change la diapo 2', doc: { path: 'Cours/Réseaux.slides.md', text: '# A\n---\n# B' } },
      { role: 'user', content: 'piège', doc: { path: '../../etc/passwd', text: 'x' } },
      { role: 'assistant', content: 'Fait.', usage: { tokens: 42.4, ms: 2100, genMs: 1800, tps: 23.333, estimated: true }, model: 'llama3', provider: 'ollama', rating: 'down', comment: 'Pas ce que je voulais' },
      { role: 'assistant', content: 'Ok.', rating: 'up', comment: 'pas gardé pour un 👍', usage: { tokens: -5, tps: 'abc' } },
      { role: 'assistant', content: 'Bof.', rating: 'meh' },
    ];
    const r = await s.req('PATCH', `/api/v1/chats/${c.id}`, { body: { messages } });
    assert.equal(r.status, 200);
    const got = (await s.req('GET', `/api/v1/chats/${c.id}`)).json.messages;
    assert.deepEqual(got[0].doc, { path: 'Cours/Réseaux.slides.md', text: '# A\n---\n# B' });
    assert.equal(got[1].doc, undefined);
    assert.deepEqual(got[2].usage, { tokens: 42, ms: 2100, genMs: 1800, tps: 23.3, estimated: true });
    assert.equal(got[2].model, 'llama3');
    assert.equal(got[2].provider, 'ollama');
    assert.equal(got[2].rating, 'down');
    assert.equal(got[2].comment, 'Pas ce que je voulais');
    assert.equal(got[3].rating, 'up');
    assert.equal(got[3].comment, undefined);
    assert.deepEqual(got[3].usage, { tokens: 0, ms: 0, genMs: 0, tps: 0 });
    assert.equal(got[4].rating, undefined);
  } finally { await s.close(); }
});
