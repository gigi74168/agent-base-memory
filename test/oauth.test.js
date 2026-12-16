import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startServer } from './helpers.js';
import { validRedirect } from '../src/oauth.js';

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const pkce = () => { const verifier = b64url(crypto.randomBytes(32)); return { verifier, challenge: b64url(crypto.createHash('sha256').update(verifier).digest()) }; };
const REDIRECT = 'https://client.example/callback';

async function register(s, body = { client_name: 'Claude', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none' }) {
  return s.req('POST', '/oauth/register', { body, useCookie: false });
}

function authorizeUrl(clientId, challenge, extra = {}) {
  const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'etat-42', ...extra });
  return `/oauth/authorize?${q}`;
}

// Valide la page de consentement avec la session du navigateur, renvoie l'adresse de retour.
async function consent(s, url, decision = 'allow', scope) {
  const page = await fetch(s.base + url, { headers: { Cookie: s.cookie }, redirect: 'manual' });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(page.headers.get('content-security-policy'), /form-action 'self' https:\/\/client\.example/);
  const id = html.match(/name="request_id" value="([^"]+)"/)[1];
  const csrf = html.match(/name="csrf" value="([^"]+)"/)[1];
  const form = new URLSearchParams({ request_id: id, csrf, decision });
  if (scope) form.set('scope', scope);
  const r = await fetch(s.base + '/oauth/authorize', { method: 'POST', headers: { Cookie: s.cookie, 'Content-Type': 'application/x-www-form-urlencoded' }, body: form, redirect: 'manual' });
  assert.equal(r.status, 302);
  return new URL(r.headers.get('location'));
}

