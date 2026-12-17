// v0.6.1 : corbeille, onglet Stats, sélecteur de dossier, tableur animé, éditeur Word.
import { test, expect } from '@playwright/test';
import { unzipSync, strFromU8 } from 'fflate';
import { wordDoc } from './office-fixtures.mjs';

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
  // et 2 appels MCP
  for (let i = 0; i < 2; i++) {
    const r = await agent.post('/mcp', { headers: { Accept: 'application/json, text/event-stream' }, data: { jsonrpc: '2.0', id: i + 1, method: 'tools/call', params: { name: 'list_tags', arguments: {} } } });
    expect(r.status()).toBe(200);
  }
  await agent.dispose();

  await page.goto('/settings/stats');
  await expect(page.locator('h1#settings-title')).toHaveText('Stats');
  const card = page.locator('.stats-agent', { hasText: name });
  await expect(card).toBeVisible();
  await expect(card.locator('.stats-agent-total')).toHaveText('6');
  await expect(card).toContainText('GET notes · 3');
  await expect(card).toContainText('API 4');
  await expect(card).toContainText('MCP 2');
  await expect(card).toContainText('list_tags · 2');
  // v0.12 : le diagramme de flux remplace les barres (agents → actions), il a une vraie taille
  await expect(page.locator('[data-sankey] .sankey-link').first()).toBeAttached();
  await expect.poll(() => page.locator('[data-sankey] svg.sankey').evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThan(60);
  // les requêtes MCP comptent des tokens
  await expect.poll(async () => Number((await page.locator('[data-tokens-total]').textContent()).replace(/\D/g, '')) || 0).toBeGreaterThan(0);
  await page.locator('.lang-chip[data-days="30"]').click();
  await expect(card.locator('.stats-agent-total')).toHaveText('6');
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

test('tableur animé : le cadre suit la sélection, les lignes naissent, s\'effacent et glissent au tri', async ({ page, request }, ti) => {
  const p = `Notes tableur ${ti.project.name}-${Date.now()}.csv`;
  await request.put(`/api/v1/files/${enc(p)}`, { headers: H, data: { content: 'Nom;Note\nZoé;12\nAli;18\nMax;9\n' } });
  await page.goto(`/file/${encodeURI(p)}`);
  const box = page.locator('.sel-box');
  const cell = (r, c) => page.locator(`td[data-r="${r}"][data-c="${c}"]`);
  await expect(cell(3, 0)).toHaveText('Max');
  // le cadre de sélection se pose sur la cellule touchée
  const tap = (loc) => (mobile(ti) ? loc.tap() : loc.click());
  await tap(cell(2, 1));
  const near = async (loc) => {
    await page.waitForTimeout(260);
    const [a, b] = [await box.boundingBox(), await loc.boundingBox()];
    expect(Math.abs(a.x - b.x)).toBeLessThan(4);
    expect(Math.abs(a.y - b.y)).toBeLessThan(4);
  };
  await near(cell(2, 1));
  // les en-têtes de la sélection restent opaques (le contenu ne passe pas dessous en défilant)
  const alpha = await page.locator('th.hl').first().evaluate((el) => {
    const c = document.createElement('canvas').getContext('2d');
    c.fillStyle = getComputedStyle(el).backgroundColor; c.fillRect(0, 0, 1, 1);
    return c.getImageData(0, 0, 1, 1).data[3];
  });
  expect(alpha).toBe(255);
  // une ligne ajoutée apparaît en douceur
  await page.getByRole('button', { name: 'Insérer une ligne en dessous' }).click();
  await expect(page.locator('td.born-row').first()).toBeAttached();
  await expect(cell(3, 0)).toHaveText('');
  await near(cell(3, 1));
  // puis on la supprime : elle s'efface avant de disparaître
  await page.locator('.sheet-toolbar').getByRole('button', { name: 'Plus d\'actions' }).click();
  await page.locator('.pop-item', { hasText: 'Supprimer la ligne' }).click();
  await expect(cell(3, 0)).toHaveText('Max');
  // tri croissant sur la colonne Nom : les lignes glissent à leur place
  await tap(cell(1, 0));
  await page.getByRole('button', { name: 'Trier la colonne (croissant)' }).click();
  await expect(cell(1, 0)).toHaveText('Ali');
  await expect(cell(3, 0)).toHaveText('Zoé');
  const moving = await cell(3, 0).evaluate((td) => td.getAnimations().length);
  expect(moving).toBeGreaterThan(0);
  await shot(page, ti, 'tableur');
  // une valeur tapée « clignote »
  await tap(cell(1, 1));
  if (mobile(ti)) await cell(1, 1).tap(); else await page.keyboard.press('Enter');
  await page.locator('.cell-input').fill('20');
  await page.locator('.cell-input').press('Enter');
  await expect(cell(1, 1)).toHaveText('20');
  await expect(page.locator('#save-state')).toHaveText('Enregistré', { timeout: 10_000 });
  const f = await (await request.get(`/api/v1/files/${enc(p)}`)).json();
  expect(f.content).toBe('Nom;Note\nAli;20\nMax;9\nZoé;12\n');
});

test('Word : le .docx s\'ouvre tel quel, se modifie et reste un vrai .docx', async ({ page, request }, ti) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const p = `word-${ti.project.name}-${Date.now()}/Fiche ${ti.project.name}.docx`;
  const up = await request.post(`/api/v1/files?path=${encodeURIComponent(p)}`, { headers: { ...H, 'Content-Type': 'application/octet-stream' }, data: wordDoc() });
  expect(up.ok()).toBeTruthy();

  // lecture : styles, gras, puces, tableau
  await page.goto(`/file/${enc(p)}`);
  const doc = page.locator('.dx-page');
  await expect(doc.locator('.dx-p.s-Heading1')).toHaveText('Fiche projet');
  await expect(doc.locator('.dx-r', { hasText: 'important' })).toHaveCSS('font-weight', '700');
  await expect(doc.locator('.dx-num')).toHaveCount(2);
  await expect(doc.locator('.dx-tbl td', { hasText: 'Camille' })).toBeVisible();
  await expect(page.locator('.dx-edit-tools')).toBeHidden();
  await shot(page, ti, 'word-lecture');

  // modification
  await page.locator('.dx-edit').click();
  await expect(page.getByRole('button', { name: 'Liste à puces' })).toBeVisible();
  await doc.locator('.dx-p', { hasText: 'Dernière ligne.' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Ajout');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Une ligne ');
  await page.getByRole('button', { name: 'Gras (Ctrl+B)' }).click();
  await page.keyboard.type('en gras');
  // un troisième point dans la liste
  await doc.locator('.dx-p', { hasText: 'Deuxième point' }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Troisième point');
  await expect(doc.locator('.dx-num')).toHaveCount(3);
  // une ligne de tableau en plus
  await doc.locator('.dx-tbl td', { hasText: '12' }).click();
  await page.getByRole('button', { name: 'Tableau' }).click();
  await page.locator('.pop-item', { hasText: 'Ligne en dessous' }).click();
  await page.keyboard.type('Alex');
  await expect(page.locator('#save-state')).toHaveText('Enregistré', { timeout: 15_000 });
  await shot(page, ti, 'word-edition');

  // le fichier enregistré est toujours un .docx complet
  const res = await request.get(`/files/${enc(p)}`);
  const zip = unzipSync(new Uint8Array(await res.body()));
  expect(Object.keys(zip)).toEqual(expect.arrayContaining(['word/document.xml', 'word/styles.xml', 'word/numbering.xml', '[Content_Types].xml']));
  const xml = strFromU8(zip['word/document.xml']);
  expect(xml.startsWith('<?xml')).toBeTruthy();
  expect(xml).toContain('Dernière ligne. Ajout');
  expect(xml).toMatch(/<w:b\/>.*?<w:t[^>]*>en gras<\/w:t>/s);
  expect(xml.match(/<w:numId w:val="1"\/>/g)).toHaveLength(3);
  expect(xml).toContain('Alex');
  expect(xml).toContain('<w:pStyle w:val="Heading1"/>');
  expect(xml).toMatch(/<w:sectPr>.*<w:pgSz w:w="11906"/s);

  // et il se relit pareil
  await page.reload();
  await expect(doc.locator('.dx-num')).toHaveCount(3);
  await expect(doc).toContainText('Une ligne en gras');
  await expect(doc.locator('.dx-tbl tr')).toHaveCount(3);
  expect(errors).toEqual([]);
});
