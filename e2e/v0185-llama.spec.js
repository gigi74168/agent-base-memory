// v0.18.5 : fournisseur llama.cpp. Carte d'état dans les Réglages, jauge et vitesse réelles dans le chat.
import { test, expect } from '@playwright/test';
import { fakeLlama } from '../test/fake-llama.js';

const H = { 'X-ABM': '1' };
let f; let url;
test.beforeEach(async () => { f = fakeLlama({ prompt: 3000, cached: 1000, busy: 1 }); url = await f.listen(); });
test.afterEach(async ({ request }) => {
  await request.put('/api/v1/code-ai', { headers: H, data: { provider: 'ollama', url: '', model: '', chatModel: '', enabled: false, chatEnabled: false, webOff: false, clearKey: true } });
  await f.close();
});
const on = (request, extra = {}) => request.put('/api/v1/code-ai', { headers: H, data: { provider: 'llamacpp', url, model: '/models/qwen2.5-coder-7b-Q4_K_M.gguf', chatModel: '', chatEnabled: true, webOff: true, ...extra } });
const init = (page) => page.addInitScript(() => { localStorage.setItem('abm-tour-done', 'true'); localStorage.removeItem('abm-chat-model'); });
const fits = async (page, sel) => {
  const box = await page.locator(sel).boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize().width + 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
};

test('Réglages : carte du serveur, points d\'accès coupés, clé refusée, injoignable', async ({ page }, ti) => {
  await init(page);
  await page.goto('/settings/plus');
  await page.locator('[data-provider="llamacpp"]').click();
  const card = page.locator('[data-llama-card]');
  await expect(card).toBeVisible();
  await page.locator('#cai-url').fill(`${url}/v1`);
  await page.locator('#cai-url').blur();
  await expect(card).toHaveAttribute('data-state', 'ready');
  await expect(card.locator('[data-llama-ctx]')).toHaveAttribute('data-llama-ctx', '4096');
  await expect(card.locator('[data-llama-facts]')).toContainText('Q4_K - Medium');
  await expect(card.locator('[data-llama-slots]')).toHaveText('1 occupé(s) sur 2');
  await expect(card.locator('[data-llama-speed]')).toContainText('50 tok/s');
  await expect(card.locator('[data-cap="yes"]')).toHaveCount(2);
  // le modèle chargé remplit le champ vide
  await expect(page.locator('#cai-model')).toHaveValue('/models/qwen2.5-coder-7b-Q4_K_M.gguf');
  await fits(page, '[data-llama-card]');
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: ti.outputPath('carte.png') });
  // en direct : un slot se libère, sans toucher au bouton
  f.opt.busy = 0;
  await expect(card.locator('[data-llama-slots]')).toHaveText('0 occupé(s) sur 2', { timeout: 12_000 });
  await expect(card.locator('[data-llama-speed]')).toContainText('50 tok/s');
  Object.assign(f.opt, { slots: false, metrics: false });
  await card.locator('[data-llama-refresh]').click();
  await expect(card).toContainText('--no-slots');
  await expect(card).toContainText('--metrics');
  await expect(card).toHaveAttribute('data-state', 'ready');
  f.opt.key = 'x';
  await card.locator('[data-llama-refresh]').click();
  await expect(card).toHaveAttribute('data-state', 'auth');
  await expect(card).toContainText('--api-key');
  await page.locator('#cai-url').fill('http://127.0.0.1:9');
  await page.locator('#cai-url').blur();
  await expect(card).toHaveAttribute('data-state', 'unreachable');
  await expect(card).toContainText('--host 0.0.0.0');
  await fits(page, '[data-llama-card]');
  await page.locator('[data-provider="openai"]').click();
  await expect(card).toBeHidden();
});

test('Réglages : mode routeur, modèles et états', async ({ page }, ti) => {
  f.opt.router = true;
  await init(page);
  await page.goto('/settings/plus');
  await page.locator('[data-provider="llamacpp"]').click();
  await page.locator('#cai-url').fill(url);
  await page.locator('#cai-url').blur();
  const card = page.locator('[data-llama-card]');
  await expect(card.locator('[data-llama-model]')).toHaveCount(2);
  await expect(card.locator('[data-llama-model="gemma-vision"]')).toHaveAttribute('data-status', 'unloaded');
  await card.locator('[data-llama-model="qwen-coder"]').click();
  await expect(page.locator('#cai-model')).toHaveValue('qwen-coder');
  await expect(card).toHaveAttribute('data-state', 'ready');
  await expect(card.locator('[data-llama-ctx]')).toHaveAttribute('data-llama-ctx', '4096');
  await fits(page, '[data-llama-card]');
  await card.scrollIntoViewIfNeeded();
  // charger d'avance, puis libérer la mémoire
  const act = card.locator('li', { has: page.locator('[data-llama-model="gemma-vision"]') }).locator('[data-llama-act]');
  await expect(act).toHaveText('Charger');
  await page.screenshot({ path: ti.outputPath('routeur.png') });
  await act.click();
  await expect(act).toHaveText('Décharger', { timeout: 12_000 });
  expect(f.opt.status['gemma-vision']).toBe('loaded');
  await act.click();
  await expect(act).toHaveText('Charger', { timeout: 12_000 });
  // le modèle choisi n'a pas bougé
  await expect(page.locator('#cai-model')).toHaveValue('qwen-coder');
});

