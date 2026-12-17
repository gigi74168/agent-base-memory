// v0.7.1 : « Code ou texte » crée bien un fichier vide (avant : « Fichier vide » et rien n'apparaissait).
import { test, expect } from '@playwright/test';

test('menu Nouveau : créer un fichier de code vide, il s\'ouvre et se range dans l\'arbre', async ({ page, request }, ti) => {
  const mobile = ti.project.name !== 'ordinateur';
  const name = `essai-${Date.now().toString(36)}-${ti.project.name}.py`;
  await page.goto('/');
  if (mobile) await page.locator('.bottom-nav .new').tap();
  else await page.locator('.ribbon').getByRole('button', { name: /Nouveau/ }).click();
  await page.locator('.pop-item', { hasText: 'Code ou texte' }).click();
  await page.locator('#f-title').fill(name);
  await page.locator('.folder-picker .fp-row.root').click();
  await page.getByRole('button', { name: 'Créer' }).click();
  await expect(page).toHaveURL(new RegExp(`${name.replace('.', '\\.')}$`));
  await expect(page.locator('.cm-content')).toBeVisible();
  await expect(page.locator('.toast.err')).toHaveCount(0);
  // on tape dedans et c'est enregistré
  await page.locator('.cm-content').click();
  await page.keyboard.type('print("salut")');
  await expect.poll(async () => (await (await request.get(`/api/v1/files/${encodeURIComponent(name)}`)).json()).content, { timeout: 10000 }).toContain('print("salut")');
  const list = await (await request.get('/api/v1/files?kind=code')).json();
  expect(list.files.some((f) => f.path === name)).toBeTruthy();
});
