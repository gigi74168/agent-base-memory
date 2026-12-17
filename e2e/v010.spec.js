// v0.10.0 : thème « Studio » (clair, sombre, ou auto selon l'appareil) appliqué à tout le monde,
// et bloc « L'IA réfléchit » dans le chat (points animés, étapes, temps), gardé dans la discussion.
import http from 'node:http';
import { test, expect } from '@playwright/test';

const H = { 'X-ABM': '1' };
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
const bg = (page) => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim());

let fake;
let fakeUrl;
test.beforeAll(async () => {
  fake = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    if (req.url === '/api/tags') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ models: [{ name: 'llama3.1:8b' }] })); }
    if (req.url === '/api/chat') {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      await new Promise((r) => setTimeout(r, 900)); // laisse le temps de voir « Réfléchit »
      for (const p of ['Tu as noté ', '**4 pommes**.']) { res.write(`${JSON.stringify({ message: { role: 'assistant', content: p }, done: false })}\n`); await new Promise((r) => setTimeout(r, 30)); }
      return res.end(`${JSON.stringify({ message: { content: '' }, done: true })}\n`);
    }
    res.writeHead(404); res.end('{}');
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  fakeUrl = `http://127.0.0.1:${fake.address().port}`;
});
test.afterAll(async () => { await new Promise((r) => fake.close(r)); });

test('thème Studio : choisi pour tout le monde, suit le clair/sombre de l\'appareil, puis on peut en changer', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/settings/apparence');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'studio');
  expect(await bg(page)).toBe('#f4f4f5');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(() => bg(page)).toBe('#121212');
  // les trois variantes sont proposées
  for (const id of ['studio', 'studio-clair', 'studio-sombre']) await expect(page.locator(`.theme-card[data-theme-id="${id}"]`)).toBeVisible();
  await page.locator('.theme-card[data-theme-id="studio-clair"]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'studio-clair');
  expect(await bg(page)).toBe('#f4f4f5'); // forcé clair, même si l'appareil est en sombre
  // un choix fait après la mise à jour est gardé (on ne repasse pas à Studio)
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'studio-clair');
});

test('ancien thème : la mise à jour passe une fois tout le monde sur Studio', async ({ page }) => {
  await page.addInitScript(() => { if (!sessionStorage.getItem('done')) { localStorage.setItem('abm-theme', 'obsidian'); localStorage.removeItem('abm-theme-v10'); sessionStorage.setItem('done', '1'); } });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'studio');
  await page.evaluate(() => localStorage.setItem('abm-theme', 'galet'));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'galet');
});

test('chat : « Réfléchit » avec les étapes, puis « Réfléchi pendant … s », gardé après rechargement', async ({ page, request }, ti) => {
  const pn = ti.project.name;
  await request.put('/api/v1/code-ai', { headers: H, data: { provider: 'ollama', url: fakeUrl, model: 'qwen2.5-coder:1.5b', chatEnabled: true, chatModel: 'llama3.1:8b' } });
  await request.put(`/api/v1/notes/${enc(`courses-${pn}/Pommes.md`)}`, { headers: H, data: { content: '# Pommes\n\nAcheter 4 pommes vertes pour la tarte.' } });

  await page.goto('/chat/new');
  await page.locator('.chat-input').fill('Combien de pommes pour la tarte ?');
  await page.locator('.chat-send').click();

  const think = page.locator('.chat-msg.assistant .ai-think');
  await expect(think).toHaveClass(/running/);
  // v0.12 : le loader dépend du thème (étoiles en Studio, points ailleurs)
  await expect(think.locator('.ai-loader')).toBeVisible();
  await expect(think.locator('.ai-think-label')).toHaveText('Réfléchit');
  await expect(think.locator('.ai-think-steps li').first()).toContainText('Cherche dans ta base');
  await expect(think.locator('.ai-think-steps')).toContainText(/Trouve \d+ notes? utiles?|Rien de proche/);

  // fini : replié, avec le temps passé
  await expect(page.locator('.chat-msg.assistant').last()).toContainText('Tu as noté 4 pommes');
  await expect(think).toHaveClass(/finished/);
  await expect(think.locator('.ai-think-label')).toHaveText(/^Réfléchi pendant \d+,\d s$/);
  await expect(think.locator('.ai-think-steps')).toBeHidden();
  await think.locator('.ai-think-head').click();
  await expect(think.locator('.ai-think-steps')).toBeVisible();
  await expect(think.locator('.ai-think-steps li').last()).toContainText('Écrit la réponse');
  await expect(think.locator('.ai-think-steps li.ok')).toHaveCount(await think.locator('.ai-think-steps li').count());

  // gardé avec la discussion
  await expect(page).toHaveURL(/\/chat\/[a-f0-9]{16}$/);
  const id = page.url().split('/').pop();
  await expect.poll(async () => (await (await request.get(`/api/v1/chats/${id}`, { headers: H })).json()).messages.at(-1).thought?.steps?.length || 0).toBeGreaterThan(1);
  await page.reload();
  const kept = page.locator('.chat-msg.assistant .ai-think.finished');
  await expect(kept).toBeVisible();
  await expect(kept.locator('.ai-think-label')).toHaveText(/^Réfléchi pendant \d+,\d s$/);
  await kept.locator('.ai-think-head').click();
  await expect(kept.locator('.ai-think-steps li').first()).toContainText('Cherche dans ta base');
});

