// v0.5 : explorateur de fichiers, éditeur de notes visuel, lecteur et éditeur PDF.
// Rejoué sur ordinateur, iPhone et Android.
import { test, expect } from '@playwright/test';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const H = { 'X-ABM': '1' };
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
const mobile = (ti) => ti.project.name !== 'ordinateur';
const uid = () => Math.random().toString(36).slice(2, 7);

async function putNote(request, path, content) {
  const r = await request.put(`/api/v1/notes/${enc(path)}`, { headers: H, data: { content } });
  expect(r.ok(), await r.text()).toBeTruthy();
}
async function readNote(request, path) {
  return (await (await request.get(`/api/v1/notes/${enc(path)}`, { headers: H })).json()).content;
}
async function longPress(page, loc) {
  await loc.scrollIntoViewIfNeeded();
  const b = await loc.boundingBox();
  const init = { pointerType: 'touch', isPrimary: true, pointerId: 7, bubbles: true, cancelable: true, clientX: b.x + b.width / 2, clientY: b.y + b.height / 2 };
  await loc.dispatchEvent('pointerdown', init);
  await page.waitForTimeout(650);
  await loc.dispatchEvent('pointerup', init);
  await loc.dispatchEvent('click');
}
async function openMenu(page, loc, ti) {
  if (mobile(ti)) await longPress(page, loc);
  else await loc.click({ button: 'right' });
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  return menu;
}
const openItem = (loc, ti) => (mobile(ti) ? loc.tap() : loc.dblclick());
async function noHorizontalScroll(page) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over, 'la page ne doit pas défiler de côté').toBeLessThanOrEqual(1);
}

