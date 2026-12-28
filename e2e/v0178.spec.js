// v0.17.8 : chaque nouveauté dans un vrai navigateur (ordinateur et téléphone).
// Résumé IA en carte en haut de la note et dans le panneau, nouvelle zone de message (menus, modèles),
// images dans le chat, assistant de code (lignes ciblées, mode Auto, historique, fichier ajouté),
// 👍/👎 puis note de 0 à 10, Réglages › IA et chatbot en parties, Réglages › Son, onglets d'Apparence.
import http from 'node:http';
import { test, expect } from '@playwright/test';

const H = { 'X-ABM': '1' };
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
const uid = () => Math.random().toString(36).slice(2, 7);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGP8z8Dwn4GBgYGJAQoYAQAlDgIBSKpNGQAAAABJRU5ErkJggg==', 'base64');
let fake;
let fakeUrl;
let calls = [];

test.beforeAll(async () => {
  // faux Ollama : liste de modèles, résumés, assistant de code (modifications de lignes), chat
  fake = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/api/tags') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ models: [{ name: 'qwen2.5-coder:7b' }, { name: 'llama3.2:latest' }, { name: 'm' }] })); }
    if (u.pathname !== '/api/chat') { res.writeHead(404); return res.end('{}'); }
    const j = JSON.parse(body);
    calls.push(j);
    const sys = j.messages[0]?.content || '';
    const lastMsg = [...j.messages].reverse().find((m) => m.role === 'user') || {};
    const last = lastMsg.content || '';
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    const say = (t) => res.end(`${JSON.stringify({ message: { role: 'assistant', content: t }, done: false })}\n${JSON.stringify({ message: { content: '' }, done: true, done_reason: 'stop', eval_count: 8 })}\n`);
    if (/^Note: \[\[/.test(last)) return say('Une note sur **Grafana** et la supervision.\n\nLINKS:\n');
    if (/coding agent/.test(sys)) {
      const path = sys.match(/Open file: (\S+)/)?.[1] || 'x.js';
      if (/LIGNE/.test(last)) return say(`Je change seulement la ligne 2.\n\n\`\`\`js file=${path} lines=2-2\nconst b = 20;\n\`\`\`\n\nEt j'ajoute un log à la fin.\n\n\`\`\`js file=${path} after=3\nconsole.log('fin');\n\`\`\``);
      return say('Ce fichier additionne a et b.');
    }
    if (lastMsg.images?.length) return say(`Je vois ${lastMsg.images.length} image(s).`);
    return say(`Réponse au modèle **${j.model}**.`);
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  fakeUrl = `http://127.0.0.1:${fake.address().port}`;
});
test.afterAll(async ({ request }) => {
  await request.put('/api/v1/code-ai', { headers: H, data: { webOff: false } });
  await new Promise((r) => fake.close(r));
});
const aiOn = (request) => request.put('/api/v1/code-ai', { headers: H, data: { provider: 'ollama', url: fakeUrl, model: 'm', chatEnabled: true, chatModel: '', webOff: true } });
const init = (page, extra = {}) => page.addInitScript((x) => {
  if (sessionStorage.getItem('v0178-init')) return;
  sessionStorage.setItem('v0178-init', '1');
  localStorage.setItem('abm-tour-done', 'true');
  localStorage.removeItem('abm-chat-model'); localStorage.removeItem('abm-code-model'); localStorage.removeItem('abm-code-convs');
  for (const [k, v] of Object.entries(x)) localStorage.setItem(k, v);
}, extra);

// ---------- résumé IA : carte en haut de la note, et dans « Liens et rétroliens » ----------
test('résumé IA : le bouton du panneau écrit le résumé en carte en haut de la note', async ({ page, request }, ti) => {
  await aiOn(request);
  await init(page, { 'abm-mode': 'read' });
  const name = `Supervision ${uid()}`;
  const path = `tests-0178/${name}.md`;
  await request.put(`/api/v1/notes/${enc(path)}`, { headers: H, data: { content: `# ${name}\n\nSupervision avec Grafana pendant le stage, alertes et tableaux de bord.\n` } });
  await page.goto(`/note/${enc(path)}`);
  await expect(page.locator('article.md h1')).toHaveText(name);
  if (ti.project.name !== 'ordinateur') await page.getByRole('button', { name: 'Liens et rétroliens' }).tap();
  const box = page.locator('.sidebar.right [data-slot="note-ai"]');
  await box.locator('[data-note-ai="run"]').click();
  await expect(box.locator('[data-note-ai="saved"]')).toBeVisible({ timeout: 15_000 });
  // écrit dans la note…
  await expect.poll(async () => (await (await request.get(`/api/v1/notes/${enc(path)}`, { headers: H })).json()).content).toMatch(/<!-- abm-resume v=[0-9a-f]+ -->\n> \*\*Résumé IA\*\* : Une note sur \*\*Grafana\*\*/);
  // …et affiché en carte juste sous le titre, sans les repères
  if (ti.project.name !== 'ordinateur') await page.keyboard.press('Escape');
  await expect(page.locator('#note-view article.md [data-auto-sum]')).toContainText('Grafana', { timeout: 10_000 });
  await expect(page.locator('#note-view article.md > :nth-child(2)')).toHaveAttribute('data-auto-sum', '');
  await expect(page.locator('#note-view article.md')).not.toContainText('abm-resume');
  // en rouvrant la note, le panneau montre le résumé déjà écrit
  await page.reload();
  if (ti.project.name !== 'ordinateur') await page.getByRole('button', { name: 'Liens et rétroliens' }).tap();
  await expect(page.locator('.sidebar.right [data-note-ai-auto]')).toContainText('Grafana');
  await request.delete(`/api/v1/notes/${enc(path)}`, { headers: H });
});

// ---------- nouvelle zone de message : onglet, +, mode, modèle, image ----------
test('chat : nouvelle zone de message, modèles du fournisseur, image jointe', async ({ page, request }, ti) => {
  await aiOn(request);
  await init(page);
  await page.goto('/chat/new');
  const panel = page.locator('.cp.chat-composer');
  await expect(panel).toBeVisible();
  await expect(panel.locator('.pn-tab [data-chat-notes]')).toBeVisible();
  await expect(panel.locator('.pn-card [data-composer-plus]')).toBeVisible();
  // modèle : la vraie liste du fournisseur, le choix part avec la demande
  const modelBtn = panel.locator('[data-composer-model]');
  await expect(modelBtn).toContainText('m');
  await modelBtn.click();
  await expect(panel.locator('.cp-models [data-model]')).toHaveCount(3);
  await expect(panel.locator('.cp-models [data-model="m"]')).toHaveAttribute('aria-checked', 'true');
  await panel.locator('.cp-models [data-model="qwen2.5-coder:7b"]').click();
  await expect(panel.locator('.cp-models')).toHaveClass(/hide/);
  await expect(modelBtn).toContainText('qwen2.5-coder 7b');
  await page.locator('.chat-input').fill(`Bonjour ${ti.project.name}`);
  await page.locator('.chat-send').click();
  await expect(page.locator('.chat-msg.assistant').last()).toContainText('Réponse au modèle qwen2.5-coder:7b', { timeout: 15_000 });
  // image : bouton +, pastille avec aperçu, l'IA la reçoit, elle reste dans le message
  await panel.locator('[data-composer-plus]').click();
  await expect(panel.getByRole('menuitem', { name: /Joindre une image/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await panel.locator('[data-attach-image-input]').setInputFiles({ name: 'chat.png', mimeType: 'image/png', buffer: PNG });
  await expect(panel.locator('.composer-chip.image img')).toBeVisible();
  calls = [];
  await page.locator('.chat-send').click(); // sans texte : l'image suffit
  await expect(page.locator('.chat-msg.assistant').last()).toContainText('Je vois 1 image(s).', { timeout: 15_000 });
  expect(calls.at(-1).messages.at(-1).images).toHaveLength(1);
  await expect(page.locator('.chat-msg.user').last().locator('[data-msg-images] img')).toBeVisible();
  await expect(panel.locator('.composer-chip.image')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.chat-msg.user').last().locator('[data-msg-images] img')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

// ---------- 👍 / 👎 : note de 0 à 10, le texte arrive après la note ----------
test('chat : 👎 puis une note de 0 à 10, raisons et commentaire', async ({ page, request }, ti) => {
  await aiOn(request);
  await init(page);
  await page.goto('/chat/new');
  await page.locator('.chat-input').fill(`Une question ${ti.project.name}`);
  await page.locator('.chat-send').click();
  const answer = page.locator('.chat-msg.assistant').last();
  await expect(answer.locator('[data-answer-bar]')).toBeVisible({ timeout: 15_000 });
  await answer.locator('[data-rate="down"]').click();
  const box = answer.locator('[data-answer-feedback="down"]');
  await expect(box.locator('[data-feedback-reason]')).toHaveCount(6);
  await expect(box.locator('[data-nps-card]')).toBeVisible();
  await expect(box.locator('textarea')).toHaveCount(0);
  await box.locator('[data-feedback-reason="faux"]').click();
  await box.locator('[data-nps="2"]').click();
  await expect(box).toContainText('Pas convaincu');
  await box.locator('textarea').fill(`trop vague ${ti.project.name}`);
  await box.locator('[data-feedback-send]').click();
  await expect(box.locator('[data-nps-done]')).toBeVisible();
  await expect(answer.locator('[data-answer-comment]')).toContainText(`[C'est faux] trop vague ${ti.project.name}`);
  await expect(box).toHaveCount(0, { timeout: 5000 });
  const stats = JSON.stringify(await (await request.get('/api/v1/stats/ai?days=7', { headers: H })).json());
  expect(stats).toContain(`trop vague ${ti.project.name}`);
});

// ---------- assistant de code : lignes ciblées, mode Auto, historique, fichier ajouté ----------
test('assistant de code : il ne change que les lignes visées, mode Auto, historique des discussions', async ({ page, request }, ti) => {
  test.skip(ti.project.name !== 'ordinateur', 'panneau latéral : même code sur téléphone, testé sur ordinateur');
  await aiOn(request);
  await init(page);
  const dir = `code-0178-${uid()}`;
  const p = `${dir}/calc.js`;
  await request.put(`/api/v1/files/${enc(p)}`, { headers: H, data: { content: 'const a = 1;\nconst b = 2;\nconsole.log(a + b);\n' } });
  await request.put(`/api/v1/files/${enc(`${dir}/util.js`)}`, { headers: H, data: { content: 'export const z = 3;\n' } });
  await page.goto(`/file/${enc(p)}`);
  await expect(page.locator('.cm-line').nth(1)).toHaveText('const b = 2;');
  await page.locator('.ai-open-btn').click();
  const ai = page.locator('.ai-panel');
  // la nouvelle zone de message est là aussi, avec le fichier dans l'onglet
  await expect(ai.locator('.cp.ai-composer [data-ai-ctx-file]')).toContainText('calc.js');
  // ajouter un fichier du dossier au contexte
  await ai.locator('[data-ai-ctx-add]').click();
  await ai.locator(`[data-ai-ctx-pick="${dir}/util.js"]`).click();
  await expect(ai.locator(`[data-ai-ctx-pin="${dir}/util.js"]`)).toBeVisible();
  calls = [];
  await ai.locator('.ai-input').fill('Change LIGNE 2');
  await ai.locator('.ai-send').click();
  const apply = ai.locator('[data-ai-apply]').first();
  await expect(apply).toContainText('Appliquer (ligne 2)', { timeout: 15_000 });
  await expect(ai.locator('[data-ai-range]').first()).toHaveText('ligne 2');
  // l'IA a vu les numéros de ligne et le fichier ajouté
  const sys = calls.at(-1).messages[0].content;
  expect(sys).toContain('  2 | const b = 2;');
  expect(sys).toContain(`### ${dir}/util.js`);
  // appliquer la 1re, puis la 2e : les numéros suivent
  await apply.click();
  await expect(page.locator('.cm-line').nth(1)).toHaveText('const b = 20;');
  await ai.locator('[data-ai-apply]').nth(1).click();
  await expect(page.locator('.cm-line').nth(3)).toHaveText("console.log('fin');");
  await expect.poll(async () => (await (await request.get(`/api/v1/files/${enc(p)}`, { headers: H })).json()).content, { timeout: 10_000 })
    .toBe("const a = 1;\nconst b = 20;\nconsole.log(a + b);\nconsole.log('fin');\n");
  // mode Auto : les modifications s'appliquent toutes seules
  await request.put(`/api/v1/files/${enc(p)}`, { headers: H, data: { content: 'const a = 1;\nconst b = 2;\nconsole.log(a + b);\n' } });
  await page.reload();
  await expect(page.locator('.cm-line').nth(1)).toHaveText('const b = 2;');
  await page.locator('.ai-open-btn').click();
  // la discussion précédente est revenue
  await expect(ai.locator('.ai-msg.user')).toContainText('Change LIGNE 2');
  await ai.locator('[data-composer-mode]').click();
  await ai.locator('.cp-menu-mode [role="menuitemradio"]', { hasText: 'Auto' }).click();
  await expect(ai.locator('[data-composer-mode]')).toHaveAttribute('data-mode', 'auto');
  await ai.locator('[data-ai-new]').click();
  await ai.locator('.ai-input').fill('Encore LIGNE 2');
  await ai.locator('.ai-send').click();
  await expect(page.locator('.cm-line').nth(1)).toHaveText('const b = 20;', { timeout: 15_000 });
  await expect(page.locator('.cm-line').nth(3)).toHaveText("console.log('fin');");
  // historique : les deux discussions, on revient à la première
  await ai.locator('[data-ai-history]').click();
  const hist = ai.locator('[data-ai-history-list]');
  await expect(hist.locator('[data-ai-conv]')).toHaveCount(2);
  await hist.locator('[data-ai-conv]').filter({ hasText: 'Change LIGNE 2' }).locator('.ai-history-open').click();
  await expect(ai.locator('.ai-msg.user').first()).toContainText('Change LIGNE 2');
  // supprimer une discussion
  await ai.locator('[data-ai-history]').click();
  await hist.locator('[data-ai-conv]').filter({ hasText: 'Encore LIGNE 2' }).locator('[data-ai-conv-del]').click();
  await expect(hist.locator('[data-ai-conv]')).toHaveCount(1);
  await page.evaluate(() => localStorage.setItem('abm-code-mode', 'edit'));
});

// ---------- Réglages › IA et chatbot en parties, profil allégé ----------
test('réglages : IA et chatbot en parties (avec ce que l\'IA sait de toi), plus d\'avis dans les réglages', async ({ page, request }) => {
  await aiOn(request);
  await init(page);
  await page.goto('/settings/plus');
  for (const k of ['fournisseur', 'chatbot', 'toi', 'resumes', 'prediction']) await expect(page.locator(`[data-ia-part="${k}"]`)).toBeAttached();
  await expect(page.locator('[data-ia-part="toi"] [data-profile-field="forAi"]')).toBeVisible();
  await expect(page.locator('[data-ia-part="toi"] [data-profile-ai-tone]')).toBeVisible();
  await expect(page.locator('[data-nps-card]')).toHaveCount(0);
  await page.locator('[data-ia-jump="resumes"]').click();
  await expect(page.locator('[data-ia-part="resumes"] [data-autosum]')).toBeInViewport();
  await page.goto('/settings/profil');
  await expect(page.locator('[data-profile-field="forAi"]')).toHaveCount(0);
  await expect(page.locator('[data-profile-ai-moved]')).toBeVisible();
  await page.goto('/settings/apropos');
  await expect(page.locator('[data-nps-card]')).toHaveCount(0);
});

// ---------- Réglages › Son ----------
test('réglages : son (allumé, volume, ambiance) et un son joué au clic', async ({ page }) => {
  await init(page);
  await page.addInitScript(() => {
    // on compte les sons joués (oscillateurs ou bruits démarrés)
    window.__sons = 0;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const o = AC.prototype.createOscillator; const b = AC.prototype.createBufferSource;
    AC.prototype.createOscillator = function () { window.__sons++; return o.call(this); };
    AC.prototype.createBufferSource = function () { window.__sons++; return b.call(this); };
  });
  await page.goto('/settings/son');
  // v0.20 : les sons sont coupés par défaut ; on les allume
  await expect(page.locator('[data-sound-on]')).toHaveAttribute('aria-checked', 'false');
  await page.locator('[data-sound-on]').click();
  await expect(page.locator('[data-sound-on]')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('[data-sound-pack]')).toHaveCount(2); // v0.18.5 : Doux et Rétro
  await page.locator('[data-sound-pack="retro"]').click();
  await expect(page.locator('[data-sound-pack="retro"]')).toHaveAttribute('aria-checked', 'true');
  expect(JSON.parse(await page.evaluate(() => localStorage.getItem('abm-sound'))).pack).toBe('retro');
  await expect(page.locator('html')).toHaveAttribute('data-sound', 'retro');
  const before = await page.evaluate(() => window.__sons);
  await page.locator('[data-sound-test="success"]').click();
  await expect.poll(() => page.evaluate(() => window.__sons)).toBeGreaterThan(before);
  // un bouton quelconque fait un petit son (ici un onglet d'Apparence)
  await page.goto('/settings/apparence');
  const n0 = await page.evaluate(() => window.__sons);
  await page.locator('[data-look-nav] button').nth(1).click();
  await expect.poll(() => page.evaluate(() => window.__sons)).toBeGreaterThan(n0);
  // coupé : plus aucun son au clic
  await page.goto('/settings/son');
  await page.locator('[data-sound-on]').click();
  await expect(page.locator('[data-sound-on]')).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('html')).toHaveAttribute('data-sound', 'off');
  await page.goto('/settings/apparence');
  const off = await page.evaluate(() => window.__sons);
  await page.locator('[data-look-nav] button').nth(2).click();
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__sons)).toBe(off);
  await page.evaluate(() => localStorage.removeItem('abm-sound'));
});

// ---------- Apparence : les onglets ne sont plus coupés à droite ----------
test('apparence : tous les onglets restent visibles sur ordinateur', async ({ page }, ti) => {
  test.skip(ti.project.name !== 'ordinateur', 'sur téléphone, les onglets défilent');
  await init(page);
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.goto('/settings/apparence');
  const nav = page.locator('[data-look-nav]');
  await expect(nav).toBeVisible();
  const box = await nav.boundingBox();
  for (const b of await nav.locator('button').all()) {
    const r = await b.boundingBox();
    expect(r.x + r.width).toBeLessThanOrEqual(box.x + box.width + 1);
  }
});
