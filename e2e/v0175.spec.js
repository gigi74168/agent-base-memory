// v0.17.5 : chaque nouveauté et chaque animation, dans un vrai navigateur.
// Réflexion de l'IA (Thought Chip, Markdown rendu) dans tous les thèmes avec la recherche web en vrai outil,
// Réglages sans rechargement, Apparence, Mon profil (avatar + infos modifiables sur place), boutons « maintenir »,
// corbeille « Effacer » avec annulation, avis 0-10, raccourcis, info-bulles, épingles, jauge du contexte, 👎 avec raisons,
// graphique d'activité, visite guidée.
import http from 'node:http';
import { test, expect } from '@playwright/test';

const H = { 'X-ABM': '1' };
let fake;
let fakeUrl;
let calls = [];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test.beforeAll(async () => {
  // faux Ollama : réfléchit (en Markdown), appelle web_search deux fois, puis répond ; faux SearXNG sur /search
  fake = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/search') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      const q = u.searchParams.get('q');
      return res.end(JSON.stringify({ results: [{ title: `Page ${q}`, url: `https://ex.example/${encodeURIComponent(q)}`, content: 'Le taux est de 1,5 %.' }] }));
    }
    if (u.pathname !== '/api/chat') { res.writeHead(404); return res.end('{}'); }
    const j = JSON.parse(body);
    calls.push(j);
    const rounds = j.messages.filter((m) => m.role === 'tool').length;
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    const thought = ['Je dois **vérifier** le taux.\n\n- point *un*\n- point `deux`\n', 'Les résultats donnent **1,5 %**. Je vérifie l\'inflation.', 'Ok, assez d\'infos.'][rounds] || 'Fini.';
    for (const p of thought.match(/.{1,14}/gs)) { res.write(`${JSON.stringify({ message: { role: 'assistant', content: '', thinking: p }, done: false })}\n`); await wait(60); }
    if (j.tools && rounds < 2) {
      res.write(`${JSON.stringify({ message: { role: 'assistant', content: '', tool_calls: [{ function: { name: 'web_search', arguments: { queries: [rounds ? 'inflation France' : 'taux Livret A'] } } }] }, done: false })}\n`);
    } else res.write(`${JSON.stringify({ message: { content: 'Le **Livret A** rapporte 1,5 % [1].' }, done: false })}\n`);
    return res.end(`${JSON.stringify({ message: { content: '' }, done: true, eval_count: 20, eval_duration: 1e9 })}\n`);
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  fakeUrl = `http://127.0.0.1:${fake.address().port}`;
});
test.afterAll(async () => { await new Promise((r) => fake.close(r)); });

// thème et apparence de départ, posés une seule fois par onglet (un rechargement garde ce que le test a changé)
const useTheme = (page, theme, look = null) => page.addInitScript(([t, l]) => {
  if (sessionStorage.getItem('v0175-init')) return;
  sessionStorage.setItem('v0175-init', '1');
  localStorage.setItem('abm-theme', t); localStorage.setItem('abm-theme-v10', '1'); localStorage.setItem('abm-tour-done', 'true');
  if (l) localStorage.setItem('abm-look', JSON.stringify(l)); else localStorage.removeItem('abm-look');
}, [theme, look]);

