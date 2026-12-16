// v0.6 : modifications en direct entre appareils, partage par lien (nom + code PIN).
import { test, expect } from '@playwright/test';

const mobile = (ti) => ti.project.name !== 'ordinateur';
const H = { 'X-ABM': '1' };
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');

async function longPress(page, loc) {
  const b = await loc.boundingBox();
  const init = { pointerType: 'touch', isPrimary: true, pointerId: 7, bubbles: true, cancelable: true, clientX: b.x + b.width / 2, clientY: b.y + b.height / 2 };
  await loc.dispatchEvent('pointerdown', init);
  await page.waitForTimeout(650);
  await loc.dispatchEvent('pointerup', init);
  await loc.dispatchEvent('click');
}
// Visiteur sans compte : nouveau contexte, même appareil, sans la session du propriétaire
async function visitor(browser, ti) {
  const { storageState, ...use } = ti.project.use; void storageState;
  const ctx = await browser.newContext({ ...use, baseURL: ti.project.use.baseURL || `http://127.0.0.1:${process.env.E2E_PORT || 3399}` });
  return { ctx, page: await ctx.newPage() };
}

test('direct : une note ouverte se met à jour quand elle change ailleurs', async ({ page, request }, ti) => {
  const path = `direct/Course ${ti.project.name} ${Date.now()}.md`;
  await request.post('/api/v1/notes', { headers: H, data: { path, content: '# Course\n\n- pain\n' } });
  await page.goto(`/note/${enc(path)}`);
  await expect(page.locator('#note-view .md')).toContainText('pain');
  // live : la connexion au flux est ouverte
  await expect(page.locator('html[data-live="1"]')).toHaveCount(1);
  // « l'ordinateur » modifie la note
  await request.put(`/api/v1/notes/${enc(path)}`, { headers: H, data: { content: '# Course\n\n- pain\n- lait en direct\n' } });
  await expect(page.locator('#note-view .md')).toContainText('lait en direct', { timeout: 4000 });
  await expect(page.locator('#save-state')).toHaveText('Mis à jour en direct');

  // en mode modification (éditeur visuel), le texte arrive aussi, sans rien casser
  await page.locator('#mode-btn').click();
  await expect(page.locator('.cm-content')).toContainText('lait en direct');
  await request.put(`/api/v1/notes/${enc(path)}`, { headers: H, data: { content: '# Course\n\n- pain\n- lait en direct\n- œufs\n' } });
  await expect(page.locator('.cm-content')).toContainText('œufs', { timeout: 4000 });
  await expect(page.locator('.conflict')).toHaveCount(0);
});

test('partage d’un dossier : nom + code PIN, lecture, modification et direct', async ({ browser, request }, ti) => {
  const dir = `partage-${ti.project.name}-${Date.now()}`;
  await request.post('/api/v1/notes', { headers: H, data: { path: `${dir}/Accueil.md`, content: '# Accueil\n\nVoir [[Liste]].\n' } });
  await request.post('/api/v1/notes', { headers: H, data: { path: `${dir}/Liste.md`, content: '# Liste\n\n- un\n' } });
  await request.post('/api/v1/notes', { headers: H, data: { path: `secret-${dir}.md`, content: '# Secret\n' } });
  const r = await request.post('/api/v1/shares', { headers: H, data: { path: dir, type: 'folder', mode: 'edit', pin: '4821' } });
  expect(r.status()).toBe(201);
  const share = await r.json();

  const { ctx, page } = await visitor(browser, ti);
  await page.goto(`/s/${share.id}`);
  await expect(page.locator('h1')).toHaveText(dir);
  await page.locator('#share-name').fill('Camille');
  await page.locator('#share-pin').fill('1111');
  await page.getByRole('button', { name: 'Ouvrir' }).click();
  await expect(page.locator('.msg.err')).toContainText('Encore 4 essai');
  await page.locator('#share-pin').fill('4821');
  await page.getByRole('button', { name: 'Ouvrir' }).click();
  await expect(page.locator('.share-top')).toContainText('Tu peux modifier');
  // seulement le dossier partagé
  await expect(page.locator('.share-item')).toHaveCount(2);
  await expect(page.locator('.share-side')).not.toContainText('Secret');
  await page.locator('.share-item', { hasText: 'Accueil' }).click();
  await expect(page.locator('.md')).toContainText('Voir');
  await page.locator('.md a.wikilink', { hasText: 'Liste' }).click();
  await expect(page.locator('.md h1')).toHaveText('Liste');

  // la personne modifie : enregistré avec son nom
  await page.locator('#share-mode').click();
  const ta = page.locator('textarea.share-editor');
  await ta.evaluate((t) => { t.focus(); t.setSelectionRange(t.value.length, t.value.length); });
  await page.keyboard.type('\n- deux');
  await expect(page.locator('#save-state')).toHaveText('Enregistré', { timeout: 6000 });
  const saved = await (await request.get(`/api/v1/notes/${enc(`${dir}/Liste.md`)}`)).json();
  expect(saved.content).toContain('- deux');

  // le propriétaire modifie : la personne le voit en direct dans son éditeur
  await request.put(`/api/v1/notes/${enc(`${dir}/Liste.md`)}`, { headers: H, data: { content: `${saved.content.trimEnd()}\n- trois\n` } });
  await expect.poll(() => ta.inputValue(), { timeout: 5000 }).toContain('- trois');

  // un autre code PIN sur le lien : la personne doit se reconnecter
  await request.patch(`/api/v1/shares/${share.id}`, { headers: H, data: { pin: '9999' } });
  await page.reload();
  await expect(page.locator('#share-pin')).toBeVisible();
  await ctx.close();
  await request.delete(`/api/v1/shares/${share.id}`, { headers: H });
});

test('bouton « Partager… » puis rubrique Partages des réglages', async ({ page, request }, ti) => {
  const dir = `a-partager-${ti.project.name}-${Date.now()}`;
  await request.post('/api/v1/notes', { headers: H, data: { path: `${dir}/Note.md`, content: '# Note\n' } });
  await page.goto('/');
  if (mobile(ti)) await page.locator('.bottom-nav [data-nav="files"]').click();
  const folder = page.locator(`.tree-item[data-ctx-folder="${dir}"]`);
  await expect(folder).toBeVisible();
  if (mobile(ti)) await longPress(page, folder); else await folder.click({ button: 'right' });
  await page.getByRole('menu').getByText('Partager…').click();
  const dlg = page.getByRole('dialog');
  await expect(dlg).toContainText('Partager');
  await dlg.locator('[data-mode="edit"]').click();
  await expect(dlg.locator('#share-pin')).toHaveValue(/^\d{4}$/);
  await dlg.locator('#share-pin').fill('2468');
  await dlg.getByRole('button', { name: 'Créer le lien' }).click();
  await expect(dlg.locator('.share-url')).toContainText('/s/');
  await expect(dlg.locator('.share-pin')).toHaveText('2468');
  const url = await dlg.locator('.share-url').textContent();
  await dlg.getByRole('button', { name: 'Fermer' }).click();

  await page.goto('/settings/partages');
  const row = page.locator('.share-row', { hasText: dir });
  await expect(row).toBeVisible();
  await expect(row).toContainText('modification');
  await row.getByRole('button', { name: 'Supprimer le lien' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Supprimer' }).click();
  await expect(row).toHaveCount(0);
  const id = url.split('/s/')[1];
  expect((await request.get(`/api/share/${id}/info`)).status()).toBe(404);
});
