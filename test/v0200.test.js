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

test('v0.20 : les clés API sont chiffrées sur le disque, anciennes clés en clair migrées', async () => {
  const { tmpDir, quiet } = await import('./helpers.js');
  const { CodeAI } = await import('../src/codeai.js');
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const root = await tmpDir();
  await fs.mkdir(path.join(root, '.agent-base-memory'), { recursive: true });
  const file = path.join(root, '.agent-base-memory', 'code-ai.json');
  await fs.writeFile(file, JSON.stringify({ provider: 'openai', key: 'sk-secret-123', webKey: 'tvly-abc' }));
  const ai = await new CodeAI(root, { env: {}, log: quiet }).init();
  assert.equal(ai.settings.key, 'sk-secret-123');
  const disk = await fs.readFile(file, 'utf8');
  assert.ok(!disk.includes('sk-secret-123') && !disk.includes('tvly-abc'), 'plus de clé en clair');
  assert.match(disk, /enc:v1:/);
  const again = await new CodeAI(root, { env: {}, log: quiet }).init();
  assert.equal(again.settings.webKey, 'tvly-abc');
});

test('v0.20 : adresse de service vers les métadonnées refusée, réseau de la maison permis', async () => {
  const { assertServiceUrl } = await import('../src/web-guard.js');
  await assert.rejects(assertServiceUrl('http://169.254.169.254/latest'), /métadonnées|réservée/);
  await assert.rejects(assertServiceUrl('http://metadata.google.internal/'), /métadonnées/);
  await assert.rejects(assertServiceUrl('http://user:pw@example.com/'), /identifiants/);
  await assert.rejects(assertServiceUrl('http://evil.test/', { resolve: async () => [{ address: '169.254.169.254' }] }), /réservée/);
  await assertServiceUrl('http://192.168.1.20:11434');
  await assertServiceUrl('http://localhost:8080', { resolve: async () => [{ address: '127.0.0.1' }] });
});

test('v0.20 : DuckDuckGo html bloqué → la version « lite » est bien interrogée', async () => {
  const { searchBuiltin } = await import('../src/websearch.js');
  const seen = [];
  const fetchImpl = async (url) => {
    const u = String(url);
    seen.push(u);
    const resp = (status, text) => ({ status, text: async () => text });
    if (u.includes('tavily')) return resp(429, '{}');
    if (u.includes('/lite')) return resp(200, '<a class="result-link" href="https://exemple.fr/page">Exemple</a><td class="result-snippet">Un extrait</td>');
    if (u.includes('ddg')) return resp(202, '<html>anomaly</html>');
    return resp(200, '{"query":{"pages":[]}}');
  };
  const old = { ...process.env };
  Object.assign(process.env, { ABM_WEB_TAVILY_URL: 'http://t/tavily', ABM_WEB_DDG_URL: 'http://t/ddg', ABM_WEB_DDG_LITE_URL: 'http://t/lite', ABM_WEB_WIKI_URL: 'http://t/wiki', ABM_WEB_DDG_GAP_MS: '0', ABM_WEB_DDG_COOLDOWN_MS: '60000' });
  try {
    const r = await searchBuiltin('exemple pour lite', { fetchImpl, lang: 'fr' });
    assert.ok(seen.some((u) => u.includes('/lite')), 'lite interrogé');
    assert.ok(r.some((x) => x.url === 'https://exemple.fr/page'));
  } finally { process.env = old; }
});

