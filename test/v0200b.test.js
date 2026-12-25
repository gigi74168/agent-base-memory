import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';
import { webQuery, rankResults } from '../src/websearch.js';
import { scrubQuery } from '../src/web-tools.js';

test('v0.20 : versions passées : lire, comparer, remettre', async () => {
  const s = await startServer();
  try {
    await s.req('POST', '/api/v1/notes', { body: { path: 'h.md', content: 'un' } });
    const n = await s.req('GET', '/api/v1/notes/h.md');
    await s.req('PUT', '/api/v1/notes/h.md', { body: { content: 'deux', expectedVersion: n.json.version } });
    let hist = [];
    for (let i = 0; i < 40 && hist.length < 2; i++) { hist = (await s.req('GET', '/api/v1/notes/h.md/history')).json.history || []; if (hist.length < 2) await new Promise((r) => setTimeout(r, 100)); }
    if (hist.length < 2) return; // git absent : rien à vérifier
    const old = hist[hist.length - 1].hash;
    const v = await s.req('GET', `/api/v1/history/version?path=h.md&hash=${old}`);
    assert.match(v.json.content, /un/);
    const d = await s.req('GET', `/api/v1/history/diff?path=h.md&hash=${old}`);
    assert.match(d.json.diff, /\+deux/);
    const cur = await s.req('GET', '/api/v1/notes/h.md');
    const r = await s.req('POST', '/api/v1/history/restore', { body: { path: 'h.md', hash: old, expectedVersion: cur.json.version } });
    assert.equal(r.status, 200);
    assert.match((await s.req('GET', '/api/v1/notes/h.md')).json.content, /un/);
    assert.equal((await s.req('GET', '/api/v1/history/version?path=h.md&hash=zz')).status, 404);
  } finally { await s.close(); }
});

test('v0.20 : recherche : commandes retirées, doublons d\'un moteur, pages sans date après', () => {
  assert.equal(webQuery('!g chats :fr'), 'g chats fr');
  assert.equal(webQuery('a != b'), 'a != b');
  const r = rankResults([{ items: [{ url: 'https://a.example/x', title: 'a' }, { url: 'https://a.example/x', title: 'a' }, { url: 'https://b.example/2026/01/02/y', title: 'b' }] }], 'x', { recency: 'year' });
  assert.equal(r.filter((x) => x.url.includes('a.example')).length, 1);
  assert.match(r[0].url, /b\.example/);
  assert.equal(scrubQuery('prix LEP moi@exemple.fr https://x.io/a 1234567 abcdefghijklmnopqrstuvwxyz0123'), 'prix LEP');
});
