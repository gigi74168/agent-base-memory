// v0.17.6 : chaque nouveauté, dans un vrai navigateur (ordinateur et téléphone Android).
// Étincelles alignées (couleur, force), feuille des raccourcis (Ctrl maintenu), Apparence par catégories,
// réflexion dépliée et nouvelles icônes, profil (statut, bandeau, façon de répondre), avis 0-10 en bas du chat,
// jauge du contexte complète + Compacter, questionnaire et mini page de l'IA, maintenir pour supprimer,
// archiver, qui voit la note, tableau supprimé d'un coup, boutons qui s'ouvrent, code à 6 chiffres animé,
// force du mot de passe à l'invitation, résumé IA réparé, résumés automatiques.
import http from 'node:http';
import fs from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { totp } from '../src/totp.js';

const H = { 'X-ABM': '1' };
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
let fake;
let fakeUrl;
let calls = [];
let summaryCalls = 0;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const LONG = `${'Rome en mai : musées le matin, balades le soir, budget serré. '.repeat(7)}`;

test.beforeAll(async () => {
  // faux Ollama : la réponse dépend du dernier message (mots en MAJUSCULES pour choisir le cas)
  fake = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const u = new URL(req.url, 'http://x');
    if (u.pathname !== '/api/chat') { res.writeHead(404); return res.end('{}'); }
    const j = JSON.parse(body);
    calls.push(j);
    const sys = j.messages[0]?.content || '';
    const last = [...j.messages].reverse().find((m) => m.role === 'user')?.content || '';
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    const line = (o) => res.write(`${JSON.stringify(o)}\n`);
    const end = (reason = 'stop') => res.end(`${JSON.stringify({ message: { content: '' }, done: true, done_reason: reason, eval_count: 20, eval_duration: 1e9 })}\n`);
    if (/compress chat histories/.test(sys)) { line({ message: { content: '- On parle de **Rome**\n- Budget : 800 €' }, done: false }); return end(); }
    if (/^Note: \[\[/.test(last)) {
      // résumé IA : 1er essai = le modèle réfléchit jusqu'à la limite et n'écrit rien (le « (rien) » d'avant)
      summaryCalls++;
      if (summaryCalls % 2 === 1) { line({ message: { content: '', thinking: 'Hmm. '.repeat(30) }, done: false }); return end('length'); }
      line({ message: { content: 'Un voyage à **Rome** en mai.\n\nLINKS:\n' }, done: false }); return end();
    }
    line({ message: { role: 'assistant', content: '', thinking: 'Je réfléchis **un peu**.' }, done: false });
    await wait(400);
    if (j.tools && /QUESTION/.test(last)) {
      line({ message: { content: 'Je préfère te demander.', tool_calls: [{ function: { name: 'ask_user', arguments: { title: 'Ton voyage', questions: [{ question: 'Pour qui ?', options: ['Moi', 'Mon équipe'] }] } } }] }, done: false });
      return end();
    }
    if (j.tools && /GRAPHIQUE/.test(last)) {
      const html = '<!doctype html><html><body style="margin:0;font:16px sans-serif"><h1 id="t">Ventes 2026</h1><div style="height:260px;background:linear-gradient(#6d5dfc,#14b8a6)"></div></body></html>';
      line({ message: { content: 'Voici tes ventes.', tool_calls: [{ function: { name: 'show_artifact', arguments: { title: 'Ventes', html } } }] }, done: false });
      return end();
    }
    line({ message: { content: `Réponse **numéro ${j.messages.filter((m) => m.role === 'user').length}**.` }, done: false });
    return end();
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  fakeUrl = `http://127.0.0.1:${fake.address().port}`;
});
test.afterAll(async ({ request }) => {
  // le serveur est partagé avec les autres fichiers de tests : on rend la recherche web
  await request.put('/api/v1/code-ai', { headers: H, data: { webOff: false } });
  await new Promise((r) => fake.close(r));
});

const aiOn = (request) => request.put('/api/v1/code-ai', { headers: H, data: { provider: 'ollama', url: fakeUrl, model: 'm', chatEnabled: true, chatModel: 'qwen3', webOff: true } });
const useLook = (page, look = null, theme = 'studio-sombre', extra = {}) => page.addInitScript(([t, l, x]) => {
  if (sessionStorage.getItem('v0176-init')) return;
  sessionStorage.setItem('v0176-init', '1');
  localStorage.setItem('abm-theme', t); localStorage.setItem('abm-theme-v10', '1'); localStorage.setItem('abm-tour-done', 'true');
  if (l) localStorage.setItem('abm-look', JSON.stringify(l)); else localStorage.removeItem('abm-look');
  for (const [k, v] of Object.entries(x)) localStorage.setItem(k, v);
}, [theme, look, extra]);
// mode modification (éditeur) ou lecture de la note ouverte, une fois la page prête
const noteMode = async (page, mode) => {
  await page.locator('.cm-content, article.md').first().waitFor();
  const editing = await page.locator('.cm-content').isVisible();
  if ((mode === 'edit') !== editing) await page.locator('#mode-btn').click();
  await page.locator(mode === 'edit' ? '.cm-content' : 'article.md').first().waitFor();
};
const ask = async (page, text) => {
  await page.locator('.chat-input').fill(text);
  await page.locator('.chat-send').click();
  await expect(page.locator('.chat-msg.assistant').last().locator('[data-answer-bar]')).toBeVisible({ timeout: 20_000 });
};

// ---------- étincelles : au bout du texte, partout, couleur et force choisies ----------
test('étincelles alignées sur le texte (chat et éditeur), couleur or et force fortes', async ({ page, request }) => {
  await aiOn(request);
  await request.put(`/api/v1/notes/${enc('E2E/Étincelles.md')}`, { headers: H, data: { content: '# Étincelles\n\nTexte' } });
  await useLook(page, { sparks: true, sparkColor: 'or', sparkPower: 'fort' });
  await page.addInitScript(() => { window.__sparks = []; addEventListener('abm:spark', (e) => window.__sparks.push(e.detail)); });
  await page.goto('/chat/new');
  const input = page.locator('.chat-input');
  await input.click();
  await page.keyboard.type('Bonjour', { delay: 30 });
  await expect.poll(() => page.evaluate(() => window.__sparks.length)).toBeGreaterThan(5);
  const sp = await page.evaluate(() => window.__sparks.at(-1));
  const box = await input.boundingBox();
  // le point est dans la zone de saisie, à droite du début, à mi-hauteur de la ligne
  expect(sp.x).toBeGreaterThan(box.x + 20);
  expect(sp.x).toBeLessThan(box.x + 160);
  expect(sp.y).toBeGreaterThan(box.y);
  expect(sp.y).toBeLessThan(box.y + box.height);
  expect(sp.color).toBe('#f5b301');
  expect(sp.power).toBeGreaterThan(1.5);
  // le canevas couvre exactement la fenêtre (avant : il dépassait, d'où le décalage)
  const cv = await page.locator('canvas.tf-fx').boundingBox();
  const vp = page.viewportSize();
  expect(Math.round(cv.width)).toBe(vp.width);
  expect(Math.round(cv.height)).toBe(vp.height);
  // dans l'éditeur de notes aussi, au bout de ce qu'on tape
  await page.goto(`/note/${enc('E2E/Étincelles.md')}`);
  const before = await page.evaluate(() => window.__sparks.length);
  await noteMode(page, 'edit');
  const lastLine = page.locator('.cm-content .cm-line').last();
  await lastLine.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' plus', { delay: 40 });
  await expect.poll(() => page.evaluate(() => window.__sparks.length)).toBeGreaterThan(before + 2);
  const sp2 = await page.evaluate(() => window.__sparks.at(-1));
  const lb = await lastLine.boundingBox();
  expect(sp2.y).toBeGreaterThan(lb.y - 4);
  expect(sp2.y).toBeLessThan(lb.y + lb.height + 4);
  expect(sp2.x).toBeGreaterThan(lb.x);
});

// ---------- Ctrl maintenu : la feuille de tous les raccourcis ----------
test('maintenir Ctrl montre tous les raccourcis, lâcher la ferme', async ({ page }, ti) => {
  test.skip(ti.project.name !== 'ordinateur', 'clavier physique');
  await useLook(page);
  await page.goto('/');
  await page.keyboard.down('Control');
  const sheet = page.locator('[data-shortcut-sheet]');
  await expect(sheet).toBeVisible({ timeout: 3000 });
  await expect(sheet).toContainText('Rechercher');
  await expect(sheet).toContainText('Vue graphe');
  expect(await sheet.locator('.shortcut-row').count()).toBeGreaterThanOrEqual(6);
  await page.keyboard.up('Control');
  await expect(sheet).toHaveCount(0);
  // Ctrl+K reste un raccourci normal (pas de feuille)
  await page.keyboard.press('Control+k');
  await expect(page.locator('[data-shortcut-sheet]')).toHaveCount(0);
  await page.keyboard.press('Escape');
});

// ---------- Apparence : catégories et nouvelles options ----------
test('apparence rangée par catégories, chaque nouvelle option appliquée', async ({ page }) => {
  await useLook(page);
  await page.goto('/settings/apparence');
  const cats = page.locator('[data-look-cat]');
  await expect(cats).toHaveCount(7);
  const nav = page.locator('[data-look-nav]');
  await expect(nav.locator('button')).toHaveCount(7);
  await nav.locator('[data-value="ia"]').click();
  await expect(page.locator('#ap-ia')).toBeInViewport();
  await expect(nav.locator('[data-value="ia"]')).toHaveAttribute('aria-checked', 'true');
  const root = page.locator('html');
  await page.locator('[data-look-contrast] [data-value="fort"]').click();
  await expect(root).toHaveAttribute('data-contrast', 'fort');
  await page.locator('[data-look-leading] [data-value="aere"]').click();
  await expect(root).toHaveAttribute('data-leading', 'aere');
  await page.locator('[data-look-width] [data-value="large"]').click();
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--doc-width').trim())).toBe('1000px');
  await page.locator('[data-look-shadow] [data-value="aucune"]').click();
  await expect(root).toHaveAttribute('data-shadow', 'aucune');
  await page.locator('[data-look-scroll]').click();
  await expect(root).toHaveAttribute('data-scroll', 'fin');
  await page.locator('[data-look-think-open]').click();
  await expect(root).toHaveAttribute('data-think-open', 'oui');
  await page.locator('[data-look-speed]').click();
  await expect(root).toHaveAttribute('data-speed', 'non');
  await page.locator('[data-look-meter]').click();
  await expect(root).toHaveAttribute('data-meter', 'non');
  await page.locator('[data-look-hold-delete]').click();
  await expect(root).toHaveAttribute('data-hold-delete', 'oui');
  // 8 icônes de réflexion + « selon le thème »
  await expect(page.locator('[data-think-icon]')).toHaveCount(9);
  await page.locator('[data-think-icon="bounce"]').click();
  expect(await page.evaluate(() => localStorage.getItem('abm-think-icon'))).toBe('bounce');
  // tout est gardé après un rechargement (appliqué avant l'affichage)
  await page.reload();
  await expect(root).toHaveAttribute('data-contrast', 'fort');
  await expect(root).toHaveAttribute('data-hold-delete', 'oui');
  const look = await page.evaluate(() => JSON.parse(localStorage.getItem('abm-look')));
  expect(look).toMatchObject({ contrast: 'fort', leading: 'aere', width: 'large', shadow: 'aucune', scroll: true, thinkOpen: true, speed: false, meter: false, holdDelete: true });
  await page.locator('[data-look-reset]').click();
  await expect(root).not.toHaveAttribute('data-contrast', /.+/);
});

// ---------- réflexion dépliée + icône « points qui sautent » ----------
test('chat : réflexion dépliée d\'office, icône « points qui sautent », vitesse et jauge masquables', async ({ page, request }) => {
  await aiOn(request);
  await useLook(page, { thinkOpen: true, speed: false }, 'studio-sombre', { 'abm-think-icon': 'bounce' });
  await page.goto('/chat/new');
  await page.locator('.chat-input').fill('Salut');
  await page.locator('.chat-send').click();
  const think = page.locator('.chat-msg.assistant .ai-think').last();
  await expect(think.locator('[data-loader="bounce"]')).toBeVisible();
  await expect(think).toHaveClass(/open/);
  await expect(page.locator('.chat-msg.assistant').last().locator('[data-answer-bar]')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.chat-msg.assistant .ai-think').last()).toHaveClass(/open/);
  await expect(page.locator('[data-answer-speed]').last()).toBeHidden();
});

// ---------- profil : statut, bandeau, langues, centres d'intérêt, façon de répondre ----------
test('mon profil : statut avec emoji, bandeau, langues, centres d\'intérêt et façon de répondre, lus par le chat', async ({ page, request }) => {
  await aiOn(request);
  await request.put('/api/auth/profile', { headers: H, data: { profile: { status: '', statusEmoji: '', banner: '', aiTone: '', interests: '', languages: '' } } });
  await useLook(page);
  await page.goto('/settings/profil');
  const status = page.locator('[data-profile-field="status"]');
  await status.click();
  await page.keyboard.type('En vacances');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-profile-status]')).toContainText('En vacances');
  await page.locator('[data-status-emoji="🏖️"]').click();
  await expect(page.locator('[data-profile-status]')).toContainText('🏖️ En vacances');
  await page.locator('[data-profile-field="interests"]').click();
  await page.keyboard.type('vélo, jazz');
  await page.keyboard.press('Enter');
  await page.locator('[data-profile-field="languages"]').click();
  await page.keyboard.type('français, italien');
  await page.keyboard.press('Enter');
  await page.locator('[data-banner="#14b8a6"]').click();
  await expect(page.locator('[data-profile-hero]')).toHaveCSS('--banner', '#14b8a6');
  // v0.17.8 : la façon de répondre est dans Réglages › IA et chatbot
  await expect(page.locator('[data-profile-ai-moved]')).toBeVisible();
  await page.goto('/settings/plus');
  await page.locator('[data-profile-ai-tone] [data-value="familier"]').click();
  await page.locator('[data-profile-ai-length] [data-value="court"]').click();
  await page.locator('[data-profile-ai-emoji] [data-value="non"]').click();
  await expect.poll(async () => (await (await request.get('/api/auth/status')).json()).profile?.aiEmoji).toBe('non');
  const p = (await (await request.get('/api/auth/status')).json()).profile;
  expect(p).toMatchObject({ status: 'En vacances', statusEmoji: '🏖️', interests: 'vélo, jazz', languages: 'français, italien', banner: '#14b8a6', aiTone: 'familier', aiLength: 'court', aiEmoji: 'non' });
  // le chat le sait
  calls = [];
  await request.post('/api/v1/ai/chat', { headers: H, data: { messages: [{ role: 'user', content: 'Salut' }] } });
  const sys = calls.at(-1).messages[0].content;
  expect(sys).toContain('vélo, jazz');
  expect(sys).toContain('🏖️ En vacances');
  expect(sys).toMatch(/casual, friendly tone[\s\S]*short[\s\S]*Do not use emojis/);
});

// ---------- jauge du contexte complète, Compacter, avis 0-10 en bas du chat ----------
test('chat : jauge (modèle, %, orange), Compacter, puis avis de 0 à 10 en bas', async ({ page, request }) => {
  await aiOn(request);
  await useLook(page, null, 'studio-sombre', { 'abm-nps-ai-at': '0' });
  await page.goto('/chat/new');
  await ask(page, 'Je pars à Rome en mai.');
  await ask(page, `Avec 800 € de budget. ${'On aime les musées, les ruines et les trattorias. '.repeat(20)}`);
  const meter = page.locator('[data-context-meter]');
  await meter.click();
  const pop = page.locator('.cm-pop');
  await expect(pop.locator('[data-cm-model]')).toHaveText('qwen3');
  await expect(pop.locator('[data-cm-row="Discussion"]')).toContainText('%');
  await expect(pop.locator('.cm-row')).toHaveCount(4);
  // presque plein : tout passe à l'orange et « Compacter » ressort
  await page.locator('.chat-input').fill('x'.repeat(4 * 32000 * 0.85));
  await expect(page.locator('.composer-meter')).toHaveClass(/hot/);
  await expect(pop.locator('.cm-row.over')).toHaveCount(1);
  await expect(pop.locator('[data-cm-compact]')).toHaveClass(/on/);
  await page.locator('.chat-input').fill('');
  // Compacter : les anciens messages sont résumés, grisés, et l'IA ne lit plus que le résumé
  await pop.locator('[data-cm-compact]').click();
  await expect(page.locator('[data-compact-note]')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('[data-compact-note]')).toContainText('2 messages résumés');
  await expect(page.locator('.chat-msg.compacted')).toHaveCount(2);
  calls = [];
  await ask(page, 'Et pour le logement ?');
  const sent = calls.find((c) => !/compress/.test(c.messages[0].content)).messages;
  expect(sent.map((m) => m.content).join('\n')).toContain('Summary of our earlier conversation');
  expect(sent.map((m) => m.content).join('\n')).not.toContain('Je pars à Rome en mai.');
  // v0.17.8 : l'avis sur l'IA se donne avec 👍 / 👎 : une note de 0 à 10, puis le texte
  await expect(page.locator('[data-chat-nps]')).toHaveCount(0);
  const last = page.locator('.chat-msg.assistant').last();
  await last.locator('[data-rate="up"]').click();
  const nps = last.locator('[data-answer-feedback="up"] [data-nps-card]');
  await expect(nps).toBeVisible();
  await expect(nps.locator('[data-nps-comment]')).toHaveCount(0); // le texte n'arrive qu'après la note
  await nps.locator('[data-nps="9"]').click();
  await nps.locator('[data-nps-comment]').fill('le chat est top');
  await nps.locator('[data-nps-send]').click();
  await expect(nps.locator('[data-nps-done]')).toBeVisible();
  await expect(last.locator('[data-answer-feedback]')).toHaveCount(0, { timeout: 5000 });
  // gardé dans la discussion après rechargement
  await page.reload();
  await expect(page.locator('[data-compact-note]')).toBeVisible();
  await expect(page.locator('.chat-msg.assistant').last().locator('[data-rate="up"]')).toHaveAttribute('aria-pressed', 'true');
  await page.goto('/settings/stats');
  await expect(page.getByText('Avis sur l\'IA (note de 0 à 10)')).toBeVisible();
  await expect(page.getByText('le chat est top')).toBeVisible();
});

// ---------- l'IA pose un questionnaire, puis montre une mini page ----------
test('chat : questionnaire de l\'IA (réponses envoyées), mini page en direct (agrandir, code, garder)', async ({ page, request }, ti) => {
  // repères dans le journal de la CI (le navigateur iPhone n'est pas disponible en local)
  const step = (n) => console.log(`[mini page ${ti.project.name}] ${n}`);
  step(1);
  await aiOn(request);
  step(2);
  await useLook(page);
  step(3);
  await page.goto('/chat/new');
  step(4);
  await ask(page, 'Organise mon voyage QUESTION');
  const q = page.locator('.chat-msg.assistant').last().locator('[data-ask="open"]');
  step(5);
  await expect(q).toBeVisible();
  step(6);
  await expect(q).toContainText('Pour qui ?');
  step(7);
  await q.locator('[data-qn-option="Mon équipe"]').click();
  step(8);
  await q.locator('[data-qn-next]').click();
  step(9);
  await expect(page.locator('.chat-msg.user').last()).toContainText('Mes réponses :');
  step(10);
  await expect(page.locator('.chat-msg.user').last()).toContainText('Pour qui ? Mon équipe');
  step(11);
  await expect(page.locator('.chat-msg.assistant').last().locator('[data-answer-bar]')).toBeVisible({ timeout: 20_000 });
  step(12);
  await expect(page.locator('[data-ask="done"]')).toBeVisible();

  step(13);
  await ask(page, 'Fais-moi un GRAPHIQUE des ventes');
  const art = page.locator('.chat-msg.assistant').last().locator('[data-artifact]');
  step(14);
  await expect(art).toBeVisible();
  step(15);
  await expect(art).toContainText('Ventes');
  const frame = art.frameLocator('[data-artifact-frame]');
  step(16);
  await expect(frame.locator('#t')).toHaveText('Ventes 2026');
  // la hauteur suit le contenu de la page
  step(17);
  await expect.poll(async () => (await art.locator('[data-artifact-frame]').boundingBox({ timeout: 5000 }))?.height ?? 0).toBeGreaterThan(280);
  // la page est isolée : pas d'accès à l'appli
  step(18);
  await expect.poll(() => art.locator('[data-artifact-frame]').getAttribute('sandbox', { timeout: 5000 })).not.toContain('allow-same-origin');
  step(19);
  await art.locator('[data-artifact-big]').click();
  step(20);
  await expect(art).toHaveClass(/big/);
  step(21);
  await art.locator('[data-artifact-big]').click();
  step(22);
  await frame.locator('#t').evaluate(() => { window.garde = 1; }, null, { timeout: 5000 });
  await art.locator('[data-artifact-code]').click();
  step(23);
  await expect(art.locator('pre')).toContainText('<h1 id="t">');
  step(24);
  // repère : ce qui se trouve sous le centre du bouton « Code » (diagnostic WebKit)
  console.log(`[mini page ${ti.project.name}] sous Code :`, await art.locator('[data-artifact-code]').evaluate((b) => { const r = b.getBoundingClientRect(); const e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return `${Math.round(r.x)},${Math.round(r.y)} ${innerWidth}x${innerHeight} → ${e?.tagName}.${e?.className} ${b.contains(e)}`; }, null, { timeout: 5000 }));
  await art.locator('[data-artifact-code]').click();
  // la page revient telle quelle, sans se recharger
  await expect(frame.locator('#t')).toBeVisible();
  expect(await frame.locator('#t').evaluate(() => window.garde, null, { timeout: 5000 })).toBe(1);
  step(25);
  page.once('dialog', (d) => d.accept()); // déjà gardée par un autre appareil : on la remplace
  step(26);
  await art.locator('[data-artifact-save]').click();
  step(27);
  await expect(art.locator('[data-artifact-save]')).toContainText('Enregistrée');
  step(28);
  await expect.poll(async () => (await request.get(`/api/v1/files/${enc('Pages/Ventes.html')}`, { headers: H })).ok()).toBeTruthy();
});

// ---------- rester appuyé pour supprimer (option), Annuler reste là ----------
test('option « rester appuyé pour supprimer » : un clic ne supprime pas, maintenir oui, puis Annuler', async ({ page, request }) => {
  const path = 'E2E/À maintenir.md';
  await request.put(`/api/v1/notes/${enc(path)}`, { headers: H, data: { content: '# À maintenir\n\nTexte' } });
  await useLook(page, { holdDelete: true });
  await page.goto(`/note/${enc(path)}`);
  await page.getByRole('button', { name: 'Plus d\'actions' }).click();
  await page.locator('.palette-item', { hasText: 'Supprimer' }).click();
  const hold = page.locator('.modal [data-hold]');
  await expect(hold).toBeVisible();
  await hold.click();
  await wait(600);
  expect((await request.get(`/api/v1/notes/${enc(path)}`, { headers: H })).ok()).toBeTruthy();
  const b = await hold.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await wait(1300);
  await page.mouse.up();
  await expect.poll(async () => (await request.get(`/api/v1/notes/${enc(path)}`, { headers: H })).status()).toBe(404);
  await page.locator('.toast .toast-act', { hasText: 'Annuler' }).click();
  await expect.poll(async () => (await request.get(`/api/v1/notes/${enc(path)}`, { headers: H })).status()).toBe(200);
});

// ---------- archiver une note (5 s pour se raviser), puis désarchiver ----------
test('archiver une note : animation, 5 s pour annuler, puis dans Archives ; désarchiver', async ({ page, request }, ti) => {
  const path = `E2E/Vieux projet ${ti.project.name} ${Date.now().toString(36)}.md`;
  await request.put(`/api/v1/notes/${enc(path)}`, { headers: H, data: { content: '# Vieux projet\n\nFini.' } });
  await useLook(page);
  await page.goto(`/note/${enc(path)}`);
  const desk = ti.project.name === 'ordinateur';
  const btn = page.locator('.note-archive[data-archive]');
  const viaMenu = async (label) => {
    await page.getByRole('button', { name: 'Plus d\'actions' }).click();
    await page.locator('.palette-item', { hasText: new RegExp(`^${label}$`) }).click();
  };
  if (desk) {
    // le bouton de la barre du haut : animation, 5 s pour se raviser
    await expect(btn).toBeVisible();
    await btn.click();
    await page.mouse.move(5, 5);
  } else {
    // sur téléphone la barre du haut est trop étroite : Archiver est dans « Plus d'actions »
    await expect(btn).toBeHidden();
    await viaMenu('Archiver');
  }
  await expect.poll(async () => (await request.get(`/api/v1/notes/${enc(`Archives/${path}`)}`, { headers: H })).status(), { timeout: 12_000 }).toBe(200);
  await expect(page).toHaveURL(/Archives/);
  if (desk) await page.locator('[data-unarchive]').click(); else await viaMenu('Désarchiver');
  await expect.poll(async () => (await request.get(`/api/v1/notes/${enc(path)}`, { headers: H })).status()).toBe(200);
  await expect(page).not.toHaveURL(/Archives/);
  if (desk) {
    // le menu marche aussi sur ordinateur
    await viaMenu('Archiver');
    await expect(page).toHaveURL(/Archives/);
    await viaMenu('Désarchiver');
    await expect(page).not.toHaveURL(/Archives/);
  }
});

// ---------- qui voit la note : Privé → Lien public → Privé ----------
test('qui voit la note : Privé, puis Lien public (lien créé), puis de nouveau Privé', async ({ page, request }) => {
  const path = 'E2E/Visibilité.md';
  await request.put(`/api/v1/notes/${enc(path)}`, { headers: H, data: { content: '# Visibilité\n\nTexte' } });
  await useLook(page);
  await page.goto(`/note/${enc(path)}`);
  const vt = page.locator('.vt');
  await expect(vt).toHaveAttribute('data-visibility', 'prive');
  await vt.click();
  await page.getByRole('menuitem', { name: /Lien public/ }).click();
  await page.locator('.modal').getByRole('button', { name: 'Créer le lien' }).click();
  await expect(page.locator('.share-ready')).toBeVisible();
  await page.locator('.modal').getByRole('button', { name: 'Fermer' }).click();
  await expect(vt).toHaveAttribute('data-visibility', 'lien');
  await vt.click();
  await page.getByRole('menuitem', { name: /Privé/ }).click();
  await page.locator('[data-visibility-private]').click();
  await expect(vt).toHaveAttribute('data-visibility', 'prive');
  const { shares } = await (await request.get('/api/v1/shares', { headers: H })).json();
  expect(shares.filter((s) => s.path === path)).toHaveLength(0);
});

// ---------- tableau supprimé d'un coup dans l'éditeur ----------
test('éditeur : un tableau s\'efface d\'un coup (Retour arrière juste après, ou bouton)', async ({ page, request }) => {
  const path = 'E2E/Tableau.md';
  const table = '| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |';
  await request.put(`/api/v1/notes/${enc(path)}`, { headers: H, data: { content: `# Tableau\n\navant\n\n${table}\n\napres` } });
  await useLook(page, null, 'studio-sombre', { 'abm-mode': '"edit"' });
  await page.goto(`/note/${enc(path)}`);
  await noteMode(page, 'edit');
  await expect(page.locator('.cm-lv-tbl')).toBeVisible();
  // curseur au début de la ligne vide après le tableau, puis deux Retour arrière
  const after = page.locator('.cm-content .cm-line', { hasText: 'apres' });
  await after.click();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await expect(page.locator('.cm-lv-tbl')).toHaveCount(0);
  await page.keyboard.press('Control+s');
  await expect.poll(async () => (await (await request.get(`/api/v1/notes/${enc(path)}`, { headers: H })).json()).content).not.toContain('| A | B |');
  // le bouton 🗑 du tableau
  await request.put(`/api/v1/notes/${enc(path)}`, { headers: H, data: { content: `# Tableau\n\navant\n\n${table}\n\napres` } });
  await page.reload();
  await noteMode(page, 'edit');
  await page.locator('.cm-lv-tbl').hover();
  await page.locator('[data-table-delete]').click();
  await expect(page.locator('.cm-lv-tbl')).toHaveCount(0);
  const txt = await page.locator('.cm-content').innerText();
  expect(txt).toContain('avant');
  expect(txt).toContain('apres');
});

// ---------- boutons qui s'ouvrent dans l'explorateur ----------
test('explorateur : les boutons s\'ouvrent au survol et « Nouveau dossier » marche', async ({ page }, ti) => {
  await useLook(page);
  await page.goto('/browse');
  const nf = page.locator('[data-exp-new-folder]');
  await expect(nf).toBeVisible();
  if (ti.project.name === 'ordinateur') {
    const w0 = (await nf.boundingBox()).width;
    await nf.hover();
    await expect.poll(async () => (await nf.boundingBox()).width).toBeGreaterThan(w0 + 30);
    await expect(nf).toHaveClass(/open/);
  }
  await nf.click();
  await expect(page.locator('.modal')).toContainText('Nouveau dossier');
  await page.keyboard.press('Escape');
});

// ---------- résumé IA : un modèle qui réfléchit sans répondre n'affiche plus « (rien) » ----------
test('résumé IA d\'une note : relancé tout seul, le résumé s\'affiche (plus de « (rien) »)', async ({ page, request }, ti) => {
  await aiOn(request);
  summaryCalls = 0;
  const path = 'E2E/Rome.md';
  await request.put(`/api/v1/notes/${enc(path)}`, { headers: H, data: { content: `# Rome\n\n${LONG}` } });
  await useLook(page);
  await page.goto(`/note/${enc(path)}`);
  await noteMode(page, 'read');
  if (ti.project.name !== 'ordinateur') await page.getByRole('button', { name: 'Liens et rétroliens' }).tap();
  const panel = page.locator('.sidebar.right [data-slot="note-ai"]');
  await expect(panel).toBeVisible();
  await panel.locator('[data-note-ai="run"]').click();
  await expect(panel).toContainText('Un voyage à', { timeout: 15_000 });
  await expect(panel).not.toContainText('(rien)');
  expect(summaryCalls).toBe(2);
});

// ---------- résumés automatiques par dossier ----------
test('résumés automatiques : dossier choisi, « Lancer maintenant », résumé en bas de la note', async ({ page, request }) => {
  await aiOn(request);
  summaryCalls = -1000; // le faux modèle répond à chaque appel (même si l'appli lance aussi son passage automatique)
  const path = 'Voyages auto/Rome.md';
  await request.put(`/api/v1/notes/${enc(path)}`, { headers: H, data: { content: `# Rome\n\n${LONG}` } });
  await request.put('/api/v1/ai/auto-summary', { headers: H, data: { enabled: false, folders: [] } });
  await useLook(page);
  await page.goto('/settings/plus');
  const box = page.locator('[data-autosum]');
  await expect(box).toBeVisible();
  await box.locator('[data-autosum-add]').click();
  await page.locator('.modal .fp-search').fill('Voyages auto');
  await page.locator('.modal').getByText('Voyages auto', { exact: true }).first().click();
  await page.locator('.modal').getByRole('button', { name: 'Ajouter ce dossier' }).click();
  await expect(box.locator('[data-autosum-folder="Voyages auto"]')).toBeVisible();
  await expect(box.locator('[data-autosum-status]')).toContainText('1 note en attente');
  // v0.17.8 : activer lance tout de suite le passage (plus d'attente de 30 min)
  await box.locator('[data-autosum-on]').click();
  await expect(box.locator('[data-autosum-status]')).toContainText('0 notes en attente', { timeout: 15_000 });
  const n = await (await request.get(`/api/v1/notes/${enc(path)}`, { headers: H })).json();
  expect(n.content).toMatch(/<!-- abm-resume v=[0-9a-f]+ -->\n> \*\*Résumé IA\*\* : Un voyage à \*\*Rome\*\* en mai\.\n<!-- \/abm-resume -->\n$/);
  // affiché comme une citation, sans les repères
  await page.goto(`/note/${enc(path)}`);
  await noteMode(page, 'read');
  // v0.17.8 : en carte, en haut de la note
  await expect(page.locator('article.md [data-auto-sum]')).toContainText('Un voyage à');
  await expect(page.locator('article.md > :nth-child(2)')).toHaveAttribute('data-auto-sum', '');
  await expect(page.locator('article.md')).not.toContainText('abm-resume');
  const cfg = await (await request.get('/api/v1/ai/auto-summary', { headers: H })).json();
  expect(cfg).toMatchObject({ enabled: true, folders: ['Voyages auto'], pending: 0 });
  await request.put('/api/v1/ai/auto-summary', { headers: H, data: { enabled: false, folders: [] } });
});

// ---------- code à 6 chiffres animé + force du mot de passe à l'invitation ----------
test.describe('sans session', () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test('connexion : le code se brouille, se soude, puis ERREUR (rouge) ou VALIDE (vert)', async ({ page }) => {
    const info = JSON.parse(await fs.readFile('e2e/.auth/info.json', 'utf8'));
    await page.addInitScript(() => localStorage.setItem('abm-tour-done', 'true'));
    await page.goto('/login');
    await page.locator('#username').fill(info.username);
    await page.locator('#password').fill(info.password);
    const otp = page.locator('.otp');
    await page.locator('#code').fill('000000');
    await page.getByRole('button', { name: 'Se connecter' }).click();
    await expect(otp).toHaveClass(/fused/);
    await expect(otp).toHaveClass(/bad/);
    await expect(otp.locator('.otp-char').first()).toHaveText('E');
    await expect(page.locator('.msg.err')).toBeVisible();
    await expect(otp).not.toHaveClass(/fused/);
    await expect(page.locator('#code')).toHaveValue('');
    // un code valide (pas celui déjà utilisé à l'installation)
    await page.locator('#code').fill(totp(info.secret));
    await page.getByRole('button', { name: 'Se connecter' }).click();
    await expect(otp).toHaveClass(/ok/);
    await expect(otp.locator('.otp-char').first()).toHaveText('V');
    await expect(page.locator('#main')).toBeVisible({ timeout: 10_000 });
  });
});

test('invitation : la solidité du mot de passe s\'affiche quand on choisit le sien', async ({ page, browser, baseURL }) => {
  const who = `inv${Date.now().toString(36)}`;
  const r = await page.request.post('/api/v1/members', { headers: H, data: { username: who } });
  expect(r.ok()).toBeTruthy();
  const { invite } = await r.json();
  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const p = await ctx.newPage();
  await p.goto(`${baseURL}/invite#${encodeURIComponent(invite)}`);
  await expect(p.getByRole('heading', { name: `Bienvenue, ${who}` })).toBeVisible();
  const meter = p.locator('[data-pw-strength]').first();
  await p.locator('#password').fill('abc');
  await expect(meter).toBeVisible();
  await p.locator('#password').fill('Un-Mot-De-Passe-Solide-42!');
  await expect(meter).toBeVisible();
  await ctx.close();
  const list = await (await page.request.get('/api/v1/members', { headers: H })).json();
  const m = list.members.find((x) => x.username === who);
  if (m) await page.request.delete(`/api/v1/members/${m.id}`, { headers: H });
});
