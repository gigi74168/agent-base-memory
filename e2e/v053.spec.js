// v0.5.3 : réglages rangés en rubriques (11 depuis la v0.9 et « Comptes »). Rejoué sur ordinateur, iPhone et Android.
import { test, expect } from '@playwright/test';

const isMobile = (ti) => ti.project.name !== 'ordinateur';
async function noHorizontalScroll(page) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over, 'pas de défilement horizontal').toBeLessThanOrEqual(1);
}

test('réglages : une rubrique à la fois, menu sur ordinateur, liste sur téléphone', async ({ page }, ti) => {
  await page.goto('/settings');
  const nav = page.locator('.settings-nav');
  if (isMobile(ti)) {
    // téléphone : la liste des rubriques, sans rubrique ouverte
    await expect(nav).toBeVisible();
    await expect(nav.locator('.settings-link')).toHaveCount(13); // v0.17.8 : + Son
    await expect(nav.locator('[data-section="stats"]')).toBeVisible();
    await expect(nav.locator('[data-section="comptes"]')).toBeVisible();
    await expect(page.locator('.doc.settings')).toHaveCount(0);
    await nav.locator('[data-section="securite"]').tap();
    await expect(page).toHaveURL(/\/settings\/securite$/);
    await expect(page.getByRole('heading', { name: 'Sécurité', level: 1 })).toBeVisible();
    await expect(nav).toBeHidden();
    await expect(page.getByRole('button', { name: 'Se déconnecter' })).toBeVisible();
    await noHorizontalScroll(page);
    // retour à la liste
    await page.getByRole('button', { name: 'Tous les réglages' }).tap();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(nav.locator('[data-section="agents"]')).toBeVisible();
    await noHorizontalScroll(page);
  } else {
    // ordinateur : le menu à gauche et la première rubrique
    await expect(nav.locator('.settings-link')).toHaveCount(13); // v0.17.8 : + Son
    await expect(nav.locator('.settings-link.on')).toHaveAttribute('data-section', 'apparence');
    await expect(page.locator('.theme-card').first()).toBeVisible();
    await nav.getByRole('link', { name: /Agents IA/ }).click();
    await expect(page).toHaveURL(/\/settings\/agents$/);
    await expect(nav.locator('.settings-link.on')).toHaveAttribute('data-section', 'agents');
    await expect(page.locator('.mcp-easy pre')).toContainText('/mcp');
    // retour arrière du navigateur
    await page.goBack();
    await expect(nav.locator('.settings-link.on')).toHaveAttribute('data-section', 'apparence');
  }
  // une rubrique inconnue ramène aux réglages
  await page.goto('/settings/nimporte');
  await expect(page).toHaveURL(/\/settings$/);
});

test('réglages : état des captures d\'écran et bouton Tester', async ({ page }) => {
  await page.goto('/settings/agents');
  const box = page.locator('.render-box');
  await expect(box.locator('.badge')).toHaveText('désactivées');
  await expect(box.locator('pre')).toContainText('COMPOSE_PROFILES=captures');
  await page.getByRole('button', { name: 'Tester' }).click();
  await expect(box.locator('.badge')).toHaveText('désactivées');
  await noHorizontalScroll(page);
});

test('réglages : choix de l\'éditeur retenu et appliqué aux notes', async ({ page, request }) => {
  const H = { 'X-ABM': '1' };
  const p = `reglages-${Math.random().toString(36).slice(2, 7)}/Essai.md`;
  expect((await request.put(`/api/v1/notes/${p.split('/').map(encodeURIComponent).join('/')}`, { headers: H, data: { content: '# Essai\n\nBonjour Camille.\n' } })).ok()).toBeTruthy();
  await page.goto('/settings/editeur');
  await page.getByRole('radio', { name: 'Modification' }).click();
  await page.getByRole('radio', { name: 'Markdown brut' }).click();
  await expect(page.getByRole('radio', { name: 'Markdown brut' })).toHaveAttribute('aria-checked', 'true');
  expect(await page.evaluate(() => [localStorage.getItem('abm-mode'), localStorage.getItem('abm-editor')])).toEqual(['"edit"', '"markdown"']);
  await page.goto(`/note/${p.split('/').map(encodeURIComponent).join('/')}`);
  await expect(page.locator('textarea.editor')).toHaveValue(/Bonjour Camille/);
  // et retour à l'éditeur visuel
  await page.goto('/settings/editeur');
  await page.getByRole('radio', { name: 'Visuel (titres, tableaux…)' }).click();
  await page.goto(`/note/${p.split('/').map(encodeURIComponent).join('/')}`);
  await expect(page.locator('.editor-wrap.live')).toBeVisible();
});

test('réglages : la rubrique Mémoire montre les chiffres de la base', async ({ page }) => {
  await page.goto('/settings/memoire');
  const stats = page.locator('.settings-stats > div');
  // notes, fichiers, liens, et depuis la 0.8 l'espace utilisé
  await expect(stats).toHaveCount(4);
  await expect(stats.first().locator('b')).toHaveText(/^\d+$/);
  await expect(stats.last()).toContainText('utilisés');
  await expect(page.getByRole('heading', { name: 'Structure de la mémoire' })).toBeVisible();
  await noHorizontalScroll(page);
});
