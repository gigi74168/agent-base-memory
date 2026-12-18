// v0.16.0 : partager un document précis avec un autre compte du serveur.
// Le propriétaire partage une note avec Léa depuis le menu de la note ; Léa la trouve dans « Avec moi »,
// l'ouvre, la modifie (droit « modification ») et la modification arrive chez le propriétaire.
import { test, expect } from '@playwright/test';
import { totp } from '../src/totp.js';

const H = { 'X-ABM': '1' };
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');

test('partager une note avec un compte, l\'ouvrir dans « Avec moi » et la modifier', async ({ page, browser }, ti) => {
  const who = `lea15-${ti.project.name}`;
  const note = `Recette ${ti.project.name}.md`;
  const r = await page.request.put(`/api/v1/notes/${enc(note)}`, { headers: H, data: { content: '# Recette\n\nfarine' } });
  expect(r.ok()).toBeTruthy();

  // Léa : invitée puis son compte activé (par l'API, comme le ferait son navigateur)
  const inv = await page.request.post('/api/v1/members', { headers: H, data: { username: who } });
  expect(inv.ok()).toBeTruthy();
  const token = (await inv.json()).invite;
  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 1280, height: 800 } });
  const st = await ctx.request.post('/api/auth/invite', { data: { token, password: 'mot-de-passe-de-lea' } });
  const { secret } = await st.json();
  const ok = await ctx.request.post('/api/auth/invite/confirm', { data: { token, code: totp(secret) } });
  expect(ok.ok()).toBeTruthy();
  const lea = await ctx.newPage();

  try {
    // 1. le propriétaire ouvre la note, menu « Plus d'actions » › « Partager avec un compte… »
    await page.goto(`/note/${enc(note)}`);
    await page.getByRole('button', { name: 'Plus d\'actions' }).first().click();
    await page.getByText('Partager avec un compte…').click();
    const m = page.locator('.modal');
    await expect(m.locator('#grant-to option', { hasText: who })).toHaveCount(1);
    await m.locator('#grant-to').selectOption(who);
    await m.locator('[data-mode="edit"]').click();
    await m.getByRole('button', { name: 'Partager', exact: true }).click();
    await expect(m.locator('.grant-row')).toContainText(who);
    await m.getByRole('button', { name: 'Fermer' }).click();

    // 2. Léa : « Avec moi » liste la note, elle l'ouvre
    await lea.goto('/');
    await lea.locator('.base-switch [data-base="with-me"]').click();
    const row = lea.locator('#with-me .grant-row');
    await expect(row).toContainText('Recette');
    await expect(row).toContainText('Partagé par paul');
    await row.getByRole('button', { name: 'Ouvrir' }).click();
    await expect(lea).toHaveURL(/\/g\//);
    await expect(lea.locator('.share-title')).toContainText('Recette');
    await expect(lea.locator('[data-share-mode="edit"]')).toBeVisible();
    await expect(lea.locator('article.md')).toContainText('farine');

    // 3. elle modifie : le texte arrive dans la note du propriétaire
    await lea.locator('#share-mode').click();
    await lea.locator('textarea.share-editor').fill('# Recette\n\nfarine et sucre');
    await expect(lea.locator('#save-state')).toHaveText('Enregistré', { timeout: 10_000 });
    await expect.poll(async () => (await (await page.request.get(`/api/v1/notes/${enc(note)}`)).json()).content).toContain('sucre');

    // 4. Réglages › Entre comptes, côté propriétaire : le partage est listé, puis retiré
    await page.goto('/settings/entre-comptes');
    const out = page.locator('#grants-out .grant-row');
    await expect(out).toContainText(`avec ${who}`);
    await out.getByRole('button', { name: 'Ne plus partager' }).click();
    await expect(page.locator('#grants-out .grant-row')).toHaveCount(0);

    // 5. Léa n'y a plus accès
    await lea.reload();
    await expect(lea.getByRole('heading', { name: 'Document introuvable' })).toBeVisible();
  } finally {
    await ctx.close();
    const list = await (await page.request.get('/api/v1/members')).json();
    const m = (list.members || []).find((x) => x.username === who);
    if (m) await page.request.delete(`/api/v1/members/${m.id}`, { headers: H });
    await page.request.delete(`/api/v1/notes/${enc(note)}`, { headers: H });
  }
});
