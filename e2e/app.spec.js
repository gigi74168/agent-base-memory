// Parcours principaux, rejoués sur ordinateur, iPhone et Android.
import { test, expect } from '@playwright/test';

// ces tests écrivent dans l'éditeur Markdown brut (l'éditeur visuel a ses propres tests dans v05-outils.spec.js)
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { if (localStorage.getItem('abm-editor') == null) localStorage.setItem('abm-editor', '"markdown"'); });
});


const uid = () => Math.random().toString(36).slice(2, 7);
const isMobile = (testInfo) => testInfo.project.name !== 'ordinateur';

async function openFiles(page, testInfo) {
  if (isMobile(testInfo)) await page.locator('.bottom-nav [data-nav="files"]').tap();
}
async function noHorizontalScroll(page) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over, 'la page ne doit pas défiler de côté').toBeLessThanOrEqual(1);
}

test('l\'accueil affiche les compteurs et les fichiers', async ({ page }, testInfo) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Ta mémoire' })).toBeVisible();
  await expect(page.locator('.stat b').first()).not.toHaveText('0');
  await openFiles(page, testInfo);
  await expect(page.locator('.tree-item', { hasText: 'Bienvenue' })).toBeVisible();
  await noHorizontalScroll(page);
});

test('une note s\'affiche avec ses liens, son SVG et ses rétroliens', async ({ page }, testInfo) => {
  await page.goto('/note/Bienvenue.md');
  const doc = page.locator('article.md');
  await expect(doc.getByRole('heading', { name: 'Bienvenue' })).toBeVisible();
  await expect(doc.locator('svg rect')).toHaveCount(1);
  await expect(doc.locator('a.tag', { hasText: '#todo' })).toBeVisible();
  await noHorizontalScroll(page);
  // aller vers une autre note par un [[lien]]
  await doc.locator('a.wikilink', { hasText: 'Projet Grafana' }).click();
  await expect(page).toHaveURL(/Projet%20Grafana\.md$/);
  await expect(page.locator('article.md pre code')).toContainText('panneaux');
  if (isMobile(testInfo)) await page.getByRole('button', { name: 'Liens et rétroliens' }).tap();
  await expect(page.locator('.sidebar.right .link-card', { hasText: 'Bienvenue' }).first()).toBeVisible();
});

test('cocher une case enregistre la note', async ({ page, request }) => {
  const name = `Cases ${uid()}`;
  await request.post('/api/v1/notes', { headers: { 'X-ABM': '1' }, data: { path: `${name}.md`, content: `# ${name}\n\n- [ ] premier\n- [ ] second\n` } });
  await page.goto(`/note/${encodeURIComponent(name)}.md`);
  await page.locator('article.md input[data-task="1"]').check();
  await expect(page.locator('#save-state')).toHaveText('Enregistré');
  const r = await (await request.get(`/api/v1/notes/${encodeURIComponent(name)}.md`)).json();
  expect(r.content).toContain('- [x] second');
  expect(r.content).toContain('- [ ] premier');
});

test('créer une note, écrire avec la suggestion [[ et retrouver le texte', async ({ page, request }, testInfo) => {
  const name = `Test ${uid()}`;
  await page.goto('/');
  if (isMobile(testInfo)) {
    await page.locator('.bottom-nav .new').tap();
    await page.locator('.pop-item', { hasText: 'Note' }).first().tap();
  } else await page.keyboard.press('Control+n');
  await page.locator('#f-title').fill(name);
  // le vrai sélecteur de dossier : « Nouveau dossier » dans la racine, puis on le garde choisi
  const picker = page.locator('.folder-picker');
  await picker.locator('.fp-row.root').click();
  await picker.getByRole('button', { name: 'Nouveau dossier' }).click();
  await picker.locator('.fp-new-input').fill('essais');
  await picker.getByRole('button', { name: 'Ajouter' }).click();
  await expect(picker.locator('.fp-row.on')).toHaveAttribute('data-folder', 'essais');
  await expect(picker.locator('.fp-path')).toContainText('essais');
  await page.getByRole('button', { name: 'Créer', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`essais/${encodeURIComponent(name)}`));
  const ed = page.locator('textarea.editor');
  await expect(ed).toBeVisible();
  await ed.click();
  await ed.press('End');
  await page.keyboard.press('Control+End');
  await ed.pressSequentially('Voir [[Proj', { delay: 15 });
  const sug = page.locator('.suggest .palette-item', { hasText: 'Projet Grafana' });
  await expect(sug).toBeVisible();
  await sug.click();
  await ed.pressSequentially(' et la liste :\n- un', { delay: 10 });
  await ed.press('Enter');
  await ed.pressSequentially('deux', { delay: 10 });
  await expect(page.locator('#save-state')).toHaveText('Enregistré', { timeout: 10_000 });
  const r = await (await request.get(`/api/v1/notes/essais/${encodeURIComponent(name)}.md`)).json();
  expect(r.content).toContain('Voir [[Projet Grafana]] et la liste :');
  expect(r.content).toContain('- un\n- deux');
  expect(r.links).toContain('projets/Projet Grafana.md');
  // retour en lecture : le lien est rendu
  await page.getByRole('button', { name: /^Lecture/ }).click();
  await expect(page.locator('article.md a.wikilink', { hasText: 'Projet Grafana' })).toBeVisible();
});

