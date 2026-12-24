// v0.17.5 : recherche web en vrai outil (function calling natif, Ollama et OpenAI), réflexion
// entre deux recherches, repli sur « @search » quand le modèle refuse les outils, et profil.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer } from './helpers.js';
import { cleanProfile } from '../src/auth.js';
import { toolList, WEB_TOOL, READ_TOOL } from '../src/assistant.js';

const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`)));
const shut = (srv) => new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); });
const lines = (t) => t.trim().split('\n').map((l) => JSON.parse(l));

const PAGES = {
  'taux Livret A': [{ title: 'Livret A : 1,5 %', url: 'https://banque.example/livret-a', content: 'Le taux est de 1,5 %.' }],
  'inflation France': [{ title: 'Inflation 0,9 %', url: 'https://insee.example/inflation', content: 'Les prix montent de 0,9 %.' }],
};

// Faux fournisseur : réfléchit, appelle web_search, réfléchit encore, recherche encore, puis répond.
// kind = 'ollama' (NDJSON, tool_calls complets) ou 'openai' (SSE, arguments en morceaux) ;
// refuse = le modèle ne sait pas utiliser d'outils (400), il écrit alors « @search ».
function fake({ kind = 'ollama', refuse = false } = {}) {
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
    if (refuse && chat.tools) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'registry.ollama.ai/library/m does not support tools' }));
    }
    const done = chat.messages.filter((m) => m.role === 'tool' || /^Résultats de ta recherche/.test(m.content || '')).length;
    const thought = ['Il faut **le taux**.', 'Taux trouvé. Il manque *l’inflation*.', 'J’ai tout.'][done] || 'Fini.';
    const q = ['taux Livret A', 'inflation France'][done];
    const answer = 'Le Livret A rapporte 1,5 % [1], l’inflation est à 0,9 % [2].';
    if (kind === 'ollama') {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      res.write(`${JSON.stringify({ message: { role: 'assistant', content: '', thinking: thought }, done: false })}\n`);
      if (q && chat.tools) res.write(`${JSON.stringify({ message: { role: 'assistant', content: '', tool_calls: [{ function: { name: 'web_search', arguments: { queries: [q] } } }] }, done: false })}\n`);
      else res.write(`${JSON.stringify({ message: { content: q ? `@search ${q}` : answer }, done: false })}\n`);
      return res.end(`${JSON.stringify({ message: { content: '' }, done: true })}\n`);
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const sse = (d) => res.write(`data: ${JSON.stringify({ choices: [{ delta: d }] })}\n\n`);
    sse({ role: 'assistant', reasoning_content: thought });
    if (q && chat.tools) {
      const args = JSON.stringify({ queries: [q] });
      sse({ tool_calls: [{ index: 0, id: `call_${done}`, type: 'function', function: { name: 'web_search', arguments: '' } }] });
      sse({ tool_calls: [{ index: 0, function: { arguments: args.slice(0, 7) } }] });
      sse({ tool_calls: [{ index: 0, function: { arguments: args.slice(7) } }] });
    } else sse({ content: q ? `@search ${q}` : answer });
    res.end('data: [DONE]\n\n');
  });
  return { srv, seen };
}

test('outils : définitions et lecture des arguments', () => {
  assert.equal(WEB_TOOL.function.name, 'web_search');
  assert.equal(READ_TOOL.function.name, 'read_file');
  assert.deepEqual(toolList({ queries: ['a', ' b ', 3, ''] }, 'queries'), ['a', 'b']);
  assert.deepEqual(toolList({ query: 'seul' }, 'queries', 'query'), ['seul']);
  assert.deepEqual(toolList(null, 'queries'), []);
});

for (const kind of ['ollama', 'openai']) {
  test(`recherche agentique avec de vrais appels d'outils (${kind}) : réfléchit, cherche, réfléchit, cherche, répond`, async () => {
    const s = await startServer();
    const { srv, seen } = fake({ kind });
    const url = await listen(srv);
    try {
      const provider = kind === 'ollama' ? 'ollama' : 'custom';
      await s.req('PUT', '/api/v1/code-ai', { body: { provider, url, model: 'm', chatEnabled: true, webUrl: url } });
      const r = await s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'Combien rapporte le Livret A face à l’inflation ?' }] } });
      const out = lines(r.text);
      // les outils sont envoyés au modèle
      const chats = seen.filter((x) => x.chat).map((x) => x.chat);
      assert.ok(chats[0].tools.some((t) => t.function.name === 'web_search'));
      // deux recherches, choisies par le modèle, une réflexion avant chacune
      assert.deepEqual(seen.filter((x) => x.search).map((x) => x.search), ['taux Livret A', 'inflation France']);
      const order = out.filter((o) => ['think', 'web', 'done'].includes(o.type) && !(o.type === 'web' && o.results)).map((o) => (o.type === 'web' ? `web:${o.queries[0]}` : o.type));
      assert.deepEqual(order.filter((x, i) => x !== order[i - 1]), ['think', 'web:taux Livret A', 'think', 'web:inflation France', 'think', 'done']);
      // les résultats reviennent dans un message « tool » relié à l'appel
      const tool = chats[1].messages.find((m) => m.role === 'tool');
      assert.match(tool.content, /\[1\] Livret A : 1,5 %/);
      const turn = chats[1].messages.find((m) => m.role === 'assistant' && m.tool_calls);
      if (kind === 'ollama') { assert.deepEqual(turn.tool_calls[0].function.arguments, { queries: ['taux Livret A'] }); assert.equal(tool.tool_name, 'web_search'); } else {
        assert.equal(turn.tool_calls[0].function.arguments, JSON.stringify({ queries: ['taux Livret A'] }));
        assert.equal(tool.tool_call_id, 'call_0');
      }
      // pas de ligne « @search » dans la réponse, et les sources sont là
      const done = out.at(-1);
      assert.equal(done.type, 'done');
      assert.deepEqual(done.web.map((x) => x.n), [1, 2]);
      assert.ok(!out.filter((o) => o.type === 'delta').map((o) => o.text).join('').includes('@search'));
    } finally { await s.close(); await shut(srv); }
  });
}