// ---------- réflexion de l'IA + recherche web par l'appel d'outils, dans chaque thème ----------
for (const theme of ['studio-sombre', 'studio-clair', 'paul-clair', 'paul-sombre', 'basique', 'obsidian', 'oled', 'github', 'galet']) {
  test(`réflexion visible et en Markdown, deux recherches web par l'outil (${theme})`, async ({ page, request }, ti) => {
    test.skip(ti.project.name !== 'ordinateur' && !['studio-sombre', 'paul-clair'].includes(theme), 'tous les thèmes sur ordinateur, deux sur téléphone');
    calls = [];
    await request.put('/api/v1/code-ai', { headers: H, data: { provider: 'ollama', url: fakeUrl, model: 'm', chatEnabled: true, chatModel: 'qwen3', webUrl: fakeUrl, webOff: false } });
    await useTheme(page, theme);
    await page.goto('/chat/new');
    await page.locator('.chat-input').fill('Combien rapporte le Livret A ?');
    await page.locator('.chat-send').click();
    const answer = page.locator('.chat-msg.assistant').last();
    // pendant : la pastille de réflexion est là, visible, et l'étape de réflexion du modèle aussi
    const chip = answer.locator('.ai-think');
    await expect(chip).toBeVisible();
    await expect(chip.locator('.ai-think-head')).toBeVisible();
    await expect(chip.locator('.ai-think-dots i').first()).toBeVisible();
    // fin : la réponse, deux recherches faites par l'outil web_search
    await expect(answer.locator('[data-answer-bar]')).toBeVisible({ timeout: 20_000 });
    await expect(answer.locator('.chat-text')).toContainText('Livret A');
    expect(calls.length).toBe(3);
    expect(calls[0].tools.map((t) => t.function.name)).toContain('web_search');
    expect(calls[2].messages.filter((m) => m.role === 'tool')).toHaveLength(2);
    await expect(answer).not.toContainText('@search');
    // la réflexion se déplie : Markdown rendu (gras, liste, code), sans les ** bruts
    const saved = answer.locator('.ai-think');
    await expect(saved).toBeVisible();
    await saved.locator('.ai-think-head').click();
    const thought = saved.locator('[data-model-thought]').first();
    await expect(thought).toBeVisible();
    await expect(thought.locator('strong').first()).toHaveText('vérifier');
    await expect(thought.locator('li').first()).toContainText('un');
    await expect(thought.locator('code').first()).toHaveText('deux');
    await expect(thought).not.toContainText('**');
    // les étapes d'outil portent le nom de l'outil
    await expect(saved.locator('.ai-tool-tag', { hasText: 'web_search' }).first()).toBeVisible();
    // le texte de la réflexion se lit (pas blanc sur blanc)
    const contrast = await thought.evaluate((el) => {
      const lum = (c) => { const m = c.match(/[\d.]+/g).map(Number); const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]); };
      let bgEl = el; let bg = 'rgba(0, 0, 0, 0)';
      while (bgEl && /rgba\(\d+, \d+, \d+, 0\)|transparent/.test(bg)) { bg = getComputedStyle(bgEl).backgroundColor; bgEl = bgEl.parentElement; }
      const a = lum(getComputedStyle(el).color); const b = lum(bg);
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    });
    expect(contrast).toBeGreaterThan(3);
  });
}

