// v0.5.3 : réglages en rubriques (page servie sur /settings/*) et test du service de captures.
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { startServer } from './helpers.js';

test('les adresses des rubriques de réglages servent l\'appli', async () => {
  const s = await startServer();
  try {
    for (const u of ['/settings', '/settings/agents', '/settings/securite']) {
      const r = await s.req('GET', u);
      assert.equal(r.status, 200, u);
      assert.match(r.text, /<html/i, u);
    }
  } finally { await s.close(); }
});

test('captures : ?check=1 dit si le navigateur de rendu répond, sans planter', async () => {
  const off = await startServer({ env: { RENDER_URL: '' } });
  try {
    const r = await off.req('GET', '/api/v1/render?check=1');
    assert.deepEqual(r.json, { enabled: false });
  } finally { await off.close(); }
  // un port fermé : configuré mais injoignable
  const port = await new Promise((res) => { const srv = net.createServer().listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => res(p)); }); });
  const s = await startServer({ env: { RENDER_URL: `http://127.0.0.1:${port}` } });
  try {
    assert.deepEqual((await s.req('GET', '/api/v1/render')).json, { enabled: true });
    const r = await s.req('GET', '/api/v1/render?check=1');
    assert.equal(r.status, 200);
    assert.equal(r.json.enabled, true);
    assert.equal(r.json.reachable, false);
    assert.equal(typeof r.json.error, 'string');
    assert.ok(!r.json.error.includes('Bearer'));
  } finally { await s.close(); }
});
