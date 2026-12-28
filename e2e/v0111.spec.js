// v0.11.1 : le code à 6 chiffres reste en cases quand on tape (plus de bulle flottante),
// et son champ est visible pour les gestionnaires de mots de passe (Bitwarden, 1Password…).
// Chat : modifier un message envoyé, menu clic droit / appui long sur une discussion, citations web [1] cliquables.
import http from 'node:http';
import { test, expect } from '@playwright/test';

test.describe('connexion', () => {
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
});

const H = { 'X-ABM': '1' };
let fake;
let fakeUrl;
test.beforeAll(async () => {
  fake = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/search') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ results: [{ title: 'Météo Annecy', url: 'https://meteo.example/annecy', content: 'Neige demain.' }] }));
    }
    if (u.pathname === '/api/chat') {
      const last = JSON.parse(body).messages.at(-1).content;
      const q = last.split('\n\n----')[0];
      const text = last.includes('Recherche web faite par l\'appli') ? 'Il neige demain [1].' : `Réponse à « ${q} ».`;
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      res.write(`${JSON.stringify({ message: { role: 'assistant', content: text }, done: false })}\n`);
      return res.end(`${JSON.stringify({ message: { content: '' }, done: true })}\n`);
    }
    res.writeHead(404); res.end('{}');
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  fakeUrl = `http://127.0.0.1:${fake.address().port}`;
});
test.afterAll(async () => { await new Promise((r) => fake.close(r)); });

test('chat : citation [1] cliquable, message modifié, discussion supprimée par clic droit', async ({ page, request }, ti) => {
  const pn = ti.project.name;
  await request.put('/api/v1/code-ai', { headers: H, data: { provider: 'ollama', url: fakeUrl, model: 'm', chatEnabled: true, chatModel: 'llama3.1:8b', webUrl: fakeUrl } });
  await page.goto('/chat/new');
  const web = page.locator('[data-chat-web]');
  await expect(web).toBeVisible();
  if ((await web.getAttribute('aria-pressed')) !== 'true') await web.click();
  await page.locator('.chat-input').fill(`Non, il neige ? ${pn}`);
  await page.locator('.chat-send').click();

  // la source est un vrai lien numéroté, pas un [[…]] recopié
  const answer = page.locator('.chat-msg.assistant').last();
  await expect(answer).toContainText('Il neige demain');
  await expect(answer.locator('.chat-text a[href="https://meteo.example/annecy"]')).toHaveText('1');
  await expect(answer.locator('.chat-text')).not.toContainText('[[');
  await expect(page).toHaveURL(/\/chat\/[\w-]+$/);
  const id = page.url().split('/').pop();

  // modifier le message envoyé : la réponse est refaite
  await web.click();
  await expect(web).toHaveAttribute('aria-pressed', 'false');
  const mine = page.locator('.chat-msg.user').first();
  await mine.hover();
  await mine.locator('[data-edit-msg="0"]').click();
  const ed = page.locator('.chat-edit');
  await expect(ed).toHaveValue(`Non, il neige ? ${pn}`);
  await expect(page.locator('.chat-edit-actions')).toContainText('La réponse sera refaite.');
  await ed.fill(`Il fait beau ? ${pn}`);
  await page.locator('[data-edit-send]').click();
  await expect(page.locator('.chat-msg.user')).toHaveCount(1);
  await expect(page.locator('.chat-msg.user')).toContainText(`Il fait beau ? ${pn}`);
  await expect(page.locator('.chat-msg.assistant').last()).toContainText(`Réponse à « Il fait beau ? ${pn} »`);
  await expect(page.locator('.chat-msg.assistant')).toHaveCount(1);
  await expect.poll(async () => {
    const r = await request.get(`/api/v1/chats/${id}`, { headers: H });
    return (await r.json()).messages.map((m) => m.content);
  }).toEqual([`Il fait beau ? ${pn}`, `Réponse à « Il fait beau ? ${pn} ».`]);

  // menu de la discussion : clic droit (ordinateur) ou appui long (téléphone)
  if (pn !== 'ordinateur') await page.locator('.chat-back').click();
  const item = page.locator(`.chat-item[data-chat="${id}"]`);
  await expect(item).toBeVisible();
  if (pn === 'ordinateur') {
    await item.click({ button: 'right' });
  } else {
    const b = await item.boundingBox();
    const at = { pointerType: 'touch', isPrimary: true, bubbles: true, clientX: b.x + 20, clientY: b.y + b.height / 2 };
    await item.dispatchEvent('pointerdown', at);
    await page.waitForTimeout(700);
    await item.dispatchEvent('pointerup', at);
  }
  const menu = page.getByRole('menu', { name: 'Options du chat' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem')).toHaveText(['Épingler', 'Renommer', 'Déplacer vers…', 'Archiver', 'Exporter (Markdown)', 'Exporter (JSON)', 'Supprimer']); // v0.20 : archiver et exporter
  await menu.getByRole('menuitem', { name: 'Supprimer' }).click();
  await page.locator('.modal [data-confirm-delete]').click();
  await expect(item).toHaveCount(0);
  const r = await request.get(`/api/v1/chats/${id}`, { headers: H });
  expect(r.status()).toBe(404);
});