// ---------- chat : jauge du contexte, 👎 avec raisons, pastille qui part en glissant ----------
test('chat : jauge du contexte, avis 👎 avec raisons à cocher', async ({ page, request }) => {
  calls = [];
  await request.put('/api/v1/code-ai', { headers: H, data: { provider: 'ollama', url: fakeUrl, model: 'm', chatEnabled: true, chatModel: 'qwen3', webUrl: fakeUrl, webOff: false } });
  await useTheme(page, 'studio-sombre');
  await page.goto('/chat/new');
  const meter = page.locator('[data-context-meter]');
  await expect(meter).toBeVisible();
  await expect(page.locator('.composer-meter')).toHaveAttribute('data-used', /\d+/);
  const used0 = Number(await page.locator('.composer-meter').getAttribute('data-used'));
  expect(used0).toBeGreaterThan(0);
  await page.locator('.chat-input').fill('x'.repeat(4000));
  await expect.poll(async () => Number(await page.locator('.composer-meter').getAttribute('data-used'))).toBe(used0 + 1000);
  await meter.click();
  await expect(page.locator('.cm-pop')).toBeVisible();
  await expect(page.locator('.cm-pop')).toContainText('Ton message');
  await expect(page.locator('.cm-bar i').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.cm-pop')).toBeHidden();
  await meter.click();
  await expect(page.locator('.cm-pop')).toBeVisible();
  await meter.click(); // un second appui referme
  await expect(page.locator('.cm-pop')).toBeHidden();

  // pastille « Créer : note » : elle part en glissant (classe leaving) puis disparaît
  await page.locator('[data-composer-plus]').click();
  await page.getByRole('menuitem', { name: /Créer : note/ }).click();
  const chip = page.locator('.composer-chip[data-make="note"]');
  await expect(chip).toBeVisible();
  await chip.locator('.chip-x').click();
  await expect(chip).toHaveCount(0);

  await page.locator('.chat-input').fill('Combien rapporte le Livret A ?');
  await page.locator('.chat-send').click();
  const answer = page.locator('.chat-msg.assistant').last();
  await expect(answer.locator('[data-answer-bar]')).toBeVisible({ timeout: 20_000 });
  await answer.locator('[data-rate="down"]').click();
  const box = answer.locator('[data-answer-feedback]');
  await expect(box).toBeVisible();
  await expect(box.locator('[data-feedback-reason]')).toHaveCount(6);
  await box.locator('[data-feedback-reason="faux"]').click();
  await box.locator('[data-feedback-reason="incomplet"]').click();
  await expect(box.locator('[data-feedback-reason="faux"]')).toHaveAttribute('aria-pressed', 'true');
  await box.locator('[data-feedback-reason="incomplet"]').click();
  await expect(box.locator('[data-feedback-reason="incomplet"]')).toHaveAttribute('aria-pressed', 'false');
  await box.locator('textarea').fill('il manque la date');
  await box.locator('[data-feedback-send]').click();
  await expect(box).toHaveCount(0);
  await expect(answer.locator('[data-rate="down"]')).toHaveAttribute('aria-pressed', 'true');
  const stats = await (await request.get('/api/v1/stats/ai?days=7')).json();
  const comments = JSON.stringify(stats);
  expect(comments).toContain('[C\'est faux] il manque la date');
});

// ---------- Réglages : on change de rubrique sans recharger la page ----------
test('réglages : changer de rubrique ne recharge pas la page', async ({ page }, ti) => {
  await useTheme(page, 'studio-sombre');
  await page.goto('/settings/apparence');
  await page.evaluate(() => { window.__kept = 1; });
  const mobile = ti.project.name !== 'ordinateur';
  for (const sec of ['profil', 'securite', 'apropos', 'apparence']) {
    if (mobile) await page.goto(`/settings/${sec}`); // sur téléphone, la liste et la rubrique sont deux écrans
    else {
      await page.locator(`a.settings-link[data-section="${sec}"]`).click();
      await expect(page).toHaveURL(new RegExp(`/settings/${sec}$`));
      await expect(page.locator(`a.settings-link[data-section="${sec}"]`)).toHaveAttribute('aria-current', 'page');
      await expect(page.locator('.settings.sec-in')).toHaveCount(1);
      expect(await page.evaluate(() => window.__kept)).toBe(1);
    }
  }
  if (!mobile) await expect(page.locator('.settings-pill')).toBeVisible();
});

// ---------- Apparence : chaque option s'applique tout de suite et se garde ----------
test('apparence : accent, taille du texte, densité, police, arrondi, animations, info-bulles, remise à zéro', async ({ page }) => {
  await useTheme(page, 'studio-clair');
  await page.goto('/settings/apparence');
  await expect(page.locator('[data-look-preview]')).toBeVisible();
  // (si la page est en train de se recharger, on relit au tour suivant)
  const root = (prop) => page.evaluate((p) => getComputedStyle(document.documentElement).getPropertyValue(p).trim(), prop).catch(() => null);
  await page.locator('[data-accent="#22c55e"]').click();
  await expect.poll(() => root('--accent')).toBe('#22c55e');
  await expect(page.locator('[data-accent="#22c55e"]')).toHaveAttribute('aria-checked', 'true');
  await page.locator('[data-look-scale]').fill('1.2');
  await expect.poll(() => root('--ui-scale')).toBe('1.2');
  await page.locator('[data-look-radius]').fill('4');
  await expect.poll(() => root('--radius')).toBe('4px');
  await page.locator('[data-look-density] [data-value="compact"]').click();
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
  await page.locator('[data-look-font] [data-value="serif"]').click();
  await expect(page.locator('html')).toHaveAttribute('data-font', 'serif');
  await page.locator('[data-look-motion] [data-value="aucune"]').click();
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'aucune');
  // la pastille du sélecteur glisse sous le choix
  await expect(page.locator('[data-look-motion] .seg-pill')).toHaveCSS('opacity', '1');
  await page.locator('[data-look-tips]').click();
  await expect(page.locator('[data-look-tips]')).toHaveAttribute('aria-checked', 'false');
  // gardé après rechargement
  await page.reload();
  await expect.poll(() => root('--accent')).toBe('#22c55e');
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'aucune');
  // tout remettre par défaut
  await page.locator('[data-look-reset]').click();
  await page.waitForLoadState('load');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('abm-look')).catch(() => null)).toBe('{}');
  await expect(page.locator('html')).not.toHaveAttribute('data-density', /./);
  await expect(page.locator('html')).not.toHaveAttribute('data-motion', /./);
  // le thème change en fondu (sans erreur) depuis la grille
  await page.locator('.theme-card', { hasText: 'Studio sombre' }).first().click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'studio-sombre');
});

