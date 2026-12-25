// v0.20.0 : corrections de l'audit de la v0.18.6.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startServer } from './helpers.js';

async function mcp(s) {
  const { token } = (await s.req('POST', '/api/v1/tokens', { body: { name: 'claude', scope: 'write' } })).json;
  const c = new Client({ name: 't', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${s.base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  const raw = (name, args = {}) => c.callTool({ name, arguments: args });
  const call = async (name, args = {}) => { const r = await raw(name, args); assert.ok(!r.isError, r.content?.[0]?.text); return JSON.parse(r.content[0].text); };
  return { c, raw, call };
}

test('v0.20 MCP : remplacer un fichier existant demande sa version (ou overwrite)', async () => {
  const s = await startServer();
  try {
    const { c, raw, call } = await mcp(s);
    const a = await call('write_note', { path: 'A.md', content: '# A\nun' });
    let r = await raw('write_note', { path: 'A.md', content: '# A\ndeux' });
    assert.ok(r.isError);
    assert.match(r.content[0].text, /version_required/);
    assert.match(r.content[0].text, new RegExp(a.version));
    const b = await call('write_note', { path: 'A.md', content: '# A\ndeux', expected_version: a.version });
    await call('write_note', { path: 'A.md', content: '# A\ntrois', overwrite: true });
    r = await raw('write_note', { path: 'A.md', content: '# A\nquatre', expected_version: b.version });
    assert.ok(r.isError, 'ancienne version refusée');
    // même contenu : pas d'erreur (rien n'est écrasé)
    await call('write_note', { path: 'A.md', content: '# A\ntrois' });
    await call('write_file', { path: 'x.csv', content: 'a,b' });
    r = await raw('write_file', { path: 'x.csv', content: 'c,d' });
    assert.match(r.content[0].text, /version_required/);
    // suppression et déplacement : version vérifiée quand elle est donnée
    r = await raw('delete_file', { path: 'x.csv', expected_version: 'nimportequoi' });
    assert.ok(r.isError);
    r = await raw('move_file', { from: 'x.csv', to: 'y.csv', expected_version: 'nimportequoi' });
    assert.ok(r.isError);
    await c.close();
  } finally { await s.close(); }
});

test('v0.20 MCP : edit_note / edit_file remplacent un passage', async () => {
  const s = await startServer();
  try {
    const { c, raw, call } = await mcp(s);
    await call('write_note', { path: 'B.md', content: '# B\nchat chat chien' });
    let r = await raw('edit_note', { path: 'B.md', old_text: 'chat', new_text: 'loup' });
    assert.match(r.content[0].text, /ambiguous/);
    r = await raw('edit_note', { path: 'B.md', old_text: 'renard', new_text: 'x' });
    assert.match(r.content[0].text, /text_not_found/);
    const out = await call('edit_note', { path: 'B.md', old_text: 'chien', new_text: 'loup $& $1' });
    assert.equal((await call('read_note', { path: 'B.md' })).content, '# B\nchat chat loup $& $1');
    assert.ok(out.version);
    assert.equal((await call('edit_note', { path: 'B.md', old_text: 'chat', new_text: 'puma', replace_all: true })).replaced, 2);
    await call('write_file', { path: 'c.txt', content: 'bonjour monde' });
    await call('edit_file', { path: 'c.txt', old_text: 'monde', new_text: 'Paul' });
    assert.equal((await call('read_file', { path: 'c.txt' })).content, 'bonjour Paul');
    await c.close();
  } finally { await s.close(); }
});

test('v0.20 MCP : modifier et supprimer un ticket, tableau trop grand refusé', async () => {
  const s = await startServer();
  try {
    const { c, raw, call } = await mcp(s);
    await call('write_board', { path: 'P', title: 'Projet' });
    const { card } = await call('add_board_card', { path: 'P', title: 'Logo', priority: 'low' });
    const up = await call('update_board_card', { path: 'P', card: card.id, priority: 'urgent', notes: 'vite' });
    assert.equal(up.card.priority, 'urgent');
    assert.equal(up.card.title, 'Logo');
    assert.equal((await call('delete_board_card', { path: 'P', card: 'Logo' })).deleted, card.id);
    const cols = Array.from({ length: 31 }, (_, i) => ({ name: `C${i}` }));
    const r = await raw('write_board', { path: 'Q', columns: cols });
    assert.ok(r.isError);
    await c.close();
  } finally { await s.close(); }
});