const tokenReq = (s, fields) => fetch(s.base + '/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields) });

test('OAuth : découverte depuis /mcp et métadonnées (derrière Cloudflare)', async () => {
  const s = await startServer();
  try {
    let r = await s.req('POST', '/mcp', { useCookie: false, body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, headers: { 'X-Forwarded-Proto': 'https', 'X-Forwarded-Host': 'memoire.exemple.fr' } });
    assert.equal(r.status, 401);
    assert.match(r.headers.get('www-authenticate'), /resource_metadata="https:\/\/memoire\.exemple\.fr\/\.well-known\/oauth-protected-resource\/mcp"/);
    r = await s.req('GET', '/.well-known/oauth-protected-resource/mcp', { useCookie: false, headers: { 'X-Forwarded-Proto': 'https', 'X-Forwarded-Host': 'memoire.exemple.fr' } });
    assert.equal(r.json.resource, 'https://memoire.exemple.fr/mcp');
    assert.deepEqual(r.json.authorization_servers, ['https://memoire.exemple.fr']);
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
    r = await s.req('GET', '/.well-known/oauth-authorization-server', { useCookie: false, headers: { 'X-Forwarded-Proto': 'https', 'X-Forwarded-Host': 'memoire.exemple.fr' } });
    assert.equal(r.json.issuer, 'https://memoire.exemple.fr');
    assert.equal(r.json.authorization_endpoint, 'https://memoire.exemple.fr/oauth/authorize');
    assert.deepEqual(r.json.code_challenge_methods_supported, ['S256']);
    assert.equal(r.json.registration_endpoint, 'https://memoire.exemple.fr/oauth/register');
  } finally { await s.close(); }
});

test('OAuth : PUBLIC_URL prime sur l\'hôte de la requête', async () => {
  const s = await startServer({ env: { PUBLIC_URL: 'https://memoire.paul.fr/' } });
  try {
    const r = await s.req('GET', '/.well-known/oauth-authorization-server', { useCookie: false });
    assert.equal(r.json.token_endpoint, 'https://memoire.paul.fr/oauth/token');
  } finally { await s.close(); }
});

test('OAuth : inscription, connexion obligatoire, validation, jeton MCP qui marche', async () => {
  const s = await startServer();
  try {
    const reg = await register(s);
    assert.equal(reg.status, 201, reg.text);
    const clientId = reg.json.client_id;
    const { verifier, challenge } = pkce();

    // sans session : redirection vers la connexion (mot de passe + code), avec retour prévu
    const noSession = await fetch(s.base + authorizeUrl(clientId, challenge), { redirect: 'manual' });
    assert.equal(noSession.status, 302);
    assert.match(noSession.headers.get('location'), /^\/login\?next=%2Foauth%2Fauthorize%3F/);

    const back = await consent(s, authorizeUrl(clientId, challenge));
    assert.equal(back.origin + back.pathname, REDIRECT);
    assert.equal(back.searchParams.get('state'), 'etat-42');
    const code = back.searchParams.get('code');
    assert.ok(code);

    // mauvais vérificateur PKCE : refusé, et le code est grillé
    let t = await tokenReq(s, { grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: REDIRECT, code_verifier: pkce().verifier });
    assert.equal(t.status, 400);
    assert.equal((await t.json()).error, 'invalid_grant');
    t = await tokenReq(s, { grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: REDIRECT, code_verifier: verifier });
    assert.equal(t.status, 400, 'un code ne sert qu\'une fois');

    // nouveau tour, cette fois correct
    const p2 = pkce();
    const back2 = await consent(s, authorizeUrl(clientId, p2.challenge));
    t = await tokenReq(s, { grant_type: 'authorization_code', code: back2.searchParams.get('code'), client_id: clientId, redirect_uri: REDIRECT, code_verifier: p2.verifier });
    assert.equal(t.status, 200);
    const tok = await t.json();
    assert.equal(tok.token_type, 'Bearer');
    assert.equal(tok.scope, 'write');
    assert.match(tok.access_token, /^abm_/);

    // le jeton ouvre le MCP
    const init = await s.req('POST', '/mcp', { token: tok.access_token, headers: { Accept: 'application/json, text/event-stream' }, body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } } });
    assert.equal(init.status, 200, init.text);

    // il apparaît une seule fois dans les réglages, marqué « connecté »
    let list = await s.req('GET', '/api/v1/tokens');
    const mine = list.json.tokens.filter((x) => x.name === 'Claude');
    assert.equal(mine.length, 1);
    assert.equal(mine[0].via, 'oauth');
    assert.equal(JSON.stringify(list.json).includes('refreshHash'), false);

    // renouvellement : nouveau jeton, l'ancien ne marche plus
    t = await tokenReq(s, { grant_type: 'refresh_token', refresh_token: tok.refresh_token, client_id: clientId });
    assert.equal(t.status, 200);
    const tok2 = await t.json();
    assert.notEqual(tok2.access_token, tok.access_token);
    let r = await s.req('GET', '/api/v1/status', { token: tok.access_token });
    assert.equal(r.status, 401);
    r = await s.req('GET', '/api/v1/status', { token: tok2.access_token });
    assert.equal(r.status, 200);

    // révoqué dans les réglages : plus d'accès, plus de renouvellement
    list = await s.req('GET', '/api/v1/tokens');
    await s.req('DELETE', `/api/v1/tokens/${list.json.tokens.find((x) => x.via === 'oauth').id}`);
    r = await s.req('GET', '/api/v1/status', { token: tok2.access_token });
    assert.equal(r.status, 401);
    t = await tokenReq(s, { grant_type: 'refresh_token', refresh_token: tok2.refresh_token, client_id: clientId });
    assert.equal(t.status, 400);
  } finally { await s.close(); }
});

