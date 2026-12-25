// v0.18.6 : la liste des chats (épinglés, dossiers, dates, recherche), les chats temporaires,
// l'accueil du chat pour débuter, et le choix du moteur de recherche web (Keenable).
import http from 'node:http';
import { test, expect } from '@playwright/test';

const H = { 'X-ABM': '1' };
const uid = () => Math.random().toString(36).slice(2, 8);
let fake; let fakeUrl;
let slow = 0;
test.beforeAll(async () => {
  fake = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    if (req.url !== '/api/chat') { res.writeHead(404); return res.end('{}'); }
    const last = JSON.parse(body).messages.at(-1).content;
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    res.write(`${JSON.stringify({ message: { role: 'assistant', content: 'Réponse ' }, done: false })}\n`);
    if (slow) await new Promise((r) => setTimeout(r, slow));
    res.end(`${JSON.stringify({ message: { content: `à : ${last.slice(0, 40)}` }, done: false })}\n${JSON.stringify({ message: { content: '' }, done: true })}\n`);
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  fakeUrl = `http://127.0.0.1:${fake.address().port}`;
});
test.afterAll(async () => { fake.closeAllConnections?.(); await new Promise((r) => fake.close(r)); });
test.beforeEach(async ({ request, page }) => {
  slow = 0;
  await request.put('/api/v1/code-ai', { headers: H, data: { provider: 'ollama', url: fakeUrl, model: 'm', chatEnabled: true, chatModel: '', webEngine: 'builtin', webOff: false } });
  await page.addInitScript(() => { for (const k of ['abm-chat-web', 'abm-chat-side', 'abm-chat-closed', 'abm-chat-effort']) if (!sessionStorage.getItem('v0186')) localStorage.removeItem(k); sessionStorage.setItem('v0186', '1'); });
});
const phone = (ti) => ti.project.name !== 'ordinateur';
const mk = async (request, title, content = 'Bonjour', extra = {}) => (await request.post('/api/v1/chats', { headers: H, data: { title, messages: [{ role: 'user', content }, { role: 'assistant', content: 'Voilà.' }], ...extra } })).json();
const list = async (request) => (await (await request.get('/api/v1/chats', { headers: H })).json()).chats;
const drop = (request, ...ids) => Promise.all(ids.map((id) => request.delete(`/api/v1/chats/${id}`, { headers: H })));
const noScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

test('liste : bouton « … », épingler, ranger dans un nouveau dossier, chercher dans le texte', async ({ page, request }, ti) => {
  const u = uid();
  const a = await mk(request, `Jardin ${u}`, `Quand planter les tulipes${u} ?`);
  const b = await mk(request, `Vélo ${u}`);
  const c0 = await mk(request, `Libre ${u}`); // reste dans la liste par date
  try {
    await page.goto('/chat');
    const today = page.locator('[data-chat-group="dates"]');
    await expect(today).toContainText('Aujourd\'hui');
    await expect(today.locator(`[data-chat="${a.id}"]`)).toBeVisible();
    // épingler : il passe en haut
    await page.locator(`.chat-row:has([data-chat="${a.id}"])`).hover();
    await page.locator(`[data-chat-item-more="${a.id}"]`).click();
    await page.getByRole('menuitem', { name: 'Épingler' }).click();
    await expect(page.locator(`[data-chat-group="pinned"] [data-chat="${a.id}"]`)).toBeVisible();
    await expect(today.locator(`[data-chat="${a.id}"]`)).toHaveCount(0);
    // ranger dans un dossier créé au passage
    await page.locator(`.chat-row:has([data-chat="${b.id}"])`).hover();
    await page.locator(`[data-chat-item-more="${b.id}"]`).click();
    await page.getByRole('menuitem', { name: 'Déplacer vers…' }).click();
    await page.locator('.modal [data-move-to="__new"]').click();
    await page.locator('.modal input').fill(`Sport ${u}`);
    await page.locator('.modal input').press('Enter');
    const folder = page.locator(`[data-chat-folder="Sport ${u}"]`);
    await expect(folder.locator(`[data-chat="${b.id}"]`)).toBeVisible();
    // replié puis rouvert, et retenu après un rechargement
    await folder.locator('.chat-group-name').click();
    await expect(folder.locator(`[data-chat="${b.id}"]`)).toHaveCount(0);
    await page.reload();
    await expect(folder.locator('.chat-group-name')).toHaveAttribute('aria-expanded', 'false');
    await folder.locator('.chat-group-name').click();
    // recherche : dans le texte, avec un extrait
    await page.locator('.chat-search').fill(`TULIPES${u}`);
    const hit = page.locator('[data-chat-group="found"] .chat-item');
    await expect(hit).toHaveCount(1);
    await expect(hit).toContainText(`Quand planter les tulipes${u}`);
    await page.locator('.chat-search').fill(`rien-${u}`);
    await expect(page.locator('.chat-empty-list')).toHaveText('Aucun chat trouvé.');
    await page.locator('.chat-search').fill('');
    if (!phone(ti)) {
      // glisser le chat hors du dossier
      await page.locator(`[data-chat="${b.id}"]`).dragTo(today.locator('.chat-sec').first());
      await expect(today.locator(`[data-chat="${b.id}"]`)).toBeVisible();
      expect((await list(request)).find((c) => c.id === b.id).folder).toBe('');
    }
    expect(await noScroll(page)).toBe(true);
  } finally { await drop(request, a.id, b.id, c0.id); await request.put('/api/v1/chat-folders', { headers: H, data: { from: `Sport ${u}`, to: null } }); }
});

