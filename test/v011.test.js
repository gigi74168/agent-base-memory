// v0.11 : recherche web du chat (SearXNG) et fichiers créés par l'IA (notes, diapos, documents, tableurs).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer } from './helpers.js';
import { searchWeb, webContext, usedWeb, webQuery } from '../src/websearch.js';

function fakeServer({ searxStatus = 200 } = {}) {
  const seen = [];
  const srv = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const u = new URL(req.url, 'http://x');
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

test('chat : bouton Web seulement avec un SearXNG, résultats dans la consigne et pages citées en sources', async () => {
  const s = await startServer();
  const { srv, seen } = fakeServer();
  const url = await listen(srv);
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'm', chatEnabled: true } });
    let st = await s.req('GET', '/api/v1/ai');
    assert.equal(st.json.web, false);
    // sans SearXNG, « web » est ignoré
    let r = await s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'Météo ?' }], web: true } });
    assert.ok(!lines(r.text).some((o) => o.type === 'web'));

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
  } finally { await s.close(); await shut(srv); }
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
