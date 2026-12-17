// v0.8.0 : plusieurs comptes. Le propriétaire invite quelqu'un avec une limite d'espace ;
// la personne choisit son mot de passe et son code à 6 chiffres, a sa propre base,
// et retrouve les documents de l'espace « Partagé ».
import { test, expect } from '@playwright/test';
import { totp } from '../src/totp.js';

const H = { 'X-ABM': '1' };
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');

test('invitation, base à soi, espace partagé et limite d\'espace', async ({ page, browser }, ti) => {
  const who = `lea-${ti.project.name}`;
  const shared = `Partagé ${ti.project.name}.md`;

  // 1. le propriétaire invite Léa avec 1 Go
  await page.goto('/settings/comptes');
  await expect(page.getByRole('heading', { name: 'Plusieurs comptes' })).toBeVisible();
  await page.locator('#member-name').fill(who);
  await page.locator('#member-quota').fill('1');
  await page.getByRole('button', { name: 'Inviter' }).click();
  const link = (await page.locator('.invite-link').textContent()).trim();
  expect(link).toMatch(/\/invite#abmi_/);
  const row = page.locator(`.member-row[data-member="${who}"]`);
  await expect(row).toContainText('invité');
  await expect(row.locator('.quota-btn')).toContainText('sur 1 Go');
  // l'espace « Partagé » a sa propre ligne et sa propre limite
  await expect(page.locator('.shared-row .quota-btn')).toContainText('sans limite');

  // 2. un document dans l'espace partagé (le cookie abm_base choisit la base)
  const origin = new URL(page.url()).origin;
  await page.context().addCookies([{ name: 'abm_base', value: 'shared', url: origin }]);
  const r = await page.request.put(`/api/v1/notes/${enc(shared)}`, { headers: H, data: { content: '# Liste commune\n\n- pain' } });
  expect(r.ok()).toBeTruthy();
  await page.context().clearCookies({ name: 'abm_base' });

  // 3. Léa ouvre le lien sur son appareil
  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 1280, height: 800 } });
  const lea = await ctx.newPage();
  await lea.goto(link);
  await expect(lea.getByRole('heading', { name: `Bienvenue, ${who}` })).toBeVisible();
  await lea.locator('#password').fill('mot-de-passe-de-lea');
  await lea.getByRole('button', { name: 'Continuer' }).click();
  await expect(lea.locator('.qr svg')).toBeVisible();
  const secret = (await lea.locator('.secret').textContent()).trim();
  await lea.getByLabel('Code à 6 chiffres').fill(totp(secret));
  await expect(lea).toHaveURL(/\/$/);

  // sa base est vide : pas les notes du propriétaire
  const sw = lea.locator('.base-switch');
  await expect(sw.locator('.base-chip.on')).toHaveAttribute('data-base', 'me');
  await expect(lea.locator('#tree')).not.toContainText('Bienvenue');

  // 4. elle passe sur « Partagé » et voit le document commun
  await sw.locator('[data-base="shared"]').click();
  await expect(lea.locator('html')).toHaveAttribute('data-base', 'shared');
  await expect(lea.locator('#tree')).toContainText(shared.replace(/\.md$/, ''));

  // 5. ses réglages : pas de gestion des comptes, pas d'accès Internet ni de partages
  await lea.goto('/settings/plus');
  await expect(lea.getByRole('heading', { name: 'Plusieurs comptes' })).toHaveCount(0);
  await expect(lea.locator('.settings-nav [data-section="comptes"]')).toHaveCount(0);
  await expect(lea.locator('.settings-nav')).not.toContainText('Partages');
  await expect(lea.locator('.settings-nav')).not.toContainText('Accès depuis Internet');

  // 6. sa limite apparaît dans « Mémoire »
  await lea.goto('/');
  await lea.locator('.base-switch [data-base="me"]').click();
  await expect(lea.locator('html')).toHaveAttribute('data-base', 'me');
  await lea.goto('/settings/memoire');
  await expect(lea.locator('.quota-stat')).toContainText('sur 1 Go');

  // 7. le propriétaire voit son compte actif, puis le supprime
  await page.reload();
  await expect(row).toContainText('actif');
  await row.getByRole('button', { name: `Supprimer le compte de ${who}` }).click();
  await page.locator('.modal').getByRole('button', { name: 'Supprimer', exact: true }).click();
  await expect(row).toHaveCount(0);
  await lea.reload();
  await expect(lea.getByRole('button', { name: /Se connecter/ })).toBeVisible();
  await ctx.close();
});
