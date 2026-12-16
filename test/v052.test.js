import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startServer } from './helpers.js';

async function connect(url, headers = {}) {
  const client = new Client({ name: 'test-agent', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }));
  return client;
}
const data = (r) => JSON.parse(r.content[0].text);
const split = (str, n) => Array.from({ length: Math.ceil(str.length / n) }, (_, i) => str.slice(i * n, (i + 1) * n));

test('MCP upload_chunk : une grosse page HTML et un PDF arrivent en morceaux', async () => {
  const s = await startServer();
  try {
    const { token } = (await s.req('POST', '/api/v1/tokens', { body: { name: 'importeur', scope: 'write' } })).json;
    const c = await connect(`${s.base}/mcp`, { Authorization: `Bearer ${token}` });

    // page de ~1,3 Mo, envoyée en 14 morceaux de 100 Ko, dans le désordre
    const html = `<!doctype html><html><body>${'<p>Liquid Glass é</p>'.repeat(65000)}</body></html>`;
    const parts = split(html, 100_000);
    let r = await c.callTool({ name: 'upload_chunk', arguments: { path: 'pages/liquid-glass.html', part: 1, total_parts: parts.length, data: parts[0] } });
    assert.ok(!r.isError, r.content?.[0]?.text);
    const id = data(r).upload_id;
    assert.equal(data(r).done, false);
    for (let i = parts.length; i >= 2; i--) {
      r = await c.callTool({ name: 'upload_chunk', arguments: { path: 'pages/liquid-glass.html', upload_id: id, part: i, total_parts: parts.length, data: parts[i - 1] } });
      assert.ok(!r.isError, r.content?.[0]?.text);
    }
    assert.equal(data(r).done, true);
    assert.equal(data(r).saved.path, 'pages/liquid-glass.html');
    const got = await s.req('GET', '/api/v1/files/pages/liquid-glass.html', { token });
    assert.equal(got.status, 200);
    assert.equal(got.json.content, html);

    // un morceau renvoyé deux fois ne double pas le contenu ; un PDF en base64
    const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(300_000, 7)]).toString('base64');
    const pp = split(pdf, 90_000);
    r = await c.callTool({ name: 'upload_chunk', arguments: { path: 'docs/cours.pdf', part: 1, total_parts: pp.length, data: pp[0], encoding: 'base64' } });
    const pid = data(r).upload_id;
    r = await c.callTool({ name: 'upload_chunk', arguments: { path: 'docs/cours.pdf', upload_id: pid, part: 1, total_parts: pp.length, data: pp[0], encoding: 'base64' } });
    assert.deepEqual(data(r).missing, [2, 3, 4, 5].slice(0, pp.length - 1));
    for (let i = 2; i <= pp.length; i++) r = await c.callTool({ name: 'upload_chunk', arguments: { path: 'docs/cours.pdf', upload_id: pid, part: i, total_parts: pp.length, data: pp[i - 1], encoding: 'base64' } });
    assert.equal(data(r).done, true);
    assert.equal(data(r).saved.size, 300_009);

    // erreurs claires
    r = await c.callTool({ name: 'upload_chunk', arguments: { path: 'x.html', part: 2, total_parts: 3, data: 'a' } });
    assert.ok(r.isError);
    assert.match(r.content[0].text, /morceau 1/);
    r = await c.callTool({ name: 'upload_chunk', arguments: { path: 'x.html', upload_id: 'a'.repeat(24), part: 2, total_parts: 3, data: 'a' } });
    assert.match(r.content[0].text, /upload_not_found/);
    r = await c.callTool({ name: 'upload_chunk', arguments: { path: '../evil.html', part: 1, total_parts: 2, data: 'a' } });
    assert.ok(r.isError);
    await c.close();

    // un autre jeton ne peut pas finir l'envoi d'un autre
    const other = (await s.req('POST', '/api/v1/tokens', { body: { name: 'autre', scope: 'write' } })).json.token;
    const c2 = await connect(`${s.base}/mcp`, { Authorization: `Bearer ${token}` });
    r = await c2.callTool({ name: 'upload_chunk', arguments: { path: 'a.md', part: 1, total_parts: 2, data: '# A\n' } });
    const aid = data(r).upload_id;
    await c2.close();
    const c3 = await connect(`${s.base}/mcp`, { Authorization: `Bearer ${other}` });
    r = await c3.callTool({ name: 'upload_chunk', arguments: { path: 'a.md', upload_id: aid, part: 2, total_parts: 2, data: 'suite' } });
    assert.match(r.content[0].text, /upload_not_found/);
    // lecture seule : pas d'outil
    await c3.close();
  } finally { await s.close(); }
});

test('tableaux Markdown : lecture, réécriture alignée, échappements gardés', async () => {
  const { parseTable, serializeTable, cellToMd, mdToCell } = await import('../public/js/editors/mdtable.js');
  const src = '| Partie | Points | Notes |\n|:--|--:|:-:|\n| Contexte | 4 | effectif (\\~10) |\n| a \\| b | `x` |\n';
  const t = parseTable(src);
  assert.deepEqual(t.aligns, ['left', 'right', 'center']);
  assert.deepEqual(t.rows[2], ['a \\| b', '`x`', '']); // ligne courte complétée
  const out = serializeTable(t);
  assert.equal(out.split('\n')[1], '| :------- | -----: | :-------------: |');
  assert.deepEqual(parseTable(out), t); // aller-retour sans perte
  assert.equal(mdToCell('effectif (\\~10)<br>suite'), 'effectif (~10)\nsuite');
  assert.equal(cellToMd('a | b\nc'), 'a \\| b<br>c');
  assert.equal(parseTable('| a |\n| pas une ligne de séparation |'), null);
});
