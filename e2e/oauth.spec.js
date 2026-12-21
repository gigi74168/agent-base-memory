// Connexion d'un client MCP par la page de validation (comme Home Assistant), sur ordinateur, iPhone et Android.
import { test, expect } from '@playwright/test';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { totp } from '../src/totp.js';

test.use({ storageState: { cookies: [], origins: [] } });

const REDIRECT = 'https://client-mcp.example/callback';
let srv, base, ctx, dir, secret;
test.beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'abm-e2e-oauth-'));
  ctx = await createApp(loadConfig({ DATA_DIR: dir, SETUP_TOKEN: 'code-install', GIT_HISTORY: 'false' }), { log: { log() {}, info() {}, warn() {}, error() {} } });
  srv = ctx.app.listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  base = `http://127.0.0.1:${srv.address().port}`;
  const sr = await fetch(base + '/api/auth/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'paul', password: 'motdepasse-123', setupToken: 'code-install' }) });
  const setupCookie = sr.headers.get('set-cookie')?.split(';')[0] || '';
  const s = await sr.json();
  secret = s.secret;
  await fetch(base + '/api/auth/setup/confirm', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(setupCookie ? { Cookie: setupCookie } : {}) }, body: JSON.stringify({ code: totp(secret) }) });
});
test.afterAll(async () => { srv?.close(); ctx?.close(); await fs.rm(dir, { recursive: true, force: true }); });

test('coller /mcp dans un client : connexion, page de validation, retour au client', async ({ page }, testInfo) => {
  const reg = await (await fetch(base + '/oauth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude', redirect_uris: [REDIRECT] }) })).json();
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');

  const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 's1', scope: 'write' });
  await page.goto(`${base}/oauth/authorize?${q}`);

  // pas encore connecté : l'appli demande mot de passe + code, puis revient sur la validation
  await expect(page.getByRole('button', { name: 'Se connecter' })).toBeVisible();
  await page.getByLabel('Identifiant').fill('paul');
  await page.getByLabel('Mot de passe', { exact: true }).fill('motdepasse-123');
  // chaque navigateur a son propre serveur et son compte : le code de la période suivante n'a jamais servi
  await page.getByLabel('Code à 6 chiffres').fill(totp(secret, { time: Date.now() + 30_000 }));
  await page.getByRole('button', { name: 'Se connecter' }).click();

  await expect(page.getByRole('heading', { name: 'Autoriser Claude ?' })).toBeVisible();
  await expect(page.getByText('client-mcp.example')).toBeVisible();
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over, 'la page ne doit pas défiler de côté').toBeLessThanOrEqual(1);
  if (process.env.SCREENSHOTS && testInfo.project.name !== 'android') {
    await page.waitForTimeout(700);
    await page.screenshot({ path: `docs/screenshots/${testInfo.project.name === 'ordinateur' ? 'ordi' : 'mobile'}-validation-mcp.png` });
  }
  // le navigateur repart vers l'adresse de retour du client MCP (qui n'existe pas ici : on lit juste l'adresse)
  const cb = page.waitForRequest((r) => r.url().startsWith(REDIRECT));
  await page.getByRole('button', { name: 'Autoriser' }).click();
  const callback = new URL((await cb).url());
  expect(callback.searchParams.get('state')).toBe('s1');
  const code = callback.searchParams.get('code');

  // le client échange le code contre son jeton, qui ouvre le MCP
  const tok = await (await fetch(base + '/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: reg.client_id, redirect_uri: REDIRECT, code_verifier: verifier }) })).json();
  expect(tok.access_token).toMatch(/^abm_/);

  // il apparaît dans les réglages, marqué « connecté »
  await page.goto(base + '/settings/agents');
  await expect(page.locator('.token-row', { hasText: 'Claude' }).locator('.badge', { hasText: 'connecté' })).toBeVisible();
  await expect(page.locator('.mcp-easy pre')).toHaveText(`${base}/mcp`);
});
