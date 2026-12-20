// v0.7.0 : Paramètres supplémentaires › Prédiction de code (suggestions locales + texte grisé d'une IA).
import http from 'node:http';
import { test, expect } from '@playwright/test';

const H = { 'X-ABM': '1' };
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');

// Faux serveur Ollama : il propose toujours « + b; » à la suite du curseur.
let fake;
let fakeUrl;
const seen = [];
test.beforeAll(async () => {
  fake = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    seen.push({ url: req.url, body: body ? JSON.parse(body) : null });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'qwen2.5-coder:1.5b' }] }));
    if (req.url === '/api/generate') return res.end(JSON.stringify({ response: ' + b;', done: true }));
    res.end('{}');
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  fakeUrl = `http://127.0.0.1:${fake.address().port}`;
});
test.afterAll(async () => { await new Promise((r) => fake.close(r)); });

test('réglages : la section « Paramètres supplémentaires » règle le fournisseur et le bouton Tester répond', async ({ page }, ti) => {
  const press = (l) => (ti.project.name === 'ordinateur' ? l.click() : l.tap());
  await page.goto('/settings/plus');
  await expect(page.locator('#settings-title')).toHaveText('IA et chatbot');
  for (const t of ['Prédiction de code', 'Chatbot et assistant de code', 'Fournisseur d\'IA']) await expect(page.locator('.settings h2', { hasText: t })).toBeVisible();
  // v0.9 : la gestion des comptes a sa propre rubrique, séparée des options IA
  await expect(page.locator('.settings h2', { hasText: 'Plusieurs comptes' })).toHaveCount(0);
  // le moteur se choisit ici : les deux (par défaut), IA seulement, sans IA, désactivée
  const engine = page.locator('[role="radiogroup"][aria-label="Moteur de prédiction (sur cet appareil)"]');
  await expect(engine.locator('.lang-chip')).toHaveCount(4);
  await expect(engine.locator('.lang-chip[data-value="both"]')).toHaveAttribute('aria-checked', 'true');
  await press(engine.locator('.lang-chip[data-value="local"]'));
  expect(await page.evaluate(() => localStorage.getItem('abm-code-engine'))).toBe('"local"');
  await press(engine.locator('.lang-chip[data-value="both"]'));
  // les cinq fournisseurs demandés + « autre »
  for (const [id, name] of [['ollama', 'Ollama'], ['openai', 'OpenAI'], ['elephantpool', 'ElephantPool'], ['openrouter', 'OpenRouter'], ['opencode', 'OpenCode'], ['custom', 'Autre (compatible OpenAI)']]) {
    await expect(page.locator(`.code-ai-providers .lang-chip[data-provider="${id}"]`)).toHaveText(name);
  }

  await press(page.locator('.code-ai-providers .lang-chip[data-provider="openai"]'));
  await expect(page.locator('#cai-key')).toHaveAttribute('placeholder', 'Colle ta clé ici');
  await press(page.locator('.code-ai-providers .lang-chip[data-provider="ollama"]'));
  await expect(page.locator('.code-ai-providers .lang-chip[data-provider="ollama"]')).toHaveAttribute('aria-checked', 'true');
  await page.locator('#cai-url').fill(fakeUrl);
  // depuis la 0.8, le chatbot a sa propre boîte avec les mêmes boutons
  const box = page.locator('.code-ai-box:not(.chat-ai-box)');
  await press(box.getByRole('button', { name: 'Charger les modèles' }));
  await expect(page.locator('#cai-models option')).toHaveCount(1);
  await page.locator('#cai-model').fill('qwen2.5-coder:1.5b');
  await page.locator('#cai-on').check();
  await press(box.getByRole('button', { name: 'Enregistrer', exact: true }));
  await expect(page.locator('.toast').last()).toContainText('Réglage enregistré');
  await press(box.locator('[data-test="code-ai"]'));
  await expect(box.locator('.code-ai-result')).toContainText('ça marche');
  await expect(box.locator('.code-ai-result')).toContainText('qwen2.5-coder:1.5b');
  // rien ne déborde sur mobile
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test('éditeur de code : le texte grisé de l\'IA apparaît et s\'accepte (Tab, ou toucher « Accepter »)', async ({ page, request }, ti) => {
  await request.put('/api/v1/code-ai', { headers: H, data: { provider: 'ollama', url: fakeUrl, model: 'qwen2.5-coder:1.5b', enabled: true } });
  const p = `code/calc-${ti.project.name}-${Date.now()}.js`;
  await request.put(`/api/v1/files/${enc(p)}`, { headers: H, data: { content: 'function add(a, b) {\n  return \n}\n' } });
  // sans le menu des mots du fichier, pour ne voir que l'IA
  await page.addInitScript(() => localStorage.setItem('abm-code-engine', '"ai"'));
  await page.goto(`/file/${encodeURI(p)}`);
  const line = page.locator('.cm-line').nth(1);
  await expect(line).toContainText('return');
  await line.click();
  await page.keyboard.press('End');
  await page.keyboard.type('a');
  const ghost = page.locator('.cm-ghost');
  await expect(ghost).toContainText('+ b;', { timeout: 8_000 });
  // le code autour du curseur est bien parti au fournisseur
  const gen = seen.filter((x) => x.url === '/api/generate').at(-1);
  expect(gen.body.prompt).toContain('return a');
  expect(gen.body.suffix.startsWith('\n}')).toBe(true);
  if (ti.project.name === 'ordinateur') await page.keyboard.press('Tab');
  else await ghost.tap();
  await expect(ghost).toHaveCount(0);
  await expect(line).toHaveText('  return a + b;');
  await expect(page.locator('#save-state')).toHaveText('Enregistré', { timeout: 10_000 });
  const saved = await (await request.get(`/api/v1/files/${enc(p)}`, { headers: H })).json();
  expect(saved.content).toContain('return a + b;');

  // Échap ignore la suggestion suivante
  if (ti.project.name === 'ordinateur') {
    await page.keyboard.press('Backspace');
    await page.keyboard.type(';');
    await expect(ghost).toBeVisible({ timeout: 8_000 });
    await page.keyboard.press('Escape');
    await expect(ghost).toHaveCount(0);
  }
});

test('éditeur de code : suggestions des mots du fichier, sans IA', async ({ page, request }, ti) => {
  await request.put('/api/v1/code-ai', { headers: H, data: { enabled: false } });
  const p = `code/mots-${ti.project.name}-${Date.now()}.py`;
  await request.put(`/api/v1/files/${enc(p)}`, { headers: H, data: { content: 'compteurDeVisites = 0\n\n' } });
  await page.goto(`/file/${encodeURI(p)}`);
  await page.locator('.cm-line').nth(1).click();
  await page.keyboard.type('compteurD');
  const pop = page.locator('.cm-tooltip-autocomplete');
  await expect(pop).toBeVisible({ timeout: 8_000 });
  await expect(pop).toContainText('compteurDeVisites');
  await expect(page.locator('.cm-ghost')).toHaveCount(0);
});
