// v0.12 : barre de saisie (effort, fichiers joints, menu +), recherche web avec logos, tableau de projet,
// sankeys et tokens dans Stats, tableau des comptes, icône de réflexion au choix.
import http from 'node:http';
import { test, expect } from '@playwright/test';

const H = { 'X-ABM': '1' };
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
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
        { title: 'Lac', url: 'https://lac.example/annecy', content: 'Le lac.' },
      ] }));
    }
    if (u.pathname === '/api/chat') {
      const msgs = JSON.parse(body).messages;
      const all = msgs.map((m) => m.content).join('\n');
      if (/^You write web search queries/.test(msgs[0].content)) {
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
        return res.end(`${JSON.stringify({ message: { role: 'assistant', content: 'neige Annecy' }, done: true })}\n`);
      }
      const effort = /Effort: quick/.test(all) ? 'rapide' : /Effort: thorough/.test(all) ? 'poussé' : 'normal';
      const joint = /Fichier joint : courses\.txt/.test(all) && /beurre salé/.test(all) ? 'oui' : 'non';
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      res.write(`${JSON.stringify({ message: { role: 'assistant', content: `Effort ${effort}, fichier lu : ${joint}.` }, done: false })}\n`);
      return res.end(`${JSON.stringify({ message: { content: '' }, done: true })}\n`);
    }
    res.writeHead(404); res.end('{}');
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  fakeUrl = `http://127.0.0.1:${fake.address().port}`;
});
test.afterAll(async () => { await new Promise((r) => fake.close(r)); });

