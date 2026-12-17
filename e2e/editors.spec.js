// Éditeurs intégrés (0.2) : document, tableur, présentation, code, et aperçus Word / Excel / PowerPoint.
// Rejoué sur ordinateur, iPhone et Android, comme le reste.
import { test, expect } from '@playwright/test';
import { docx, xlsx, pptx } from './office-fixtures.mjs';

const uid = () => Math.random().toString(36).slice(2, 7);
const H = { 'X-ABM': '1' };
const isMobile = (testInfo) => testInfo.project.name !== 'ordinateur';
const tapOrClick = (loc, testInfo) => (isMobile(testInfo) ? loc.tap() : loc.click());
async function putFile(request, path, content) {
  const r = await request.put(`/api/v1/files/${path.split('/').map(encodeURIComponent).join('/')}`, { headers: H, data: { content } });
  expect(r.ok()).toBeTruthy();
}
const getFile = async (request, path) => (await request.get(`/api/v1/files/${path.split('/').map(encodeURIComponent).join('/')}`)).json();
const upload = (request, path, buf) => request.post(`/api/v1/files?path=${encodeURIComponent(path)}`, { headers: { ...H, 'Content-Type': 'application/octet-stream' }, data: buf });
async function noHorizontalScroll(page) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over, 'la page ne doit pas défiler de côté').toBeLessThanOrEqual(1);
}

test('document : écrire, mettre en gras, enregistrement automatique', async ({ page, request }) => {
  const p = `docs/Lettre ${uid()}.html`;
  await putFile(request, p, '<!doctype html><html><head><meta charset="utf-8"><title>Lettre</title></head><body><h1>Lettre</h1><p>Bonjour</p></body></html>');
  await page.goto(`/file/${encodeURI(p)}`);
  const pageEl = page.locator('.doc-page');
  await expect(pageEl.getByRole('heading', { name: 'Lettre' })).toBeVisible();
  await pageEl.locator('p').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' tout le monde');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Gras' }).click();
  await page.keyboard.type('important');
  await expect(page.locator('#save-state')).toHaveText('Enregistré', { timeout: 10_000 });
  const f = await getFile(request, p);
  expect(f.content).toContain('Bonjour tout le monde');
  expect(f.content).toMatch(/<(b|strong)>important<\/(b|strong)>/);
  expect(f.content).toContain('<title>Lettre</title>');
  await noHorizontalScroll(page);
});

test('tableur : formule en français, recalcul et enregistrement en CSV', async ({ page, request }, testInfo) => {
  const p = `Budget ${uid()}.csv`;
  await putFile(request, p, 'Poste;Montant\nLoyer;500\nCourses;250,5\n');
  await page.goto(`/file/${encodeURI(p)}`);
  await expect(page.locator('td[data-r="2"][data-c="1"]')).toHaveText(/250,5/);
  const target = page.locator('td[data-r="3"][data-c="1"]');
  await tapOrClick(target, testInfo);
  if (isMobile(testInfo)) await target.tap();
  else await page.keyboard.press('Enter');
  await page.locator('.cell-input').fill('=SOMME(B2:B3)');
  await page.locator('.cell-input').press('Enter');
  await expect(target).toHaveText(/750,5/);
  await expect(page.locator('#save-state')).toHaveText('Enregistré', { timeout: 10_000 });
  const f = await getFile(request, p);
  expect(f.content).toContain(';=SOMME(B2:B3)');
  expect(f.content.startsWith('Poste;Montant')).toBeTruthy();
  await noHorizontalScroll(page);
});

test('présentation : lire, présenter en plein écran, ajouter une diapo', async ({ page, request }, testInfo) => {
  const name = `Oral ${uid()}`;
  await request.post('/api/v1/notes', { headers: H, data: { path: `${name}.slides.md`, content: `# ${name}\n\nPaul\n\n---\n\n## Plan\n\n- Réseau\n- Grafana\n` } });
  await page.goto(`/note/${encodeURIComponent(name)}.slides.md`);
  await expect(page.locator('.slide-card')).toHaveCount(2);
  await page.getByRole('button', { name: 'Présenter', exact: true }).click();
  const pres = page.locator('.present');
  await expect(pres.locator('.slide h1')).toHaveText(name);
  if (isMobile(testInfo)) await pres.click({ position: { x: 300, y: 200 } });
  else await page.keyboard.press('ArrowRight');
  await expect(pres.locator('.slide h2')).toHaveText('Plan');
  await expect(pres.locator('.present-count')).toHaveText('2 / 2');
  await page.locator('.present-close').click();
  await expect(pres).toHaveCount(0);
  // modifier
  await page.locator('#mode-btn').click();
  await expect(page.locator('.slides-editor')).toBeVisible();
  await page.locator('.thumb').nth(1).click();
  await page.getByRole('button', { name: /Nouvelle diapo/ }).first().click();
  await page.locator('.pop-item', { hasText: 'Titre et liste' }).click();
  await expect(page.locator('.thumb:not(.add)')).toHaveCount(3);
  await page.locator('.slide-src').fill('## Conclusion\n\n- Merci');
  await expect(page.locator('.slide-stage h2')).toHaveText('Conclusion');
  await expect(page.locator('#save-state')).toHaveText('Enregistré', { timeout: 10_000 });
  const r = await (await request.get(`/api/v1/notes/${encodeURIComponent(name)}.slides.md`)).json();
  expect(r.content.split(/\n---\n/).length).toBe(3);
  expect(r.content).toContain('## Conclusion');
  await noHorizontalScroll(page);
});