// ---------- explorateur ----------
test('explorateur : grandes icônes, liste, nouveau dossier, ouvrir, supprimer', async ({ page, request }, ti) => {
  const id = `${ti.project.name}-${uid()}`;
  const dir = `exp-${id}`;
  await putNote(request, `${dir}/Compte rendu.md`, '# Compte rendu\n\nRéunion fictive.');
  await page.goto(`/browse/${dir}`);
  const body = page.locator('#exp-body');
  await expect(page.locator('.exp-crumb', { hasText: dir })).toBeVisible();
  await expect(body.locator('.exp-item', { hasText: 'Compte rendu' })).toBeVisible();
  await noHorizontalScroll(page);
  // nouveau dossier
  await page.locator('.exp-new').click();
  await page.getByRole('menuitem', { name: 'Dossier' }).click();
  await page.getByLabel('Nom du dossier').fill('Archives');
  await page.getByRole('button', { name: 'Créer' }).click();
  const folder = body.locator('.exp-item', { hasText: 'Archives' });
  await expect(folder).toBeVisible();
  // affichage en liste (colonnes) puis retour aux icônes
  await page.locator('#exp-view-btn').click();
  await expect(page.locator('.exp-head')).toContainText('Nom');
  await expect(body).toHaveClass(/list/);
  await page.locator('#exp-view-btn').click();
  await expect(body).toHaveClass(/grid/);
  // on entre dans le dossier, puis on remonte par le fil d'Ariane
  await openItem(folder, ti);
  await expect(page).toHaveURL(new RegExp(`/browse/${dir}/Archives$`));
  await expect(page.locator('.exp-empty')).toContainText('Ce dossier est vide.');
  await page.locator('.exp-crumb', { hasText: dir }).click();
  await expect(page).toHaveURL(new RegExp(`/browse/${dir}$`));
  // un dossier vide se supprime depuis son menu
  const menu = await openMenu(page, body.locator('.exp-item', { hasText: 'Archives' }), ti);
  await menu.getByRole('menuitem', { name: 'Supprimer le dossier' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Supprimer' }).click();
  await expect(body.locator('.exp-item', { hasText: 'Archives' })).toHaveCount(0);
  const folders = (await (await request.get('/api/v1/folders', { headers: H })).json()).folders;
  expect(folders).not.toContain(`${dir}/Archives`);
  // ouvrir une note
  await openItem(body.locator('.exp-item', { hasText: 'Compte rendu' }), ti);
  await expect(page).toHaveURL(/\/note\//);
});

test('explorateur : un dossier plein ne se supprime pas (API)', async ({ request }, ti) => {
  const dir = `plein-${ti.project.name}-${uid()}`;
  await putNote(request, `${dir}/a.md`, '# a');
  const r = await request.delete(`/api/v1/folders/${enc(dir)}`, { headers: H });
  expect(r.status()).toBe(409);
  expect((await r.json()).error).toBe('folder_not_empty');
  const c = await request.post('/api/v1/folders', { headers: H, data: { path: `${dir}/vide` } });
  expect(c.status()).toBe(201);
  expect((await request.delete(`/api/v1/folders/${enc(`${dir}/vide`)}`, { headers: H })).ok()).toBeTruthy();
});

test('explorateur : renommer (F2), sélection multiple et glisser dans un dossier', async ({ page, request }, ti) => {
  test.skip(mobile(ti), 'clavier et glisser-déposer : ordinateur');
  const dir = `glisse-${uid()}`;
  await putNote(request, `${dir}/Une.md`, '# Une');
  await putNote(request, `${dir}/Deux.md`, '# Deux');
  await request.post('/api/v1/folders', { headers: H, data: { path: `${dir}/Rangement` } });
  await page.goto(`/browse/${dir}`);
  const body = page.locator('#exp-body');
  await body.locator('.exp-item', { hasText: 'Une' }).click();
  await page.keyboard.press('F2');
  const input = page.locator('.exp-rename, [role="dialog"] input').first();
  await input.fill('Première');
  await page.keyboard.press('Enter');
  await expect(body.locator('.exp-item', { hasText: 'Première' })).toBeVisible();
  // Ctrl+clic : deux notes, puis on les glisse sur le dossier
  await body.locator('.exp-item', { hasText: 'Première' }).click();
  await body.locator('.exp-item', { hasText: 'Deux' }).click({ modifiers: ['Control'] });
  await expect(page.locator('#exp-status')).toContainText('2 éléments sélectionnés');
  await body.locator('.exp-item', { hasText: 'Deux' }).dragTo(body.locator('.exp-item', { hasText: 'Rangement' }));
  await expect.poll(async () => (await (await request.get('/api/v1/notes', { headers: H })).json()).notes.map((n) => n.path).filter((p) => p.startsWith(`${dir}/Rangement/`)).sort())
    .toEqual([`${dir}/Rangement/Deux.md`, `${dir}/Rangement/Première.md`]);
});

// ---------- éditeur de notes visuel ----------
test('éditeur visuel : titres et gras visibles, case à cocher, enregistrement, Markdown brut', async ({ page, request }, ti) => {
  const p = `visuel-${ti.project.name}-${uid()}/Essai.md`;
  await putNote(request, p, '# Grand titre\n\nDu **gras** et un lien [[Bienvenue]].\n\n- [ ] acheter du pain\n');
  await page.goto(`/note/${enc(p)}`);
  if (!(await page.locator('.editor-wrap.live').isVisible())) await page.locator('#mode-btn').click();
  const ed = page.locator('.live-host .cm-content');
  await expect(ed).toBeVisible();
  await expect(page.locator('.cm-lv-h1')).toContainText('Grand titre');
  // les signes ** et [[ ]] sont cachés hors de la ligne du curseur
  await expect(page.locator('.cm-lv-strong').first()).toHaveText('gras');
  await expect(page.locator('.cm-lv-wiki').first()).toContainText('Bienvenue');
  // case à cocher : un clic la coche dans le fichier
  await page.locator('.cm-lv-check').first().click();
  await expect.poll(() => readNote(request, p), { timeout: 8000 }).toContain('- [x] acheter du pain');
  // on écrit à la fin
  await ed.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\n## Suite\n');
  await expect(page.locator('.cm-lv-h2')).toBeVisible();
  await expect.poll(() => readNote(request, p), { timeout: 8000 }).toContain('## Suite');
  // passer en Markdown brut et revenir
  await page.locator('[data-editor-switch]').click();
  await expect(page.locator('textarea.editor')).toHaveValue(/## Suite/);
  await page.locator('[data-editor-switch]').click();
  await expect(page.locator('.live-host .cm-content')).toBeVisible();
  await noHorizontalScroll(page);
});

// ---------- PDF ----------
async function makePdf() {
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.Helvetica);
  for (const t of ['Rapport de test', 'Deuxième page']) {
    const pg = doc.addPage([595, 842]);
    pg.drawText(t, { x: 60, y: 760, size: 28, font: f, color: rgb(0.1, 0.1, 0.3) });
    pg.drawText('Camille Martin, stage fictif', { x: 60, y: 720, size: 14, font: f });
  }
  return Buffer.from(await doc.save());
}

test('PDF : lecture, recherche, formes, zone de texte et pages, enregistré dans le fichier', async ({ page, request }, ti) => {
  const p = `pdf-${ti.project.name}-${uid()}/Rapport.pdf`;
  const up = await request.post(`/api/v1/files?path=${encodeURIComponent(p)}`, { headers: { ...H, 'Content-Type': 'application/pdf' }, data: await makePdf() });
  expect(up.ok(), await up.text()).toBeTruthy();
  await page.goto(`/file/${enc(p)}`);
  const pages = page.locator('.pdf-page');
  await expect(pages).toHaveCount(2);
  await expect(page.locator('.pdf-total')).toHaveText('/ 2');
  await expect(pages.first().locator('.pdf-canvas')).toBeVisible();
  await noHorizontalScroll(page);
  // recherche
  await page.locator('.pdf-search').fill('deuxieme');
  await expect(page.locator('.pdf-hits')).toContainText('page 2');
  await page.locator('.pdf-search').fill('');
  // modification
  await page.locator('.pdf-edit').click();
  await expect(page.locator('.pdf-app')).toHaveClass(/editing/);
  const first = pages.first();
  await page.locator('.pdf-pages').evaluate((e) => { e.scrollTop = 0; });
  const draw = async (toolId, x1, y1, x2, y2) => {
    await page.locator(`.pdf-tool[data-tool="${toolId}"]`).click();
    const b = await first.boundingBox();
    await page.mouse.move(b.x + x1, b.y + y1); await page.mouse.down();
    await page.mouse.move(b.x + x2, b.y + y2, { steps: 6 }); await page.mouse.up();
  };
  await draw('rect', 30, 120, 160, 190);
  await draw('ellipse', 180, 120, 280, 180);
  await draw('arrow', 200, 260, 120, 200);
  await expect(first.locator('.pdf-ink g')).toHaveCount(3);
  // zone de texte
  await page.locator('.pdf-tool[data-tool="text"]').click();
  const b = await first.boundingBox();
  await page.mouse.click(b.x + 40, b.y + 300);
  await expect(page.locator('.pdf-text-edit')).toBeFocused();
  await page.keyboard.type('Vu le 16/12');
  await page.locator('.pdf-tool[data-tool="select"]').click();
  await expect(first.locator('.pdf-text')).toContainText('Vu le 16/12');
  // pages : on supprime la 2e
  await pages.nth(1).locator('.pdf-page-tools [aria-label="Supprimer la page"]').click();
  await expect(pages).toHaveCount(1);
  await expect(page.locator('#save-state')).toHaveText('Enregistré', { timeout: 15000 });
  // le fichier est un vrai PDF d'une page, avec le texte ajouté dedans
  const raw = await (await request.get(`/files/${enc(p)}`, { headers: H })).body();
  const doc = await PDFDocument.load(raw);
  expect(doc.getPageCount()).toBe(1);
  await page.locator('.pdf-edit').click(); // Terminer
  await page.reload();
  await expect(page.locator('.pdf-total')).toHaveText('/ 1');
  await page.locator('.pdf-search').fill('Vu le 16');
  await expect(page.locator('.pdf-hits')).toContainText('page 1');
});

test('PDF : annuler, couleur, tourner et page blanche', async ({ page, request }, ti) => {
  test.skip(mobile(ti), 'déjà couvert sur téléphone par le test principal');
  const p = `pdf-tourne-${uid()}/Plan.pdf`;
  await request.post(`/api/v1/files?path=${encodeURIComponent(p)}`, { headers: { ...H, 'Content-Type': 'application/pdf' }, data: await makePdf() });
  await page.goto(`/file/${enc(p)}`);
  await page.locator('.pdf-edit').click();
  const first = page.locator('.pdf-page').first();
  await expect(first.locator('.pdf-canvas')).toBeVisible();
  const w0 = (await first.boundingBox()).width;
  await page.locator('.pdf-color').click();
  await page.locator('.pdf-sw').nth(4).click();
  await page.locator('.pdf-tool[data-tool="rect"]').click();
  const b = await first.boundingBox();
  await page.mouse.move(b.x + 30, b.y + 30); await page.mouse.down(); await page.mouse.move(b.x + 130, b.y + 90, { steps: 4 }); await page.mouse.up();
  await expect(first.locator('.pdf-ink rect[stroke="#0090ff"]').first()).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(first.locator('.pdf-ink g')).toHaveCount(0);
  await first.locator('.pdf-page-tools [aria-label="Tourner la page"]').click();
  const turned = page.locator('.pdf-page').first();
  await expect.poll(async () => (await turned.boundingBox()).height).toBeLessThan(w0); // paysage
  await turned.locator('.pdf-page-tools [aria-label="Ajouter une page blanche après"]').click();
  await expect(page.locator('.pdf-page')).toHaveCount(3);
  await expect(page.locator('#save-state')).toHaveText('Enregistré', { timeout: 15000 });
  const doc = await PDFDocument.load(await (await request.get(`/files/${enc(p)}`, { headers: H })).body());
  expect(doc.getPageCount()).toBe(3);
  expect(doc.getPage(0).getRotation().angle).toBe(90);
});
