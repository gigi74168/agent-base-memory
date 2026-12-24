// v0.9.0 : vrai écran de chat (discussions gardées, dossiers de discussions, dossiers à lire)
// et assistant de code qui travaille sur tout le dossier (lit, crée et modifie plusieurs fichiers).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { startServer } from './helpers.js';
import { readRequest } from '../src/assistant.js';

// Faux fournisseur Ollama : chaque appel prend la réponse suivante de la liste.
async function fakeAI(answers) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    // v0.18.5 : au-delà de 5 000 tokens, l'appli demande à Ollama son vrai contexte ; ce n'est pas un appel au modèle
    if (/\/api\/(ps|show)$/.test(req.url)) { res.writeHead(404); return res.end('{}'); }
    calls.push({ url: req.url, body: body ? JSON.parse(body) : null });
    const text = answers[Math.min(calls.length - 1, answers.length - 1)];
    if (req.url.endsWith('/chat/completions')) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      return res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`);
    }
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    res.write(`${JSON.stringify({ message: { role: 'assistant', content: text }, done: false })}\n`);
    res.end(`${JSON.stringify({ message: { content: '' }, done: true })}\n`);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, calls, close: () => new Promise((r) => { server.close(r); server.closeAllConnections?.(); }) };
}
const lines = (text) => text.trim().split('\n').map((l) => JSON.parse(l));

test('demande de lecture : seulement des lignes @read', () => {
  assert.deepEqual(readRequest('@read src/b.js\n@read notes/x.md'), ['src/b.js', 'notes/x.md']);
  assert.equal(readRequest('Je lis @read src/b.js'), null);
  assert.equal(readRequest('@read a.js\nPuis je change.'), null);
  assert.equal(readRequest(''), null);
});

test('discussions : créer, titre auto, dossiers, déplacer, renommer, supprimer', async () => {
  const s = await startServer();
  try {
    let r = await s.req('GET', '/api/v1/chats');
    assert.deepEqual(r.json, { chats: [], folders: [] });
    r = await s.req('POST', '/api/v1/chats', { body: { context: { folders: ['projets', '../x'], notes: ['a.md'] } } });
    assert.equal(r.status, 201);
    const id = r.json.id;
    assert.match(id, /^[a-f0-9]{16}$/);
    assert.deepEqual(r.json.context, { folders: ['projets'], notes: ['a.md'] });
    r = await s.req('PATCH', `/api/v1/chats/${id}`, { body: { messages: [{ role: 'user', content: 'Quels sont mes projets en cours cette semaine ? Fais-moi une liste avec les dates, merci beaucoup' }, { role: 'assistant', content: 'Voilà', sources: [{ path: 'p.md', title: 'P' }] }, { role: 'system', content: 'x' }] } });
    assert.equal(r.json.messages.length, 2);
    assert.equal(r.json.title, 'Quels sont mes projets en cours cette semaine ? Fais-moi…');
    assert.deepEqual(r.json.messages[1].sources, [{ path: 'p.md', title: 'P' }]);

    r = await s.req('POST', '/api/v1/chat-folders', { body: { name: 'École' } });
    assert.equal(r.status, 201);
    await s.req('POST', '/api/v1/chat-folders', { body: { name: 'Vide' } });
    r = await s.req('PATCH', `/api/v1/chats/${id}`, { body: { folder: 'École', title: 'Mes projets' } });
    assert.equal(r.json.folder, 'École');
    r = await s.req('GET', '/api/v1/chats');
    assert.deepEqual(r.json.folders, ['École', 'Vide']);
    assert.equal(r.json.chats[0].title, 'Mes projets');
    assert.equal(r.json.chats[0].count, 2);

    r = await s.req('PUT', '/api/v1/chat-folders', { body: { from: 'École', to: 'Lycée' } });
    assert.equal((await s.req('GET', `/api/v1/chats/${id}`)).json.folder, 'Lycée');
    r = await s.req('PUT', '/api/v1/chat-folders', { body: { from: 'Lycée' } });
    assert.equal((await s.req('GET', `/api/v1/chats/${id}`)).json.folder, '');
    assert.deepEqual((await s.req('GET', '/api/v1/chats')).json.folders, ['Vide']);

    // gardé dans le dossier de l'appli, pas dans les notes
    const files = await fs.readdir(path.join(s.dataDir, '.agent-base-memory', 'chats'));
    assert.ok(files.includes(`${id}.json`));
    assert.equal((await s.req('GET', '/api/v1/notes')).json.notes.length, 0);

    assert.equal((await s.req('GET', '/api/v1/chats/abc')).status, 404);
    assert.equal((await s.req('GET', '/api/v1/chats/..%2F..%2Fauth')).status, 404);
    // pas pour les agents (jeton)
    const tok = (await s.req('POST', '/api/v1/tokens', { body: { name: 'agent', scope: 'write' } })).json.token;
    assert.equal((await s.req('GET', '/api/v1/chats', { token: tok })).status, 403);

    r = await s.req('DELETE', `/api/v1/chats/${id}`);
    assert.equal(r.status, 200);
    assert.equal((await s.req('GET', '/api/v1/chats')).json.chats.length, 0);
  } finally { await s.close(); }
});

test('chat avec un dossier à lire : seulement les notes de ce dossier, et la liste des autres fichiers', async () => {
  const s = await startServer();
  const ai = await fakeAI(['ok']);
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url: ai.url, model: 'm', chatEnabled: true } });
    await s.req('PUT', '/api/v1/notes/stage/Pexys.md', { body: { content: '# Pexys\n\nStage à Thyez, réseau et serveurs.' } });
    await s.req('PUT', '/api/v1/notes/stage/Journal.md', { body: { content: '# Journal\n\nLundi : câblage.' } });
    await s.req('PUT', '/api/v1/notes/perso/Serveurs maison.md', { body: { content: '# Serveurs maison\n\nMon NAS et mes serveurs.' } });
    await s.req('PUT', '/api/v1/files/stage/inventaire.csv', { body: { content: 'pc;salle\n1;B12\n' } });
    const r = await s.req('POST', '/api/v1/ai/chat', { body: { context: { folders: ['stage'] }, messages: [{ role: 'user', content: 'Parle-moi des serveurs' }] } });
    const out = lines(r.text);
    const paths = out[0].sources.map((x) => x.path);
    assert.ok(paths.includes('stage/Pexys.md'));
    assert.ok(paths.includes('stage/Journal.md'), 'complété avec les notes du dossier');
    assert.ok(!paths.includes('perso/Serveurs maison.md'), 'pas hors du dossier');
    const sys = ai.calls[0].body.messages[0].content;
    assert.match(sys, /folder\(s\) "stage"/);
    assert.match(sys, /- stage\/inventaire\.csv/);

    // note donnée à lire : en premier, même si elle ne parle pas du sujet
    await s.req('POST', '/api/v1/ai/chat', { body: { context: { notes: ['perso/Serveurs maison.md'] }, messages: [{ role: 'user', content: 'Et le câblage ?' }] } });
    assert.match(ai.calls[1].body.messages[0].content, /### \[\[Serveurs maison\]\]/);
  } finally { await ai.close(); await s.close(); }
});

test('assistant de code : voit le dossier, lit un fichier à la demande (@read), propose plusieurs fichiers', async () => {
  const s = await startServer();
  const ai = await fakeAI([
    '@read app/lib/math.js',
    'Je change les deux :\n```js file=app/main.js\nimport { add } from "./lib/math.js";\nconsole.log(add(1, 2));\n```\n```js file=app/lib/math.js\nexport const add = (a, b) => a + b;\n```',
  ]);
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url: ai.url, model: 'coder', chatEnabled: true } });
    await s.req('PUT', '/api/v1/files/app/lib/math.js', { body: { content: `export const add = (a, b) => a - b; // bug\n${'// '.repeat(9000)}\n` } });
    await s.req('PUT', '/api/v1/files/app/README.txt', { body: { content: 'Petit projet.' } });
    await s.req('PUT', '/api/v1/files/ailleurs/x.js', { body: { content: 'secret' } });
    const r = await s.req('POST', '/api/v1/ai/chat', { body: { mode: 'code', context: { path: 'app/main.js', language: 'javascript', content: 'console.log(1);\n' }, messages: [{ role: 'user', content: 'Corrige add' }] } });
    const out = lines(r.text);
    assert.equal(out[0].folder, 'app');
    const read = out.find((o) => o.type === 'read');
    assert.deepEqual(read.paths, ['app/lib/math.js']);
    assert.deepEqual(read.read, ['app/lib/math.js']);
    assert.equal(out.at(-1).type, 'done');
    assert.equal(ai.calls.length, 2);
    const first = ai.calls[0].body.messages[0].content;
    assert.match(first, /Workspace folder: app/);
    assert.match(first, /- app\/lib\/math\.js/);
    assert.match(first, /### app\/README\.txt/, 'petit fichier voisin montré');
    assert.doesNotMatch(first, /ailleurs/);
    const second = ai.calls[1].body.messages;
    assert.equal(second.at(-2).content, '@read app/lib/math.js');
    assert.match(second.at(-1).content, /a - b; \/\/ bug/);

    // trop de demandes de lecture : on s'arrête après 3 tours
    const loop = await fakeAI(['@read app/README.txt']);
    await s.req('PUT', '/api/v1/code-ai', { body: { url: loop.url } });
    const r2 = await s.req('POST', '/api/v1/ai/chat', { body: { mode: 'code', context: { path: 'app/main.js', content: 'x' }, messages: [{ role: 'user', content: 'go' }] } });
    assert.equal(lines(r2.text).filter((o) => o.type === 'read').length, 3);
    assert.equal(loop.calls.length, 4);
    await loop.close();
  } finally { await ai.close(); await s.close(); }
});

