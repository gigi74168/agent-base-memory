// v0.11.1 : le code à 6 chiffres reste en cases quand on tape (plus de bulle flottante),
// et son champ est visible pour les gestionnaires de mots de passe (Bitwarden, 1Password…).
import { test, expect } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] } });

test('connexion : les chiffres restent dans leurs cases', async ({ page }) => {
  await page.goto('/');
  const code = page.getByLabel('Code à 6 chiffres');
  await expect(code).toBeVisible();
  // champ réel, non masqué (opacity 1), mais texte transparent
  const st = await code.evaluate((el) => { const c = getComputedStyle(el); return { opacity: c.opacity, color: c.color, auto: el.autocomplete, name: el.name }; });
  expect(st.opacity).toBe('1');
  expect(st.auto).toBe('one-time-code');
  expect(st.name).toBe('code');
  await code.click();
  await page.keyboard.type('123');
  const slots = page.locator('.otp-slot');
  await expect(slots).toHaveCount(6);
  await expect(slots.nth(0)).toHaveText('1');
  await expect(slots.nth(2)).toHaveText('3');
  const pos = await slots.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { p: getComputedStyle(e).position, w: Math.round(r.width) }; }));
  for (const s of pos) { expect(s.p).toBe('relative'); expect(s.w).toBeLessThan(60); }
  // remplissage d'un gestionnaire : valeur posée d'un coup + évènement input
  await code.evaluate((el) => { el.value = '654321'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await expect(slots.nth(5)).toHaveText('1');
  await expect(page.locator('.otp')).toHaveClass(/full/);
});
