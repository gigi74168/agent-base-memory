// v0.11 : recherche web du chat (SearXNG) et fichiers créés par l'IA (notes, diapos, documents, tableurs).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer } from './helpers.js';
import { searchWeb, searchBuiltin, parseDuckDuckGo, parseDuckDuckGoLite, parseWikipedia, htmlText, webContext, usedWeb, webQuery } from '../src/websearch.js';

const DDG_HTML = `<div class="result results_links web-result"><h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fmeteo.example%2Fannecy&amp;rut=abc">M&eacute;t&eacute;o <b>Annecy</b></a></h2><a class="result__snippet" href="x">Neige &amp; froid demain.</a></div>`
  + `<div class="result result--ad"><a class="result__a" href="https://pub.example">Pub</a></div>`
  + `<div class="result results_links"><a class="result__a" href="https://autre.example/page">Autre</a><a class="result__snippet">Rien.</a></div>`;
const WIKI = { query: { pages: [{ title: 'Annecy', index: 1, extract: 'Annecy est une ville de Haute-Savoie.', fullurl: 'https://fr.wikipedia.org/wiki/Annecy' }] } };
const LITE_HTML = `<table><tr><td><a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fsenat.example%2Floic-herve&amp;rut=x" class='result-link'>Lo&iuml;c Herv&eacute; - S&eacute;nat</a></td></tr>
<tr><td class='result-snippet'>S&eacute;nateur de la <b>Haute-Savoie</b>.</td></tr></table>`;

function fakeServer({ searxStatus = 200 } = {}) {
  const seen = [];
  const srv = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/ddg') { seen.push({ ddg: new URLSearchParams(body).get('q') }); res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(DDG_HTML); }
    if (u.pathname === '/wiki') { seen.push({ wiki: u.searchParams.get('gsrsearch') }); res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(WIKI)); }
    if (u.pathname === '/ddg-bot') { seen.push({ ddgBot: true }); res.writeHead(202, { 'Content-Type': 'text/html' }); return res.end('<p>anomaly</p>'); }
    if (u.pathname === '/lite') { seen.push({ lite: u.searchParams.get('q') }); res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(LITE_HTML); }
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
    assert.equal(seen[0].search, 'Météo à Annecy');
    assert.equal(seen[0].format, 'json');
    // bloc lisible, numéroté, sans adresse à recopier, et clairement « pas des notes »
    const c = webContext(r, 'Météo à Annecy');
    assert.match(c, /\[1\] Météo Annecy \(meteo\.example\)\nNeige demain/);
    assert.match(c, /PAS des notes/);
    assert.doesNotMatch(c, /https?:\/\//);
    assert.match(webContext([], 'x'), /Aucun résultat/);
    assert.match(webContext([], 'x', { failed: 'oups' }), /a échoué/);
    // cités par leur numéro [n] ou par leur adresse
    assert.deepEqual(usedWeb('Il neige [1].', r), [{ title: 'Météo Annecy', url: 'https://meteo.example/annecy', n: 1 }]);
    assert.deepEqual(usedWeb('Voir [ici](https://autre.example/page).', r).map((x) => x.n), [2]);
    assert.deepEqual(usedWeb('Rien [3].', r), []);
    assert.equal(webQuery(''), '');
    assert.equal(webQuery('Non Loïc Hervé'), 'Loïc Hervé');
    assert.equal(webQuery('Qui est Loïc Hervé ?'), 'Qui est Loïc Hervé');
    assert.equal(webQuery('Oui, cherche sur le web : météo Cluses'), 'météo Cluses');
    assert.equal(webQuery('non'), 'non');
  } finally { await shut(srv); }
  await assert.rejects(searchWeb('http://127.0.0.1:1', 'x'), { code: 'web_unreachable' });
});

