// v0.8.0 : chatbot IA (sur les notes) et assistant de code (dans l'éditeur).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer } from './helpers.js';
import { keywords } from '../src/assistant.js';

// Faux fournisseur qui répond en flux : NDJSON (Ollama) ou SSE (compatible OpenAI).
async function fakeStream({ pieces = ['Bon', 'jour ', '[[Vacances]]'] } = {}) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const json = body ? JSON.parse(body) : null;
    calls.push({ url: req.url, body: json });
    if (req.url === '/api/chat') {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      for (const p of ['<think>je réfléchis', '</think>', ...pieces]) res.write(`${JSON.stringify({ message: { role: 'assistant', content: p }, done: false })}\n`);
      return res.end(`${JSON.stringify({ message: { content: '' }, done: true })}\n`);
    }
    if (req.url === '/v1/chat/completions') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      for (const p of pieces) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: p } }] })}\n\n`);
      return res.end('data: [DONE]\n\n');
    }
    res.writeHead(404); res.end('{}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, calls, close: () => new Promise((r) => { server.close(r); server.closeAllConnections?.(); }) };
}

const lines = (text) => text.trim().split('\n').map((l) => JSON.parse(l));

test('mots-clés : sans les petits mots', () => {
  assert.deepEqual(keywords('Où est-ce que j\'ai noté le code du portail ?'), ['noté', 'code', 'portail']);
  assert.deepEqual(keywords('the plan for #vacances'), ['plan', 'vacances']);
});

test('chatbot : désactivé par défaut, puis répond en flux avec les notes en sources', async () => {
  const s = await startServer();
  const ai = await fakeStream();
  try {
    await s.req('PUT', '/api/v1/notes/perso/Vacances.md', { body: { content: '# Vacances\n\nOn part à Annecy en juillet.' } });
    await s.req('PUT', '/api/v1/notes/perso/Courses.md', { body: { content: '# Courses\n\nDu pain.' } });
    assert.equal((await s.req('GET', '/api/v1/ai')).json.chat, false);
    let r = await s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'salut' }] } });
    assert.equal(r.status, 409);
    assert.equal(r.json.error, 'chat_off');

    // même fournisseur que la prédiction, modèle à part pour le chatbot
    r = await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url: ai.url, model: 'qwen2.5-coder:1.5b', chatEnabled: true, chatModel: 'gemma4:e4b' } });
    assert.equal(r.json.chatReady, true);
    assert.equal(r.json.chatModel, 'gemma4:e4b');
    assert.equal((await s.req('GET', '/api/v1/ai')).json.chat, true);

    r = await s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'Quand partons-nous en vacances ?' }] } });
    assert.equal(r.status, 200, r.text);
    assert.match(r.headers.get('content-type'), /ndjson/);
    const out = lines(r.text);
    assert.equal(out[0].type, 'meta');
    assert.deepEqual(out[0].sources.map((x) => x.title), ['Vacances']);
    assert.equal(out.filter((o) => o.type === 'delta').map((o) => o.text).join(''), 'Bonjour [[Vacances]]');
    assert.equal(out.at(-1).type, 'done');
    // la note est dans la conversation envoyée, avec le bon modèle
    const sent = ai.calls.at(-1).body;
    assert.equal(sent.model, 'gemma4:e4b');
    assert.equal(sent.stream, true);
    assert.match(sent.messages[0].content, /Annecy/);
    assert.equal(sent.messages.at(-1).content, 'Quand partons-nous en vacances ?');

    // message vide refusé
    r = await s.req('POST', '/api/v1/ai/chat', { body: { messages: [] } });
    assert.equal(r.status, 400);
    // réservé au propriétaire
    const tok = (await s.req('POST', '/api/v1/tokens', { body: { name: 'agent', scope: 'write' } })).json.token;
    r = await s.req('POST', '/api/v1/ai/chat', { token: tok, body: { messages: [{ role: 'user', content: 'x' }] } });
    assert.equal(r.status, 403);
  } finally { await ai.close(); await s.close(); }
});

test('assistant de code : le fichier (ou la sélection) part avec la demande, réponse SSE compatible OpenAI', async () => {
  const s = await startServer();
  const ai = await fakeStream({ pieces: ['Voilà :\n```js\n', 'const x = 2;\n', '```'] });
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'custom', url: `${ai.url}/v1`, model: 'coder', chatEnabled: true } });
    let r = await s.req('POST', '/api/v1/ai/chat', { body: { mode: 'code', context: { path: 'src/a.js', language: 'javascript', content: 'const x = 1;\n' }, messages: [{ role: 'user', content: 'mets 2' }] } });
    assert.equal(r.status, 200, r.text);
    const out = lines(r.text);
    assert.equal(out[0].target, 'file');
    assert.equal(out.filter((o) => o.type === 'delta').map((o) => o.text).join(''), 'Voilà :\n```js\nconst x = 2;\n```');
    let sent = ai.calls.at(-1).body;
    assert.equal(sent.model, 'coder');
    assert.match(sent.messages[0].content, /Open file: src\/a\.js \(javascript\)/);
    assert.match(sent.messages[0].content, /const x = 1;/);
    assert.match(sent.messages[0].content, /holding the COMPLETE file/);
    assert.match(sent.messages[0].content, /  1 \| const x = 1;/);

    r = await s.req('POST', '/api/v1/ai/chat', { body: { mode: 'code', context: { path: 'a.js', content: 'a\nb\nc\n', selection: 'b' }, messages: [{ role: 'user', content: 'renomme' }] } });
    assert.equal(lines(r.text)[0].target, 'selection');
    sent = ai.calls.at(-1).body;
    assert.match(sent.messages[0].content, /selected part of the open file/);

    // fichier trop long (v0.18.5 : la limite passe de 60 000 à 400 000 caractères, montré en partie avant ça)
    r = await s.req('POST', '/api/v1/ai/chat', { body: { mode: 'code', context: { path: 'a.js', content: 'x'.repeat(400_001) }, messages: [{ role: 'user', content: 'x' }] } });
    assert.equal(r.status, 400);
  } finally { await ai.close(); await s.close(); }
});

test('chatbot : fournisseur injoignable → ligne d\'erreur lisible', async () => {
  const s = await startServer();
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url: 'http://127.0.0.1:9', model: 'm', chatEnabled: true } });
    const r = await s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'salut' }] } });
    const out = lines(r.text);
    assert.equal(out.at(-1).type, 'error');
    assert.equal(out.at(-1).error, 'ai_unreachable');
  } finally { await s.close(); }
});