test('modèle sans outils : refusé une fois, retenu, puis repli sur « @search »', async () => {
  const s = await startServer();
  const { srv, seen } = fake({ refuse: true });
  const url = await listen(srv);
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'm', chatEnabled: true, webUrl: url } });
    const r = await s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'Livret A ?' }] } });
    const out = lines(r.text);
    assert.equal(out.at(-1).type, 'done');
    assert.deepEqual(seen.filter((x) => x.search).map((x) => x.search), ['taux Livret A', 'inflation France']);
    // une seule requête avec les outils : ensuite on ne les envoie plus
    assert.equal(seen.filter((x) => x.chat?.tools).length, 1);
    await s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'Encore ?' }] } });
    assert.equal(seen.filter((x) => x.chat?.tools).length, 1);
  } finally { await s.close(); await shut(srv); }
});

test('profil : champs vérifiés, gardés, et donnés au chatbot', async () => {
  assert.deepEqual(cleanProfile({ displayName: '  Paul  ', website: 'paul.example' }), { displayName: 'Paul', website: 'https://paul.example/' });
  assert.throws(() => cleanProfile({ nope: 'x' }), /inconnu/);
  assert.throws(() => cleanProfile({ pronouns: 'x'.repeat(31) }), /trop long/);
  assert.throws(() => cleanProfile({ website: 'javascript:alert(1)' }), /invalide/);
  assert.deepEqual(cleanProfile({ bio: 'a\nb', job: 'a\nb' }), { bio: 'a\nb', job: 'a b' });
  assert.deepEqual(cleanProfile({ job: '' }, { job: 'dev', bio: 'x' }), { bio: 'x' });
  const s = await startServer();
  const { srv, seen } = fake();
  const url = await listen(srv);
  try {
    let r = await s.req('PUT', '/api/auth/profile', { body: { profile: { displayName: 'Paulo', job: 'Développeur', forAi: 'Réponds-moi en tutoyant.' } } });
    assert.equal(r.status, 200);
    assert.equal(r.json.profile.displayName, 'Paulo');
    r = await s.req('PUT', '/api/auth/profile', { body: { profile: { job: '' } } });
    assert.deepEqual(r.json.profile, { displayName: 'Paulo', forAi: 'Réponds-moi en tutoyant.' });
    r = await s.req('GET', '/api/auth/status');
    assert.equal(r.json.profile.displayName, 'Paulo');
    r = await s.req('PUT', '/api/auth/profile', { body: { profile: { bio: 'x'.repeat(501) } } });
    assert.equal(r.status, 400);
    // un agent (jeton API) ne peut pas changer le profil
    const tok = await s.req('POST', '/api/v1/tokens', { body: { name: 'agent', scope: 'write' } });
    r = await s.req('PUT', '/api/auth/profile', { token: tok.json.token, body: { profile: { job: 'pirate' } } });
    assert.equal(r.status, 403);
    // le chatbot connaît la personne
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'm', chatEnabled: true, webOff: true } });
    await s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'Salut' }] } });
    const sys = seen.filter((x) => x.chat).at(-1).chat.messages[0].content;
    assert.match(sys, /About the user[\s\S]*Name: Paulo[\s\S]*Réponds-moi en tutoyant/);
  } finally { await s.close(); await shut(srv); }
});
