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

test('premier lancement : assistant, puis connexion', async ({ page }) => {
  await page.goto(base + '/');
  // 1. bonjour + langue (aller-retour en anglais)
  await expect(page.getByRole('heading', { name: /Bienvenue/ })).toBeVisible();
  await expect(page.getByText('Notes en Markdown')).toBeVisible();
  await page.locator('[data-lang="en"]').click();
  await expect(page.getByRole('heading', { name: 'Welcome to Agent Base Memory' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Get started' })).toBeVisible();
  await page.locator('[data-lang="fr"]').click();
  await expect(page.getByRole('heading', { name: /Bienvenue/ })).toBeVisible();
  await page.getByRole('button', { name: 'Commencer' }).click();
  // 2. thème
  await expect(page.getByRole('heading', { name: 'Choisis ton thème' })).toBeVisible();
  await page.getByRole('button', { name: 'Continuer' }).click();
  // 3. structure de la mémoire (modèle pour agents choisi par défaut)
  await expect(page.getByRole('heading', { name: 'Comment ranger ta mémoire ?' })).toBeVisible();
  await expect(page.locator('.tpl-card[data-template="agent"]')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.tree-preview')).toContainText('core.md');
  await page.getByRole('button', { name: 'Continuer' }).click();
  // 4. compte
  await expect(page.getByRole('heading', { name: 'Crée ton compte' })).toBeVisible();
  await page.getByLabel('Code d\'installation').fill('mauvais');
  await page.getByLabel('Identifiant').fill('paul');
  await page.getByLabel('Mot de passe (10').fill('motdepasse-123');
  await page.getByLabel('Confirme').fill('motdepasse-123');
  await page.getByRole('button', { name: 'Continuer' }).click();
  await expect(page.locator('.msg.err')).toContainText('incorrect');
  await page.getByLabel('Code d\'installation').fill('code-install');
  await page.getByRole('button', { name: 'Continuer' }).click();
  // 5. 2FA
  await expect(page.locator('.qr svg')).toBeVisible();
  const secret = (await page.locator('.secret').textContent()).trim();
  await page.getByLabel('Code à 6 chiffres').fill(totp(secret));
  // 6. tunnel Cloudflare (facultatif)
  await expect(page.getByRole('heading', { name: 'Accès depuis Internet' })).toBeVisible();
  await expect(page.getByLabel('Jeton du tunnel Cloudflare')).toBeVisible();
  await expect(page.locator('.remote-panel')).not.toContainText('null');
  await page.getByRole('button', { name: 'Passer' }).click();
  // 7. visite guidée, avec « Tout passer »
  await expect(page.locator('.tour-bubble')).toBeVisible();
  await page.getByRole('button', { name: 'Suivant' }).click();
  await expect(page.locator('.tour-bubble')).toBeVisible();
  await page.getByRole('button', { name: 'Tout passer' }).click();
  await expect(page.locator('.tour')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Ta mémoire' })).toBeVisible();
  // la structure choisie est bien sur le disque
  for (const f of ['memory/core.md', 'memory/facts/preferences.md', 'memory/facts/materiel.md', 'memory/facts/infra.md', 'agents/Règles.md']) {
    await fs.access(path.join(dir, f));
  }
  for (const d of ['memory/projects', 'memory/inbox', 'memory/archive']) {
    expect((await fs.stat(path.join(dir, d))).isDirectory()).toBe(true);
  }
  // la visite ne revient pas au rechargement, mais se relance depuis les Réglages
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Ta mémoire' })).toBeVisible();
  await expect(page.locator('.tour')).toHaveCount(0);
  await page.goto(base + '/settings/memoire');
  await expect(page.getByRole('heading', { name: 'Structure de la mémoire' })).toBeVisible();
  await page.goto(base + '/settings/internet');
  await expect(page.getByRole('heading', { name: 'Accès depuis Internet (Cloudflare)' })).toBeVisible();
  await page.goto(base + '/settings/apropos');
  await page.getByRole('button', { name: 'Revoir la visite guidée' }).click();
  await expect(page.locator('.tour-bubble')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.tour')).toHaveCount(0);

  // déconnexion puis reconnexion (code de la période suivante : le même code ne passe pas deux fois)
  await page.goto(base + '/settings/securite');
  await page.getByRole('button', { name: 'Se déconnecter' }).click();
  await expect(page.getByRole('button', { name: 'Se connecter' })).toBeVisible();
  await page.getByLabel('Identifiant').fill('paul');
  await page.getByLabel('Mot de passe', { exact: true }).fill('motdepasse-123');
  // petit œil : affiche puis recache le mot de passe, sans perdre la saisie
  const pw = page.locator('#password');
  await expect(pw).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: 'Afficher le mot de passe' }).click();
  await expect(pw).toHaveAttribute('type', 'text');
  await expect(pw).toHaveValue('motdepasse-123');
  await page.getByRole('button', { name: 'Cacher le mot de passe' }).click();
  await expect(pw).toHaveAttribute('type', 'password');
  // « Rester connecté » cochée par défaut ; décochée ici, le cookie est oublié à la fermeture du navigateur
  const remember = page.getByRole('checkbox', { name: 'Rester connecté' });
  await expect(remember).toBeChecked();
  await remember.uncheck();
  await page.getByLabel('Code à 6 chiffres').fill('000000');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.locator('.msg.err')).toBeVisible();
  await page.getByLabel('Code à 6 chiffres').fill(totp(secret, { time: Date.now() + 30_000 }));
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.locator('#app')).toBeVisible();
  const all = await page.context().cookies();
  const sess = all.find((c) => c.name === 'abm_session');
  expect(sess, JSON.stringify(all)).toBeTruthy();
  expect(sess.expires, 'cookie de session sans date').toBe(-1);
  // le choix est retenu sur cet appareil
  await page.goto(base + '/settings/securite');
  await page.getByRole('button', { name: 'Se déconnecter' }).click();
  await expect(page.getByRole('checkbox', { name: 'Rester connecté' })).not.toBeChecked();
});
