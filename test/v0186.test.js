// v0.18.6 : Keenable (recherche web), chats épinglés, recherche dans les chats, dates qui ne bougent pas pour rien.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer } from './helpers.js';
import { searchBuiltin, parseKeenable, searchMany, clearSearchCache } from '../src/websearch.js';
import { CodeAI } from '../src/codeai.js';

const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`)));
const shut = (srv) => new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); });
const RESULT = { title: 'Taux du Livret A', url: 'https://banque.example/livret-a', snippet: 'Le taux est de 1,5 %.', published_at: '2026-11-03T08:00:00Z', acquired_at: '2026-11-04T08:00:00Z' };

// faux Keenable, avec DuckDuckGo et Wikipédia vides à côté
function engines({ status = 200, ddg = 200 } = {}) {
  const calls = [];
  const srv = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const p = new URL(req.url, 'http://x').pathname;
    calls.push({ path: p, headers: req.headers, body });
    if (p.startsWith('/v1/search')) {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(status === 200 ? { query: 'x', mode: 'pro', results: [RESULT, { title: 'non', url: 'javascript:x' }] } : { error: 'x', code: 'x' }));
    }
    if (p === '/wiki') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"query":{"pages":[]}}'); }
    res.writeHead(ddg, { 'Content-Type': 'text/html' }); res.end('<html>anomaly</html>');
  });
  return { srv, calls, api: () => calls.filter((c) => c.path.startsWith('/v1/search')) };
}
async function withEngines(opt, fn) {
  const e = engines(opt); const url = await listen(e.srv);
  const vars = { ABM_WEB_KEENABLE_URL: `${url}/v1/search`, ABM_WEB_TAVILY_URL: `${url}/tavily`, ABM_WEB_DDG_URL: `${url}/ddg`, ABM_WEB_DDG_LITE_URL: `${url}/lite`, ABM_WEB_WIKI_URL: `${url}/wiki` };
  const old = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  try { return await fn(e, url); } finally { for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } await shut(e.srv); }
}

test('Keenable : adresse publique sans clé, adresse et en-tête de la clé sinon, filtres traduits', async () => {
  await withEngines({}, async (e) => {
    const r = await searchBuiltin('taux livret A', { engine: 'keenable', site: 'banque.example', recency: 'year' });
    assert.deepEqual(r, [{ title: RESULT.title, url: RESULT.url, snippet: RESULT.snippet, date: '2026-11-03' }]);
    let c = e.api()[0];
    assert.equal(c.path, '/v1/search/public');
    assert.equal(c.headers['x-keenable-title'], 'agent-base-memory');
    assert.equal(c.headers['x-api-key'], undefined);
    assert.deepEqual(JSON.parse(c.body), { query: 'taux livret A', max_results: 8, snippet_max_length: 500, disable_cards: true, published_after: '1y', site: 'banque.example' });
    await searchBuiltin('taux livret A', { engine: 'keenable', key: 'tvly-secret', keenableKey: 'kee-secret' });
    c = e.api()[1];
    assert.equal(c.path, '/v1/search');
    assert.equal(c.headers['x-api-key'], 'kee-secret');
    assert.doesNotMatch(JSON.stringify(c), /tvly-secret/);
    assert.ok(!e.calls.some((x) => x.path === '/tavily' || x.path === '/ddg'));
  });
  assert.deepEqual(parseKeenable({ results: [{ url: 'ftp://x' }] }), []);
  assert.deepEqual(parseKeenable(null), []);
});

test('Keenable en panne : DuckDuckGo est essayé, et le message dit pourquoi', async () => {
  for (const [status, why] of [[401, /clé Keenable est refusée/], [402, /Keenable n'a plus de crédit/], [429, /Keenable a atteint sa limite/], [500, /Keenable ne répond pas/]]) {
    await withEngines({ status, ddg: 403 }, async (e) => {
      await assert.rejects(searchBuiltin('livret', { engine: 'keenable' }), (x) => x.code === 'web_blocked' && why.test(x.message));
      assert.ok(e.calls.some((c) => c.path === '/ddg'));
    });
  }
});

test('Keenable choisi passe avant un SearXNG encore enregistré, et le cache ne mélange pas les moteurs', async () => {
  await withEngines({}, async (e, url) => {
    clearSearchCache();
    for (let i = 0; i < 2; i++) assert.equal((await searchMany(`${url}/searxng`, ['livret'], { engine: 'keenable' }))[0].url, RESULT.url);
    assert.equal(e.api().length, 1);
    assert.ok(!e.calls.some((c) => c.path.startsWith('/searxng')));
    await searchMany('', ['livret'], {}).catch(() => []);
    assert.ok(e.calls.some((c) => c.path === '/tavily'));
  });
});

test('réglage du moteur : clés jamais renvoyées, test avec une clé pas encore enregistrée', async () => {
  await withEngines({}, async (e) => {
    const s = await startServer();
    const put = async (body) => (await s.req('PUT', '/api/v1/code-ai', { body }));
    try {
      let st = (await put({ webUrl: 'http://searx.example' })).json;
      assert.equal(st.webEngine, 'searxng');
      st = (await put({ webEngine: 'keenable', keenableKey: 'kee-secret' })).json;
      assert.equal(st.webEngine, 'keenable'); assert.equal(st.hasKeenableKey, true);
      assert.doesNotMatch((await s.req('GET', '/api/v1/code-ai')).text, /kee-secret/);
      let t = await s.req('POST', '/api/v1/code-ai/web-test', { body: {} });
      assert.equal(t.json.engines.keenable.count, 1); assert.equal(t.json.engines.keenable.key, true); assert.equal(t.json.engines.tavily, undefined);
      t = await s.req('POST', '/api/v1/code-ai/web-test', { body: { engine: 'keenable', keenableKey: 'kee-brouillon' } });
      assert.equal(e.api().at(-1).headers['x-api-key'], 'kee-brouillon');
      st = (await put({ clearKeenableKey: true })).json;
      assert.equal(st.hasKeenableKey, false); assert.equal(st.webEngine, 'keenable');
      st = (await put({ webEngine: 'builtin' })).json;
      assert.equal(st.webEngine, 'builtin'); assert.equal(st.webUrl, '');
      assert.equal((await put({ webEngine: 'autre' })).status, 400);
    } finally { await s.close(); }
  });
});

test('Keenable par les variables du conteneur', () => {
  const ai = new CodeAI('/tmp', { env: { CODE_AI_PROVIDER: 'ollama', CODE_AI_MODEL: 'm', CODE_AI_WEB_ENGINE: 'keenable', CODE_AI_KEENABLE_KEY: 'k' } });
  assert.equal(ai.settings.keenableKey, 'k');
  assert.equal(ai.status().webEngine, 'keenable');
});

test('chats : épingler, chercher dans le texte, et la date ne bouge que si on discute', async () => {
  const s = await startServer();
  try {
    const mk = async (title, content) => (await s.req('POST', '/api/v1/chats', { body: { title, messages: [{ role: 'user', content }, { role: 'assistant', content: 'D’accord.' }] } })).json;
    const a = await mk('Cuisine', `${'blabla '.repeat(30)}la recette des Crêpes bretonnes est là`);
    await mk('Voyage', 'Hôtel à Rome');
    const patch = async (body) => (await s.req('PATCH', `/api/v1/chats/${a.id}`, { body })).json;
    await new Promise((r) => setTimeout(r, 15));
    let c = await patch({ pinned: true });
    assert.equal(c.pinned, true); assert.equal(c.updated, a.updated);
    c = await patch({ title: 'Cuisine 2', folder: 'Maison' });
    assert.equal(c.updated, a.updated);
    // noter une réponse renvoie les mêmes messages : la date reste
    c = await patch({ messages: a.messages.map((m) => (m.role === 'assistant' ? { ...m, rating: 'up' } : m)) });
    assert.equal(c.updated, a.updated); assert.equal(c.messages[1].rating, 'up');
    const list = (await s.req('GET', '/api/v1/chats')).json.chats;
    assert.equal(list.find((x) => x.id === a.id).pinned, true);
    assert.equal(list.find((x) => x.id !== a.id).pinned, false);
    c = await patch({ messages: [...a.messages, { role: 'user', content: 'Et au sarrasin ?' }] });
    assert.ok(c.updated > a.updated); assert.equal(c.pinned, true);
    assert.equal((await patch({ pinned: false })).pinned, undefined);

    const find = async (q) => (await s.req('GET', `/api/v1/chats/search?q=${encodeURIComponent(q)}`)).json.results;
    const hit = await find('CREPES bretonnes');
    assert.equal(hit.length, 1); assert.equal(hit[0].id, a.id); assert.match(hit[0].snippet, /^….*Crêpes bretonnes/);
    assert.equal((await find('voyage'))[0].snippet, '');
    assert.deepEqual(await find('introuvable'), []); assert.deepEqual(await find('  '), []);
    const tok = (await s.req('POST', '/api/v1/tokens', { body: { name: 'x', scope: 'read' } })).json?.token;
    if (tok) assert.equal((await s.req('GET', '/api/v1/chats/search?q=rome', { token: tok })).status, 403);
  } finally { await s.close(); }
});
