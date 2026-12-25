import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { readFileSync } from 'node:fs';
import { startServer } from './helpers.js';

async function connect(url, headers = {}) {
  const client = new Client({ name: 'test-agent', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }));
  return client;
}
const data = (r) => JSON.parse(r.content[0].text);

test('MCP : un agent écrit, cherche, lit, relie et ajoute une image', async () => {
  const s = await startServer();
  try {
    const { token } = (await s.req('POST', '/api/v1/tokens', { body: { name: 'claude', scope: 'write' } })).json;
    const c = await connect(`${s.base}/mcp`, { Authorization: `Bearer ${token}` });
    const tools = (await c.listTools()).tools.map((t) => t.name).sort();
    assert.deepEqual(tools, ['add_board_card', 'append_to_note', 'create_folder', 'delete_board_card', 'delete_file', 'delete_folder', 'delete_note', 'edit_file', 'edit_note', 'get_backlinks', 'get_base_info', 'get_graph', 'get_history', 'list_files', 'list_folders', 'list_notes', 'list_shared_with_me', 'list_tags', 'list_trash', 'move_board_card', 'move_file', 'move_note', 'read_file', 'read_note', 'read_shared', 'read_version', 'restore_from_trash', 'restore_version', 'screenshot', 'search_notes', 'suggest_links', 'update_board_card', 'upload_chunk', 'upload_file', 'upload_image', 'write_board', 'write_file', 'write_note', 'write_shared']);
    assert.match(c.getInstructions(), /agents\/Règles\.md/);
    // le skill pour agents ne cite que des outils qui existent, et les cite tous
    const skill = readFileSync(new URL('../skills/agent-base-memory/SKILL.md', import.meta.url), 'utf8');
    const cited = [...new Set([...skill.matchAll(/`([a-z][a-z_]+)`/g)].map((m) => m[1]).filter((n) => n === 'screenshot' || /^(search|list|read|get|write|append|move|delete|upload|restore|add|create|suggest|edit|update)_/.test(n)))].sort();
    assert.deepEqual(cited, tools);
    let r = await c.callTool({ name: 'write_note', arguments: { path: 'Paul/Préférences.md', content: '# Préférences\nRéponses courtes. Voir [[Projets]] #perso' } });
    assert.ok(!r.isError, r.content?.[0]?.text);
    await c.callTool({ name: 'write_note', arguments: { path: 'Projets.md', content: '# Projets\n- agent-base-memory' } });
    r = await c.callTool({ name: 'search_notes', arguments: { query: 'courtes' } });
    assert.equal(data(r).results[0].path, 'Paul/Préférences.md');
    r = await c.callTool({ name: 'read_note', arguments: { path: 'Projets' } });
    const note = data(r);
    assert.deepEqual(note.backlinks, ['Paul/Préférences.md']);
    // conflit : un autre agent a modifié la note entre-temps
    await c.callTool({ name: 'append_to_note', arguments: { path: 'Projets.md', content: '- autre chose' } });
    r = await c.callTool({ name: 'write_note', arguments: { path: 'Projets.md', content: 'écrasement', expected_version: note.version } });
    assert.ok(r.isError);
    assert.match(r.content[0].text, /conflict/);
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    r = await c.callTool({ name: 'upload_image', arguments: { filename: 'schema.png', data_base64: png, note_path: 'Projets.md', append_to_note: true } });
    assert.ok(!r.isError, r.content?.[0]?.text);
    assert.match(data(r).markdown, /^!\[schema\]\(attachments\//);
    r = await c.callTool({ name: 'read_note', arguments: { path: 'Projets.md' } });
    assert.equal(data(r).attachments.length, 1);
    r = await c.callTool({ name: 'get_graph', arguments: { center: 'Projets.md', depth: 1 } });
    assert.ok(data(r).links.length >= 1);
    await c.close();
    // l'auteur des commits est le nom du jeton
    const h = await s.req('GET', '/api/v1/notes/Projets.md/history', { token });
    assert.ok(h.json.history.some((x) => x.author === 'claude'));
  } finally { await s.close(); }
});

test('MCP : jeton lecture seule = outils de lecture seulement ; jeton dans l\'URL ; sans jeton = 401', async () => {
  const s = await startServer();
  try {
    const { token } = (await s.req('POST', '/api/v1/tokens', { body: { name: 'lecteur', scope: 'read' } })).json;
    const c = await connect(`${s.base}/mcp/${token}`);
    const tools = (await c.listTools()).tools.map((t) => t.name);
    assert.ok(!tools.includes('write_note'));
    assert.ok(tools.includes('read_note'));
    await c.close();
    const r = await fetch(`${s.base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
    assert.equal(r.status, 401);
    assert.match(r.headers.get('www-authenticate'), /Bearer/);
    const g = await fetch(`${s.base}/mcp`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(g.status, 405);
  } finally { await s.close(); }
});
