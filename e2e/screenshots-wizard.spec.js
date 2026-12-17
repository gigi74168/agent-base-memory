// Captures de l'assistant de démarrage pour le README (SCREENSHOTS=1, serveur neuf).
import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { totp } from '../src/totp.js';

test.skip(!process.env.SCREENSHOTS, 'captures du README : SCREENSHOTS=1');
test.use({ storageState: { cookies: [], origins: [] } });
const out = (n) => `docs/screenshots/${n}.png`;
const settle = (page) => page.waitForTimeout(700);

let srv, base, ctx, dir;
test.beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'abm-shots-wizard-'));
  ctx = await createApp(loadConfig({ DATA_DIR: dir, SETUP_TOKEN: 'code-install', GIT_HISTORY: 'false' }), { log: { log() {}, info() {}, warn() {}, error() {} } });
  srv = ctx.app.listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
test.afterEach(async () => { srv?.close(); ctx?.close(); await fs.rm(dir, { recursive: true, force: true }); });

test('captures assistant', async ({ page }, info) => {
  test.skip(info.project.name === 'android');
  const pre = info.project.name === 'iphone' ? 'mobile' : 'ordi';
  await page.addInitScript(() => { localStorage.setItem('abm-theme', 'obsidian'); localStorage.setItem('abm-theme-v10', '1'); });
  await page.goto(base + '/'); await settle(page);
  await page.screenshot({ path: out(`${pre}-assistant-bienvenue`), animations: 'disabled' });
  await page.getByRole('button', { name: 'Commencer' }).click();
  await page.getByRole('button', { name: 'Continuer' }).click();
  await expect(page.locator('.tree-preview')).toBeVisible(); await settle(page);
  await page.screenshot({ path: out(`${pre}-assistant-structure`), animations: 'disabled' });
  if (pre === 'mobile') return;
  await page.getByRole('button', { name: 'Continuer' }).click();
  await page.getByLabel('Code d\'installation').fill('code-install');
  await page.getByLabel('Identifiant').fill('paul');
  await page.getByLabel('Mot de passe (10').fill('motdepasse-123');
  await page.getByLabel('Confirme').fill('motdepasse-123');
  await page.getByRole('button', { name: 'Continuer' }).click();
  const secret = (await page.locator('.secret').textContent()).trim();
  await page.getByLabel('Code à 6 chiffres').fill(totp(secret));
  await expect(page.getByLabel('Jeton du tunnel Cloudflare')).toBeVisible(); await settle(page);
  await page.screenshot({ path: out('ordi-assistant-cloudflare'), animations: 'disabled' });
  await page.getByRole('button', { name: 'Passer' }).click();
  await expect(page.locator('.tour-bubble')).toBeVisible();
  await page.getByRole('button', { name: 'Suivant' }).click(); await page.waitForTimeout(900);
  await page.screenshot({ path: out('ordi-visite-guidee'), animations: 'disabled' });
});
