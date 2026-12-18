// v0.12.2 : en mode Poussé, l'IA choisit elle-même jusqu'à 25 recherches ; « Créer : code ou page web ».
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer } from './helpers.js';
import { parsePlan, searchRequest, planMessages } from '../src/websearch.js';
import { EFFORT, makeHint, searchTool } from '../src/assistant.js';

const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`)));
const shut = (srv) => new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); });
const lines = (t) => t.trim().split('\n').map((l) => JSON.parse(l));

test('budget de recherches : 3 par défaut, 25 en Poussé, choisies par l’IA', () => {
  const six = 'nucléaire France part\nEPR Flamanville\nprix électricité 2026\ncandidat A énergie\ncandidat B énergie\ncandidat C énergie\nen trop';
  assert.equal(parsePlan(six).length, 3);
  assert.equal(parsePlan(six, 6).length, 6);
  const ask = Array.from({ length: 8 }, (_, i) => `@search sujet ${i}`).join('\n');
  assert.equal(searchRequest(ask).length, 3);
  assert.equal(searchRequest(ask, 6).length, 6);
  assert.match(planMessages('x', 6)[0].content, /1 to 6 short/);
  assert.match(planMessages('x', 6)[0].content, /one query per part/);
  assert.doesNotMatch(planMessages('x')[0].content, /one query per part/);
  assert.equal(EFFORT.high.maxQueries, 50); // v0.15 : recherche agentique, plafond relevé
  assert.ok(EFFORT.low.maxQueries <= 8 && EFFORT.medium.maxQueries <= 20);
  assert.match(searchTool(6).join ? searchTool(6).join('\n') : String(searchTool(6)), /6 lines/);
  assert.match(makeHint('code'), /html/);
});

test('chat Poussé : plusieurs vagues de recherches, jamais plus de 50 au total', async () => {
  const s = await startServer();
  let n = 0;
  const searches = [];
  const srv = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/search') {
      const q = u.searchParams.get('q');
      searches.push(q);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ results: [{ title: q, url: `https://w.example/${encodeURIComponent(q)}`, content: `Page sur ${q}.` }] }));
    }
    const chat = JSON.parse(body || '{}');
    const first = chat.messages?.[0]?.content || '';
    let answer;
    if (/^You write web search queries/.test(first)) answer = Array.from({ length: 8 }, (_, i) => `plan ${i}`).join('\n');
    else answer = Array.from({ length: 8 }, () => `@search sujet ${n++}`).join('\n');
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    res.write(`${JSON.stringify({ message: { role: 'assistant', content: answer }, done: false })}\n`);
    res.end(`${JSON.stringify({ message: { content: '' }, done: true })}\n`);
  });
  const url = await listen(srv);
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'm', chatEnabled: true, webUrl: url } });
    const r = await s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'Compare les programmes énergie des candidats et la part du nucléaire' }], web: true, effort: 'high' } });
    const out = lines(r.text);
    assert.equal(out.at(-1).type, 'done');
    assert.equal(searches.filter((q) => q.startsWith('plan')).length, 6);
    assert.ok(searches.length > 12, `seulement ${searches.length} recherches`);
    assert.ok(searches.length <= 50, `${searches.length} recherches`);
    // en mode normal : 3 au plus au départ
    searches.length = 0;
    await s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'Qui est X ?' }], web: true, effort: 'low' } });
    assert.ok(searches.length <= 8, `${searches.length} recherches en mode rapide`);
  } finally { await s.close(); await shut(srv); }
});
