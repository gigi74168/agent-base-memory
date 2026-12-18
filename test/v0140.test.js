// v0.14.0 : réflexion ElephantPool / Gemma 4 (2e essai léger, en-tête des paramètres ignorés,
// capacités « reasoning », balise <|think|>, cache vidé au changement de réglages) et temps de réponse en ms.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer, tmpDir, quiet } from './helpers.js';
import { CodeAI, GEMMA_THINK } from '../src/codeai.js';
import { StatsStore, p95 } from '../src/stats.js';

const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`)));
const shut = (srv) => new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); });
const sse = (res, parts) => { res.writeHead(200, { 'Content-Type': 'text/event-stream', 'x-elephantpool-ignored': 'reasoning_effort, think' }); for (const p of parts) res.write(`data: ${JSON.stringify({ choices: [{ delta: p }] })}\n\n`); res.end('data: [DONE]\n\n'); };

function pool() {
  const g = { seen: [], mode: 'light' };
  g.srv = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url.endsWith('/public/models')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ data: [
        { id: 'gemma-4-e4b', hosts_live: 3, capabilities: ['tool-use'] },
        { id: 'gemma-4-12b', hosts_live: 2, capabilities: ['tool-use', 'reasoning'] },
        { id: 'gemma-4-26b-a4b', hosts_live: 0, capabilities: ['reasoning'] },
      ] }));
    }
    let body = ''; for await (const c of req) body += c;
    const b = JSON.parse(body || '{}');
    g.seen.push(b);
    const sys = b.messages?.find((m) => m.role === 'system')?.content || '';
    if (g.mode === 'light' && (b.reasoning_effort || b.think)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: { message: 'unsupported_parameter: reasoning_effort' } }));
    }
    if (g.mode === 'light' && b.chat_template_kwargs) return sse(res, [{ reasoning_content: 'Je pense.' }, { content: 'OK' }]);
    if (g.mode === 'tag' && sys.startsWith(GEMMA_THINK)) return sse(res, [{ content: '<|channel>thought\nJe pèse.<channel|>OK' }]);
    if (g.mode === 'leak' && sys.startsWith(GEMMA_THINK)) return sse(res, [{ content: 'thought\nJe pèse. OK' }]);
    return sse(res, [{ content: 'OK' }]);
  });
  return g;
}

test('réflexion : 2e essai avec le seul chat_template_kwargs, retenu ; en-tête des paramètres ignorés', async () => {
  const g = pool();
  const url = await listen(g.srv);
  try {
    const ai = await new CodeAI(await tmpDir(), { env: {}, log: quiet }).init();
    Object.assign(ai.data, { enabled: true, provider: 'elephantpool', url, model: 'qwen3.5-9b', key: 'k', chatEnabled: true });
    const m = [{ role: 'user', content: 'hey' }];
    let out = await ai.chat(m);
    assert.equal(out.thought, 'Je pense.');
    assert.equal(out.thinkInfo.light, true);
    assert.deepEqual(out.thinkInfo.params, ['chat_template_kwargs']);
    assert.deepEqual(out.thinkInfo.ignored, ['reasoning_effort', 'think']);
    assert.equal(g.seen.length, 2);
    // retenu : un seul envoi, léger
    out = await ai.chat(m);
    assert.equal(g.seen.length, 3);
    assert.equal(g.seen.at(-1).reasoning_effort, undefined);
    assert.deepEqual(g.seen.at(-1).chat_template_kwargs, { enable_thinking: true });
    assert.equal(out.thought, 'Je pense.');
  } finally { await shut(g.srv); }
});

test('réflexion : capacités « reasoning » lues chez ElephantPool pendant Tester', async () => {
  const g = pool();
  g.mode = 'plain';
  const url = await listen(g.srv);
  try {
    const ai = await new CodeAI(await tmpDir(), { env: {}, log: quiet }).init();
    Object.assign(ai.data, { enabled: true, provider: 'elephantpool', url, model: 'gemma-4-e4b', key: 'k', chatEnabled: true });
    const out = await ai.chat([{ role: 'user', content: 'hey' }], { retryThink: true });
    assert.equal(out.thinkInfo.caps.reasoning, false);
    assert.deepEqual(out.thinkInfo.caps.reasoningModels, ['gemma-4-12b']);
    assert.equal(out.thinkInfo.tag, 'none');
  } finally { await shut(g.srv); }
});

test('Gemma 4 : balise <|think|> essayée par Tester, gardée si elle marche, abandonnée si la passerelle l\'efface', async () => {
  const g = pool();
  g.mode = 'tag';
  const url = await listen(g.srv);
  try {
    const ai = await new CodeAI(await tmpDir(), { env: {}, log: quiet }).init();
    Object.assign(ai.data, { enabled: true, provider: 'elephantpool', url, model: 'gemma-4-e4b', key: 'k', chatEnabled: true });
    const m = [{ role: 'system', content: 'Tu es utile.' }, { role: 'user', content: 'hey' }];
    // sans Tester : pas de balise
    let out = await ai.chat(m);
    assert.equal(out.thought, '');
    assert.ok(!g.seen.at(-1).messages[0].content.startsWith(GEMMA_THINK));
    // Tester : balise envoyée, réflexion lue dans les balises Gemma, état « ok » retenu
    out = await ai.chat(m, { retryThink: true });
    assert.equal(out.thought, '\nJe pèse.');
    assert.equal(out.text, 'OK');
    assert.equal(out.thinkInfo.tag, 'ok');
    assert.equal(m[0].content, 'Tu es utile.', 'les messages de l\'appelant ne changent pas');
    // ensuite, sans Tester : la balise est envoyée d'office
    out = await ai.chat(m);
    assert.ok(g.seen.at(-1).messages[0].content.startsWith(GEMMA_THINK));
    assert.equal(out.text, 'OK');
    // une passerelle qui efface les balises : « leak », plus envoyée
    g.mode = 'leak';
    Object.assign(ai.data, { model: 'gemma-4-12b' });
    out = await ai.chat(m, { retryThink: true });
    assert.equal(out.thinkInfo.tag, 'leak');
    assert.ok(!/^thought/.test(out.text));
    await ai.chat(m);
    assert.ok(!g.seen.at(-1).messages[0].content.startsWith(GEMMA_THINK));
  } finally { await shut(g.srv); }
});

test('changer de modèle dans les réglages oublie les refus de réflexion retenus', async () => {
  const ai = await new CodeAI(await tmpDir(), { env: {}, log: quiet }).init();
  await ai.update({ provider: 'elephantpool', model: 'a', chatEnabled: true });
  ai.noThink = new Set(['x|a']);
  ai.thinkLight = new Set(['x|a']);
  await ai.update({ chatModel: 'b' });
  assert.equal(ai.noThink.size, 0);
  assert.equal(ai.thinkLight.size, 0);
  ai.noThink.add('x|b');
  await ai.update({ chatMaxTokens: 4096 });
  assert.equal(ai.noThink.size, 1, 'un réglage sans rapport ne vide pas le cache');
});

test('stats : temps de réponse en ms par agent, action, IA et dernières requêtes', async () => {
  const st = await new StatsStore(await tmpDir(), { log: quiet }).init();
  for (const ms of [5, 10, 20, 40, 2000]) st.record({ who: 'Claude', via: 'api', action: 'GET notes', ms, status: 200 });
  st.record({ who: 'Claude', via: 'mcp', action: 'read_note', ms: 12, status: 200 });
  st.record({ who: 'Claude', via: 'api', action: 'GET nope', ms: 3, status: 404, error: true });
  st.aiCall({ kind: 'chat', provider: 'elephantpool', model: 'gemma-4-e4b', out: 50, genMs: 1000, ms: 1500, ttfbMs: 300 });
  const l = st.latencySummary({ days: 7 });
  assert.equal(l.all.n, 7);
  assert.equal(l.mcp.n, 1);
  assert.equal(l.api.n, 6);
  assert.equal(l.all.max, 2000);
  const claude = l.agents.find((a) => a.name === 'Claude');
  assert.equal(claude.n, 7);
  assert.equal(claude.actions[0].action, 'GET notes');
  assert.equal(claude.actions[0].max, 2000);
  assert.deepEqual(l.ai, [{ provider: 'elephantpool', model: 'gemma-4-e4b', calls: 1, avgMs: 1500, ttfbMs: 300, maxMs: 1500 }]);
  assert.equal(l.recent[0].via, 'ia');
  assert.equal(l.recent[0].ttfb, 300);
  assert.ok(l.recent.some((r) => r.status === 404 && r.error));
  assert.equal(p95({ n: 0 }), 0);
});

test('API : chaque requête est chronométrée et /stats/latency répond', async () => {
  const app = await startServer();
  try {
    await app.req('GET', '/api/v1/notes');
    await app.req('GET', '/api/v1/notes');
    const r = await app.req('GET', '/api/v1/stats/latency?days=7');
    assert.equal(r.status, 200);
    assert.ok(r.json.api.n >= 2);
    assert.ok(r.json.recent.some((x) => x.action === 'GET notes' && typeof x.ms === 'number'));
  } finally { await app.close(); }
});

test('v0.14 MCP : dossiers, fichiers, historique et infos', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
  const s = await startServer();
  try {
    const { token } = (await s.req('POST', '/api/v1/tokens', { body: { name: 'claude', scope: 'write' } })).json;
    const c = new Client({ name: 't', version: '1' });
    await c.connect(new StreamableHTTPClientTransport(new URL(`${s.base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    const call = async (name, args = {}) => { const r = await c.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return JSON.parse(r.content[0].text); };
    assert.equal((await call('create_folder', { path: 'projets/homelab' })).created, true);
    assert.deepEqual((await call('list_folders', { under: 'projets' })).folders, ['projets/homelab']);
    await call('write_file', { path: 'projets/homelab/plan.csv', content: 'a,b\n1,2' });
    await call('move_file', { from: 'projets/homelab/plan.csv', to: 'projets/budget.csv' });
    const del = await call('delete_file', { path: 'projets/budget.csv' });
    assert.ok(del.trashId);
    await call('write_note', { path: 'projets/homelab/Note.md', content: '# Note' });
    const r = await c.callTool({ name: 'delete_folder', arguments: { path: 'projets/homelab' } });
    assert.ok(r.isError, 'dossier plein refusé sans all');
    assert.equal((await call('delete_folder', { path: 'projets/homelab', all: true })).deleted, true);
    const info = await call('get_base_info');
    assert.equal(info.you.scope, 'write');
    assert.equal(typeof info.used, 'number');
    await call('write_note', { path: 'Hist.md', content: '# H' });
    assert.ok(Array.isArray((await call('get_history', { path: 'Hist.md' })).versions));
    await c.close();
  } finally { await s.close(); }
});