test('ajouter une image depuis le bouton de la barre d\'outils', async ({ page, request }) => {
  const name = `Image ${uid()}`;
  await request.post('/api/v1/notes', { headers: { 'X-ABM': '1' }, data: { path: `${name}.md`, content: `# ${name}\n\n` } });
  await page.goto(`/note/${encodeURIComponent(name)}.md`);
  if (!(await page.locator('textarea.editor').isVisible())) await page.getByRole('button', { name: /^Modifier/ }).click();
  // petit PNG rouge 2x2
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVQI12P8z8DAwMDAxMDAwMDAAAANHQEDK+mmyAAAAABJRU5ErkJggg==', 'base64');
  await page.locator('.toolbar input[type=file]').setInputFiles({ name: 'carre rouge.png', mimeType: 'image/png', buffer: png });
  await expect(page.locator('textarea.editor')).toHaveValue(/!\[.*\]\(attachments\/.+\.png\)/);
  await expect(page.locator('#save-state')).toHaveText('Enregistré', { timeout: 10_000 });
  await page.getByRole('button', { name: /^Lecture/ }).click();
  const img = page.locator('article.md img');
  await expect(img).toBeVisible();
  expect(await img.evaluate((el) => el.naturalWidth)).toBe(2);
});

test('la recherche trouve le texte et surligne les mots', async ({ page }) => {
  await page.goto('/search?q=VLAN');
  const res = page.locator('.result', { hasText: 'Réseau du stage' });
  await expect(res).toBeVisible();
  await expect(res.locator('mark').first()).toHaveText(/VLAN/i);
  await res.click();
  await expect(page).toHaveURL(/R%C3%A9seau/);
});

test('la vue graphe dessine les notes et ouvre les filtres', async ({ page }, testInfo) => {
  await page.goto('/graph');
  const canvas = page.locator('#graph canvas').first();
  await expect(canvas).toBeVisible();
  await expect(page.locator('#graph-legend')).toContainText('notes');
  const box = await canvas.boundingBox();
  expect(box.width).toBeGreaterThan(200);
  if (isMobile(testInfo)) {
    // v0.14 : sur téléphone, le bouton Filtres de la barre du bas du graphe
    await page.locator('[data-g-dock=tools]').tap();
  }
  await page.locator('.graph-tools input[type=search]').fill('agents');
  await expect(page.locator('#graph-legend')).toContainText('2 notes');
  await noHorizontalScroll(page);
});

test('changer de thème et créer un jeton pour un agent', async ({ page }) => {
  await page.goto('/settings/apparence');
  await page.locator('.theme-card[data-theme-id="paul-clair"]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'paul-clair');
  // v0.14 : « Style Paul », terre cuite
  const accent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
  expect(accent.toLowerCase()).toBe('#c0522a');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'paul-clair');
  await page.goto('/settings/agents');
  await page.getByLabel('Nom du jeton').fill(`agent-${uid()}`);
  await page.getByRole('button', { name: 'Créer' }).click();
  await expect(page.locator('.secret-box code').first()).toHaveText(/^abm_/);
  await expect(page.locator('.secret-box')).toContainText('/mcp');
  await noHorizontalScroll(page);
});

