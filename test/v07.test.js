// v0.7.0 : prédiction de code (suggestions locales + texte grisé d'une IA : Ollama, OpenAI, ElephantPool, OpenRouter, OpenCode…).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { startServer } from './helpers.js';
import { cleanCompletion, PROVIDERS } from '../src/codeai.js';

// Faux fournisseur : répond comme Ollama (/api/…) et comme une API compatible OpenAI (/v1/…).
async function fakeProvider({ key = null, insert = true } = {}) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const json = body ? JSON.parse(body) : null;
    calls.push({ method: req.method, url: req.url, auth: req.headers.authorization || null, headers: req.headers, body: json });
    const send = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (key && req.headers.authorization !== `Bearer ${key}`) return send(401, { error: { message: 'Incorrect API key' } });
    if (req.url === '/api/tags') return send(200, { models: [{ name: 'qwen2.5-coder:1.5b' }, { name: 'gemma4:e2b' }] });
    if (req.url === '/api/generate') {
      if (!insert) return send(400, { error: 'registry.ollama.ai/library/gemma4:e2b does not support insert' });
      return send(200, { response: 'a + b;', done: true });
    }
    if (req.url === '/api/chat') return send(200, { message: { role: 'assistant', content: '```js\na + b;\n```' } });
    if (req.url === '/v1/models') return send(200, { data: [{ id: 'gpt-mini' }, { id: 'coder-large' }] });
    if (req.url === '/v1/chat/completions') return send(200, { choices: [{ message: { content: 'return a + b;\n}' } }] });
    send(404, { error: 'not found' });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, calls, close: () => new Promise((r) => { server.close(r); server.closeAllConnections?.(); }) };
}

test('cleanCompletion : enlève la réflexion, les blocs ```, la ligne recopiée et ce qui suit déjà le curseur', () => {
  assert.equal(cleanCompletion('<think>hmm</think>a + b;'), 'a + b;');
  assert.equal(cleanCompletion('```js\na + b;\n```'), 'a + b;');
  assert.equal(cleanCompletion('  return a + b;', { prefix: 'function f() {\n  return ' }), 'a + b;');
  assert.equal(cleanCompletion('a + b;\n}', { prefix: '  return ', suffix: '\n}\n' }), 'a + b;');
  assert.equal(cleanCompletion('x)', { prefix: 'f(', suffix: ')' }), 'x');
  assert.equal(cleanCompletion('', {}), '');
  assert.ok(cleanCompletion('x'.repeat(5000)).length <= 2000);
});

test('fournisseurs : OpenAI, Ollama, ElephantPool, OpenRouter, OpenCode et « autre »', () => {
  for (const id of ['openai', 'ollama', 'elephantpool', 'openrouter', 'opencode', 'custom']) assert.ok(PROVIDERS[id], id);
  assert.equal(PROVIDERS.ollama.key, false);
  for (const id of ['openai', 'elephantpool', 'openrouter', 'opencode']) assert.equal(PROVIDERS[id].key, true);
  for (const p of Object.values(PROVIDERS)) if (p.url) assert.match(p.url, /^https?:\/\//);
});

test('code-ai : propriétaire seulement, la clé ne revient jamais, fichier en 600', async () => {
  const s = await startServer();
  const ai = await fakeProvider({ key: 'sk-secret-123' });
  try {
    let st = (await s.req('GET', '/api/v1/code-ai')).json;
    assert.equal(st.enabled, false);
    assert.equal(st.ready, false);
    assert.equal(st.source, 'app');
    assert.ok(st.providers.length >= 6);

    // un agent (même en écriture) n'y a pas accès
    const tok = (await s.req('POST', '/api/v1/tokens', { body: { name: 'agent', scope: 'write' } })).json.token;
    assert.equal((await s.req('GET', '/api/v1/code-ai', { token: tok })).status, 403);
    assert.equal((await s.req('POST', '/api/v1/code-ai/complete', { token: tok, body: { prefix: 'x' } })).status, 403);
    // sans session : refusé
    assert.equal((await s.req('GET', '/api/v1/code-ai', { useCookie: false })).status, 401);

    // tant que ce n'est pas activé : 409
    assert.equal((await s.req('POST', '/api/v1/code-ai/complete', { body: { prefix: 'x' } })).status, 409);

    // adresse invalide, fournisseur inconnu
    assert.equal((await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'custom', url: 'ftp://x' } })).status, 400);
    assert.equal((await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'nope' } })).status, 400);
    assert.equal((await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'custom', url: 'http://u:p@host/v1' } })).status, 400);

    // il manque la clé : « Tester » le dit
    const noKey = await s.req('POST', '/api/v1/code-ai/test', { body: { provider: 'openai', model: 'gpt-mini' } });
    assert.equal(noKey.status, 400);
    assert.equal(noKey.json.error, 'ai_incomplete');

    // mauvaise clé : le message du fournisseur passe dans detail
    const bad = await s.req('POST', '/api/v1/code-ai/test', { body: { provider: 'custom', url: `${ai.url}/v1`, model: 'gpt-mini', key: 'faux' } });
    assert.equal(bad.status, 502);
    assert.equal(bad.json.error, 'ai_auth');
    assert.match(bad.json.detail, /Incorrect API key/);

    st = (await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'custom', url: `${ai.url}/v1/`, model: 'gpt-mini', key: 'sk-secret-123', enabled: true } })).json;
    assert.equal(st.ready, true);
    assert.equal(st.hasKey, true);
    assert.equal(st.url, `${ai.url}/v1`);
    const all = JSON.stringify([st, (await s.req('GET', '/api/v1/code-ai')).json]);
    assert.ok(!all.includes('sk-secret-123'), 'la clé ne doit jamais revenir');

    const file = path.join(s.dataDir, '.agent-base-memory', 'code-ai.json');
    assert.equal((await fs.stat(file)).mode & 0o777, 0o600);

    // liste des modèles et test
    assert.deepEqual((await s.req('POST', '/api/v1/code-ai/models', { body: {} })).json.models, ['coder-large', 'gpt-mini']);
    const t = await s.req('POST', '/api/v1/code-ai/test', { body: {} });
    assert.equal(t.status, 200, t.text);
    assert.equal(t.json.text, 'a + b;');

    // la vraie complétion : la clé part au fournisseur, le code autour du curseur aussi
    const c = await s.req('POST', '/api/v1/code-ai/complete', { body: { prefix: 'function add(a, b) {\n  return ', suffix: '\n}\n', file: 'src/math.js', language: 'javascript' } });
    assert.equal(c.status, 200, c.text);
    assert.equal(c.json.text, 'a + b;');
    const last = ai.calls.at(-1);
    assert.equal(last.url, '/v1/chat/completions');
    assert.equal(last.auth, 'Bearer sk-secret-123');
    assert.equal(last.body.model, 'gpt-mini');
    assert.match(last.body.messages[1].content, /File: math\.js \(javascript\)/);
    assert.match(last.body.messages[1].content, /return <CURSOR>\n}/);

    // vider la clé (garder les autres réglages), puis changer de fournisseur efface la clé
    st = (await s.req('PUT', '/api/v1/code-ai', { body: { model: 'coder-large', key: '' } })).json;
    assert.equal(st.hasKey, true);
    st = (await s.req('PUT', '/api/v1/code-ai', { body: { clearKey: true } })).json;
    assert.equal(st.hasKey, false);
    st = (await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'openai', key: 'sk-2' } })).json;
    st = (await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama' } })).json;
    assert.equal(st.hasKey, false);
    assert.equal(st.url, 'http://ollama:11434');
  } finally { await ai.close(); await s.close(); }
});