test('code à 6 chiffres : six cases qui se remplissent en tapant', async ({ page }) => {
  await page.goto('/settings/securite');
  const otp = page.locator('.otp');
  await expect(otp.locator('.otp-slot')).toHaveCount(6);
  await expect(otp.locator('.otp-sep')).toHaveCount(1);
  const field = page.getByLabel('Code à 6 chiffres');
  await field.click();
  await page.keyboard.type('12a3');
  await expect(field).toHaveValue('123');
  await expect(otp.locator('.otp-slot.filled')).toHaveCount(3);
  await expect(otp.locator('.otp-slot').nth(2)).toHaveText('3');
  await field.fill('987654');
  await expect(otp).toHaveClass(/full/);
  await expect(otp.locator('.otp-slot').nth(5)).toHaveText('4');
});

test('import : zone où déposer les fichiers, une carte par fichier avec son état', async ({ page, request }, ti) => {
  await page.goto('/browse');
  await page.locator('.exp-new').click();
  await page.getByRole('menuitem', { name: 'Importer des fichiers ici' }).click();
  const dlg = page.getByRole('dialog', { name: 'Importer des fichiers' });
  await expect(dlg.locator('.dz')).toBeVisible();
  await expect(dlg.locator('.dz-title')).toHaveText('Dépose tes fichiers ici');
  const name = `budget-${ti.project.name}-${Date.now()}.csv`;
  await dlg.locator('.dz input[type=file]').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from('mois;total\njanvier;70\n') });
  const card = dlg.locator('.dz-file', { hasText: name });
  await expect(card).toHaveAttribute('data-state', 'ok');
  await expect(card.locator('.dz-badge')).toHaveText('X');
  expect((await request.get(`/api/v1/files/${encodeURIComponent(name)}`, { headers: H })).status()).toBe(200);
  await dlg.getByRole('button', { name: 'Fermer' }).click();
  await expect(dlg).toHaveCount(0);
});

test('éditeur IA : barre sur la sélection, l\'IA réécrit le passage, on remplace', async ({ page, request }, ti) => {
  const pn = ti.project.name;
  await request.put('/api/v1/code-ai', { headers: H, data: { provider: 'ollama', url: fakeUrl, model: 'qwen2.5-coder:1.5b', chatEnabled: true, chatModel: 'llama3.1:8b' } });
  const p = `edition-${pn}-${Date.now()}/Liste.md`;
  await request.put(`/api/v1/notes/${enc(p)}`, { headers: H, data: { content: '# Liste\n\nil faut acheter des pomes\n' } });
  await page.goto(`/note/${enc(p)}`);
  if (!(await page.locator('.editor-wrap.live').isVisible())) await page.locator('#mode-btn').click();
  const ed = page.locator('.live-host .cm-content');
  await expect(ed).toBeVisible();
  await ed.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+Home');
  const bar = page.locator('.sel-bar');
  await expect(bar).toBeVisible();
  await expect(bar.locator('[data-format="bold"]')).toBeVisible();
  await bar.getByRole('button', { name: /Demander à l'IA/ }).click();
  const panel = page.locator('.ai-ed');
  await expect(panel).toBeVisible();
  await expect(page.locator('.cm-ai-sel')).toHaveText('il faut acheter des pomes');
  await panel.locator('[data-ask="fix"]').click();
  // l'IA écrit (points animés), puis propose sa version
  await expect(panel).toHaveClass(/busy/);
  await expect(panel.locator('.ai-ed-text')).toHaveText('Tu as noté **4 pommes**.', { timeout: 10_000 });
  await panel.getByRole('button', { name: 'Remplacer' }).click();
  await expect(panel).toBeHidden();
  await expect(ed).toContainText('Tu as noté');
  await expect.poll(async () => (await (await request.get(`/api/v1/notes/${enc(p)}`, { headers: H })).json()).content, { timeout: 8000 }).toBe('# Liste\n\nTu as noté **4 pommes**.\n');
});