test('chat temporaire : jamais enregistré, « Le garder » le récupère', async ({ page, request }, ti) => {
  const u = uid();
  const other = await mk(request, `Autre ${u}`);
  const posts = [];
  page.on('request', (r) => { if (/\/api\/v1\/(chats|ai\/rating)/.test(r.url()) && r.method() !== 'GET') posts.push(r.url()); });
  await page.goto('/chat');
  await page.locator('[data-chat-temp]').click();
  await expect(page).toHaveURL(/\/chat\/temp$/);
  await expect(page.locator('[data-chat-welcome="temp"]')).toContainText('Il n\'apparaît pas dans ta liste');
  await page.locator('.chat-input').fill(`Secret ${u}`);
  await page.locator('.chat-send').click();
  await expect(page.locator('.chat-msg.assistant')).toContainText(`à : Secret ${u}`);
  await expect(page.locator('[data-chat-keep]')).toBeEnabled();
  await expect(page.locator('[data-rate]')).toHaveCount(0);
  await expect(page).toHaveURL(/\/chat\/temp$/);
  expect(posts).toEqual([]);
  expect((await list(request)).some((c) => c.title.includes(u) && c.id !== other.id)).toBe(false);
  // on ouvre un autre chat : il est effacé, avec quelques secondes pour changer d'avis
  if (phone(ti)) await page.locator('.chat-back').click();
  await page.locator(`[data-chat="${other.id}"]`).click();
  const toast = page.locator('.toast', { hasText: 'Chat temporaire effacé' });
  await toast.getByRole('button', { name: 'Le garder' }).click();
  await expect(page).toHaveURL(/\/chat\/[a-f0-9]{16}$/);
  await expect(page.locator('.chat-title')).toHaveValue(`Secret ${u}`);
  await expect(page.locator('.chat-msg.assistant')).toContainText(`à : Secret ${u}`);
  const kept = (await list(request)).find((c) => c.title === `Secret ${u}`);
  // rechargé, un chat temporaire est vide
  await page.goto('/chat/temp');
  await page.locator('.chat-input').fill('Autre secret');
  await page.locator('.chat-send').click();
  await expect(page.locator('[data-chat-keep]')).toBeEnabled();
  await page.reload();
  await expect(page.locator('[data-chat-welcome="temp"]')).toBeVisible();
  // « Garder ce chat » dans l'en-tête
  await page.locator('.chat-input').fill(`Utile ${u}`);
  await page.locator('.chat-send').click();
  await page.locator('[data-chat-keep]').click();
  await expect(page.locator('.chat-title')).toHaveValue(`Utile ${u}`);
  await expect(page.locator('.toast', { hasText: 'Chat temporaire effacé' })).toHaveCount(0);
  await drop(request, other.id, kept.id, page.url().split('/').pop());
});

