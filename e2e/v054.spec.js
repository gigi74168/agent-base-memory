// v0.5.4 : graphe plus compact (notes isolées près du reste), toucher sur mobile, dock collé en bas.
import { test, expect } from '@playwright/test';

const isMobile = (ti) => ti.project.name !== 'ordinateur';

test('graphe : les notes sans lien restent près des notes reliées', async ({ page, request }, ti) => {
  const tag = `${ti.project.name}-${Date.now()}`;
  for (let i = 1; i <= 3; i++) {
    await request.post('/api/v1/notes', { headers: { 'X-ABM': '1' }, data: { path: `isolees/Seule ${tag} ${i}.md`, content: `# Seule ${i}\n\nPas de lien ici.\n` } });
  }
  await page.goto('/graph');
  await expect(page.locator('#graph canvas').first()).toBeVisible();
  // la simulation s'arrête puis le graphe se cadre
  await expect.poll(() => page.evaluate(() => !!document.querySelector('#graph')?.__graph?.__fitted), { timeout: 20000 }).toBe(true);
  const r = await page.evaluate((tg) => {
    const nodes = document.querySelector('#graph').__graph.graphData().nodes;
    const linked = nodes.filter((n) => n.degree > 0);
    const cx = linked.reduce((a, n) => a + n.x, 0) / linked.length, cy = linked.reduce((a, n) => a + n.y, 0) / linked.length;
    const d = (n) => Math.hypot(n.x - cx, n.y - cy);
    return { radius: Math.max(...linked.map(d)), alone: nodes.filter((n) => n.title.startsWith('Seule') || n.id.includes(tg)).filter((n) => n.type === 'note' && !n.degree).map(d) };
  }, tag);
  expect(r.alone.length).toBeGreaterThanOrEqual(3);
  for (const dist of r.alone) expect(dist, `note isolée à ${Math.round(dist)} px du centre (rayon du groupe ${Math.round(r.radius)})`).toBeLessThan(r.radius * 1.6 + 60);
});

test('graphe au doigt : un toucher montre la note, « Ouvrir » l’ouvre', async ({ page }, ti) => {
  test.skip(!isMobile(ti), 'téléphone seulement');
  await page.goto('/graph');
  await expect.poll(() => page.evaluate(() => !!document.querySelector('#graph')?.__graph?.__fitted), { timeout: 20000 }).toBe(true);
  await page.waitForTimeout(900); // fin du cadrage animé
  // position à l'écran de la note « Bienvenue »
  // recentrée d'abord : avec beaucoup de notes, elle peut être sous une barre ou bouger encore
  await page.evaluate(() => {
    const g = document.querySelector('#graph').__graph;
    const n = g.graphData().nodes.find((x) => x.title === 'Bienvenue');
    g.centerAt(n.x, n.y, 0);
    g.zoom(Math.max(g.zoom(), 6), 0); // de près : une note isolée posée à côté (« Vieux projet ») ne recouvre plus « Bienvenue »
  });
  await page.waitForTimeout(300);
  const pt = await page.evaluate(() => {
    const el = document.querySelector('#graph'); const g = el.__graph;
    const n = g.graphData().nodes.find((x) => x.title === 'Bienvenue');
    const p = g.graph2ScreenCoords(n.x, n.y); const b = el.getBoundingClientRect();
    return { x: b.left + p.x, y: b.top + p.y };
  });
  await page.touchscreen.tap(pt.x, pt.y);
  const card = page.locator('.graph-pick');
  await expect(card).toBeVisible();
  await expect(card).toContainText('Bienvenue');
  await expect(card).toContainText('liens');
  await card.getByRole('button', { name: 'Ouvrir' }).tap();
  await expect(page).toHaveURL(/Bienvenue/);
});

test('graphe : le curseur « Écartement » est gardé', async ({ page }) => {
  await page.goto('/graph');
  await expect(page.locator('#graph canvas').first()).toBeVisible();
  if (await page.locator('.graph-tools').isHidden()) await page.getByRole('button', { name: 'Filtres' }).last().click(); // téléphone : celui de la barre du bas
  const range = page.getByLabel('Écartement des notes');
  await range.fill('1.5');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('abm-g-spread'))).toBe('1.5');
  await page.reload();
  await expect(page.locator('#graph canvas').first()).toBeVisible();
  if (await page.locator('.graph-tools').isHidden()) await page.getByRole('button', { name: 'Filtres' }).last().click(); // téléphone : celui de la barre du bas
  await expect(page.getByLabel('Écartement des notes')).toHaveValue('1.5');
  await page.evaluate(() => localStorage.removeItem('abm-g-spread'));
});

test('le dock du bas touche le bas de l’écran dès l’ouverture', async ({ page }, ti) => {
  test.skip(!isMobile(ti), 'téléphone seulement');
  await page.goto('/');
  const nav = page.locator('.bottom-nav');
  await expect(nav).toBeVisible();
  const { bottom, vh } = await page.evaluate(() => ({ bottom: document.querySelector('.bottom-nav').getBoundingClientRect().bottom, vh: window.innerHeight }));
  expect(Math.abs(vh - bottom), 'dock collé au bas de l’écran').toBeLessThanOrEqual(1);
  // même après un défilement de la page
  await page.evaluate(() => window.scrollTo(0, 400));
  const b2 = await page.evaluate(() => document.querySelector('.bottom-nav').getBoundingClientRect().bottom);
  expect(Math.abs((await page.evaluate(() => innerHeight)) - b2)).toBeLessThanOrEqual(1);
});
