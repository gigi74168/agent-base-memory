// v0.18.5 : Réglages › Son sans « Machine à écrire », et passage à Doux d'un appareil réglé dessus.
import { test, expect } from '@playwright/test';

for (const on of [true, false]) {
  test(`son : « machine » passe sur Doux (sons ${on ? 'allumés' : 'éteints'}), volume gardé`, async ({ page }, ti) => {
    await page.goto('/');
    await page.evaluate((v) => localStorage.setItem('abm-sound', JSON.stringify({ on: v, vol: 0.8, pack: 'machine' })), on);
    await page.goto('/settings/son');
    const packs = page.locator('[data-sound-pack]');
    await expect(packs).toHaveCount(2);
    await expect(packs.locator('b')).toHaveText(['Doux', 'Rétro']);
    await expect(page.locator('[data-sound-pack="doux"]')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('[data-sound-on]')).toHaveAttribute('aria-checked', String(on));
    await expect(page.locator('[data-sound-volume]')).toHaveValue('80');
    expect(JSON.parse(await page.evaluate(() => localStorage.getItem('abm-sound')))).toEqual({ on, vol: 0.8, pack: 'doux' });
    if (on) { await page.waitForTimeout(1500); await page.screenshot({ path: ti.outputPath('son.png') }); } // après l'animation d'entrée
  });
}
