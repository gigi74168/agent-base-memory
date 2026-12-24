// v0.11.2 : outil de recherche web de l'IA (une recherche par sujet, « @search » pendant la réponse).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer } from './helpers.js';
import { planQueries, parsePlan, searchRequest, searchMany, webContext, usedWeb } from '../src/websearch.js';

const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`)));
const shut = (srv) => new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); });
const lines = (t) => t.trim().split('\n').map((l) => JSON.parse(l));

const PAGES = {
  'Emmanuel Macron': [{ title: 'Emmanuel Macron', url: 'https://w.example/macron', content: 'Président de la République française.' }],
  'Loïc Hervé': [{ title: 'Loïc Hervé', url: 'https://w.example/herve', content: 'Sénateur de la Haute-Savoie.' }, { title: 'Doublon Macron', url: 'https://w.example/macron', content: 'x' }],
  'Loïc Hervé sénateur': [{ title: 'Loïc Hervé au Sénat', url: 'https://senat.example/herve', content: 'Vice-président du Sénat.' }],
};

function fake({ plan = 'Emmanuel Macron et Loïc Hervé', research = true } = {}) {
  const seen = [];
  const srv = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const u = new URL(req.url, 'http://x');
    if (/^\/api\/(?:ps|show)$/.test(u.pathname)) { res.writeHead(404); return res.end('{}'); } // contexte du modèle (v0.18.5)
    if (u.pathname === '/search') {
      const q = u.searchParams.get('q');
      seen.push({ search: q });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ results: PAGES[q] || [] }));
    }
    const chat = JSON.parse(body || '{}');
    seen.push({ chat });
    const first = chat.messages?.[0]?.content || '';
    let answer;
    if (/^You write web search queries/.test(first)) answer = plan;
    else if (research === 'always' || (research && !chat.messages.some((m) => /^Résultats de ta recherche/.test(m.content)))) answer = '@search Loïc Hervé sénateur';
    else answer = 'Macron est président [1]. Hervé est sénateur [2], et vice-président du Sénat [3].';
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    res.write(`${JSON.stringify({ message: { role: 'assistant', content: answer }, done: false })}\n`);
    res.end(`${JSON.stringify({ message: { content: '' }, done: true })}\n`);
  });
  return { srv, seen };
}

test('découpe une question en une recherche par sujet', () => {
  assert.deepEqual(planQueries('Qui est Emmanuel Macron et Loïc Hervé'), ['Emmanuel Macron', 'Loïc Hervé']);
  assert.deepEqual(planQueries('Non Loïc Hervé ?'), ['Loïc Hervé']);
  assert.deepEqual(planQueries('Il neige à Annecy demain ?'), ['Il neige à Annecy demain']);
  assert.deepEqual(planQueries("c'est quoi la différence entre un chat et un chien"), ['la différence entre un chat et un chien']);
  // ce que le modèle propose : gardé seulement si ça ressemble à des mots-clés
  assert.deepEqual(parsePlan('<think>bof</think>\n1. "Emmanuel Macron"\n- Loïc Hervé'), ['Emmanuel Macron', 'Loïc Hervé']);
  assert.deepEqual(parsePlan("D'après [Météo](https://x.example), il neige demain."), []);
  assert.deepEqual(searchRequest('@search Loïc Hervé\n\n@search « Annecy »'), ['Loïc Hervé', 'Annecy']);
  assert.equal(searchRequest('Je vais chercher @search Loïc Hervé'), null);
  assert.equal(searchRequest('@read Cours/a.md'), null);
});

test('plusieurs recherches : mélangées, sans doublon, numérotation qui continue', async () => {
  const { srv } = fake();
  const url = await listen(srv);
  try {
    const seen = new Set();
    const a = await searchMany(url, ['Emmanuel Macron', 'Loïc Hervé'], { seen });
    assert.deepEqual(a.map((r) => [r.n, r.url]), [[1, 'https://w.example/macron'], [2, 'https://w.example/herve']]);
    const b = await searchMany(url, ['Loïc Hervé sénateur', 'Loïc Hervé'], { seen, from: 3 });
    assert.deepEqual(b.map((r) => [r.n, r.url]), [[3, 'https://senat.example/herve']]);
    assert.match(webContext(b, 'x'), /\[3\] Loïc Hervé au Sénat/);
    assert.deepEqual(usedWeb('voir [3]', [...a, ...b]).map((r) => r.n), [3]);
  } finally { await shut(srv); }
});

test('chat : l’IA cherche chaque nom à part, puis relance une recherche elle-même', async () => {
  const s = await startServer();
  const { srv, seen } = fake();
  const url = await listen(srv);
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'm', chatEnabled: true, webUrl: url } });
    const r = await s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'Qui est Emmanuel Macron et Loïc Hervé' }], web: true } });
    const out = lines(r.text);
    // le modèle a collé les deux noms : l'appli fait quand même une recherche par nom
    assert.deepEqual(out.find((o) => o.type === 'web' && o.queries && !o.results).queries, ['Emmanuel Macron', 'Loïc Hervé']);
    assert.deepEqual(seen.filter((x) => x.search).map((x) => x.search).slice(0, 2).sort(), ['Emmanuel Macron', 'Loïc Hervé']);
    // l'IA a demandé « @search Loïc Hervé sénateur » : l'appli efface sa ligne et cherche
    assert.deepEqual(out.find((o) => o.type === 'search').queries, ['Loïc Hervé sénateur']);
    assert.ok(seen.some((x) => x.search === 'Loïc Hervé sénateur'));
    const last = out.filter((o) => o.type === 'web' && o.results).at(-1);
    assert.deepEqual(last.results.map((x) => x.n), [1, 2, 3]);
    // l'outil est décrit dans le message système, les résultats suivent la question
    const calls = seen.filter((x) => x.chat).map((x) => x.chat.messages);
    assert.match(calls[1][0].content, /@search keywords/);
    assert.match(calls[1].at(-1).content, /\[1\] Emmanuel Macron[\s\S]*\[2\] Loïc Hervé/);
    assert.match(calls[2].at(-1).content, /^Résultats de ta recherche[\s\S]*\[3\] Loïc Hervé au Sénat/);
    const done = out.at(-1);
    assert.equal(done.type, 'done');
    assert.deepEqual(done.web.map((x) => x.n), [1, 2, 3]);
  } finally { await s.close(); await shut(srv); }
});

test('chat : sans le bouton Web, l’IA peut quand même chercher ; une même recherche n’est jamais refaite (v0.17)', async () => {
  const s = await startServer();
  const { srv, seen } = fake({ research: 'always' });
  const url = await listen(srv);
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'm', chatEnabled: true, webUrl: url } });
    const r = await s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'Qui est Loïc Hervé ?' }] } });
    const out = lines(r.text);
    // le modèle redemande sans fin la même chose : cherchée une fois, puis l'outil lui est retiré
    assert.equal(out.filter((o) => o.type === 'search').length, 3);
    assert.equal(seen.filter((x) => x.search).length, 1);
    assert.equal(out.at(-1).type, 'done');
    // recherche coupée dans les réglages : pas d'outil
    await s.req('PUT', '/api/v1/code-ai', { body: { webOff: true } });
    const before = seen.filter((x) => x.search).length;
    const r2 = await s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'Qui est Loïc Hervé ?' }] } });
    assert.ok(!lines(r2.text).some((o) => o.type === 'search'));
    assert.equal(seen.filter((x) => x.search).length, before);
    assert.doesNotMatch(seen.filter((x) => x.chat).at(-1).chat.messages[0].content, /@search/);
  } finally { await s.close(); await shut(srv); }
});
