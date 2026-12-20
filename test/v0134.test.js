// v0.13.4 : mode réflexion (think) des modèles qui savent réfléchir (Gemma 4, Qwen 3, DeepSeek R1…).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer, tmpDir, quiet } from './helpers.js';
import { CodeAI, cleanCompletion } from '../src/codeai.js';

const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`)));
const shut = (srv) => new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); });
const lines = (t) => t.trim().split('\n').map((l) => JSON.parse(l));

// faux Ollama : un modèle qui réfléchit (champ « thinking ») et un qui refuse « think »
function fakeOllama() {
  const seen = [];
  const srv = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const b = JSON.parse(body || '{}');
    seen.push(b);
    if (b.model === 'llama3' && b.think) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: '"llama3" does not support thinking' }));
    }
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    if (b.think) {
      res.write(`${JSON.stringify({ message: { content: '', thinking: 'Paul veut ' }, done: false })}\n`);
      res.write(`${JSON.stringify({ message: { content: '', thinking: 'un bonjour.' }, done: false })}\n`);
    }
    res.write(`${JSON.stringify({ message: { content: 'Bonjour' }, done: false })}\n`);
    return res.end(`${JSON.stringify({ message: { content: '' }, done: true, eval_count: 20, eval_duration: 400e6 })}\n`);
  });
  return { srv, seen };
}

test('Ollama : think demandé, réflexion à part, réglage et modèle sans réflexion', async () => {
  const { srv, seen } = fakeOllama();
  const url = await listen(srv);
  const dir = await tmpDir();
  try {
    const ai = await new CodeAI(dir, { env: {}, log: quiet }).init();
    Object.assign(ai.data, { enabled: true, provider: 'ollama', url, model: 'gemma4:e4b', chatEnabled: true });
    assert.equal(ai.status().chatThink, true); // activé par défaut
    const th = [];
    let out = await ai.chat([{ role: 'user', content: 'hey' }], { onThink: (t) => th.push(t) });
    assert.equal(seen.at(-1).think, true);
    assert.equal(out.text, 'Bonjour');
    assert.equal(out.thought, 'Paul veut un bonjour.');
    assert.deepEqual(th, ['Paul veut ', 'un bonjour.']);
    // petit appel sans réflexion (plan des recherches)
    out = await ai.chat([{ role: 'user', content: 'hey' }], { think: false });
    // v0.17.6 : on le dit à Ollama (sinon un modèle qui réfléchit par défaut le fait quand même)
    assert.equal(seen.at(-1).think, false);
    assert.equal(out.thought, '');
    // coupé dans les réglages
    await ai.update({ chatThink: false });
    assert.equal(ai.status().chatThink, false);
    await ai.chat([{ role: 'user', content: 'hey' }]);
    assert.equal(seen.at(-1).think, undefined);
    await ai.update({ chatThink: true });
    // modèle qui ne sait pas réfléchir : relancé sans think, puis plus redemandé
    Object.assign(ai.data, { model: 'llama3' });
    const n = seen.length;
    out = await ai.chat([{ role: 'user', content: 'hey' }]);
    assert.equal(out.text, 'Bonjour');
    assert.equal(seen.length, n + 2);
    assert.equal(seen.at(-2).think, true);
    assert.equal(seen.at(-1).think, undefined);
    await ai.chat([{ role: 'user', content: 'hey' }]);
    assert.equal(seen.length, n + 3);
    assert.equal(seen.at(-1).think, undefined);
  } finally { await shut(srv); }
});

test('OpenAI compatible : reasoning_content et balises de réflexion (même coupées entre deux morceaux)', async () => {
  const pieces = [
    { reasoning_content: 'Je cherche. ' },
    { content: '<|channel>thought Gemma ' }, { content: 'réfléchit<chan' }, { content: 'nel|>Voici' },
    { content: ' la <thi' }, { content: 'nk>caché</think>réponse.' },
  ];
  const srv = http.createServer(async (req, res) => {
    for await (const _ of req) { /* corps lu */ }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    for (const d of pieces) res.write(`data: ${JSON.stringify({ choices: [{ delta: d }] })}\n\n`);
    res.end('data: [DONE]\n\n');
  });
  const url = await listen(srv);
  const dir = await tmpDir();
  try {
    const ai = await new CodeAI(dir, { env: {}, log: quiet }).init();
    Object.assign(ai.data, { enabled: true, provider: 'custom', url, model: 'gemma-4-e4b', chatEnabled: true });
    let shown = '';
    const out = await ai.chat([{ role: 'user', content: 'hey' }], { onDelta: (t) => { shown += t; } });
    assert.equal(out.text, 'Voici la réponse.');
    assert.equal(shown, 'Voici la réponse.');
    assert.equal(out.thought, 'Je cherche.  Gemma réfléchitcaché');
  } finally { await shut(srv); }
  // la prédiction de code enlève aussi la réflexion de Gemma
  assert.equal(cleanCompletion('<|channel>thought hmm<channel|>return 1;'), 'return 1;');
});

test('API chat : la réflexion arrive en direct (think) et reste dans la discussion', async () => {
  const { srv } = fakeOllama();
  const url = await listen(srv);
  const s = await startServer();
  try {
    let r = await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'gemma4:e4b', chatEnabled: true, chatThink: true } });
    assert.equal(r.status, 200);
    assert.equal(r.json.chatThink, true);
    const out = lines((await s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'Salut' }], notes: false } })).text);
    assert.deepEqual(out.filter((o) => o.type === 'think').map((o) => o.text), ['Paul veut ', 'un bonjour.']);
    assert.equal(out.filter((o) => o.type === 'delta').map((o) => o.text).join(''), 'Bonjour');
    const c = (await s.req('POST', '/api/v1/chats', { body: { title: 'Test' } })).json;
    r = await s.req('PATCH', `/api/v1/chats/${c.id}`, { body: { messages: [
      { role: 'user', content: 'Salut' },
      { role: 'assistant', content: 'Bonjour', thought: { ms: 900, text: 'Paul veut un bonjour.', steps: [{ text: 'Réflexion du modèle' }] } },
      { role: 'assistant', content: 'x', thought: { ms: 5, text: 'y'.repeat(30000), steps: ['ok'] } },
    ] } });
    assert.equal(r.status, 200);
    const got = (await s.req('GET', `/api/v1/chats/${c.id}`)).json.messages;
    assert.equal(got[1].thought.text, 'Paul veut un bonjour.');
    assert.equal(got[2].thought.text.length, 20000);
  } finally { await s.close(); await shut(srv); }
});

test('ElephantPool : demande la réflexion, relance sans si la passerelle refuse', async () => {
  const seen = [];
  let refuse = true;
  const srv = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const b = JSON.parse(body || '{}');
    seen.push(b);
    if (refuse && (b.reasoning_effort || b.chat_template_kwargs)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: { message: 'Unrecognized request argument supplied: reasoning_effort' } }));
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    if (b.think) res.write(`data: ${JSON.stringify({ choices: [{ delta: { reasoning: 'Je réfléchis.' } }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'OK' } }] })}\n\n`);
    res.end('data: [DONE]\n\n');
  });
  const url = await listen(srv);
  const dir = await tmpDir();
  try {
    const ai = await new CodeAI(dir, { env: {}, log: quiet }).init();
    Object.assign(ai.data, { enabled: true, provider: 'elephantpool', url, model: 'gemma4:e4b', key: 'k', chatEnabled: true });
    // la passerelle accepte : réflexion lue dans « reasoning »
    refuse = false;
    let out = await ai.chat([{ role: 'user', content: 'hey' }]);
    assert.equal(seen.at(-1).reasoning_effort, 'medium');
    assert.equal(seen.at(-1).think, true);
    assert.deepEqual(seen.at(-1).chat_template_kwargs, { enable_thinking: true });
    assert.equal(out.thought, 'Je réfléchis.');
    assert.equal(out.text, 'OK');
    // un autre modèle refusé : relancé sans, et plus redemandé
    refuse = true;
    Object.assign(ai.data, { model: 'autre' });
    const n = seen.length;
    out = await ai.chat([{ role: 'user', content: 'hey' }]);
    assert.equal(out.text, 'OK');
    // v0.14 : 1er essai complet, 2e avec le seul chat_template_kwargs, puis sans
    assert.equal(seen.length, n + 3);
    assert.equal(seen.at(-1).reasoning_effort, undefined);
    assert.equal(seen.at(-1).think, undefined);
    assert.equal(seen.at(-1).chat_template_kwargs, undefined);
    await ai.chat([{ role: 'user', content: 'hey' }]);
    assert.equal(seen.length, n + 4);
  } finally { await shut(srv); }
});
