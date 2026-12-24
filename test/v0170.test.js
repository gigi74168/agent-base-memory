// v0.17 : recherche web agentique. L'IA a un outil de recherche qu'elle relance autant de fois
// qu'elle veut (plafond par réponse), et les sources gardent la recherche qui les a trouvées.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { startServer, tmpDir } from './helpers.js';
import { EFFORT, searchTool, MAX_SEARCH_ROUNDS } from '../src/assistant.js';
import { ChatStore } from '../src/chats.js';

const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`)));
const shut = (srv) => new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); });
const lines = (t) => t.trim().split('\n').map((l) => JSON.parse(l));

test('outil de recherche : « autant de fois que tu veux », avec le plafond de la réponse', () => {
  const t = searchTool(3, 20);
  assert.match(t, /as many times as you need \(up to 20 searches/);
  assert.match(t, /search again/);
  assert.match(t, /Never repeat a search/);
  assert.ok(MAX_SEARCH_ROUNDS >= 6);
  assert.ok(EFFORT.medium.searches >= 6 && EFFORT.medium.maxQueries >= 15);
  assert.ok(EFFORT.high.searches > EFFORT.medium.searches && EFFORT.high.maxQueries > EFFORT.medium.maxQueries);
  assert.ok(EFFORT.low.searches >= 3 && EFFORT.low.maxQueries <= 8); // « Rapide » (par défaut) relance aussi, mais moins
});

test('chat Normal : l\'IA relance seule plusieurs recherches d\'affilée, puis répond', async () => {
  const s = await startServer();
  const searches = [];
  const prompts = [];
  let round = 0;
  const srv = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const u = new URL(req.url, 'http://x');
    if (/^\/api\/(?:ps|show)$/.test(u.pathname)) { res.writeHead(404); return res.end('{}'); } // contexte du modèle (v0.18.5)
    if (u.pathname === '/search') {
      const q = u.searchParams.get('q');
      searches.push(q);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ results: [{ title: `Page ${q}`, url: `https://w.example/${encodeURIComponent(q)}`, content: `À propos de ${q}.` }] }));
    }
    const chat = JSON.parse(body || '{}');
    prompts.push(chat.messages);
    // 4 tours de recherche choisis par l'IA, puis la réponse
    const answer = round < 4 ? `@search étape ${round++}` : 'Voilà la réponse [1] [4].';
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    res.write(`${JSON.stringify({ message: { role: 'assistant', content: answer }, done: false })}\n`);
    res.end(`${JSON.stringify({ message: { content: '' }, done: true })}\n`);
  });
  const url = await listen(srv);
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'm', chatEnabled: true, webUrl: url } });
    const r = await s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'Quel est le prix du Livret A ?' }], effort: 'medium' } });
    const out = lines(r.text);
    assert.equal(out.at(-1).type, 'done', JSON.stringify(out.at(-1)));
    assert.deepEqual(searches, ['étape 0', 'étape 1', 'étape 2', 'étape 3']);
    assert.equal(out.filter((o) => o.type === 'search').length, 4);
    // chaque résultat dit quelle recherche l'a trouvé (pour l'arbre du thème Studio)
    const last = out.filter((o) => o.type === 'web' && o.results).at(-1);
    assert.equal(last.results.length, 4);
    assert.deepEqual(last.results.map((x) => x.q), ['étape 0', 'étape 1', 'étape 2', 'étape 3']);
    assert.deepEqual(out.at(-1).web.map((w) => w.n), [1, 4]);
    // l'outil est annoncé, et après chaque tour l'IA peut relancer
    assert.match(prompts[0][0].content, /as many times as you need/);
    assert.match(prompts[1].at(-1).content, /relancer des recherches/);
  } finally { await s.close(); await shut(srv); }
});

test('discussions gardées : les sources retiennent leur recherche', async () => {
  const dir = await tmpDir();
  const store = new ChatStore(path.join(dir, 'chats'));
  const c = await store.create({ messages: [
    { role: 'user', content: 'x' },
    { role: 'assistant', content: 'y', search: { queries: Array.from({ length: 40 }, (_, i) => ({ q: `r${i}`, n: 1 })), sources: [{ title: 'A', url: 'https://a.example', q: 'r0' }, { title: 'B', url: 'https://b.example' }] } },
  ] });
  const m = (await store.get(c.id)).messages[1];
  assert.equal(m.search.queries.length, 40); // plus de 25 recherches gardées
  assert.equal(m.search.sources[0].q, 'r0');
  assert.equal(m.search.sources[1].q, undefined);
});
