// v0.12.3 : recherche web via Tavily (sans clé ou avec une clé), DuckDuckGo en secours poli,
// erreur claire quand les moteurs refusent, interrupteur « Mes notes » du chat.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer } from './helpers.js';
import { searchBuiltin, parseTavily, ddgPaused } from '../src/websearch.js';

const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`)));
const shut = (srv) => new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); });
const lines = (t) => t.trim().split('\n').map((l) => JSON.parse(l));

function engines({ tavily = 200, ddg = 200 } = {}) {
  const calls = [];
  const srv = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const u = new URL(req.url, 'http://x');
    calls.push({ path: u.pathname, headers: req.headers, body });
    if (u.pathname === '/tavily') {
      res.writeHead(tavily, { 'Content-Type': 'application/json' });
      return res.end(tavily === 200 ? JSON.stringify({ results: [{ title: 'Pexys, informatique à Thyez', url: 'https://pexys.example/', content: 'Prestataire informatique en Haute-Savoie.' }, { title: 'sans lien', url: 'javascript:x' }] }) : '{"detail":"limit"}');
    }
    if (u.pathname === '/ddg' || u.pathname === '/lite') { res.writeHead(ddg, { 'Content-Type': 'text/html' }); return res.end('<html>anomaly</html>'); }
    if (u.pathname === '/wiki') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"query":{"pages":[]}}'); }
    // faux modèle d'IA
    const chat = JSON.parse(body || '{}');
    calls.push({ chat });
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    res.write(`${JSON.stringify({ message: { role: 'assistant', content: 'Réponse.' }, done: false })}\n`);
    res.end(`${JSON.stringify({ message: { content: '' }, done: true })}\n`);
  });
  return { srv, calls };
}

const envOf = (url) => ({ ABM_WEB_TAVILY_URL: `${url}/tavily`, ABM_WEB_DDG_URL: `${url}/ddg`, ABM_WEB_DDG_LITE_URL: `${url}/lite`, ABM_WEB_WIKI_URL: `${url}/wiki` });
async function withEnv(vars, fn) {
  const old = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  try { return await fn(); } finally { for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
}

test('Tavily d’abord : sans clé (mode keyless) ou avec la clé ; DuckDuckGo pas dérangé', async () => {
  const { srv, calls } = engines();
  const url = await listen(srv);
  try {
    await withEnv(envOf(url), async () => {
      const r = await searchBuiltin('Pexys Thyez');
      assert.deepEqual(r.map((x) => x.url), ['https://pexys.example/']);
      const t = calls.find((c) => c.path === '/tavily');
      assert.equal(t.headers['x-tavily-access-mode'], 'keyless');
      assert.equal(t.headers.authorization, undefined);
      assert.equal(JSON.parse(t.body).query, 'Pexys Thyez');
      assert.ok(!calls.some((c) => c.path === '/ddg'));
      calls.length = 0;
      await searchBuiltin('Pexys', { key: 'tvly-secret' });
      assert.equal(calls.find((c) => c.path === '/tavily').headers.authorization, 'Bearer tvly-secret');
    });
  } finally { await shut(srv); }
  assert.deepEqual(parseTavily({ results: [{ url: 'ftp://x' }] }), []);
});

test('moteurs qui refusent : erreur claire (pas « 0 résultat »), DuckDuckGo mis en pause', async () => {
  const { srv, calls } = engines({ tavily: 429, ddg: 202 });
  const url = await listen(srv);
  try {
    await withEnv({ ...envOf(url), ABM_WEB_DDG_COOLDOWN_MS: '60000' }, async () => {
      await assert.rejects(searchBuiltin('Pexys Thyez'), (e) => e.code === 'web_blocked' && /Tavily a atteint sa limite/.test(e.message));
      assert.ok(ddgPaused());
      const before = calls.filter((c) => c.path === '/ddg').length;
      await assert.rejects(searchBuiltin('autre chose'), { code: 'web_blocked' });
      assert.equal(calls.filter((c) => c.path === '/ddg').length, before, 'DuckDuckGo en pause : pas redemandé');
    });
  } finally { await shut(srv); }
});

test('clé Tavily : gardée sur le serveur, jamais renvoyée', async () => {
  const s = await startServer();
  try {
    let st = (await s.req('PUT', '/api/v1/code-ai', { body: { webKey: 'tvly-abc123' } })).json;
    assert.equal(st.hasWebKey, true);
    const g = await s.req('GET', '/api/v1/code-ai');
    assert.equal(g.json.hasWebKey, true);
    assert.doesNotMatch(g.text, /tvly-abc123/);
    st = (await s.req('PUT', '/api/v1/code-ai', { body: { clearWebKey: true } })).json;
    assert.equal(st.hasWebKey, false);
  } finally { await s.close(); }
});

test('interrupteur « Mes notes » coupé : l’IA ne reçoit pas les notes', async () => {
  const s = await startServer();
  const { srv, calls } = engines();
  const url = await listen(srv);
  try {
    await s.req('POST', '/api/v1/notes', { body: { path: 'Stage/Pexys.md', content: '# Pexys\nPexys est un prestataire informatique à Thyez.' } });
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'm', chatEnabled: true, webOff: true } });
    const ask = (extra) => s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'Que fait Pexys ?' }], ...extra } });
    let out = lines((await ask({})).text);
    assert.deepEqual(out.find((o) => o.type === 'meta').sources.map((x) => x.path), ['Stage/Pexys.md']);
    assert.match(calls.filter((c) => c.chat).at(-1).chat.messages[0].content, /prestataire informatique/);
    out = lines((await ask({ notes: false })).text);
    assert.deepEqual(out.find((o) => o.type === 'meta').sources, []);
    assert.doesNotMatch(calls.filter((c) => c.chat).at(-1).chat.messages[0].content, /prestataire informatique/);
    assert.equal(out.at(-1).type, 'done');
  } finally { await s.close(); await shut(srv); }
});
