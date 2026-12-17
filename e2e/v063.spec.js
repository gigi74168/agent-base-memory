// v0.6.3 : le cadre de sélection du tableur reste bien visible (petit carré, cellule de départ).
import { test, expect } from '@playwright/test';

const H = { 'X-ABM': '1' };
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');

test('tableur : un cadre net avec son petit carré, y compris quand on sélectionne une ligne', async ({ page, request }, ti) => {
  const p = `cadre-${ti.project.name}-${Date.now()}.csv`;
  await request.put(`/api/v1/files/${enc(p)}`, { headers: H, data: { content: '\ufeffColonne A;Colonne B;Colonne C\n1;2;3\n' } });
  await page.addInitScript(() => { localStorage.setItem('abm-theme', 'galet'); localStorage.setItem('abm-theme-v10', '1'); });
  await page.goto(`/file/${encodeURI(p)}`);
  const press = (l) => (ti.project.name === 'ordinateur' ? l.click() : l.tap());
  const box = page.locator('.sel-box');

  // une cellule : le cadre l'entoure et porte le petit carré en bas à droite
  const b2 = page.locator('td[data-r="1"][data-c="1"]');
  await press(b2);
  await expect(page.locator('.name-box')).toHaveText('B2');
  await expect.poll(async () => {
    const [c, s] = [await b2.boundingBox(), await box.boundingBox()];
    return Math.abs(c.x - s.x) < 4 && Math.abs(c.y - s.y) < 4 && Math.abs(c.width - s.width) < 5;
  }).toBe(true);
  const handle = await box.evaluate((el) => { const cs = getComputedStyle(el, '::after'); return { content: cs.content, w: parseFloat(cs.width), bg: cs.backgroundColor }; });
  expect(handle.content).not.toBe('none');
  expect(handle.w).toBeGreaterThanOrEqual(6);
  expect(handle.bg).not.toBe('rgba(0, 0, 0, 0)');

  // une ligne entière : la plage est encadrée et la cellule de départ (A3) garde son propre cadre
  await press(page.locator('th.row-h[data-r="2"]'));
  await expect(page.locator('.name-box')).toHaveText(/^A3:/);
  await expect(box).toHaveClass(/multi/);
  const a3 = page.locator('td[data-r="2"][data-c="0"]');
  await expect(a3).toHaveClass(/cur/);
  expect(await a3.evaluate((el) => getComputedStyle(el).boxShadow)).toContain('inset');
  await expect.poll(async () => Math.abs((await a3.boundingBox()).x - (await box.boundingBox()).x) < 4).toBe(true);

  // un clic sur une cellule : plus de plage, plus de cadre « de départ » en double
  await press(b2);
  await expect(page.locator('td.cur')).toHaveCount(0);
});