test('v0.20 chats : versions gardées, deux onglets, projets, mémoire, export et import', async () => {
  const s = await startServer();
  try {
    const c = (await s.req('POST', '/api/v1/chats', { body: { messages: [{ role: 'user', content: 'Salut' }, { role: 'assistant', content: 'Bonjour' }] } })).json;
    assert.equal(c.rev, 1);
    // une autre version de la suite est gardée
    const alt = [{ role: 'user', content: 'Salut' }, { role: 'assistant', content: 'Bonjour' }];
    let r = await s.req('PATCH', `/api/v1/chats/${c.id}`, { body: { rev: 1, messages: [{ role: 'user', content: 'Coucou', alts: [alt], alti: 1 }, { role: 'assistant', content: 'Hey' }] } });
    assert.equal(r.status, 200);
    assert.equal(r.json.messages[0].alts[0][1].content, 'Bonjour');
    // un onglet en retard est refusé
    r = await s.req('PATCH', `/api/v1/chats/${c.id}`, { body: { rev: 1, messages: [{ role: 'user', content: 'x' }] } });
    assert.equal(r.status, 409);
    assert.equal(r.json.error, 'chat_changed');
    // archive
    r = await s.req('PATCH', `/api/v1/chats/${c.id}`, { body: { archived: true } });
    assert.equal((await s.req('GET', '/api/v1/chats')).json.chats[0].archived, true);
    // export
    r = await s.req('GET', `/api/v1/chats/${c.id}/export`);
    assert.match(r.text, /## Moi\n\nCoucou/);
    r = await s.req('GET', `/api/v1/chats/${c.id}/export?format=json`);
    const exported = JSON.parse(r.text);
    assert.equal(exported.abm, 'chat');
    // import : le nôtre, ChatGPT, Claude
    const gpt = [{ title: 'GPT', create_time: 1700000000, current_node: 'b', mapping: { a: { message: { author: { role: 'user' }, content: { parts: ['Q ?'] } }, parent: null }, b: { message: { author: { role: 'assistant' }, content: { parts: ['R.'] } }, parent: 'a' } } }];
    const claude = [{ name: 'Claude', created_at: '2026-01-01T00:00:00Z', chat_messages: [{ sender: 'human', text: 'Q2' }, { sender: 'assistant', content: [{ text: 'R2' }] }] }];
    assert.equal((await s.req('POST', '/api/v1/chats/import', { body: exported })).json.imported, 1);
    assert.equal((await s.req('POST', '/api/v1/chats/import', { body: gpt })).json.imported, 1);
    assert.equal((await s.req('POST', '/api/v1/chats/import', { body: claude })).json.imported, 1);
    assert.equal((await s.req('POST', '/api/v1/chats/import', { body: { nope: 1 } })).status, 400);
    // projet et mémoire
    r = await s.req('PUT', `/api/v1/chat-projects/${encodeURIComponent('Stage')}`, { body: { instructions: 'Réponds en anglais.', context: { folders: ['Stage'] } } });
    assert.equal(r.json.project.instructions, 'Réponds en anglais.');
    assert.ok((await s.req('GET', '/api/v1/chats')).json.folders.includes('Stage'));
    r = await s.req('POST', '/api/v1/chat-memory', { body: { text: 'Paul préfère les réponses courtes' } });
    const id = r.json.memory[0].id;
    assert.equal((await s.req('GET', '/api/v1/chat-memory')).json.memory.length, 1);
    await s.req('DELETE', `/api/v1/chat-memory/${id}`);
    assert.equal((await s.req('GET', '/api/v1/chat-memory')).json.memory.length, 0);
  } finally { await s.close(); }
});

test('v0.20 client MCP : brancher un serveur MCP (ici l\'appli elle-même) et lister ses outils', async () => {
  const s = await startServer();
  try {
    const { token } = (await s.req('POST', '/api/v1/tokens', { body: { name: 'self', scope: 'read' } })).json;
    let r = await s.req('PUT', '/api/v1/code-ai/mcp', { body: { servers: [{ name: 'Moi', url: `${s.base}/mcp`, key: token }] } });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.servers[0].hasKey, true);
    assert.doesNotMatch(JSON.stringify(r.json), new RegExp(token));
    r = await s.req('POST', `/api/v1/code-ai/mcp/${r.json.servers[0].id}/test`);
    assert.equal(r.status, 200, r.text);
    assert.ok(r.json.tools.includes('search_notes'));
    r = await s.req('PUT', '/api/v1/code-ai/mcp', { body: { servers: [{ name: 'X', url: 'http://169.254.169.254/' }] } });
    assert.equal(r.status, 400);
  } finally { await s.close(); }
});

test('v0.20 IA : relance après un 503 (Retry-After), modèle de secours, Claude sans température', async () => {
  const { CodeAI, retryDelay } = await import('../src/codeai.js');
  const { tmpDir, quiet } = await import('./helpers.js');
  assert.equal(retryDelay({ headers: { get: () => '2' } }, 0), Math.min(2000, Number(process.env.ABM_AI_RETRY_MAX_MS) || 20000));
  const seen = [];
  let n = 0;
  const fetchImpl = async (url, opts) => {
    const b = JSON.parse(opts.body);
    seen.push({ url, model: b.model, temperature: b.temperature, headers: opts.headers });
    n++;
    if (b.model === 'lent' ) return new Response('{"error":"overloaded"}', { status: 503, headers: { 'retry-after': '0' } });
    return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'ok' } }], usage: { completion_tokens: 1, prompt_tokens: 1 } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const ai = await new CodeAI(await tmpDir(), { env: {}, log: quiet, fetchImpl }).init();
  await ai.update({ provider: 'anthropic', key: 'sk-ant-x', model: 'lent', chatEnabled: true, chatModel: 'lent', chatFallbackModel: 'rapide' });
  const out = await ai.chat([{ role: 'user', content: 'salut' }], { think: false });
  assert.equal(out.fallback.to, 'rapide');
  assert.equal(seen.filter((x) => x.model === 'lent').length, 3, '1 essai + 2 relances');
  assert.equal(seen.at(-1).temperature, undefined, 'pas de température pour Claude');
  assert.equal(seen.at(-1).headers['x-api-key'], 'sk-ant-x');
  assert.match(seen.at(-1).url, /api\.anthropic\.com\/v1\/chat\/completions/);
});
