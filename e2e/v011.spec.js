// v0.11 : recherche web dans le chat (via un SearXNG) et fichiers (tableur, diapos…) créés par l'IA dans la base.
import http from 'node:http';
import { test, expect } from '@playwright/test';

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
      return res.end(JSON.stringify({ results: [
        { title: 'Météo Annecy', url: 'https://meteo.example/annecy', content: 'Neige demain.' },
        { title: 'Autre', url: 'https://autre.example/page', content: 'Rien.' },
      ] }));
    }
    if (u.pathname === '/api/chat') {
      const msgs = JSON.parse(body).messages;
      const dir = (msgs.at(-1).content.match(/budget-[\w-]+/) || ['budget'])[0];
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      const parts = ['D\'après [Météo Annecy](https://meteo.example/annecy), il neige. ', 'Voici ton tableur :\n\n', `\`\`\`csv file=${dir}/Budget.csv\nposte,montant\nskis,120\n\`\`\`\n`];
      for (const p of parts) res.write(`${JSON.stringify({ message: { role: 'assistant', content: p }, done: false })}\n`);
      return res.end(`${JSON.stringify({ message: { content: '' }, done: true })}\n`);
    }
    res.writeHead(404); res.end('{}');
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  fakeUrl = `http://127.0.0.1:${fake.address().port}`;
});
test.afterAll(async () => { await new Promise((r) => fake.close(r)); });

test('chat : bouton Web, pages citées, et tableur créé dans la base par l\'IA', async ({ page, request }, ti) => {
  const dir = `budget-${ti.project.name}-${Date.now()}`;
  await request.put('/api/v1/code-ai', { headers: H, data: { provider: 'ollama', url: fakeUrl, model: 'm', chatEnabled: true, chatModel: 'llama3.1:8b', webUrl: fakeUrl } });

  // réglage visible dans Paramètres supplémentaires, avec un test
  await page.goto('/settings/plus');
  await expect(page.locator('#chat-web-url')).toHaveValue(fakeUrl);
  await page.locator('[data-test="web"]').click();
  await expect(page.locator('.web-result')).toContainText('2 résultats');

  await page.goto('/chat/new');
  const web = page.locator('[data-chat-web]');
  await expect(web).toBeVisible();
  if ((await web.getAttribute('aria-pressed')) !== 'true') await web.click();
  await expect(web).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.chat-input').fill(`Il neige ? Et fais un tableur dans ${dir}`);
  await page.locator('.chat-send').click();

  const answer = page.locator('.chat-msg.assistant').last();
  await expect(answer).toContainText('il neige');
  await expect(answer.locator('.ai-think-steps')).toContainText('Cherche sur le web');
  await expect(answer.locator('.ai-think-steps')).toContainText('Trouve 2 pages web');
  // seule la page citée est montrée
  await expect(answer.locator('.ai-web [data-web]')).toHaveCount(1);
  await expect(answer.locator('.ai-web [data-web="https://meteo.example/annecy"]')).toContainText('meteo.example');

  // le tableur proposé se crée en un clic
  const target = `${dir}/Budget.csv`;
  await expect(answer.locator(`[data-ai-file="${target}"]`)).toContainText('Tableur');
  await answer.locator(`[data-ai-create="${target}"]`).click();
  await expect(page.locator(`[data-ai-create="${target}"]`)).toBeDisabled();
  await expect(page.locator(`[data-ai-create="${target}"]`)).toContainText('Créé');
  const r = await request.get(`/api/v1/files/${dir}/Budget.csv`, { headers: H });
  expect(r.status()).toBe(200);
  expect((await r.json()).content).toBe('poste,montant\nskis,120\n');
  // gardé après rechargement
  await page.reload();
  await expect(page.locator(`[data-ai-create="${target}"]`)).toContainText('Créé');
  await page.locator(`[data-ai-open="${target}"]`).click();
  await expect(page).toHaveURL(/Budget\.csv/);
});