// ---------- Mon profil : l'avatar reste rond dans sa carte, les infos se modifient sur place ----------
test('mon profil : avatar bien placé, infos modifiables sur place, lues par le chat', async ({ page, request }, ti) => {
  const field = { ordinateur: 'job', android: 'location', iphone: 'pronouns' }[ti.project.name] || 'job';
  await request.put('/api/auth/profile', { headers: H, data: { profile: { [field]: '' } } });
  await useTheme(page, 'studio-sombre');
  await page.goto('/settings/profil');
  // bug 0.17.0 : l'aperçu était une boîte carrée qui sortait de la carte et cachait le nom
  const av = page.locator('.profile-preview > .avatar');
  await expect(av).toBeVisible();
  await expect(av).toHaveCSS('position', 'static');
  await expect(av).toHaveCSS('border-radius', '50%');
  await page.waitForTimeout(500); // fin de l'animation d'arrivée (l'avatar grossit en rebondissant)
  expect(await av.evaluate((el) => [el.offsetWidth, el.offsetHeight])).toEqual([112, 112]);
  const [a, card, name] = await Promise.all([av.boundingBox(), page.locator('.profile-card').boundingBox(), page.locator('.profile-who b').boundingBox()]);
  expect(a.x).toBeGreaterThanOrEqual(card.x);
  expect(a.y).toBeGreaterThanOrEqual(card.y);
  expect(a.x + a.width).toBeLessThanOrEqual(card.x + card.width + 1);
  const overlap = !(name.x >= a.x + a.width || name.x + name.width <= a.x || name.y >= a.y + a.height || name.y + name.height <= a.y);
  expect(overlap).toBe(false);

  // Inline Edit : clic → champ, Échap annule, Entrée garde, ✓ « enregistré »
  const row = page.locator(`[data-profile-field="${field}"]`);
  await row.locator('[data-ie-open]').click();
  const input = row.locator('.ie-input');
  await expect(input).toBeFocused();
  await expect(row.locator('[data-ie-save]')).toBeVisible();
  await input.fill('annulé');
  await input.press('Escape');
  await expect(row.locator('.ie-input')).toHaveCount(0);
  await expect(row).not.toContainText('annulé');
  await row.locator('[data-ie-open]').click();
  await row.locator('.ie-input').fill('Lyon 42');
  await row.locator('.ie-input').press('Enter');
  await expect(row.locator('.ie-saved')).toBeVisible();
  await expect(row).toHaveAttribute('data-value', 'Lyon 42');
  await expect(row.locator('.ie-saved')).toHaveCount(0, { timeout: 4000 });
  const r = await (await request.get('/api/auth/profile')).json();
  expect(r.profile[field]).toBe('Lyon 42');
  // un site web invalide est refusé : le champ tremble et reste ouvert
  const web = page.locator('[data-profile-field="website"]');
  await web.locator('[data-ie-open]').click();
  await web.locator('.ie-input').fill('pas un site');
  await web.locator('.ie-input').press('Enter');
  await expect(web).toHaveClass(/invalid/);
  await expect(web.locator('.ie-input')).toBeVisible();
  await web.locator('.ie-input').press('Escape');
  // le nom affiché remplace l'identifiant dans la carte
  const disp = page.locator('[data-profile-field="displayName"]');
  await disp.locator('[data-ie-open]').click();
  await disp.locator('.ie-input').fill(`Paul ${ti.project.name}`);
  await disp.locator('.ie-input').press('Enter');
  await expect(page.locator('[data-profile-name]')).toHaveText(`Paul ${ti.project.name}`);
  // le chat reçoit le profil dans ses consignes
  calls = [];
  await request.put('/api/v1/code-ai', { headers: H, data: { provider: 'ollama', url: fakeUrl, model: 'm', chatEnabled: true, chatModel: 'qwen3' } });
  await page.goto('/chat/new');
  await page.locator('.chat-input').fill('Salut');
  await page.locator('.chat-send').click();
  await expect(page.locator('.chat-msg.assistant [data-answer-bar]').last()).toBeVisible({ timeout: 20_000 });
  expect(calls[0].messages[0].content).toContain('Lyon 42');
  await request.put('/api/auth/profile', { headers: H, data: { profile: { [field]: '', displayName: '' } } });
});

