// v0.18.5 : l'IA cherche, ouvre des pages et les lit ; l'arbre de recherche les montre, dans chaque thème.
import http from 'node:http';
import { test, expect } from '@playwright/test';

const H = { 'X-ABM': '1' };
let fake;
let fakeUrl;
let chats = [];
test.beforeAll(async () => {
  fake = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/config') { res.writeHead(200); return res.end(JSON.stringify({ version: '2026.10.1', limiter: { enabled: true } })); }
    if (u.pathname === '/search' && u.searchParams.get('q') === 'Wikipedia') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ results: [{ title: 'Wikipedia', url: 'https://www.wikipedia.org/', content: 'Encyclopédie', engines: ['bing', 'qwant'], score: 4 }], unresponsive_engines: [['duckduckgo', 'CAPTCHA'], ['google', 'accès refusé, suspendu pour 24 heures']] }));
    }
    if (u.pathname === '/search') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ results: [
        { title: 'Livret A : le taux au 1er août, tout ce qui change pour les épargnants cette année', url: 'https://service-public.example/livret-a_(epargne)', content: 'Le taux du Livret A.', publishedDate: '2026-08-01T00:00:00' },
        { title: 'Taux du Livret A', url: 'https://banque.example/404', content: 'Taux.' },
      ] }));
    }
    if (u.pathname === '/api/chat') {
      const { messages } = JSON.parse(body);
      chats.push(messages);
      const n = messages.filter((m) => m.role === 'tool').length;
      const call = (name, args) => ({ role: 'assistant', content: '', tool_calls: [{ function: { name, arguments: args } }] });
      const message = [call('web_search', { queries: ['taux Livret A'] }), call('open_page', { page: '1' }), call('open_page', { page: '2' })][n]
        || { role: 'assistant', content: 'Le Livret A rapporte 1,5 % [1], comme le code `a[1]`.' };
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      res.write(`${JSON.stringify({ message, done: false })}\n`);
      return res.end(`${JSON.stringify({ message: { content: '' }, done: true })}\n`);
    }
    res.writeHead(404); res.end('{}');
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  fakeUrl = `http://127.0.0.1:${fake.address().port}`;
});
test.afterAll(async ({ request }) => {
  await request.put('/api/v1/code-ai', { headers: H, data: { webUrl: '' } }).catch(() => {});
  await new Promise((r) => { fake.close(r); fake.closeAllConnections?.(); });
});

for (const theme of ['studio-sombre', 'studio-clair', 'galet']) {
  test(`pages lues dans l'arbre de recherche (${theme})`, async ({ page, request }, ti) => {
    chats = [];
    await request.put('/api/v1/code-ai', { headers: H, data: { provider: 'ollama', url: fakeUrl, model: 'm', chatEnabled: true, chatModel: 'qwen3', webUrl: fakeUrl, webOff: false } });
    await page.addInitScript((t) => { localStorage.setItem('abm-theme', t); localStorage.setItem('abm-theme-v10', '1'); }, theme);
    await page.goto('/chat/new');
    await page.locator('.chat-input').fill('Combien rapporte le Livret A ?');
    await page.locator('.chat-send').click();
    const answer = page.locator('.chat-msg.assistant').last();
    const web = answer.locator('.ai-web[data-ai-web]');
    await expect(answer).toContainText('Le Livret A rapporte');
    await expect(web.locator('.ai-web-label')).toHaveText('1 recherche faite · 1 page lue');
    const check = async (box) => {
      await box.locator('.ai-web-head').click();
      const rows = box.locator('[data-web-page]');
      await expect(rows).toHaveCount(2);
      await expect(rows.first()).toContainText('Livret A : le taux au 1er août');
      await expect(rows.first().locator('.ai-web-n')).toHaveText('lue');
      await expect(rows.nth(1).locator('.ai-web-n')).toHaveText('illisible');
      // la recherche d'abord, puis les pages ouvertes
      expect(await box.locator('.ai-web-queries > li').evaluateAll((l) => l.map((x) => (x.dataset.webPage ? 'page' : 'recherche')))).toEqual(['recherche', 'page', 'page']);
    };
    await check(web);
    // la citation mène à la page [1], le code n'est pas touché
    await expect(answer.locator('.chat-text a', { hasText: '1' })).toHaveAttribute('href', 'https://service-public.example/livret-a_%28epargne%29');
    await expect(answer.locator('.chat-text code')).toHaveText('a[1]');
    // rien ne déborde
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const [box, row] = [await web.boundingBox(), await web.locator('[data-web-page]').first().boundingBox()];
    expect(row.x + row.width).toBeLessThanOrEqual(box.x + box.width + 1);
    if (process.env.SCREENSHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: `/tmp/w/v0185-web-${theme}-${ti.project.name}.png` }); }
    // le modèle a reçu le texte propre de la page, avec sa date
    const read = chats.at(-1).filter((m) => m.role === 'tool').map((m) => m.content);
    expect(read[1]).toContain('Le taux est de 1,5 %');
    expect(read[1]).toContain('2026-11-03');
    expect(read[1]).not.toContain('Menu du site');
    expect(read[2]).toContain('404');
    // gardé dans la discussion
    await page.waitForTimeout(600);
    await page.reload();
    await check(page.locator('.chat-msg.assistant').last().locator('.ai-web[data-ai-web]'));
  });
}

// bouton Web : une vague de recherche, et la meilleure page est lue avant même la première réponse
test('le bouton Web lit la meilleure page d\'office', async ({ page, request }, ti) => {
  chats = [];
  await request.put('/api/v1/code-ai', { headers: H, data: { provider: 'ollama', url: fakeUrl, model: 'm', chatEnabled: true, chatModel: 'mistral-nu', webUrl: fakeUrl, webOff: false } });
  await page.goto('/chat/new');
  await page.locator('.chat-input').fill('Combien rapporte le Livret A ?');
  await page.locator('[data-chat-web]').click();
  await page.locator('.chat-send').click();
  await expect(page.locator('.chat-msg.assistant').last()).toContainText('Le Livret A rapporte');
  const answered = chats.find((m) => m.some((x) => /Recherche web faite par l'appli/.test(x.content)));
  expect(answered.map((m) => m.content).join('\n')).toContain('Le taux est de 1,5 %');
  if (process.env.SCREENSHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: `/tmp/w/v0185-auto-${ti.project.name}.png` }); }
});

test('tester son SearXNG : moteurs, pannes et conseil', async ({ page, request }, ti) => {
  await request.put('/api/v1/code-ai', { headers: H, data: { provider: 'ollama', url: fakeUrl, model: 'm', chatEnabled: true, webUrl: fakeUrl, webOff: false } });
  await page.goto('/settings/plus');
  await page.locator('[data-test="web"]').click();
  const box = page.locator('[data-searxng]');
  await expect(box).toContainText('bing, qwant (SearXNG 2026.10.1)');
  await expect(box).toContainText('duckduckgo : CAPTCHA');
  await expect(box).toContainText('pass_ip');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await box.scrollIntoViewIfNeeded();
  if (process.env.SCREENSHOTS) await page.screenshot({ path: `/tmp/w/v0185-searxng-${ti.project.name}.png` });
});