// Accepte une invitation et renvoie le cookie de session de la personne invitée.
async function acceptInvite(s, invite) {
  const { totp } = await import('../src/totp.js');
  const st = await s.req('POST', '/api/auth/invite', { useCookie: false, body: { token: invite, password: 'mot-de-passe-lea' } });
  const res = await fetch(`${s.base}/api/auth/invite/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: invite, code: totp(st.json.secret) }) });
  return res.headers.getSetCookie().find((c) => c.startsWith('abm_session=')).split(';')[0];
}

test('IA par compte : coupée par défaut pour une personne invitée, le propriétaire l\'ouvre ; même fournisseur pour tous', async () => {
  const s = await startServer();
  const ai = await fakeAI(['Salut Léa']);
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'openai', key: 'sk-secret-de-paul', url: `${ai.url}/v1`, model: 'm', chatEnabled: true, enabled: true } });
    const inv = await s.req('POST', '/api/v1/members', { body: { username: 'lea' } });
    assert.equal(inv.json.ai, false);
    const lea = await acceptInvite(s, inv.json.invite);
    const as = { useCookie: false, headers: { Cookie: lea, 'X-ABM': '1' } };
    let r = await s.req('GET', '/api/v1/ai', as);
    assert.deepEqual(r.json, { chat: false, complete: false, denied: true });
    r = await s.req('GET', '/api/v1/code-ai', as);
    assert.equal(r.json.aiDenied, true);
    assert.equal(r.json.chatReady, false);
    assert.equal((await s.req('POST', '/api/v1/ai/chat', { ...as, body: { messages: [{ role: 'user', content: 'x' }] } })).json.error, 'ai_denied');
    assert.equal((await s.req('GET', '/api/v1/chats', as)).status, 403);
    assert.equal((await s.req('POST', '/api/v1/code-ai/complete', { ...as, body: { prefix: 'a' } })).status, 403);
    // seulement le propriétaire change le réglage
    assert.equal((await s.req('PUT', `/api/v1/members/${inv.json.id}`, { ...as, body: { ai: true } })).status, 403);
    r = await s.req('PUT', `/api/v1/members/${inv.json.id}`, { body: { ai: true } });
    assert.equal(r.json.ai, true);
    assert.equal(r.json.quotaBytes, null, 'la limite d\'espace ne bouge pas');
    assert.equal((await s.req('GET', '/api/v1/members')).json.members[0].ai, true);
    r = await s.req('GET', '/api/v1/ai', as);
    assert.equal(r.json.chat, true);
    const code = await s.req('GET', '/api/v1/code-ai', as);
    assert.doesNotMatch(code.text, /sk-secret/, 'la clé ne part jamais');
    r = await s.req('POST', '/api/v1/ai/chat', { ...as, body: { messages: [{ role: 'user', content: 'salut' }] } });
    assert.match(r.text, /Salut Léa/);
    assert.equal(ai.calls.at(-1).url, '/v1/chat/completions');
    // ses discussions sont à elle
    await s.req('POST', '/api/v1/chats', { ...as, body: { title: 'De Léa' } });
    assert.equal((await s.req('GET', '/api/v1/chats')).json.chats.length, 0);
    assert.equal((await s.req('GET', '/api/v1/chats', as)).json.chats[0].title, 'De Léa');
    // on peut le couper de nouveau
    await s.req('PUT', `/api/v1/members/${inv.json.id}`, { body: { ai: false } });
    assert.equal((await s.req('GET', '/api/v1/ai', as)).json.denied, true);
  } finally { await ai.close(); await s.close(); }
});
