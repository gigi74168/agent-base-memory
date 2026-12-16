// Vérifie la connexion avec le vrai client MCP officiel (le même que Claude Code) : découverte, inscription, PKCE, jeton.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import { startServer } from './helpers.js';

const REDIRECT = 'http://localhost:33418/callback';

test('OAuth : le client MCP officiel se connecte avec juste l\'adresse /mcp', async () => {
  const s = await startServer();
  try {
    const store = {};
    let authUrl = null;
    const provider = {
      get redirectUrl() { return REDIRECT; },
      get clientMetadata() { return { client_name: 'Client de test', redirect_uris: [REDIRECT], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }; },
      clientInformation: () => store.client,
      saveClientInformation: (c) => { store.client = c; },
      tokens: () => store.tokens,
      saveTokens: (t) => { store.tokens = t; },
      redirectToAuthorization: (u) => { authUrl = u; },
      saveCodeVerifier: (v) => { store.verifier = v; },
      codeVerifier: () => store.verifier,
    };
    const url = new URL('/mcp', s.base);
    let transport = new StreamableHTTPClientTransport(url, { authProvider: provider });
    let client = new Client({ name: 'test', version: '1' });
    await assert.rejects(client.connect(transport), UnauthorizedError);
    assert.ok(authUrl, 'le client a trouvé la page de validation tout seul');
    assert.equal(authUrl.pathname, '/oauth/authorize');

    // l'utilisateur (déjà connecté dans le navigateur) clique sur Autoriser
    const page = await (await fetch(authUrl, { headers: { Cookie: s.cookie } })).text();
    const form = new URLSearchParams({ request_id: page.match(/name="request_id" value="([^"]+)"/)[1], csrf: page.match(/name="csrf" value="([^"]+)"/)[1], decision: 'allow' });
    const r = await fetch(s.base + '/oauth/authorize', { method: 'POST', headers: { Cookie: s.cookie, 'Content-Type': 'application/x-www-form-urlencoded' }, body: form, redirect: 'manual' });
    const code = new URL(r.headers.get('location')).searchParams.get('code');
    await transport.finishAuth(code);
    assert.ok(store.tokens?.access_token);

    transport = new StreamableHTTPClientTransport(url, { authProvider: provider });
    client = new Client({ name: 'test', version: '1' });
    await client.connect(transport);
    const tools = await client.listTools();
    assert.ok(tools.tools.some((t) => t.name === 'search_notes' || t.name.includes('note')));
    await client.close();
  } finally { await s.close(); }
});
