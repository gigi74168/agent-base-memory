// v0.11 : recherche web du chat (SearXNG) et fichiers créés par l'IA (notes, diapos, documents, tableurs).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer } from './helpers.js';
import { searchWeb, searchBuiltin, parseDuckDuckGo, htmlText, webContext, usedWeb, webQuery } from '../src/websearch.js';

const DDG_HTML = `<div class="result results_links web-result"><h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fmeteo.example%2Fannecy&amp;rut=abc">M&eacute;t&eacute;o <b>Annecy</b></a></h2><a class="result__snippet" href="x">Neige &amp; froid demain.</a></div>`
  + `<div class="result result--ad"><a class="result__a" href="https://pub.example">Pub</a></div>`
  + `<div class="result results_links"><a class="result__a" href="https://autre.example/page">Autre</a><a class="result__snippet">Rien.</a></div>`;
const WIKI = { query: { search: [{ title: 'Annecy', snippet: 'Ville de <span class="searchmatch">Haute-Savoie</span>' }] } };

function fakeServer({ searxStatus = 200 } = {}) {
  const seen = [];
  const srv = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/ddg') { seen.push({ ddg: new URLSearchParams(body).get('q') }); res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(DDG_HTML); }
    if (u.pathname === '/wiki') { seen.push({ wiki: u.searchParams.get('srsearch') }); res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(WIKI)); }
    if (u.pathname === '/search') {
      seen.push({ search: u.searchParams.get('q'), format: u.searchParams.get('format') });
      if (searxStatus !== 200) { res.writeHead(searxStatus); return res.end('no'); }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ results: [
        { title: 'Météo Annecy', url: 'https://meteo.example/annecy', content: 'Neige demain, -2 °C.' },
        { title: 'Doublon', url: 'https://meteo.example/annecy', content: 'x' },
        { title: 'Pas http', url: 'javascript:alert(1)', content: 'x' },
        { title: 'Autre', url: 'https://autre.example/page', content: 'Rien à voir.' },
      ] }));
    }
    seen.push({ chat: JSON.parse(body || '{}') });
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    for (const p of ['D\'après [Météo Annecy](https://meteo.example/annecy), ', 'il neige demain.']) res.write(`${JSON.stringify({ message: { role: 'assistant', content: p }, done: false })}\n`);
    res.end(`${JSON.stringify({ message: { content: '' }, done: true })}\n`);
  });
  return { srv, seen };
}
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`)));
const shut = (srv) => new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); });
const lines = (t) => t.trim().split('\n').map((l) => JSON.parse(l));

test('recherche web : résultats propres, sans doublon ni lien bizarre, et seulement ceux cités', async () => {
  const { srv, seen } = fakeServer();
  const url = await listen(srv);
  try {
    const r = await searchWeb(url, '  **Météo** à Annecy ?  ');
    assert.deepEqual(r.map((x) => x.url), ['https://meteo.example/annecy', 'https://autre.example/page']);
    assert.equal(seen[0].search, 'Météo à Annecy ?');
    assert.equal(seen[0].format, 'json');
    assert.match(webContext(r), /1\. Météo Annecy\n {3}https:\/\/meteo\.example\/annecy/);
    assert.deepEqual(usedWeb('Voir [ici](https://meteo.example/annecy).', r).map((x) => x.title), ['Météo Annecy']);
    assert.equal(webQuery(''), '');
  } finally { await shut(srv); }
  await assert.rejects(searchWeb('http://127.0.0.1:1', 'x'), { code: 'web_unreachable' });
});

test('moteur intégré : DuckDuckGo (sans pubs, liens décodés) + Wikipédia', async () => {
  assert.equal(htmlText('M&eacute;t&eacute;o <b>x</b> &amp; &#39;y&#39; &#x27;z&#x27;'), 'Météo x & \'y\' \'z\'');
  assert.deepEqual(parseDuckDuckGo(DDG_HTML).map((r) => [r.title, r.url, r.snippet]), [
    ['Météo Annecy', 'https://meteo.example/annecy', 'Neige & froid demain.'],
    ['Autre', 'https://autre.example/page', 'Rien.'],
  ]);
  const { srv, seen } = fakeServer();
  const url = await listen(srv);
  process.env.ABM_WEB_DDG_URL = `${url}/ddg`; process.env.ABM_WEB_WIKI_URL = `${url}/wiki`;
  try {
    const r = await searchBuiltin('Météo Annecy', { lang: 'fr' });
    assert.deepEqual(r.map((x) => x.url), ['https://meteo.example/annecy', 'https://autre.example/page', 'https://wikipedia.example/wiki/Annecy']);
    assert.equal(r[2].snippet, 'Ville de Haute-Savoie');
    assert.ok(seen.some((x) => x.ddg === 'Météo Annecy') && seen.some((x) => x.wiki === 'Météo Annecy'));
  } finally { await shut(srv); }
  process.env.ABM_WEB_DDG_URL = 'http://127.0.0.1:1/'; process.env.ABM_WEB_WIKI_URL = 'http://127.0.0.1:1/';
  await assert.rejects(searchBuiltin('x'), { code: 'web_unreachable' });
  delete process.env.ABM_WEB_DDG_URL; delete process.env.ABM_WEB_WIKI_URL;
});

test('chat : bouton Web (moteur intégré par défaut, ou SearXNG), résultats dans la consigne et pages citées', async () => {
  const s = await startServer();
  const { srv, seen } = fakeServer();
  const url = await listen(srv);
  process.env.ABM_WEB_DDG_URL = `${url}/ddg`; process.env.ABM_WEB_WIKI_URL = `${url}/wiki`;
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'm', chatEnabled: true } });
    let st = await s.req('GET', '/api/v1/ai');
    assert.equal(st.json.web, true);
    // moteur intégré : rien à régler
    let r = await s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'Météo ?' }], web: true } });
    assert.equal(lines(r.text).find((o) => o.type === 'web' && o.results).results.length, 3);
    assert.ok(seen.some((x) => x.ddg === 'Météo ?'));
    r = await s.req('POST', '/api/v1/code-ai/web-test', { body: { url: '' } });
    assert.equal(r.json.count, 3);
    // coupé dans les réglages : « web » est ignoré
    await s.req('PUT', '/api/v1/code-ai', { body: { webOff: true } });
    st = await s.req('GET', '/api/v1/ai');
    assert.equal(st.json.web, false);
    r = await s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'Météo ?' }], web: true } });
    assert.ok(!lines(r.text).some((o) => o.type === 'web'));
    await s.req('PUT', '/api/v1/code-ai', { body: { webOff: false } });

    r = await s.req('PUT', '/api/v1/code-ai', { body: { webUrl: 'ftp://nope' } });
    assert.equal(r.status, 400);
    await s.req('PUT', '/api/v1/code-ai', { body: { webUrl: `${url}/` } });
    st = await s.req('GET', '/api/v1/ai');
    assert.equal(st.json.web, true);
    r = await s.req('POST', '/api/v1/code-ai/web-test', { body: {} });
    assert.equal(r.json.count, 2);

    r = await s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'Il neige à Annecy demain ?' }], web: true } });
    const out = lines(r.text);
    assert.equal(out.find((o) => o.type === 'web' && 'query' in o).query, 'Il neige à Annecy demain ?');
    assert.equal(out.find((o) => o.type === 'web' && o.results).results.length, 2);
    const sys = seen.filter((x) => x.chat).at(-1).chat.messages[0].content;
    assert.match(sys, /Web search results/);
    assert.match(sys, /Neige demain/);
    assert.match(sys, /file=<path>/);
    const done = out.at(-1);
    assert.equal(done.type, 'done');
    assert.deepEqual(done.web.map((w) => w.url), ['https://meteo.example/annecy']);
  } finally { await s.close(); await shut(srv); delete process.env.ABM_WEB_DDG_URL; delete process.env.ABM_WEB_WIKI_URL; }
});

test('chat : si SearXNG refuse le JSON, la réponse arrive quand même', async () => {
  const s = await startServer();
  const { srv, seen } = fakeServer({ searxStatus: 403 });
  const url = await listen(srv);
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'm', chatEnabled: true, webUrl: url } });
    const r = await s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'Météo ?' }], web: true } });
    const out = lines(r.text);
    assert.match(out.find((o) => o.type === 'web' && o.error).error, /json/i);
    assert.equal(out.at(-1).type, 'done');
    assert.match(seen.filter((x) => x.chat).at(-1).chat.messages[0].content, /Web search failed/);
    const t = await s.req('POST', '/api/v1/code-ai/web-test', { body: {} });
    assert.equal(t.status, 502);
  } finally { await s.close(); await shut(srv); }
});

test('discussion gardée : pages web (http seulement) et fichiers créés', async () => {
  const s = await startServer();
  const { srv } = fakeServer();
  const url = await listen(srv);
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'm', chatEnabled: true } });
    let r = await s.req('POST', '/api/v1/chats', { body: { messages: [{ role: 'user', content: 'Fais un tableur' }] } });
    const id = r.json.id;
    r = await s.req('PATCH', `/api/v1/chats/${id}`, { body: { messages: [{ role: 'user', content: 'Fais un tableur' }, { role: 'assistant', content: 'Voilà', web: [{ title: 'A', url: 'https://a.example' }, { title: 'B', url: 'javascript:x' }], created: ['Budget.csv'] }] } });
    assert.deepEqual(r.json.messages[1].web, [{ title: 'A', url: 'https://a.example' }]);
    assert.deepEqual(r.json.messages[1].created, ['Budget.csv']);
  } finally { await s.close(); await shut(srv); }
});
