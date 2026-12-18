// v0.17 : recherche web agentique (l'IA relance ses recherches elle-même) et vue « arbre » du
// thème Studio : une branche par recherche, ses sources qui se déplient, « Travail en cours » + chrono.
import http from 'node:http';
import { test, expect } from '@playwright/test';

const H = { 'X-ABM': '1' };
const SITES = {
  'prix Livret A': [['Livret A : le taux au 1er août', 'https://service-public.example/livret-a'], ['Taux du Livret A', 'https://banque.example/livret']],
  'inflation France': [['Inflation en novembre', 'https://insee.example/inflation'], ['Les prix en hausse', 'https://journal.example/prix']],
  'LEP plafond': [['Le LEP en 2026', 'https://eco.example/lep']],
};
let fake;
let fakeUrl;
test.beforeAll(async () => {
  fake = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/search') {
      const q = u.searchParams.get('q');
      await new Promise((r) => setTimeout(r, 450)); // on a le temps de voir la recherche tourner
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ results: (SITES[q] || []).map(([title, url]) => ({ title, url, content: `${title}.` })) }));
    }
    if (u.pathname === '/api/chat') {
      const msgs = JSON.parse(body).messages;
      const rounds = msgs.filter((m) => /^Résultats de ta recherche/.test(m.content)).length;
      // l'IA cherche 3 fois d'affilée (mode agentique), puis répond
      const next = ['@search prix Livret A', '@search inflation France', '@search LEP plafond'][rounds];
      const content = next || 'Le Livret A rapporte 1,5 % [1], l\'inflation est à 0,9 % [3] et le LEP à 2,5 % [5].';
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      res.write(`${JSON.stringify({ message: { role: 'assistant', content }, done: false })}\n`);
      return res.end(`${JSON.stringify({ message: { content: '' }, done: true })}\n`);
    }
    res.writeHead(404); res.end('{}');
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  fakeUrl = `http://127.0.0.1:${fake.address().port}`;
});
test.afterAll(async () => { await new Promise((r) => fake.close(r)); });

test('recherche agentique : 3 recherches de suite, vue en arbre du thème Studio', async ({ page, request }, ti) => {
  await request.put('/api/v1/code-ai', { headers: H, data: { provider: 'ollama', url: fakeUrl, model: 'm', chatEnabled: true, chatModel: 'llama3.1:8b', webUrl: fakeUrl } });
  await page.addInitScript(() => { localStorage.setItem('abm-theme', 'studio-sombre'); localStorage.setItem('abm-theme-v10', '1'); });
  await page.goto('/chat/new');
  await page.locator('.chat-input').fill(`Combien rapporte le Livret A ? ${ti.project.name}`);
  await page.locator('.chat-send').click();
  const answer = page.locator('.chat-msg.assistant').last();
  const web = answer.locator('.ai-web-tree');
  // pendant la recherche : « Travail en cours », les étoiles et le chrono
  await expect(web.locator('.ai-web-work')).toBeVisible();
  await expect(web.locator('.ai-web-work .ai-loader-stars')).toBeVisible();
  await expect(web.locator('.ai-web-time')).toContainText('s');
  if (process.env.SCREENSHOTS) { await expect(web.locator('.ai-web-node')).toHaveCount(2); await page.waitForTimeout(500); await page.screenshot({ path: `e2e/shots/v017-en-cours-${ti.project.name}.png` }); }
  await expect(answer).toContainText('Le Livret A rapporte');
  // fini : 3 recherches, repliées, logos dans le titre
  await expect(web).toHaveClass(/collapsed/);
  await expect(web.locator('.ai-web-label')).toHaveText('3 recherches faites');
  await expect(web.locator('.ai-web-work')).toHaveCount(0);
  await web.locator('.ai-web-head').click();
  await expect(web.locator('.ai-web-node')).toHaveCount(3);
  await expect(web.locator('.ai-web-node').first()).toContainText('prix Livret A');
  await expect(web.locator('.ai-web-node').first()).toContainText('2 résultats');
  // les sources d'une recherche se déplient
  const first = web.locator('.ai-web-node').first();
  await first.locator('.ai-web-src').click();
  await expect(first.locator('.ai-web-src')).toHaveAttribute('aria-expanded', 'true');
  await expect(first.locator('[data-web-source="https://service-public.example/livret-a"]')).toBeVisible();
  if (process.env.SCREENSHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: `e2e/shots/v017-fini-${ti.project.name}.png` }); }
  // gardé dans la discussion : même arbre après rechargement
  await page.waitForTimeout(600);
  await page.reload();
  const again = page.locator('.chat-msg.assistant').last().locator('.ai-web-tree');
  await again.locator('.ai-web-head').click();
  await expect(again.locator('.ai-web-node')).toHaveCount(3);
  await again.locator('.ai-web-node').nth(1).locator('.ai-web-src').click();
  await expect(again.locator('[data-web-source="https://insee.example/inflation"]')).toBeVisible();
});
