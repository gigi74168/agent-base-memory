// v0.13.2 : barre sous les réponses (👍 / 👎 + commentaire, relancer, copier, tok/s), aperçu des documents
// de l'IA et « Modifier avec l'IA », Réglages en groupes avec recherche, carte « IA : vitesse et avis ».
import http from 'node:http';
import { test, expect } from '@playwright/test';

const H = { 'X-ABM': '1' };
let fake;
let fakeUrl;
test.beforeAll(async () => {
  fake = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    if (new URL(req.url, 'http://x').pathname !== '/api/chat') { res.writeHead(404); return res.end('{}'); }
    const last = JSON.parse(body).messages.at(-1).content;
    const dir = (last.match(/doc-[\w-]+/) || ['doc'])[0];
    let parts;
    if (/Document to modify/.test(last)) parts = ['Nouvelle version :\n\n', `\`\`\`csv file=${dir}/Budget.csv\nposte,montant\nskis,120\nforfait,45\n\`\`\`\n`, 'J\'ai ajouté le forfait.'];
    else parts = ['Voici :\n\n', `\`\`\`markdown file=${dir}/Cours.slides.md\n# Réseaux\n---\n# Le modèle OSI\n---\n# Fin\n\`\`\`\n\n`, `\`\`\`csv file=${dir}/Budget.csv\nposte,montant\nskis,120\n\`\`\`\n`];
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    for (const p of parts) res.write(`${JSON.stringify({ message: { role: 'assistant', content: p }, done: false })}\n`);
    res.end(`${JSON.stringify({ message: { content: '' }, done: true, eval_count: 60, prompt_eval_count: 10, eval_duration: 1.5e9 })}\n`);
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  fakeUrl = `http://127.0.0.1:${fake.address().port}`;
});
test.afterAll(async () => { await new Promise((r) => fake.close(r)); });

