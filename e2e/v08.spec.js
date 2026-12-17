// v0.8.0 : chatbot IA sur les notes et assistant de code dans l'éditeur (faux fournisseur Ollama qui répond en flux).
import http from 'node:http';
import { test, expect } from '@playwright/test';

const H = { 'X-ABM': '1' };
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');

let fake;
let fakeUrl;
const seen = [];
test.beforeAll(async () => {
  fake = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const json = body ? JSON.parse(body) : null;
    seen.push({ url: req.url, body: json });
    if (req.url === '/api/tags') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ models: [{ name: 'llama3.1:8b' }] })); }
    if (req.url === '/api/chat') {
      const sys = json.messages[0].content;
      const pieces = sys.includes('coding assistant')
        ? ['Je passe à 2 :\n', '```js\n', 'const total = 2;\n', 'console.log(total);\n', '```']
        : ['D\'après ', 'ta note [[Recette crêpes]], ', 'il faut **3 œufs**.'];
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      for (const p of pieces) { res.write(`${JSON.stringify({ message: { role: 'assistant', content: p }, done: false })}\n`); await new Promise((r) => setTimeout(r, 30)); }
      return res.end(`${JSON.stringify({ message: { content: '' }, done: true })}\n`);
    }
    res.writeHead(404); res.end('{}');
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  fakeUrl = `http://127.0.0.1:${fake.address().port}`;
});
test.afterAll(async () => { await new Promise((r) => fake.close(r)); });

const openAi = async (page, ti) => {
  if (ti.project.name === 'ordinateur') await page.locator('.ribbon [data-ai]').click();
  else await page.locator('.topbar [data-ai]').tap();
  await expect(page.locator('.ai-panel')).toBeVisible();
};

test('chatbot : désactivé il renvoie aux réglages, activé il répond avec la note en source', async ({ page, request }, ti) => {
  await request.put('/api/v1/code-ai', { headers: H, data: { provider: 'ollama', url: fakeUrl, model: 'qwen2.5-coder:1.5b', chatEnabled: false } });
  await request.put(`/api/v1/notes/${enc(`cuisine/Recette crêpes.md`)}`, { headers: H, data: { content: '# Recette crêpes\n\n3 œufs, 250 g de farine, un demi-litre de lait.' } });
  await page.goto('/');
  await openAi(page, ti);
  await expect(page.locator('.ai-panel')).toContainText('Le chatbot IA n\'est pas activé.');
  await page.locator('.ai-panel').getByRole('button', { name: 'Ouvrir les réglages' }).click();
  await expect(page).toHaveURL(/\/settings\/plus$/);
  await expect(page.locator('.ai-panel')).toHaveCount(0);

  // on l'active depuis les réglages
  await page.locator('#chat-on').check();
  await page.locator('#chat-model').fill('llama3.1:8b');
  await page.locator('.chat-ai-box').getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.locator('.toast').last()).toContainText('Réglage enregistré');
  await page.locator('[data-test="chat-ai"]').click();
  await expect(page.locator('.chat-ai-box .code-ai-result')).toContainText('ça marche');

  await page.goto('/');
  await openAi(page, ti);
  await page.locator('.ai-input').fill('Combien d\'œufs pour les crêpes ?');
  await page.locator('.ai-input').press('Enter');
  const answer = page.locator('.ai-msg.assistant').last();
  await expect(answer).toContainText('il faut 3 œufs');
  await expect(answer.locator('strong')).toHaveText('3 œufs');
  await expect(answer.locator('.ai-sources [data-source="cuisine/Recette crêpes.md"]')).toBeVisible();
  const sent = seen.filter((x) => x.url === '/api/chat').at(-1).body;
  expect(sent.model).toBe('llama3.1:8b');
  expect(sent.messages[0].content).toContain('250 g de farine');
  // la discussion reste quand on ferme et rouvre ; « Nouvelle discussion » repart de zéro
  await page.locator('.ai-panel').getByRole('button', { name: 'Fermer l\'assistant' }).click();
  await openAi(page, ti);
  await expect(page.locator('.ai-msg.user')).toHaveCount(1);
  await page.locator('.ai-panel [data-ai-new]').click();
  await expect(page.locator('.ai-msg')).toHaveCount(0);
  await expect(page.locator('.ai-suggest .chip')).toHaveCount(3);
  // ouvrir une note citée
  await page.locator('.ai-input').fill('Les crêpes ?');
  await page.locator('.ai-send').click();
  await page.locator('.ai-sources [data-source="cuisine/Recette crêpes.md"]').click();
  await expect(page).toHaveURL(/Recette%20cr%C3%AApes\.md$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test('assistant de code : il modifie le fichier ouvert, « Appliquer » remplace le code et Ctrl+Z annule', async ({ page, request }, ti) => {
  await request.put('/api/v1/code-ai', { headers: H, data: { provider: 'ollama', url: fakeUrl, model: 'qwen2.5-coder:1.5b', chatEnabled: true, chatModel: '' } });
  const p = `code/total-${ti.project.name}-${Date.now()}.js`;
  await request.put(`/api/v1/files/${enc(p)}`, { headers: H, data: { content: 'const total = 1;\n' } });
  await page.goto(`/file/${encodeURI(p)}`);
  await expect(page.locator('.cm-line').first()).toHaveText('const total = 1;');
  await page.locator('.ai-open-btn').click();
  await expect(page.locator('.ai-panel .ai-sub')).toHaveText(p.split('/').pop());
  await expect(page.locator('.ai-tabs [data-ai-mode="code"]')).toHaveAttribute('aria-selected', 'true');
  await page.locator('.ai-input').fill('Mets total à 2 et affiche-le');
  await page.locator('.ai-send').click();
  const apply = page.locator('.ai-panel [data-ai-apply]');
  await expect(apply).toHaveText('Appliquer au fichier');
  const sent = seen.filter((x) => x.url === '/api/chat').at(-1).body;
  expect(sent.model).toBe('qwen2.5-coder:1.5b');
  expect(sent.messages[0].content).toContain('const total = 1;');
  await apply.click();
  await expect(apply).toHaveText('Appliqué');
  if (ti.project.name !== 'ordinateur') await page.locator('.ai-panel').getByRole('button', { name: 'Fermer l\'assistant' }).click();
  await expect(page.locator('.cm-content')).toContainText('console.log(total);');
  await expect(page.locator('#save-state')).toHaveText('Enregistré', { timeout: 10_000 });
  const saved = await (await request.get(`/api/v1/files/${enc(p)}`, { headers: H })).json();
  expect(saved.content).toBe('const total = 2;\nconsole.log(total);\n');
  // une seule étape d'annulation
  if (ti.project.name === 'ordinateur') {
    await page.locator('.cm-content').click();
    await page.keyboard.press('Control+z');
    await expect(page.locator('.cm-line').first()).toHaveText('const total = 1;');
    await expect.poll(async () => (await (await request.get(`/api/v1/files/${enc(p)}`, { headers: H })).json()).content, { timeout: 10_000 }).toBe('const total = 1;\n');
    // Ctrl+J rouvre l'assistant sur ce fichier
    await page.keyboard.press('Control+j');
    await expect(page.locator('.ai-panel .ai-sub')).toHaveText(p.split('/').pop());
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});