test('code : coloration et enregistrement', async ({ page, request }) => {
  const p = `scripts/outil-${uid()}.py`;
  await putFile(request, p, 'def bonjour():\n    return 42\n');
  await page.goto(`/file/${encodeURI(p)}`);
  const cm = page.locator('.cm-content');
  await expect(cm).toContainText('return 42');
  await expect(page.locator('.cm-lineNumbers')).toBeVisible();
  await cm.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('print(bonjour())');
  await expect(page.locator('#save-state')).toHaveText('Enregistré', { timeout: 10_000 });
  expect((await getFile(request, p)).content).toContain('print(bonjour())');
});

test('Word, Excel et PowerPoint : aperçu puis copie modifiable', async ({ page, request }) => {
  const id = uid();
  expect((await upload(request, `office/Rapport ${id}.docx`, docx([['Heading1', 'Rapport de stage'], [null, 'Un paragraphe du rapport.']]))).ok()).toBeTruthy();
  expect((await upload(request, `office/Budget ${id}.xlsx`, xlsx([['Poste', 'Montant'], ['Loyer', 500], ['Courses', 250.5]]))).ok()).toBeTruthy();
  expect((await upload(request, `office/Oral ${id}.pptx`, pptx([{ title: 'Mon oral', bullets: [] }, { title: 'Réseau', bullets: ['VLAN 17', 'Grafana'] }]))).ok()).toBeTruthy();

  await page.goto(`/file/${encodeURI(`office/Rapport ${id}.docx`)}`);
  await expect(page.locator('.doc-preview h1')).toHaveText('Rapport de stage');
  await page.getByRole('button', { name: 'Modifier une copie' }).click();
  await expect(page).toHaveURL(/Rapport%20.*\.html$/);
  await expect(page.locator('.doc-page')).toContainText('Un paragraphe du rapport.');

  await page.goto(`/file/${encodeURI(`office/Budget ${id}.xlsx`)}`);
  await expect(page.locator('.grid td', { hasText: 'Courses' })).toBeVisible();
  await expect(page.locator('.grid td', { hasText: '250,5' })).toBeVisible();
  await page.getByRole('button', { name: 'Modifier une copie' }).click();
  await expect(page).toHaveURL(/Budget%20.*\.csv$/);
  await expect(page.locator('td[data-r="2"][data-c="1"]')).toHaveText(/250,5/);

  await page.goto(`/file/${encodeURI(`office/Oral ${id}.pptx`)}`);
  await expect(page.locator('.pptx-preview figure')).toHaveCount(2);
  await expect(page.locator('.pptx-preview li', { hasText: 'VLAN 17' })).toBeVisible();
  await page.getByRole('button', { name: 'Modifier une copie' }).click();
  await expect(page).toHaveURL(/Oral%20.*\.slides\.md$/);
  await expect(page.locator('.slide-card')).toHaveCount(2);
  await noHorizontalScroll(page);
});

test('menu Nouveau : créer un tableur depuis l\'interface', async ({ page, request }, testInfo) => {
  await page.goto('/');
  const name = `Notes de frais ${uid()}`;
  if (isMobile(testInfo)) await page.locator('.bottom-nav .new').tap();
  else await page.locator('.ribbon').getByRole('button', { name: /Nouveau/ }).click();
  await page.locator('.pop-item', { hasText: 'Tableur' }).click();
  await page.locator('#f-title').fill(name);
  await page.locator('.folder-picker .fp-row.root').click();
  await page.getByRole('button', { name: 'Créer' }).click();
  await expect(page).toHaveURL(new RegExp(`${encodeURIComponent(name)}\\.csv$`));
  await expect(page.locator('td[data-r="0"][data-c="0"]')).toHaveText('Colonne A');
  const list = await (await request.get('/api/v1/files?kind=sheet')).json();
  expect(list.files.some((f) => f.path === `${name}.csv`)).toBeTruthy();
});