// ---------- À propos : avis 0-10, raccourcis qui s'enfoncent ; Stats : avis et graphique ----------
test('à propos : avis de 0 à 10, raccourcis clavier animés ; stats : avis et activité', async ({ page, request }, ti) => {
  await useTheme(page, 'paul-clair');
  await page.goto('/settings/apropos');
  const nps = page.locator('[data-nps-card]');
  await expect(nps).toBeVisible();
  await nps.locator('[data-nps="9"]').click();
  await expect(nps.locator('[data-nps="9"]')).toHaveAttribute('aria-checked', 'true');
  await expect(nps).toContainText('Fan');
  await nps.locator('[data-nps="3"]').click();
  await expect(nps).toContainText('Pas convaincu');
  await nps.locator('[data-nps-comment]').fill(`trop bien ${ti.project.name}`);
  await nps.locator('[data-nps-send]').click();
  await expect(nps.locator('[data-nps-done]')).toBeVisible();

  const kbd = page.locator('.shortcut-row').first();
  await expect(kbd).toBeVisible();
  if (ti.project.name === 'ordinateur') {
    await page.keyboard.down('Control');
    await expect(kbd.locator('.lk-cap[data-k="control"]')).toHaveClass(/down/);
    await page.keyboard.up('Control');
    await expect(kbd.locator('.lk-cap[data-k="control"]')).not.toHaveClass(/down/);
  }

  await page.goto('/settings/stats');
  await expect(page.locator('[data-area-chart]')).toBeVisible();
  await expect(page.locator('[data-area-chart] path').first()).toBeVisible();
  await expect(page.getByText('Avis sur l\'IA (note de 0 à 10)')).toBeVisible();
  await expect(page.getByText(`trop bien ${ti.project.name}`)).toBeVisible();
  const s = await (await request.get('/api/v1/stats/ai?days=7')).json();
  expect(JSON.stringify(s)).toContain('"nps"');
});

// ---------- boutons « maintenir pour confirmer » et « Effacer » avec annulation ----------
test('corbeille : effacer avec 5 s pour se raviser, vider en maintenant appuyé', async ({ page, request }, ti) => {
  const dir = `v0175-${ti.project.name}-${Date.now()}`;
  for (const n of ['a', 'b']) await request.post('/api/v1/notes', { headers: H, data: { path: `${dir}/${dir}-${n}.md`, content: `# ${n}` } });
  for (const n of ['a', 'b']) await request.delete(`/api/v1/notes/${encodeURIComponent(`${dir}/${dir}-${n}.md`)}`, { headers: H });
  await useTheme(page, 'studio-sombre');
  await page.goto('/trash');
  const rowA = page.locator('.trash-row', { hasText: `${dir}-a` });
  await expect(rowA).toBeVisible();
  // clic → la boîte se ferme, « Effacé · Annuler » ; re-clic → annulé, la ligne reste
  const del = rowA.locator('[data-archive]');
  await del.click();
  await expect(del).toHaveAttribute('data-phase', 'pending');
  await expect(rowA).toHaveClass(/pending-del/);
  await del.click();
  await expect(del).toHaveAttribute('data-phase', 'idle');
  await expect(rowA).not.toHaveClass(/pending-del/);
  // sans annuler : effacé pour de bon après 5 s (le compte à rebours attend tant que la souris est dessus)
  await del.click();
  await page.mouse.move(5, 5);
  await expect(page.locator('.trash-row', { hasText: `${dir}-a` })).toHaveCount(0, { timeout: 9000 });
  // vider : un simple clic ne suffit pas, il faut maintenir
  await page.getByRole('button', { name: 'Vider la corbeille' }).click();
  const hold = page.locator('.modal [data-hold]');
  await expect(hold).toBeVisible();
  await hold.click();
  await page.waitForTimeout(400);
  await expect(page.locator('.trash-row', { hasText: `${dir}-b` })).toBeVisible();
  const box = await hold.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(1500);
  await page.mouse.up();
  await expect(hold).toHaveAttribute('data-state', 'done');
  await expect(page.locator('.trash-row', { hasText: `${dir}-b` })).toHaveCount(0);
});

