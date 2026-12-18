// v0.16.1 : la barre du bas du graphe reste centrée et entière sur téléphone.
import { test, expect } from '@playwright/test';

const isMobile = (ti) => ti.project.name !== 'ordinateur';

test('graphe : la barre du bas tient dans l’écran, centrée', async ({ page }, ti) => {
  test.skip(!isMobile(ti), 'téléphone seulement');
  await page.goto('/graph');
  const dock = page.locator('.graph-dock');
  await expect(dock).toBeVisible();
  await page.waitForTimeout(500); // fin de l'animation d'arrivée
  const r = await page.evaluate(() => {
    const b = document.querySelector('.graph-dock').getBoundingClientRect();
    const last = [...document.querySelectorAll('.graph-dock-btn')].pop().getBoundingClientRect();
    return { left: b.left, right: b.right, vw: innerWidth, lastRight: last.right };
  });
  expect(r.left, 'bord gauche dans l’écran').toBeGreaterThanOrEqual(0);
  expect(r.right, 'bord droit dans l’écran').toBeLessThanOrEqual(r.vw);
  expect(Math.abs(r.left - (r.vw - r.right)), 'centrée').toBeLessThanOrEqual(2);
  expect(r.lastRight, 'le dernier bouton (Recentrer) est visible').toBeLessThanOrEqual(r.vw);
  await page.locator('[data-g-dock=tools]').tap();
  await expect(page.locator('.graph-tools')).toBeVisible();
});
