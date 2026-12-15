// Installation et connexion avec code à 6 chiffres (serveur à part, dossier vide).
import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { totp } from '../src/totp.js';

test.use({ storageState: { cookies: [], origins: [] } });

let srv, base, ctx, dir;
test.beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'abm-e2e-auth-'));
  ctx = await createApp(loadConfig({ DATA_DIR: dir, SETUP_TOKEN: 'code-install', GIT_HISTORY: 'false' }), { log: { log() {}, info() {}, warn() {}, error() {} } });
  srv = ctx.app.listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
test.afterAll(async () => { srv?.close(); ctx?.close(); await fs.rm(dir, { recursive: true, force: true }); });

test('installation puis connexion', async ({ page }) => {
  await page.goto(base + '/');
  await expect(page.getByRole('heading', { name: /Bienvenue/ })).toBeVisible();
  await page.getByLabel('Code d\'installation').fill('mauvais');
  await page.getByLabel('Mot de passe (10').fill('motdepasse-123');
  await page.getByLabel('Confirme').fill('motdepasse-123');
  await page.getByRole('button', { name: 'Continuer' }).click();
  await expect(page.locator('.msg.err')).toContainText('incorrect');
  await page.getByLabel('Code d\'installation').fill('code-install');
  await page.getByRole('button', { name: 'Continuer' }).click();
  await expect(page.locator('.qr svg')).toBeVisible();
  const secret = (await page.locator('.secret').textContent()).trim();
  await page.getByLabel('Code à 6 chiffres').fill(totp(secret));
  await expect(page.getByRole('heading', { name: 'Ta mémoire' })).toBeVisible();

  // déconnexion puis reconnexion (code de la période suivante : le même code ne passe pas deux fois)
  await page.goto(base + '/settings');
  await page.getByRole('button', { name: 'Se déconnecter' }).click();
  await expect(page.getByRole('button', { name: 'Se connecter' })).toBeVisible();
  await page.getByLabel('Identifiant').fill('paul');
  await page.getByLabel('Mot de passe').fill('motdepasse-123');
  await page.getByLabel('Code à 6 chiffres').fill('000000');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.locator('.msg.err')).toBeVisible();
  await page.getByLabel('Code à 6 chiffres').fill(totp(secret, { time: Date.now() + 30_000 }));
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('heading', { name: 'Ta mémoire' })).toBeVisible();
});