test('chat : effort Rapide / Poussé, fichier joint, menu +, menu des modèles', async ({ page, request }, ti) => {
  await request.put('/api/v1/code-ai', { headers: H, data: { provider: 'ollama', url: fakeUrl, model: 'm', chatEnabled: true, chatModel: 'llama3.1:8b', webUrl: fakeUrl } });
  await page.goto('/chat/new');
  const composer = page.locator('[data-composer]');
  await expect(composer).toBeVisible();
  // v0.17.8 : nouvelle zone de message : pas de <select>, l'effort est dans le menu « mode »
  await expect(composer.locator('select')).toHaveCount(0);
  const effort = async (v) => { await composer.locator('[data-composer-mode]').click(); await composer.locator(`.effort-opt[data-effort="${v}"]`).click(); };
  await composer.locator('[data-composer-mode]').click();
  await expect(composer.locator('.effort-opt')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(composer.locator('.cp-menu-mode')).toHaveClass(/hide/);

  // menu + : joindre, lire, créer
  await composer.locator('[data-composer-plus]').click();
  const plusMenu = composer.locator('.cp-menu-plus');
  await expect(plusMenu.getByRole('menuitem', { name: /Joindre un fichier/ })).toBeVisible();
  await expect(plusMenu.getByRole('menuitem', { name: /Joindre une image/ })).toBeVisible();
  await expect(plusMenu.getByRole('menuitem', { name: /Tableau de projet/ })).toBeVisible();
  await expect(plusMenu.getByRole('menuitem', { name: /Code ou page web/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(plusMenu).toHaveClass(/hide/);
  // menu des modèles : ceux du fournisseur (le faux Ollama en liste)
  await composer.locator('[data-composer-model]').click();
  await expect(composer.locator('.cp-models [data-model]').first()).toBeVisible();
  await page.keyboard.press('Escape');
  // interrupteur « Mes notes » (allumé par défaut, se coupe et se rallume)
  const notesBtn = composer.locator('[data-chat-notes]');
  await expect(notesBtn).toBeVisible();
  await expect(notesBtn).toHaveAttribute('aria-pressed', 'true');
  await notesBtn.click();
  await expect(notesBtn).toHaveAttribute('aria-pressed', 'false');
  await notesBtn.click();
  await expect(notesBtn).toHaveAttribute('aria-pressed', 'true');

  // Rapide + un fichier texte joint
  await effort('low');
  await expect(composer.locator('[data-composer-mode]')).toHaveAttribute('data-mode', 'low');
  await composer.locator('[data-composer-mode]').click();
  await expect(composer.locator('.effort-opt[data-effort="low"]')).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await composer.locator('[data-attach-input]').setInputFiles({ name: 'courses.txt', mimeType: 'text/plain', buffer: Buffer.from('pain\nbeurre salé\n') });
  await expect(composer.locator('.composer-chip', { hasText: 'courses.txt' })).toBeVisible();
  await page.locator('.chat-input').fill(`Qu'est-ce qui manque ? ${ti.project.name}`);
  await page.locator('.chat-send').click();
  await expect(page.locator('.chat-msg.assistant').last()).toContainText('Effort rapide, fichier lu : oui.');
  await expect(page.locator('.chat-msg.user').last().locator('.chat-attach')).toContainText('courses.txt');
  await expect(composer.locator('.composer-chip')).toHaveCount(0);

  // Poussé : cherche aussi sur le web, avec les logos des sites
  await effort('high');
  await page.locator('.chat-input').fill(`Il neige à Annecy ? ${ti.project.name}`);
  await page.locator('.chat-send').click();
  const answer = page.locator('.chat-msg.assistant').last();
  await expect(answer).toContainText('Effort poussé');
  await expect(answer.locator('.ai-web-head .fav').first()).toBeVisible();
  await expect(answer.locator('[data-web-query]').first()).toBeAttached();
  // on revient à Rapide pour les autres tests
  await effort('low');
});

test('tableau de projet : tickets, ajout, changement de colonne au clavier', async ({ page, request }, ti) => {
  const p = `kanban-${ti.project.name}-${Date.now()}/Site.board.json`;
  const board = { title: 'Site web', columns: [{ name: 'À faire', cards: [{ id: 'T-1', title: 'Logo', priority: 'high', people: ['Paul'] }] }, { name: 'En cours' }, { name: 'Fait' }] };
  expect((await request.put(`/api/v1/files/${enc(p)}`, { headers: H, data: { content: JSON.stringify(board) } })).ok()).toBeTruthy();
  await page.goto(`/file/${enc(p)}`);
  await expect(page.locator('.board-col')).toHaveCount(3);
  await expect(page.locator('[data-card="T-1"]')).toContainText('Logo');

  await page.locator('[data-board-add]').click();
  await page.locator('#board-card-title').fill('Menu du haut');
  await page.locator('#board-card-prio').selectOption('urgent');
  await page.locator('[data-board-save]').click();
  await expect(page.locator('.board-col').first().locator('.board-card')).toHaveCount(2);

  await page.locator('[data-card="T-1"]').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.board-col').nth(1).locator('[data-card="T-1"]')).toBeVisible();
  await expect.poll(async () => {
    const r = await request.get(`/api/v1/files/${enc(p)}`, { headers: H });
    const b = JSON.parse((await r.json()).content);
    // tant que l'éditeur n'a pas enregistré, le fichier est celui du départ
    return [(b.columns[0]?.cards || []).map((c) => c.title).join(','), (b.columns[1]?.cards || []).map((c) => c.id).join(',')];
  }, { timeout: 10_000 }).toEqual(['Menu du haut', 'T-1']);
});

test('réglages : sankeys et tokens dans Stats, comptes en tableau, icône de réflexion', async ({ page, request }, ti) => {
  await page.goto('/settings/stats');
  const sk = page.locator('[data-sankey]');
  await expect(sk).toBeVisible();
  await expect(sk.locator('[data-sankey-tab]')).toHaveCount(3);
  await sk.locator('[data-sankey-tab="tags"]').click();
  await expect(sk.locator('[data-sankey-tab="tags"]')).toHaveAttribute('aria-selected', 'true');
  const tok = page.locator('[data-tokens]');
  await expect(tok.locator('[data-tokens-total]')).toBeVisible();
  await tok.locator('[data-tokens-view="week"]').click();
  await expect(tok.locator('.tok-cells i')).toHaveCount(168);

  if (ti.project.name === 'ordinateur') {
    // le tableau apparaît dès qu'il y a un autre compte
    const who = `tableau-${Date.now().toString(36)}`;
    expect((await request.post('/api/v1/members', { headers: H, data: { username: who } })).ok()).toBeTruthy();
    await page.goto('/settings/comptes');
    const table = page.locator('[data-members-table]');
    await expect(table).toBeVisible();
    await page.locator('[data-members-search]').fill(who);
    await expect(table.locator('tbody tr.member-row')).toHaveCount(1);
    await page.locator('[data-members-search]').fill('personne-qui-n-existe-pas');
    await expect(table.locator('tbody tr.member-row')).toHaveCount(0);
    const { members } = await (await request.get('/api/v1/members', { headers: H })).json();
    const m = members.find((x) => x.username === who);
    if (m) await request.delete(`/api/v1/members/${m.id}`, { headers: H });
  }

  await page.goto('/settings/apparence');
  const opt = page.locator('[data-think-icon="infinity"]');
  await expect(opt).toBeVisible();
  await opt.click();
  await expect(opt).toHaveAttribute('aria-checked', 'true');
  expect(await page.evaluate(() => localStorage.getItem('abm-think-icon'))).toBe('infinity');
  await page.locator('[data-think-icon="auto"]').click();
});