test('un agent modifie la note pendant que j\'écris : bandeau de conflit', async ({ page, request }) => {
  const name = `Conflit ${uid()}`;
  const created = await (await request.post('/api/v1/notes', { headers: { 'X-ABM': '1' }, data: { path: `${name}.md`, content: `# ${name}\n\nv1\n` } })).json();
  await page.goto(`/note/${encodeURIComponent(name)}.md`);
  if (!(await page.locator('textarea.editor').isVisible())) await page.getByRole('button', { name: /^Modifier/ }).click();
  const ed = page.locator('textarea.editor');
  await ed.click();
  await page.keyboard.press('Control+End');
  // j'écris, et l'agent enregistre sa version avant mon enregistrement automatique
  await ed.pressSequentially(' ma version', { delay: 10 });
  await request.put(`/api/v1/notes/${encodeURIComponent(name)}.md`, { headers: { 'X-ABM': '1' }, data: { content: `# ${name}\n\nversion agent\n`, expected_version: created.version } });
  await expect(page.locator('.conflict')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Garder la mienne' }).click();
  await expect(page.locator('#save-state')).toHaveText('Enregistré');
  const r = await (await request.get(`/api/v1/notes/${encodeURIComponent(name)}.md`)).json();
  expect(r.content).toContain('ma version');
});

test('un agent modifie la note avant que j\'écrive : sa version arrive en direct, sans conflit', async ({ page, request }) => {
  const name = `Direct ${uid()}`;
  const created = await (await request.post('/api/v1/notes', { headers: { 'X-ABM': '1' }, data: { path: `${name}.md`, content: `# ${name}\n\nv1\n` } })).json();
  await page.goto(`/note/${encodeURIComponent(name)}.md`);
  if (!(await page.locator('textarea.editor').isVisible())) await page.getByRole('button', { name: /^Modifier/ }).click();
  const ed = page.locator('textarea.editor');
  await expect(page.locator('html[data-live="1"]')).toHaveCount(1);
  await request.put(`/api/v1/notes/${encodeURIComponent(name)}.md`, { headers: { 'X-ABM': '1' }, data: { content: `# ${name}\n\nversion agent\n`, expected_version: created.version } });
  await expect(ed).toHaveValue(/version agent/);
  await ed.click();
  await page.keyboard.press('Control+End');
  await ed.pressSequentially(' ma version', { delay: 10 });
  await expect(page.locator('#save-state')).toHaveText('Enregistré');
  await expect(page.locator('.conflict')).toHaveCount(0);
  const r = await (await request.get(`/api/v1/notes/${encodeURIComponent(name)}.md`)).json();
  expect(r.content).toContain('version agent');
  expect(r.content).toContain('ma version');
});

test('mobile : barre du bas, tiroir des fichiers et zones tactiles', async ({ page }, testInfo) => {
  test.skip(!isMobile(testInfo), 'seulement sur téléphone');
  await page.goto('/');
  const nav = page.locator('.bottom-nav');
  await expect(nav).toBeVisible();
  for (const b of await nav.locator('button').all()) {
    const box = await b.boundingBox();
    expect(box.height, 'bouton du bas assez grand pour le doigt').toBeGreaterThanOrEqual(44);
  }
  await nav.locator('[data-nav="files"]').tap();
  const drawer = page.locator('.sidebar.left');
  await expect(drawer).toBeInViewport();
  await page.locator('.tree-item', { hasText: 'projets' }).tap();
  await page.locator('.tree-item', { hasText: 'Projet Grafana' }).tap();
  await expect(page).toHaveURL(/Projet%20Grafana/);
  await expect(drawer).not.toBeInViewport();
  await noHorizontalScroll(page);
  // l'accueil est toujours à un toucher, sans recharger
  await page.evaluate(() => { window.__pasRecharge = true; });
  await nav.locator('[data-nav="home"]').tap();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('.home-hero')).toBeVisible();
  await expect(nav.locator('[data-nav="home"]')).toHaveClass(/on/);
  // les réglages : en haut à droite de l'accueil
  await page.locator('.topbar [data-nav="settings"]').tap();
  await expect(page).toHaveURL(/\/settings$/);
  expect(await page.evaluate(() => window.__pasRecharge), 'aucun rechargement de page').toBe(true);
  // un dossier du fil d'Ariane ouvre les fichiers à cet endroit
  await page.goto('/note/projets/Projet%20Grafana.md');
  await page.locator('.crumbs .crumb-dir', { hasText: 'projets' }).tap();
  await expect(drawer).toBeInViewport();
  await expect(page.locator('.sidebar.left .tree-item', { hasText: 'Projet Grafana' })).toBeVisible();
});