test('chat : barre de réponse, aperçu des diapos et du tableur, modifier avec l’IA, stats IA', async ({ page, request }, ti) => {
  const dir = `doc-${ti.project.name}-${Date.now()}`;
  await request.put('/api/v1/code-ai', { headers: H, data: { provider: 'ollama', url: fakeUrl, model: 'llama3', chatModel: 'llama3', chatEnabled: true } });
  await page.goto('/chat/new');
  await page.locator('.chat-input').fill(`Fais un cours et un budget dans ${dir}`);
  await page.locator('.chat-send').click();
  const answer = page.locator('.chat-msg.assistant').last();

  // barre sous la réponse : 👍 👎 relancer copier + vitesse lue chez le fournisseur (60 tokens en 1,5 s)
  const bar = answer.locator('[data-answer-bar]');
  await expect(bar.locator('[data-rate="up"]')).toBeVisible();
  await expect(bar.locator('[data-rate="down"]')).toBeVisible();
  await expect(bar.locator('[data-regen]')).toBeVisible();
  await expect(bar.locator('[data-copy-answer]')).toBeVisible();
  await expect(bar.locator('[data-answer-speed]')).toContainText('tok/s');
  await expect(bar.locator('[data-answer-speed]')).toContainText('tokens');

  // diapos : aperçu avec précédente / suivante
  const slides = answer.locator(`[data-ai-doc="${dir}/Cours.slides.md"]`);
  await expect(slides.locator('[data-ai-file]')).toContainText('Présentation');
  await expect(slides.locator('[data-ai-file]')).toContainText('3 diapo(s)');
  await expect(slides.locator('.ai-slides-count')).toHaveText('1 / 3');
  await slides.locator('[data-slide-next]').click();
  await expect(slides.locator('.ai-slides-count')).toHaveText('2 / 3');
  await expect(slides.locator('.ai-slides-stage')).toContainText('Le modèle OSI');
  await slides.locator('[data-doc-tab="code"]').click();
  await expect(slides.locator('.ai-doc-panel pre')).toContainText('# Fin');

  // tableur : vrai tableau dans l'aperçu
  const sheet = answer.locator(`[data-ai-doc="${dir}/Budget.csv"]`);
  await expect(sheet.locator('[data-ai-file]')).toContainText('Tableur');
  await expect(sheet.locator('table.ai-sheet td').filter({ hasText: 'skis' })).toBeVisible();
  await sheet.locator(`[data-ai-create="${dir}/Budget.csv"]`).click();
  await expect(page.locator(`[data-ai-create="${dir}/Budget.csv"]`).first()).toContainText('Créé');

  // 👍 puis 👎 avec un commentaire
  await bar.locator('[data-rate="up"]').click();
  await expect(bar.locator('[data-rate="up"]')).toHaveAttribute('aria-pressed', 'true');
  await bar.locator('[data-rate="down"]').click();
  await expect(answer.locator('[data-answer-feedback]')).toBeVisible();
  await answer.locator('[data-answer-feedback] [data-nps="4"]').click(); // v0.17.8 : une note de 0 à 10, puis le texte
  await answer.locator('[data-answer-feedback] textarea').fill('Il manque le forfait');
  await answer.locator('[data-feedback-send]').click();
  await expect(answer.locator('[data-answer-comment]')).toContainText('Il manque le forfait');
  await expect(answer.locator('[data-rate="down"]')).toHaveAttribute('aria-pressed', 'true');

  // modifier le tableur avec l'IA : le document part avec le message, la nouvelle version montre +1
  await page.locator(`[data-ai-doc="${dir}/Budget.csv"] [data-ai-modify]`).first().click();
  await expect(page.locator('[data-edit-doc]')).toContainText('Budget.csv');
  await page.locator('.chat-input').fill('Ajoute le forfait');
  await page.locator('.chat-send').click();
  await expect(page.locator('[data-msg-doc]').last()).toContainText('Budget.csv');
  const second = page.locator('.chat-msg.assistant').last();
  await expect(second).toContainText('J\'ai ajouté le forfait');
  const v2 = second.locator(`[data-ai-doc="${dir}/Budget.csv"]`);
  await expect(v2.locator('[data-ai-doc-diff]')).toContainText('+1');
  await expect(v2.locator(`[data-ai-create="${dir}/Budget.csv"]`)).toContainText('Mettre à jour');
  await v2.locator(`[data-ai-create="${dir}/Budget.csv"]`).click();
  await expect.poll(async () => (await (await request.get(`/api/v1/files/${dir}/Budget.csv`, { headers: H })).json()).content).toContain('forfait,45');

  // tout est gardé après rechargement
  await page.reload();
  await expect(page.locator('[data-answer-comment]').first()).toContainText('Il manque le forfait');
  await expect(page.locator('[data-answer-speed]').first()).toContainText('tok/s');

  // stats : la carte IA montre le fournisseur, le modèle, la vitesse et le commentaire
  await page.goto('/settings/stats');
  const card = page.locator('[data-ai-stats]');
  await expect(card).toBeVisible();
  await expect(card.locator('[data-ai-provider="ollama"]')).toBeVisible();
  await expect(card.locator('[data-ai-model="llama3"]')).toContainText('40');
  await expect(card.locator('[data-ai-comment]').first()).toContainText('Il manque le forfait');
});

test('réglages : groupes et recherche', async ({ page }) => {
  await page.goto('/settings');
  const nav = page.locator('.settings-nav');
  await expect(nav.locator('[data-settings-group]')).toHaveCount(5);
  await expect(nav.locator('.settings-link')).toHaveCount(13); // v0.17.8 : + Son
  await expect(nav.locator('[data-settings-group="ia"]')).toContainText('IA et chatbot');
  const find = nav.locator('[data-settings-find]');
  await find.fill('tok/s');
  await expect(nav.locator('.settings-link:visible')).toHaveCount(1);
  await expect(nav.locator('.settings-link:visible')).toHaveAttribute('data-section', 'stats');
  await find.fill('zzzz');
  await expect(nav.locator('.settings-nomatch')).toBeVisible();
  await find.fill('ollama');
  await find.press('Enter');
  await expect(page).toHaveURL(/\/settings\/plus/);
});