test('accueil du chat : les quatre départs, l\'aide, et « Temporaire » dans l\'en-tête', async ({ page }) => {
  await page.goto('/chat/new');
  await page.locator('[data-chat-start="notes"]').click();
  await expect(page.getByRole('menu', { name: 'Exemples de questions' }).getByRole('menuitem')).toHaveCount(3);
  await page.keyboard.press('Escape');
  await page.locator('[data-chat-start="web"]').click();
  await expect(page.locator('[data-chat-web]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-chat-web]').click();
  await page.locator('[data-chat-start="make"]').click();
  await page.getByRole('menuitem', { name: 'Tableur' }).click();
  await expect(page.locator('[data-make="sheet"]')).toBeVisible();
  await page.locator('[data-make="sheet"] .chip-x').click();
  await page.locator('[data-chat-temp-toggle]').click();
  await expect(page.locator('[data-chat-temp-toggle]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-chat-temp-toggle]').click();
  await expect(page).toHaveURL(/\/chat\/new$/);
  await page.goto('/chat');
  if (await page.locator('[data-chat-help]').isVisible()) {
    await page.locator('[data-chat-help]').click();
    await expect(page.locator('.chat-help-list li')).toHaveCount(6);
    await page.getByRole('button', { name: 'Compris' }).click();
  }
  expect(await noScroll(page)).toBe(true);
});

test('changer de chat pendant une réponse ne mélange pas les deux', async ({ page, request }, ti) => {
  const u = uid();
  const other = await mk(request, `Calme ${u}`);
  slow = 1500;
  await page.goto('/chat/new');
  await page.locator('.chat-input').fill(`Longue ${u}`);
  await page.locator('.chat-send').click();
  await expect(page.locator('.chat-msg.assistant')).toContainText('Réponse');
  const id = page.url().split('/').pop();
  if (phone(ti)) await page.locator('.chat-back').click();
  await page.locator(`[data-chat="${other.id}"]`).click();
  await expect(page.locator('.chat-title')).toHaveValue(`Calme ${u}`);
  await expect.poll(async () => (await (await request.get(`/api/v1/chats/${id}`, { headers: H })).json()).messages.length).toBe(2);
  const o = await (await request.get(`/api/v1/chats/${other.id}`, { headers: H })).json();
  expect(o.messages.map((m) => m.content)).toEqual(['Bonjour', 'Voilà.']);
  await expect(page.locator('.chat-msg')).toHaveCount(2);
  await expect(page.locator('.chat-send')).toBeVisible();
  await drop(request, id, other.id);
});

test('ordinateur : cacher la liste, montrer les fichiers, Ctrl+Maj+O', async ({ page, request }, ti) => {
  test.skip(phone(ti), 'ordinateur seulement');
  const c = await mk(request, `Large ${uid()}`);
  await page.goto(`/chat/${c.id}`);
  await expect(page.locator('.sidebar.left')).toBeHidden();
  await page.keyboard.press('Control+b');
  await expect(page.locator('.sidebar.left')).toBeVisible();
  await page.keyboard.press('Control+b');
  await expect(page.locator('.sidebar.left')).toBeHidden();
  await page.locator('[data-chat-side="hide"]').click();
  await expect(page.locator('.chat-side')).toBeHidden();
  await page.reload();
  await expect(page.locator('.chat-main')).toBeVisible();
  await expect(page.locator('.chat-side')).toBeHidden();
  await page.locator('[data-chat-side="show"]').click();
  await expect(page.locator('.chat-side')).toBeVisible();
  await page.keyboard.press('Control+Shift+O');
  await expect(page).toHaveURL(/\/chat\/new$/);
  await page.goto('/');
  await expect(page.locator('.sidebar.left')).toBeVisible();
  await drop(request, c.id);
});

test('Réglages : choisir Keenable, sa clé reste sur le serveur', async ({ page, request }) => {
  await page.goto('/settings/plus');
  const box = page.locator('.chat-ai-box');
  await expect(box.locator('[data-engine-box="builtin"]')).toBeVisible();
  await box.locator('[data-web-engine]').selectOption('keenable');
  await expect(box.locator('[data-engine-box="builtin"]')).toBeHidden();
  await box.locator('[data-keenable-key]').fill('kee-e2e');
  await box.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.locator('.toast').last()).toContainText('Réglage enregistré');
  await page.reload();
  await expect(box.locator('[data-web-engine]')).toHaveValue('keenable');
  await expect(box.locator('[data-keenable-key]')).toHaveValue('');
  const st = await (await request.get('/api/v1/code-ai', { headers: H })).text();
  expect(st).toContain('"hasKeenableKey":true'); expect(st).not.toContain('kee-e2e');
  await box.locator('[data-clear-keenable]').click();
  await expect(box.locator('[data-clear-keenable]')).toBeHidden();
  // SearXNG sans adresse : on le dit au lieu d'enregistrer du vide
  await box.locator('[data-web-engine]').selectOption('searxng');
  await box.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.locator('.toast.err').last()).toContainText('l\'adresse de ton SearXNG');
  expect(await noScroll(page)).toBe(true);
  await request.put('/api/v1/code-ai', { headers: H, data: { webEngine: 'builtin' } });
});