// ---------- sécurité : solidité du mot de passe ----------
test('sécurité : la solidité du mot de passe se remplit au fil des règles', async ({ page }) => {
  await useTheme(page, 'studio-sombre');
  await page.goto('/settings/securite');
  const pw = page.locator('#pw-new');
  await pw.fill('abc');
  const meter = page.locator('[data-pw-strength]');
  await expect(meter).toBeVisible();
  await expect(page.locator('[data-pw-count]')).toContainText('1');
  await pw.fill('Abcdefghij1!');
  await expect(page.locator('[data-pw-count]')).toContainText('5');
  await expect(page.locator('[data-hold]').first()).toBeVisible(); // « Déconnecter tous les appareils » se maintient
});

// ---------- épingles, info-bulles avec raccourci ----------
test('épingler une note : étoiles, puis en haut de l\'accueil ; info-bulle avec les touches', async ({ page, request }, ti) => {
  const path = `v0175-pins/${ti.project.name}-${Date.now()}.md`;
  await request.post('/api/v1/notes', { headers: H, data: { path, content: '# Épinglée test' } });
  await useTheme(page, 'studio-sombre');
  await page.goto(`/note/${path.split('/').map(encodeURIComponent).join('/')}`);
  const pin = page.locator('[data-bookmark]').first();
  await expect(pin).toBeVisible();
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await expect(pin).toHaveClass(/saved/);
  if (ti.project.name === 'ordinateur') {
    // info-bulle maison : « Modifier » + Ctrl E dessinées
    await page.locator('#mode-btn').hover();
    const tip = page.locator('[data-fx-tip]');
    await expect(tip).toBeVisible();
    await expect(tip.locator('kbd')).toHaveCount(2);
    await expect(tip).not.toContainText('(Ctrl');
  }
  await page.goto('/');
  await expect(page.locator('[data-pinned]')).toContainText('Épinglée test');
  await page.locator('[data-pinned] .result', { hasText: 'Épinglée test' }).click();
  await expect(page).toHaveURL(/v0175-pins/);
  await page.locator('[data-bookmark]').first().click();
  await page.goto('/');
  await expect(page.locator('[data-pinned]')).toHaveCount(0);
});

// ---------- visite guidée : barre de progression et premier pas ----------
test('visite guidée : progression, carte de fin avec un premier pas', async ({ page }) => {
  await useTheme(page, 'studio-sombre');
  await page.goto('/settings/apropos');
  await page.getByRole('button', { name: 'Revoir la visite guidée' }).click();
  const bubble = page.locator('.tour-bubble');
  await expect(bubble).toBeVisible();
  // la carte d'accueil : l'avatar reste rond, pas une boîte flottante
  await expect(bubble.locator('.tour-hero .avatar')).toHaveCSS('position', 'static');
  const w0 = await page.locator('.tour-bar i').evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
  await page.getByRole('button', { name: 'Suivant' }).click();
  await expect.poll(() => page.locator('.tour-bar i').evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a)).toBeGreaterThan(w0);
  for (let i = 0; i < 12 && !(await page.locator('[data-tour-pick]').first().isVisible()); i++) await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-tour-pick]')).toHaveCount(4);
  await page.locator('[data-tour-pick="look"]').click();
  await expect(page.locator('.tour')).toHaveCount(0);
  await expect(page).toHaveURL(/\/settings\/apparence$/);
});