test('OAuth : refuser, lecture seule, protections', async () => {
  const s = await startServer();
  try {
    const clientId = (await register(s)).json.client_id;
    // refus
    let back = await consent(s, authorizeUrl(clientId, pkce().challenge), 'deny');
    assert.equal(back.searchParams.get('error'), 'access_denied');
    assert.equal(back.searchParams.get('code'), null);
    // lecture seule choisie sur la page
    const p = pkce();
    back = await consent(s, authorizeUrl(clientId, p.challenge), 'allow', 'read');
    const t = await (await tokenReq(s, { grant_type: 'authorization_code', code: back.searchParams.get('code'), client_id: clientId, redirect_uri: REDIRECT, code_verifier: p.verifier })).json();
    assert.equal(t.scope, 'read');
    const w = await s.req('POST', '/api/v1/notes', { token: t.access_token, body: { path: 'x.md', content: 'x' } });
    assert.equal(w.status, 403);

    // adresse de retour non inscrite : page d'erreur, pas de redirection
    let r = await fetch(s.base + authorizeUrl(clientId, pkce().challenge, { redirect_uri: 'https://pirate.example/cb' }), { headers: { Cookie: s.cookie }, redirect: 'manual' });
    assert.equal(r.status, 400);
    // PKCE absent : erreur renvoyée au client
    r = await fetch(s.base + authorizeUrl(clientId, '', { code_challenge_method: 'plain' }), { headers: { Cookie: s.cookie }, redirect: 'manual' });
    assert.equal(r.status, 302);
    assert.equal(new URL(r.headers.get('location')).searchParams.get('error'), 'invalid_request');
    // formulaire sans le bon jeton anti-CSRF
    const page = await (await fetch(s.base + authorizeUrl(clientId, pkce().challenge), { headers: { Cookie: s.cookie } })).text();
    const id = page.match(/name="request_id" value="([^"]+)"/)[1];
    r = await fetch(s.base + '/oauth/authorize', { method: 'POST', headers: { Cookie: s.cookie, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ request_id: id, csrf: 'faux', decision: 'allow' }), redirect: 'manual' });
    assert.equal(r.status, 403);
    // sans session : refusé
    r = await fetch(s.base + '/oauth/authorize', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ request_id: id, csrf: 'x', decision: 'allow' }), redirect: 'manual' });
    assert.notEqual(r.status, 302);
    // inscription avec une adresse dangereuse
    const bad = await register(s, { client_name: 'x', redirect_uris: ['javascript:alert(1)'] });
    assert.equal(bad.status, 400);
    // le nom du client est échappé dans la page
    const evil = (await register(s, { client_name: '<img src=x onerror=alert(1)>', redirect_uris: [REDIRECT] })).json.client_id;
    const html = await (await fetch(s.base + authorizeUrl(evil, pkce().challenge), { headers: { Cookie: s.cookie } })).text();
    assert.equal(html.includes('<img src=x'), false);
    assert.match(html, /&lt;img src=x/);
  } finally { await s.close(); }
});

test('OAuth : adresses de retour acceptées', () => {
  assert.equal(validRedirect('https://claude.ai/api/mcp/auth_callback'), true);
  assert.equal(validRedirect('http://localhost:6274/oauth/callback'), true);
  assert.equal(validRedirect('http://127.0.0.1:33418/callback'), true);
  assert.equal(validRedirect('cursor://anysphere.cursor-mcp/oauth/callback'), true);
  assert.equal(validRedirect('http://exemple.fr/callback'), false);
  assert.equal(validRedirect('javascript:alert(1)'), false);
  assert.equal(validRedirect('data:text/html,x'), false);
  assert.equal(validRedirect('pas une url'), false);
});

test('OAuth : X-Forwarded-Host ignoré s\'il ne vient pas d\'un proxy de confiance', async () => {
  const s = await startServer({ env: { TRUST_PROXY: 'false' } });
  try {
    const r = await s.req('GET', '/.well-known/oauth-authorization-server', { useCookie: false, headers: { 'X-Forwarded-Host': 'pirate.example', 'X-Forwarded-Proto': 'https' } });
    assert.match(r.json.issuer, /^http:\/\/127\.0\.0\.1:\d+$/);
  } finally { await s.close(); }
});
