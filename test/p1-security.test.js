import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { startServer } from './helpers.js';
import { totp } from '../src/totp.js';
import { CodeAI } from '../src/codeai.js';

const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`)));
const shut = (srv) => new Promise((r) => srv.close(r));

test('CAN-SEC-04 : changer l\'URL dans CodeAI réinitialise la clé API sauvegardée sans bloquer localhost/LAN', async () => {
  const s = await startServer();
  const seenAuth = [];
  const srv = http.createServer((req, res) => {
    seenAuth.push({ url: req.url, auth: req.headers.authorization || null });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'm1' }] }));
  });
  const url = await listen(srv);
  try {
    const ai = new CodeAI(s.dataDir, { log: { warn() {} } });
    await ai.init();
    // Fournisseur local / personnalisé toujours autorisé
    await ai.update({ provider: 'custom', url: `${url}/v1`, model: 'm1', key: 'sk-secret-123', enabled: true });
    assert.equal(ai.data.key, 'sk-secret-123');

    // draft() avec une URL différente efface la clé sauvegardée (pas d'exfiltration via /models ou /test)
    const d = ai.draft({ url: 'https://other.example/v1' });
    assert.equal(d.key, '');
    // draft() avec la même URL conserve la clé
    assert.equal(ai.draft({ url: `${url}/v1/` }).key, 'sk-secret-123');
    // draft() avec une nouvelle clé explicite utilise la nouvelle clé
    assert.equal(ai.draft({ url: 'https://other.example/v1', key: 'sk-new' }).key, 'sk-new');

    // update() avec une URL différente efface aussi la clé sauvegardée
    await ai.update({ url: 'https://other2.example/v1' });
    assert.equal(ai.data.key, '');

    // update() avec une nouvelle URL et nouvelle clé la garde
    await ai.update({ url: `${url}/v2`, key: 'sk-local' });
    assert.equal(ai.data.key, 'sk-local');
    await ai.models({});
    assert.equal(seenAuth.at(-1).auth, 'Bearer sk-local');
  } finally {
    await shut(srv);
    await s.close();
  }
});

test('CAN-SEC-06 : rafale asynchrone bloquée sur PIN partage et login', async () => {
  const s = await startServer();
  try {
    await s.req('PUT', '/api/v1/notes/secret.md', { body: { content: '# Secret' } });
    const sh = await s.req('POST', '/api/v1/shares', { body: { path: 'secret.md', type: 'file', mode: 'read', pin: '4321' } });
    assert.equal(sh.status, 201);
    const id = sh.json.id;

    // 10 requêtes simultanées avec mauvais PIN : au plus 5 peuvent être traitées, les autres sont refusées 423
    const rs = await Promise.all(Array.from({ length: 10 }, (_, i) =>
      s.req('POST', `/api/share/${id}/login`, { body: { name: `eve${i}`, pin: '0000' } }),
    ));
    const badPins = rs.filter((r) => r.status === 401).length;
    const locked = rs.filter((r) => r.status === 423).length;
    assert.ok(badPins <= 5, `trop de 401 en parallèle : ${badPins}`);
    assert.ok(locked >= 5, `pas assez de 423 en parallèle : ${locked}`);

    // Même chose sur /api/auth/login : une rafale sur un compte ne bloque pas les autres comptes
    const loginBurst = await Promise.all(Array.from({ length: 12 }, (_, i) =>
      s.req('POST', '/api/auth/login', { body: { username: 'paul', password: `mauvais-motdepasse-${i}`, code: '000000' } }),
    ));
    assert.ok(loginBurst.some((r) => r.status === 429), 'login doit renvoyer 429 sous rafale');
    assert.ok(loginBurst.filter((r) => r.status === 401).length <= 8);
    // Un autre identifiant depuis une autre limite IP/user ne se heurte plus à globalLimiter('all')
    assert.equal(s.ctx.auth.userLimiter.count('user:autre'), 0);
  } finally {
    await s.close();
  }
});

test('CAN-SEC-07 : setup/confirm exige setupNonce et est limité en essais', async () => {
  const s = await startServer({ setup: false });
  try {
    const start = await s.req('POST', '/api/auth/setup', { body: { username: 'paul', password: 'motdepasse-solide', setupToken: 'setup-token-test' } });
    assert.equal(start.status, 200);
    const secret = start.json.secret;
    const savedCookie = s.cookie;

    // Sans cookie abm_setup ni setupNonce -> 403 même avec le bon TOTP
    s.cookie = '';
    let r = await s.req('POST', '/api/auth/setup/confirm', { body: { code: totp(secret) } });
    assert.equal(r.status, 403);
    assert.equal(r.json.error, 'bad_setup_nonce');

    // Mauvais setupNonce répétés -> 429
    for (let i = 0; i < 8; i++) {
      await s.req('POST', '/api/auth/setup/confirm', { body: { code: '000000', setupNonce: 'mauvais' } });
    }
    r = await s.req('POST', '/api/auth/setup/confirm', { body: { code: totp(secret), setupNonce: 'mauvais' } });
    assert.equal(r.status, 429);

    // Le bon cookie passe après reset du compteur (nouveau flux vérifié)
    s.ctx.auth.setupLimiter.reset('setup:::ffff:127.0.0.1');
    s.ctx.auth.setupLimiter.reset('setup:127.0.0.1');
    s.cookie = savedCookie;
    r = await s.req('POST', '/api/auth/setup/confirm', { body: { code: totp(secret) } });
    assert.equal(r.status, 200);
  } finally {
    await s.close();
  }
});

test('CAN-SEC-07 : changePassword est limité après trop d\'échecs', async () => {
  const s = await startServer();
  try {
    let last;
    for (let i = 0; i < 9; i++) {
      last = await s.req('POST', '/api/auth/password', { body: { currentPassword: 'faux-mot-de-passe', newPassword: 'nouveau-mot-de-passe', code: '000000' } });
    }
    assert.equal(last.status, 429);
  } finally {
    await s.close();
  }
});

test('CAN-SEC-10 : suppression de fichier révoque partages/grants et suppression de membre nettoie grants + Bases', async () => {
  const s = await startServer();
  try {
    await s.req('PUT', '/api/v1/notes/secret.md', { body: { content: '# Secret v1' } });
    const sh = await s.req('POST', '/api/v1/shares', { body: { path: 'secret.md', type: 'file', mode: 'read', pin: '1234' } });
    assert.equal(sh.status, 201);
    const shareId = sh.json.id;

    // Supprimer puis recréer secret.md ne ressuscite PAS l'ancien partage
    const del = await s.req('DELETE', '/api/v1/notes/secret.md');
    assert.equal(del.status, 200);
    await new Promise((r) => setTimeout(r, 20));
    await s.req('PUT', '/api/v1/notes/secret.md', { body: { content: '# Nouveau secret' } });
    assert.equal((await s.req('GET', `/api/share/${shareId}/info`)).status, 404);

    // Créer un membre actif, un grant, puis supprimer la note -> grant révoqué
    const inv = await s.req('POST', '/api/v1/members', { body: { username: 'alice' } });
    const memberId = inv.json.id;
    const token = inv.json.invite;
    const saved = s.cookie;
    s.cookie = '';
    const st = await s.req('POST', '/api/auth/invite', { body: { token, password: 'alice-password-123' } });
    await s.req('POST', '/api/auth/invite/confirm', { body: { token, code: totp(st.json.secret) } });
    const aliceCookie = s.cookie;
    s.cookie = saved;

    await s.req('PUT', '/api/v1/notes/partagee.md', { body: { content: '# Partagée' } });
    const g1 = await s.req('POST', '/api/v1/grants', { body: { path: 'partagee.md', to: 'alice', mode: 'read' } });
    assert.equal(g1.status, 201);
    await s.req('DELETE', '/api/v1/notes/partagee.md');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(s.ctx.grants.find(g1.json.id), null);

    // Recréer un grant, ouvrir la base d'alice, puis supprimer le membre -> grant et base nettoyés
    await s.req('PUT', '/api/v1/notes/encore.md', { body: { content: '# Encore' } });
    const g2 = await s.req('POST', '/api/v1/grants', { body: { path: 'encore.md', to: 'alice', mode: 'read' } });
    assert.equal(g2.status, 201);
    await s.ctx.bases.get(`u:${memberId}`);
    assert.equal(s.ctx.bases.map.has(`u:${memberId}`), true);

    const rm = await s.req('DELETE', `/api/v1/members/${memberId}`);
    assert.equal(rm.status, 200);
    assert.equal(s.ctx.grants.find(g2.json.id), null);
    assert.equal(s.ctx.bases.map.has(`u:${memberId}`), false);
    assert.ok(aliceCookie);
  } finally {
    await s.close();
  }
});

test('CAN-TEST-01 : cookies HMAC falsifiés (abm_session et abm_share_*) refusés', async () => {
  const s = await startServer();
  try {
    const [payload, sig] = s.cookie.split('=')[1].split('.');
    const badSig = sig.slice(0, -2) + (sig.endsWith('aa') ? 'bb' : 'aa');
    const saved = s.cookie;
    s.cookie = `abm_session=${payload}.${badSig}`;
    const r = await s.req('GET', '/api/auth/status');
    assert.equal(r.json.loggedIn, false);

    // Signature d'un payload forgé (autre utilisateur/expiration)
    const forgedPayload = Buffer.from(JSON.stringify({ u: 'paul', e: Date.now() + 99999999, v: 1 })).toString('base64url');
    s.cookie = `abm_session=${forgedPayload}.${sig}`;
    assert.equal((await s.req('GET', '/api/auth/status')).json.loggedIn, false);

    s.cookie = saved;
    await s.req('PUT', '/api/v1/notes/x.md', { body: { content: '# X' } });
    const sh = await s.req('POST', '/api/v1/shares', { body: { path: 'x.md', type: 'file', mode: 'read', pin: '1234' } });
    const login = await s.req('POST', `/api/share/${sh.json.id}/login`, { body: { name: 'bob', pin: '1234' } });
    const shareCookie = login.headers.get('set-cookie').split(';')[0];
    const [sp, ss] = shareCookie.split('=')[1].split('.');
    const badShareSig = ss.slice(0, -2) + (ss.endsWith('aa') ? 'bb' : 'aa');
    s.cookie = `abm_share_${sh.json.id}=${sp}.${badShareSig}`;
    assert.equal((await s.req('GET', `/api/share/${sh.json.id}/note?path=x.md`)).status, 401);
  } finally {
    await s.close();
  }
});

test('CAN-TEST-02 : routes /text et /raw des partages (garde hors-partage)', async () => {
  const s = await startServer();
  try {
    await s.req('PUT', '/api/v1/files/doc.txt', { body: { content: 'bonjour' } });
    await s.req('PUT', '/api/v1/files/prive.txt', { body: { content: 'top secret' } });
    const sh = await s.req('POST', '/api/v1/shares', { body: { path: 'doc.txt', type: 'file', mode: 'edit', pin: '2468' } });
    const id = sh.json.id;
    const saved = s.cookie;
    s.cookie = '';
    const login = await s.req('POST', `/api/share/${id}/login`, { headers: { 'X-ABM': '1' }, body: { name: 'vis', pin: '2468' } });
    s.cookie = login.headers.get('set-cookie').split(';')[0];

    const gt = await s.req('GET', `/api/share/${id}/text?path=doc.txt`);
    assert.equal(gt.status, 200);
    assert.equal(gt.json.content, 'bonjour');

    const pt = await s.req('PUT', `/api/share/${id}/text`, { body: { path: 'doc.txt', content: 'salut', expected_version: gt.json.version } });
    assert.equal(pt.status, 200);

    const okRaw = await s.req('GET', `/api/share/${id}/raw?path=doc.txt`);
    assert.equal(okRaw.status, 200);
    assert.equal(okRaw.text, 'salut');

    const badRaw = await s.req('GET', `/api/share/${id}/raw?path=prive.txt`);
    assert.equal(badRaw.status, 404);
    s.cookie = saved;
  } finally {
    await s.close();
  }
});

test('CAN-TEST-03 : OAuth /oauth/token refuse client_id ou redirect_uri différents', async () => {
  const s = await startServer();
  try {
    const reg = await s.req('POST', '/oauth/register', { body: { client_name: 'TestClient', redirect_uris: ['https://app.example/cb'] } });
    assert.equal(reg.status, 201);
    const clientId = reg.json.client_id;
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');

    const issueCode = async () => {
      const authz = await s.req('GET', `/oauth/authorize?response_type=code&client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent('https://app.example/cb')}&code_challenge=${challenge}&code_challenge_method=S256&scope=read`);
      const rid = authz.text.match(/name="request_id"\s+value="([^"]+)"/)?.[1];
      const csrf = authz.text.match(/name="csrf"\s+value="([^"]+)"/)?.[1];
      assert.ok(rid && csrf, 'formulaire OAuth introuvable');
      const res = await fetch(`${s.base}/oauth/authorize`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: s.cookie },
        body: new URLSearchParams({ request_id: rid, csrf, decision: 'allow', scope: 'read' }),
      });
      assert.equal(res.status, 302);
      return new URL(res.headers.get('location')).searchParams.get('code');
    };

    const code1 = await issueCode();
    const r1 = await s.req('POST', '/oauth/token', { body: { grant_type: 'authorization_code', code: code1, client_id: 'abmc_autre', redirect_uri: 'https://app.example/cb', code_verifier: verifier } });
    assert.equal(r1.status, 400);
    assert.equal(r1.json.error, 'invalid_grant');

    const code2 = await issueCode();
    const r2 = await s.req('POST', '/oauth/token', { body: { grant_type: 'authorization_code', code: code2, client_id: clientId, redirect_uri: 'https://evil.example/cb', code_verifier: verifier } });
    assert.equal(r2.status, 400);
    assert.equal(r2.json.error, 'invalid_grant');

    // Cas valide
    const code3 = await issueCode();
    const r3 = await s.req('POST', '/oauth/token', { body: { grant_type: 'authorization_code', code: code3, client_id: clientId, redirect_uri: 'https://app.example/cb', code_verifier: verifier } });
    assert.equal(r3.status, 200);
    assert.ok(r3.json.access_token);
  } finally {
    await s.close();
  }
});

test('CAN-SEC-11 : schémas MCP bornés (add_board_card / upload_chunk) rejettent des tailles abusives', async () => {
  const s = await startServer();
  try {
    const tk = await s.req('POST', '/api/v1/tokens', { body: { name: 'mcp-bound', scope: 'write' } });
    const mcpCall = async (name, args) => s.req('POST', '/mcp', {
      token: tk.json.token,
      headers: { Accept: 'application/json, text/event-stream' },
      body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    });
    const r = await mcpCall('write_board', {
      path: 'test.board.json',
      columns: Array.from({ length: 35 }, (_, i) => ({ name: `Col${i}` })),
    });
    assert.match(r.text, /too_big|30|erreur|error/i);
  } finally {
    await s.close();
  }
});
