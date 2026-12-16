// v0.5 : bandeau « mise à jour disponible ». Rejoué sur ordinateur, iPhone et Android.
import { test, expect } from '@playwright/test';

const fake = (over = {}) => ({ version: '0.5.0', latest: '0.6.0', updateAvailable: true, checkedAt: new Date().toISOString(), enabled: true, error: null, changelog: 'https://github.com/gigi74168/agent-base-memory/blob/main/CHANGELOG.md', ...over });

test('mise à jour : bandeau, fenêtre avec la commande, « Plus tard » retenu', async ({ page }) => {
  let status = fake();
  await page.route('**/api/v1/version', (route) => route.fulfill({ json: status }));
  await page.route('**/api/v1/version/check', (route) => route.fulfill({ json: status }));
  await page.goto('/');
  const bar = page.locator('.update-banner');
  await expect(bar).toContainText('La version 0.6.0 est disponible.');
  // reste dans l'écran, même sur téléphone
  const box = await bar.boundingBox();
  const vw = page.viewportSize().width;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(vw + 1);
  await bar.getByRole('button', { name: 'Voir' }).click();
  const dlg = page.getByRole('dialog', { name: 'Mise à jour disponible' });
  await expect(dlg).toContainText('Tu as la version 0.5.0, la 0.6.0 est sortie.');
  await expect(dlg.locator('code')).toHaveText('docker compose pull && docker compose up -d');
  await expect(dlg.getByRole('link', { name: 'Nouveautés' })).toHaveAttribute('href', /CHANGELOG\.md$/);
  await dlg.getByRole('button', { name: 'OK' }).click();
  await bar.getByRole('button', { name: 'Plus tard' }).click();
  await expect(bar).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Ta mémoire' })).toBeVisible();
  await page.waitForTimeout(300);
  await expect(page.locator('.update-banner'), 'plus de bandeau pour cette version').toHaveCount(0);
  // une version encore plus récente le refait apparaître
  status = fake({ latest: '0.7.0' });
  await page.reload();
  await expect(page.locator('.update-banner')).toContainText('0.7.0');
  // Réglages : version installée et bouton pour vérifier
  status = fake({ latest: '0.5.0', updateAvailable: false });
  await page.goto('/settings/apropos');
  await expect(page.locator('.version-line')).toContainText('Version 0.5.0 · à jour');
  await page.getByRole('button', { name: 'Chercher une mise à jour' }).click();
  await expect(page.locator('.version-line')).toContainText('à jour');
});

test('mise à jour : rien quand on est à jour, et la vraie API répond', async ({ page, request }) => {
  const r = await request.get('/api/v1/version');
  expect(r.ok()).toBeTruthy();
  const v = await r.json();
  expect(v.version).toMatch(/^\d+\.\d+\.\d+/);
  expect(v.enabled).toBe(false); // désactivée pour les tests : aucune requête vers Internet
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Ta mémoire' })).toBeVisible();
  await page.waitForTimeout(300);
  await expect(page.locator('.update-banner')).toHaveCount(0);
  await page.goto('/settings/apropos');
  await expect(page.locator('.version-line')).toContainText('désactivée');
  await expect(page.getByRole('button', { name: 'Chercher une mise à jour' })).toBeHidden();
});