test('code-ai : Ollama en « fill in the middle », repli sur /api/chat pour un modèle sans insert', async () => {
  const s = await startServer();
  const ai = await fakeProvider();
  const ai2 = await fakeProvider({ insert: false });
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url: ai.url, model: 'qwen2.5-coder:1.5b', enabled: true } });
    assert.deepEqual((await s.req('POST', '/api/v1/code-ai/models', { body: {} })).json.models, ['gemma4:e2b', 'qwen2.5-coder:1.5b']);
    const c = await s.req('POST', '/api/v1/code-ai/complete', { body: { prefix: 'let s = ', suffix: '\nconsole.log(s)' } });
    assert.equal(c.status, 200, c.text);
    assert.equal(c.json.text, 'a + b;');
    const gen = ai.calls.find((x) => x.url === '/api/generate');
    assert.equal(gen.body.prompt, 'let s = ');
    assert.equal(gen.body.suffix, '\nconsole.log(s)');
    assert.equal(gen.auth, null);

    await s.req('PUT', '/api/v1/code-ai', { body: { url: ai2.url, model: 'gemma4:e2b' } });
    const c2 = await s.req('POST', '/api/v1/code-ai/complete', { body: { prefix: 'let s = ', suffix: '' } });
    assert.equal(c2.status, 200, c2.text);
    assert.equal(c2.json.text, 'a + b;');
    assert.ok(ai2.calls.some((x) => x.url === '/api/chat'));

    // fournisseur éteint : message clair
    await s.req('PUT', '/api/v1/code-ai', { body: { url: 'http://127.0.0.1:9' } });
    const off = await s.req('POST', '/api/v1/code-ai/complete', { body: { prefix: 'x' } });
    assert.equal(off.status, 502);
    assert.equal(off.json.error, 'ai_unreachable');
  } finally { await ai.close(); await ai2.close(); await s.close(); }
});

test('code-ai : réglé par les variables CODE_AI_… du conteneur, l\'appli ne le modifie pas', async () => {
  const ai = await fakeProvider({ key: 'k-env' });
  const s = await startServer({ env: { CODE_AI_PROVIDER: 'openrouter', CODE_AI_URL: `${ai.url}/v1`, CODE_AI_MODEL: 'coder-large', CODE_AI_KEY: 'k-env' } });
  try {
    const st = (await s.req('GET', '/api/v1/code-ai')).json;
    assert.equal(st.source, 'env');
    assert.equal(st.ready, true);
    assert.ok(!JSON.stringify(st).includes('k-env'));
    assert.equal((await s.req('PUT', '/api/v1/code-ai', { body: { model: 'x' } })).status, 409);
    const c = await s.req('POST', '/api/v1/code-ai/complete', { body: { prefix: 'function f() {\n  ', suffix: '' } });
    assert.equal(c.status, 200, c.text);
    assert.equal(c.json.text, 'return a + b;\n}');
    // OpenRouter : en-têtes d'identification de l'appli
    assert.equal(ai.calls.at(-1).headers['x-title'], 'Agent Base Memory');
  } finally { await s.close(); await ai.close(); }
});