test('chat : contexte serré, la réponse arrive et le dit', async ({ page, request }, ti) => {
  Object.assign(f.opt, { nCtx: 8192, perToken: 3.5, cached: 0, replies: (b) => ({ text: b.messages.some((m) => /zzz/.test(m.content || '')) ? 'Trop.' : 'Résumé prêt.' }) });
  await on(request);
  const old = Array.from({ length: 8 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `Message ${i} ${'zzz '.repeat(900)}` }));
  const chat = await (await request.post('/api/v1/chats', { headers: H, data: { messages: old } })).json();
  await init(page);
  try {
    await page.goto(`/chat/${chat.id}`);
    await page.locator('.composer textarea').fill('Résume');
    await page.locator('.composer textarea').press('Enter');
    await expect(page.locator('[data-ctx-trimmed]')).toBeVisible();
    await expect(page.locator('[data-ctx-trimmed]')).toHaveText('Contexte serré : raccourci');
    for (const c of f.calls.filter((x) => x.path === '/v1/chat/completions')) expect(JSON.stringify(c.body.messages).length / 3.5).toBeLessThan(8192);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.screenshot({ path: ti.outputPath('serre.png') });
  } finally { await request.delete(`/api/v1/chats/${chat.id}`, { headers: H }); }
});

test('chat : jauge et vitesse du serveur, lecture du prompt, contexte plein ou dépassé', async ({ page, request }, ti) => {
  await on(request);
  await init(page);
  await page.goto('/chat/new');
  const meter = page.locator('.composer-meter');
  await expect(meter).toHaveAttribute('data-limit', '4096');
  await expect(meter).toHaveAttribute('data-real', 'max');
  f.opt.delay = 700;
  const say = async (t) => { await page.locator('.composer textarea').fill(t); await page.locator('.composer textarea').press('Enter'); };
  await say('salut');
  await expect(page.locator('[data-step="prompt"]')).toHaveText(/Lit le contexte : (33|50) %/);
  await expect(page.locator('.chat-text').last()).toContainText('Bonjour Paul');
  const speed = page.locator('[data-answer-speed]');
  await expect(speed).toContainText('33,3 tok/s');
  await expect(speed).toContainText('8 tokens');
  await expect(speed).not.toContainText('≈');
  await expect(speed).toHaveAttribute('title', /mesuré par le serveur.*3\s000 tokens.*1\s000 repris du cache.*20\s000 tok\/s.*3\s008 sur 4\s096/);
  await expect(page.locator('[data-step="prompt"]')).toHaveCount(0);
  await expect(meter).toHaveAttribute('data-used', '3008');
  await expect(meter).toHaveAttribute('data-real', 'oui');
  await page.locator('[data-context-meter]').click();
  await expect(page.locator('.cm-pop')).toContainText('3k sur 4,1k tokens');
  await expect(page.locator('[data-cm-note]')).toContainText('repris du cache');
  await page.waitForTimeout(600); // fin de l'animation d'ouverture, pour la capture
  await page.screenshot({ path: ti.outputPath('chat.png') });
  await page.keyboard.press('Escape');
  // la discussion rouverte garde les vraies valeurs
  await page.reload();
  await expect(meter).toHaveAttribute('data-used', '3008');
  // réponse arrêtée parce que le contexte est plein : l'appli fait de la place et demande la suite une
  // seule fois ; toujours plein (le faux serveur ne bouge pas) : elle le dit et n'insiste pas
  f.opt.delay = 0;
  Object.assign(f.opt, { prompt: 4000, out: 95, stop: 'length' });
  const before = f.calls.filter((c) => c.path === '/v1/chat/completions').length;
  await say('encore');
  await expect(page.locator('[data-ctx-full]')).toBeVisible();
  expect(f.calls.filter((c) => c.path === '/v1/chat/completions').length).toBe(before + 2);
  f.opt.prompt = 9000;
  await say('et encore');
  await expect(page.locator('.chat-text').last()).toContainText('trop longue pour le contexte');
  await expect(page.locator('.ai-detail').last()).toHaveText('9000 / 4096 tokens');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});
