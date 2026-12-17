// v0.6.1 : corbeille, onglet Stats, sélecteur de dossier.
import { test, expect } from '@playwright/test';

const mobile = (ti) => ti.project.name !== 'ordinateur';
const H = { 'X-ABM': '1' };
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
const shot = (page, ti, name) => (process.env.SHOTS ? page.screenshot({ path: `shots/${ti.project.name}-${name}.png` }) : null);

test('corbeille : supprimer une note, « Annuler », puis un dossier plein restauré depuis la page Corbeille', async ({ page, request }, ti) => {
  const id = `${ti.project.name}-${Date.now()}`;
  const dir = `corbeille-${id}`;
  await request.post('/api/v1/notes', { headers: H, data: { path: `${dir}/Liste ${id}.md`, content: '# Liste\n\n- pain\n' } });
  await request.post('/api/v1/notes', { headers: H, data: { path: `${dir}/Autre ${id}.md`, content: '# Autre\n' } });

  // une note supprimée : le message propose « Annuler », qui la remet à sa place
  await page.goto(`/note/${enc(`${dir}/Liste ${id}.md`)}`);
  await expect(page.locator('#note-view .md')).toContainText('pain');
  await page.getByRole('button', { name: 'Plus d\'actions' }).first().click();
  await page.locator('.palette-item', { hasText: 'Supprimer' }).click();
  await expect(page.locator('.modal')).toContainText('ira dans la corbeille');
  await page.locator('.modal').getByRole('button', { name: 'Supprimer' }).click();
  const undo = page.locator('.toast .toast-act', { hasText: 'Annuler' });
  await expect(undo).toBeVisible();
  expect((await request.get(`/api/v1/notes/${enc(`${dir}/Liste ${id}.md`)}`)).status()).toBe(404);
  await undo.click();
  await expect(page.locator('.toast', { hasText: 'Restauré' })).toBeVisible();
  expect((await request.get(`/api/v1/notes/${enc(`${dir}/Liste ${id}.md`)}`)).status()).toBe(200);

  // un dossier plein part entier à la corbeille
  const del = await request.delete(`/api/v1/folders/${enc(dir)}?all=1`, { headers: H });
  expect(del.status()).toBe(200);
  await page.goto('/trash');
  const row = page.locator('.trash-row', { hasText: dir });
  await expect(row).toBeVisible();
  await expect(row).toContainText('2 éléments');
  await expect(row).toContainText('par toi');
  await shot(page, ti, 'corbeille');
  await row.getByRole('button', { name: 'Restaurer' }).click();
  await expect(page.locator('.toast', { hasText: 'Restauré' })).toBeVisible();
  await expect(page.locator('.trash-row', { hasText: dir })).toHaveCount(0);
  expect((await request.get(`/api/v1/notes/${enc(`${dir}/Autre ${id}.md`)}`)).status()).toBe(200);

  // on y arrive aussi depuis le panneau des fichiers
  if (!mobile(ti)) {
    await page.goto('/');
    await page.locator('.side-trash').click();
    await expect(page).toHaveURL(/\/trash$/);
  }
});

test('stats : les requêtes d\'un agent apparaissent dans Réglages › Stats', async ({ page, request, playwright }, ti) => {
  const name = `Agent ${ti.project.name} ${Date.now() % 100000}`;
  const tok = (await (await request.post('/api/v1/tokens', { headers: H, data: { name, scope: 'read' } })).json()).token;
  const agent = await playwright.request.newContext({ baseURL: ti.project.use.baseURL || `http://127.0.0.1:${process.env.E2E_PORT || 3399}`, extraHTTPHeaders: { Authorization: `Bearer ${tok}` }, storageState: undefined });
  for (let i = 0; i < 3; i++) expect((await agent.get('/api/v1/notes')).status()).toBe(200);
  expect((await agent.get('/api/v1/tags')).status()).toBe(200);
  await agent.dispose();

  await page.goto('/settings/stats');
  await expect(page.locator('h1#settings-title')).toHaveText('Stats');
  const card = page.locator('.stats-agent', { hasText: name });
  await expect(card).toBeVisible();
  await expect(card.locator('.stats-agent-total')).toHaveText('4');
  await expect(card).toContainText('GET notes · 3');
  await expect(page.locator('.stats-bars .bar')).toHaveCount(7);
  await page.locator('.lang-chip[data-days="30"]').click();
  await expect(page.locator('.stats-bars .bar')).toHaveCount(30);
  await shot(page, ti, 'stats');
});

test('création : le sélecteur de dossier se déplie, cherche et crée un dossier', async ({ page, request }, ti) => {
  const id = `${ti.project.name}-${Date.now()}`;
  await request.post('/api/v1/notes', { headers: H, data: { path: `classeur-${id}/2027/Janvier.md`, content: '# Janvier\n' } });
  await page.goto('/');
  if (mobile(ti)) await page.locator('.bottom-nav .new').tap();
  else await page.locator('.ribbon').getByRole('button', { name: /Nouveau/ }).click();
  await page.locator('.pop-item', { hasText: 'Document' }).click();
  await page.locator('#f-title').fill(`Compte rendu ${id}`);
  const picker = page.locator('.folder-picker');
  await expect(picker).toBeVisible();
  // dossier replié : on le déplie, puis on choisit le sous-dossier
  await picker.locator(`.fp-row[data-folder="classeur-${id}"]`).click();
  await picker.locator(`.fp-row[data-folder="classeur-${id}/2027"]`).click();
  await expect(picker.locator('.fp-path')).toContainText('2027');
  // recherche
  await picker.locator('.fp-search').fill('2027');
  await expect(picker.locator(`.fp-row[data-folder="classeur-${id}/2027"]`)).toBeVisible();
  await picker.locator('.fp-search').fill('');
  // nouveau sous-dossier dans celui choisi
  await picker.getByRole('button', { name: 'Nouveau dossier' }).click();
  await picker.locator('.fp-new-input').fill('Réunions');
  await picker.locator('.fp-new-input').press('Enter');
  await expect(picker.locator('.fp-row.on')).toHaveAttribute('data-folder', `classeur-${id}/2027/Réunions`);
  await shot(page, ti, 'selecteur');
  await page.getByRole('button', { name: 'Créer', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${encodeURIComponent(`classeur-${id}`)}/2027/${encodeURIComponent('Réunions')}/`));
  const files = await (await request.get('/api/v1/files?kind=document')).json();
  expect(files.files.some((f) => f.path === `classeur-${id}/2027/Réunions/Compte rendu ${id}.html`)).toBeTruthy();
});