test('moteur intégré : DuckDuckGo (sans pubs, liens décodés) + Wikipédia', async () => {
  assert.equal(htmlText('M&eacute;t&eacute;o <b>x</b> &amp; &#39;y&#39; &#x27;z&#x27;'), 'Météo x & \'y\' \'z\'');
  assert.deepEqual(parseDuckDuckGo(DDG_HTML).map((r) => [r.title, r.url, r.snippet]), [
    ['Météo Annecy', 'https://meteo.example/annecy', 'Neige & froid demain.'],
    ['Autre', 'https://autre.example/page', 'Rien.'],
  ]);
  assert.deepEqual(parseDuckDuckGoLite(LITE_HTML), [{ title: 'Loïc Hervé - Sénat', url: 'https://senat.example/loic-herve', snippet: 'Sénateur de la Haute-Savoie.' }]);
  // l'ancien format de Wikipédia (simple recherche) reste compris
  assert.deepEqual(parseWikipedia({ query: { search: [{ title: 'Annecy', snippet: 'Ville de <span>Haute-Savoie</span>' }] } }, 'https://w.example').map((x) => [x.url, x.snippet]),
    [['https://w.example/wiki/Annecy', 'Ville de Haute-Savoie']]);
  const { srv, seen } = fakeServer();
  const url = await listen(srv);
  process.env.ABM_WEB_DDG_URL = `${url}/ddg`; process.env.ABM_WEB_WIKI_URL = `${url}/wiki`; process.env.ABM_WEB_DDG_LITE_URL = `${url}/lite`;
  try {
    const r = await searchBuiltin('Météo Annecy', { lang: 'fr' });
    // Wikipédia (avec son résumé) d'abord, puis le web
    assert.deepEqual(r.map((x) => x.url), ['https://wikipedia.example/wiki/Annecy', 'https://meteo.example/annecy', 'https://autre.example/page']);
    assert.equal(r[0].snippet, 'Annecy est une ville de Haute-Savoie.');
    assert.ok(seen.some((x) => x.ddg === 'Météo Annecy') && seen.some((x) => x.wiki === 'Météo Annecy'));
    assert.ok(!seen.some((x) => x.lite), 'pas de secours si DuckDuckGo répond');
    // DuckDuckGo renvoie sa page anti-robots : la version « lite » prend le relais
    process.env.ABM_WEB_DDG_URL = `${url}/ddg-bot`;
    const r2 = await searchBuiltin('Non Loïc Hervé', { lang: 'fr' });
    assert.ok(seen.some((x) => x.lite === 'Loïc Hervé'));
    assert.ok(r2.some((x) => x.url === 'https://senat.example/loic-herve'));
  } finally { await shut(srv); }
  process.env.ABM_WEB_DDG_URL = 'http://127.0.0.1:1/'; process.env.ABM_WEB_WIKI_URL = 'http://127.0.0.1:1/'; process.env.ABM_WEB_DDG_LITE_URL = 'http://127.0.0.1:1/';
  await assert.rejects(searchBuiltin('x'), { code: 'web_unreachable' });
  delete process.env.ABM_WEB_DDG_URL; delete process.env.ABM_WEB_WIKI_URL; delete process.env.ABM_WEB_DDG_LITE_URL;
});

test('chat : bouton Web (moteur intégré par défaut, ou SearXNG), résultats dans la consigne et pages citées', async () => {
  const s = await startServer();
  const { srv, seen } = fakeServer();
  const url = await listen(srv);
  process.env.ABM_WEB_DDG_URL = `${url}/ddg`; process.env.ABM_WEB_WIKI_URL = `${url}/wiki`; process.env.ABM_WEB_DDG_LITE_URL = `${url}/lite`;
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'm', chatEnabled: true } });
    let st = await s.req('GET', '/api/v1/ai');
    assert.equal(st.json.web, true);
    // moteur intégré : rien à régler
    let r = await s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'Météo ?' }], web: true } });
    assert.equal(lines(r.text).find((o) => o.type === 'web' && o.results).results.length, 3);
    assert.ok(seen.some((x) => x.ddg === 'Météo'));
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
    assert.equal(out.find((o) => o.type === 'web' && 'query' in o).query, 'Il neige à Annecy demain');
    assert.deepEqual(out.find((o) => o.type === 'web' && o.results).results.map((x) => x.n), [1, 2]);
    // les résultats vont avec la question, pas dans le message système (où ils se mêlaient aux notes)
    const sent = seen.filter((x) => x.chat).at(-1).chat.messages;
    assert.doesNotMatch(sent[0].content, /Recherche web faite/);
    assert.match(sent[0].content, /file=<path>/);
    assert.match(sent[0].content, /never with double brackets/);
    assert.match(sent.at(-1).content, /^Il neige à Annecy demain \?\n\n----\nRecherche web faite par l'appli/);
    assert.match(sent.at(-1).content, /\[1\] Météo Annecy \(meteo\.example\)\nNeige demain/);
    const done = out.at(-1);
    assert.equal(done.type, 'done');
    assert.deepEqual(done.web, [{ title: 'Météo Annecy', url: 'https://meteo.example/annecy', n: 1 }]);
  } finally { await s.close(); await shut(srv); delete process.env.ABM_WEB_DDG_URL; delete process.env.ABM_WEB_WIKI_URL; delete process.env.ABM_WEB_DDG_LITE_URL; }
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
    assert.match(seen.filter((x) => x.chat).at(-1).chat.messages.at(-1).content, /La recherche web a échoué/);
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
    r = await s.req('PATCH', `/api/v1/chats/${id}`, { body: { messages: [{ role: 'user', content: 'Fais un tableur' }, { role: 'assistant', content: 'Voilà', web: [{ title: 'A', url: 'https://a.example', n: 2 }, { title: 'B', url: 'javascript:x' }], created: ['Budget.csv'] }] } });
    assert.deepEqual(r.json.messages[1].web, [{ title: 'A', url: 'https://a.example', n: 2 }]);
    assert.deepEqual(r.json.messages[1].created, ['Budget.csv']);
  } finally { await s.close(); await shut(srv); }
});
