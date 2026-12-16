import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('installation : code d\'installation obligatoire, puis 2FA', async () => {
  const s = await startServer({ setup: false });
  try {
    let r = await s.req('GET', '/api/auth/status');
    assert.deepEqual(r.json, { configured: false, loggedIn: false, user: null, notes: 0 });
    r = await s.req('POST', '/api/auth/setup', { body: { username: 'paul', password: 'motdepasse-solide', setupToken: 'mauvais-code' } });
    assert.equal(r.status, 403);
    r = await s.req('POST', '/api/auth/setup', { body: { username: 'paul', password: 'court', setupToken: 'setup-token-test' } });
    assert.equal(r.status, 400);
    r = await s.req('POST', '/api/auth/setup', { body: { username: 'paul', password: 'motdepasse-solide', setupToken: 'setup-token-test' } });
    assert.equal(r.status, 200);
    assert.match(r.json.qrSvg, /^<svg/);
    assert.match(r.json.otpauth, /^otpauth:\/\/totp\//);
    r = await s.req('POST', '/api/auth/setup/confirm', { body: { code: '000000' } });
    assert.equal(r.status, 400);
  } finally { await s.close(); }
});

test('connexion : mot de passe + code, code rejoué refusé, limite d\'essais', async () => {
  const s = await startServer();
  try {
    s.cookie = '';
    let r = await s.req('POST', '/api/auth/login', { body: { username: 'paul', password: 'faux-mot-de-passe', code: s.code() } });
    assert.equal(r.status, 401);
    r = await s.req('POST', '/api/auth/login', { body: { username: 'Paul', password: 'motdepasse-solide', code: s.code(1) } });
    assert.equal(r.status, 200, r.text);
    assert.match(r.headers.get('set-cookie'), /HttpOnly/i);
    assert.match(r.headers.get('set-cookie'), /SameSite=Lax/i);
    const used = s.code(1);
    s.cookie = '';
    r = await s.req('POST', '/api/auth/login', { body: { username: 'paul', password: 'motdepasse-solide', code: used } });
    assert.equal(r.status, 401, 'un code déjà utilisé est refusé');
    for (let i = 0; i < 8; i++) await s.req('POST', '/api/auth/login', { body: { username: 'paul', password: 'x', code: '123456' } });
    r = await s.req('POST', '/api/auth/login', { body: { username: 'paul', password: 'motdepasse-solide', code: s.code() } });
    assert.equal(r.status, 429);
  } finally { await s.close(); }
});

test('protection CSRF : écriture avec cookie sans en-tête X-ABM refusée', async () => {
  const s = await startServer();
  try {
    const r = await s.req('POST', '/api/v1/notes', { body: { path: 'x.md', content: 'x' }, headers: { 'X-ABM': '0' } });
    assert.equal(r.status, 403);
    const ok = await s.req('POST', '/api/v1/notes', { body: { path: 'x.md', content: 'x' } });
    assert.equal(ok.status, 201);
  } finally { await s.close(); }
});

test('jetons d\'agents : lecture seule vs écriture, révocation', async () => {
  const s = await startServer();
  try {
    const w = (await s.req('POST', '/api/v1/tokens', { body: { name: 'claude', scope: 'write' } })).json;
    const ro = (await s.req('POST', '/api/v1/tokens', { body: { name: 'lecteur', scope: 'read' } })).json;
    assert.match(w.token, /^abm_/);
    const list = (await s.req('GET', '/api/v1/tokens')).json.tokens;
    assert.equal(list.length, 2);
    assert.ok(!JSON.stringify(list).includes(w.token), 'le secret n\'est jamais réaffiché');
    let r = await s.req('PUT', '/api/v1/notes/Agents/Claude.md', { token: w.token, body: { content: '# Claude\nMémoire de [[Paul]]' } });
    assert.equal(r.status, 201);
    r = await s.req('PUT', '/api/v1/notes/x.md', { token: ro.token, body: { content: 'x' } });
    assert.equal(r.status, 403);
    r = await s.req('GET', '/api/v1/tokens', { token: w.token });
    assert.equal(r.status, 403, 'un agent ne gère pas les jetons');
    await s.req('DELETE', `/api/v1/tokens/${w.id}`);
    r = await s.req('GET', '/api/v1/notes', { token: w.token });
    assert.equal(r.status, 401);
  } finally { await s.close(); }
});

test('API notes : CRUD, ETag/If-Match, recherche, graphe, déplacement, historique', async () => {
  const s = await startServer();
  try {
    const { token } = (await s.req('POST', '/api/v1/tokens', { body: { name: 'open-webui' } })).json;
    let r = await s.req('POST', '/api/v1/notes', { token, body: { path: 'Homelab/NAS', content: '# NAS\n#infra Lié à [[Docker]]' } });
    assert.equal(r.status, 201);
    assert.equal(r.json.path, 'Homelab/NAS.md');
    r = await s.req('PUT', '/api/v1/notes/Homelab/Docker.md', { token, body: '# Docker\nTourne sur le [[NAS]]', headers: { 'Content-Type': 'text/markdown' } });
    assert.equal(r.status, 201);
    r = await s.req('GET', '/api/v1/notes/Homelab/NAS.md', { token });
    assert.deepEqual(r.json.backlinks, ['Homelab/Docker.md']);
    const etag = r.headers.get('etag');
    r = await s.req('PUT', '/api/v1/notes/Homelab/NAS.md', { token, body: { content: 'v2' }, headers: { 'If-Match': etag } });
    assert.equal(r.status, 200);
    r = await s.req('PUT', '/api/v1/notes/Homelab/NAS.md', { token, body: { content: 'v3' }, headers: { 'If-Match': etag } });
    assert.equal(r.status, 409);
    assert.ok(r.json.currentVersion);
    r = await s.req('POST', '/api/v1/notes/Homelab/Journal.md/append', { token, body: { content: 'Entrée 1', heading: '15 déc' } });
    assert.equal(r.status, 200);
    r = await s.req('GET', '/api/v1/search?q=docker', { token });
    assert.equal(r.json.results[0].path, 'Homelab/Docker.md');
    r = await s.req('GET', '/api/v1/graph', { token });
    assert.ok(r.json.nodes.length >= 3);
    r = await s.req('GET', '/api/v1/graph?center=Homelab/Docker.md&depth=1', { token });
    assert.ok(r.json.nodes.some((n) => n.id === 'Homelab/NAS.md'));
    r = await s.req('POST', '/api/v1/notes/Homelab/Docker.md/move', { token, body: { to: 'Services/Conteneurs.md' } });
    assert.equal(r.status, 200);
    r = await s.req('GET', '/api/v1/notes/Homelab/NAS.md/history', { token });
    assert.ok(r.json.history.length >= 2, 'commits Git');
    assert.equal(r.json.history[0].author, 'open-webui');
    r = await s.req('DELETE', '/api/v1/notes/Homelab/Journal.md', { token });
    assert.equal(r.status, 200);
    r = await s.req('GET', '/api/v1/notes/Homelab/Journal.md', { token });
    assert.equal(r.status, 404);
    r = await s.req('GET', '/api/v1/notes/..%2F..%2Fetc%2Fpasswd', { token });
    assert.ok([400, 404].includes(r.status));
    r = await s.req('GET', '/api/v1/openapi.json');
    assert.equal(r.json.openapi, '3.1.0');
  } finally { await s.close(); }
});

test('images : upload brut et base64, service protégé avec CSP sandbox', async () => {
  const s = await startServer();
  try {
    const { token } = (await s.req('POST', '/api/v1/tokens', { body: { name: 'agent' } })).json;
    let r = await s.req('POST', '/api/v1/images?filename=capture.png&note=Notes/a.md', { token, body: PNG, headers: { 'Content-Type': 'image/png' } });
    assert.equal(r.status, 201, r.text);
    assert.match(r.json.markdown, /^!\[capture\]\(\.\.\/attachments\//);
    const url = r.json.url;
    r = await s.req('POST', '/api/v1/images', { token, body: { filename: 'evil.svg', data_base64: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64') } });
    assert.equal(r.status, 201);
    const svgRes = await s.req('GET', r.json.url, { token, raw: true });
    assert.equal(svgRes.headers.get('content-type'), 'image/svg+xml');
    assert.match(svgRes.headers.get('content-security-policy'), /sandbox/);
    const img = await s.req('GET', url, { token, raw: true });
    assert.equal(img.status, 200);
    assert.equal(Buffer.from(await img.arrayBuffer()).length, PNG.length);
    r = await s.req('GET', url, { useCookie: false });
    assert.equal(r.status, 401);
    r = await s.req('POST', '/api/v1/images', { token, body: Buffer.from('pas une image'), headers: { 'Content-Type': 'image/png' } });
    assert.equal(r.status, 400);
  } finally { await s.close(); }
});

test('derrière Cloudflare : X-Forwarded-Proto https => cookie Secure', async () => {
  const s = await startServer({ setup: false, env: { TRUST_PROXY: 'true' } });
  try {
    await s.req('POST', '/api/auth/setup', { body: { username: 'paul', password: 'motdepasse-solide', setupToken: 'setup-token-test' }, headers: { 'X-Forwarded-Proto': 'https' } });
    const st = s.ctx.auth.pending.totpSecret;
    const { totp } = await import('../src/totp.js');
    const r = await s.req('POST', '/api/auth/setup/confirm', { body: { code: totp(st) }, headers: { 'X-Forwarded-Proto': 'https', 'CF-Connecting-IP': '1.2.3.4' } });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('set-cookie'), /Secure/);
    const h = await s.req('GET', '/healthz');
    assert.equal(h.headers.get('cache-control'), 'no-store');
  } finally { await s.close(); }
});
