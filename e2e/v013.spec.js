// v0.13 : avatar personnalisé (Réglages › Mon profil) et intro refaite.
import { test, expect } from '@playwright/test';

test('avatar : choisir un style et une couleur, enregistrer, le retrouver dans la barre', async ({ page, request }) => {
  await page.goto('/settings/profil');
  await expect(page.getByRole('heading', { name: 'Mon avatar' })).toBeVisible();
  await expect(page.locator('[data-avatar-preview] .avatar svg')).toBeVisible();
  await page.locator('[data-avatar-style="pixel"]').click();
  await page.locator('[data-avatar-color="2"]').click();
  await expect(page.locator('[data-avatar-style="pixel"]')).toHaveAttribute('aria-checked', 'true');
  await page.locator('[data-avatar-save]').click();
  await expect(page.locator('[data-avatar-save]')).toBeDisabled();
  await expect(page.locator('.ribbon-avatar .avatar svg.av-pixel')).toBeAttached();
  // remettre la tête par défaut pour les autres tests
  await request.put('/api/auth/avatar', { headers: { 'X-ABM': '1' }, data: { avatar: null } });
});

test('intro : accueil avec avatar, précédent / suivant, points de progression', async ({ page }) => {
  await page.goto('/settings/apropos');
  await page.getByRole('button', { name: 'Revoir la visite guidée' }).click();
  await expect(page.locator('.tour-bubble')).toBeVisible();
  await expect(page.locator('.tour-hero .avatar')).toBeVisible();
  await expect(page.locator('.tour-prev')).toBeHidden();
  await page.getByRole('button', { name: 'Suivant' }).click();
  await expect(page.locator('.tour-hero')).toBeHidden();
  await expect(page.locator('.tour-prev')).toBeVisible();
  await expect(page.locator('.tour-dots i.on')).toHaveCount(1);
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.tour-hero .avatar')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.tour')).toHaveCount(0);
});
