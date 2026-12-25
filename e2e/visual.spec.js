// Captures de contrôle : chaque écran sur ordinateur, iPhone et Android, en clair et en sombre.
// Les images (dossier captures/) sont regardées à l'œil avant chaque version ; le fichier
// captures/<appareil>/mise-en-page.json liste ce qui dépasse de l'écran ou ne s'affiche pas.
import fs from 'node:fs';
import http from 'node:http';
import { test, expect } from '@playwright/test';

const H = { 'X-ABM': '1' };
const dir = (pn) => { const d = `captures/${pn}`; fs.mkdirSync(d, { recursive: true }); return d; };
const theme = (page, t) => page.addInitScript((th) => { localStorage.setItem('abm-theme', th); localStorage.setItem('abm-theme-v10', '1'); }, t);
const settle = (page) => page.waitForTimeout(700);

// Ce qui sort de l'écran (à droite ou à gauche) et les zones vides suspectes.
async function layout(page) {
  return page.evaluate(() => {
    const W = innerWidth;
    const out = { width: W, scrollWidth: document.documentElement.scrollWidth, overflow: [], zero: [] };
    const clipped = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o !== 'visible') return true; } return false; };
    const label = (el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${el.classList.length ? `.${[...el.classList].slice(0, 3).join('.')}` : ''}`;
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.position === 'fixed' && cs.opacity === '0') continue;
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      if ((r.right > W + 1 || r.left < -1) && !clipped(el)) out.overflow.push({ el: label(el), left: Math.round(r.left), right: Math.round(r.right) });
    }
    // grands blocs de mise en page présents mais sans taille
    for (const sel of ['main', '.main', '.chat-view', '.chat-input', '.sidebar.left', '.topbar', '.bottom-nav']) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
      if (cs.display !== 'none' && (r.width < 2 || r.height < 2)) out.zero.push(sel);
    }
    out.overflow = out.overflow.slice(0, 20);
    return out;
  });
}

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
        { title: 'Annecy (Wikipédia)', url: 'https://fr.wikipedia.org/wiki/Annecy', content: 'Annecy est une commune de Haute-Savoie.' },
        { title: 'Météo Annecy', url: 'https://meteo.example/annecy', content: 'Neige demain.' },
      ] }));
    }
    if (u.pathname === '/api/chat') {
      const msgs = JSON.parse(body).messages;
      const docs = /documents/.test(msgs.at(-1).content);
      const text = /^You write web search queries/.test(msgs[0].content) ? 'Annecy'
        : docs ? 'Voici ta présentation et ton budget :\n\n```markdown file=Cours/Réseaux.slides.md\n# Les réseaux\n\nBac Pro CIEL\n---\n# Le modèle OSI\n\n- 7 couches\n- de la prise au navigateur\n---\n# Fin\n```\n\n```csv file=Budget/Ski.csv\nposte,montant,payé\nForfait,45,oui\nLocation skis,120,non\nRepas,30,oui\n```\n'
        : 'Annecy est en **Haute-Savoie** [1], et il devrait neiger demain [2].\n\n- Lac d\'Annecy\n- Vieille ville\n\n```js\nconsole.log("Annecy");\n```';
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      res.write(`${JSON.stringify({ message: { role: 'assistant', content: text }, done: false })}\n`);
      return res.end(`${JSON.stringify({ message: { content: '' }, done: true })}\n`);
    }
    res.writeHead(404); res.end('{}');
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  fakeUrl = `http://127.0.0.1:${fake.address().port}`;
});
test.afterAll(async () => { await new Promise((r) => fake.close(r)); });

test.describe('captures sans connexion', () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test('connexion', async ({ page }, ti) => {
    const d = dir(ti.project.name);
    await page.goto('/'); await settle(page);
    await page.screenshot({ path: `${d}/connexion.png` });
    const l = await layout(page);
    fs.writeFileSync(`${d}/connexion.json`, JSON.stringify(l, null, 1));
    console.log(`[mise-en-page ${ti.project.name}] connexion ${JSON.stringify(l)}`);
    expect(l.scrollWidth).toBeLessThanOrEqual(l.width + 1);
  });
});

test('captures de chaque écran', async ({ page, request }, ti) => {
  test.setTimeout(300_000);
  const pn = ti.project.name;
  const phone = pn !== 'ordinateur';
  const d = dir(pn);
  const report = {};
  const shot = async (name) => {
    await settle(page);
    await page.screenshot({ path: `${d}/${name}.png` });
    report[name] = await layout(page);
  };
  await request.put('/api/v1/code-ai', { headers: H, data: { provider: 'ollama', url: fakeUrl, model: 'm', chatEnabled: true, chatModel: 'llama3.1:8b', webUrl: fakeUrl } });
  const board = `Tableau ${pn}.board.json`;
  await request.put(`/api/v1/files/${encodeURIComponent(board)}`, { headers: H, data: { content: JSON.stringify({ title: 'Refonte du site', columns: [
    { name: 'Backlog', cards: [{ title: 'Choisir les couleurs', priority: 'low', area: 'Design', people: ['Paul'] }] },
    { name: 'À faire', cards: [{ title: 'Page d\'accueil', priority: 'high', area: 'Front', project: 'Site', people: ['Paul', 'Léa'] }, { title: 'Formulaire de contact', priority: 'medium' }] },
    { name: 'En cours', cards: [{ title: 'Connexion', priority: 'urgent', area: 'Backend', people: ['Tom'] }] },
    { name: 'À vérifier' }, { name: 'Fait', cards: [{ title: 'Nom de domaine', priority: 'low' }] },
  ] }) } });

  for (const t of ['studio-clair', 'studio-sombre']) {
    const k = t === 'studio-clair' ? 'clair' : 'sombre';
    await theme(page, t);
    await page.goto('/'); await shot(`accueil-${k}`);
    await page.goto('/note/Bienvenue.md'); await shot(`note-${k}`);
    await page.goto('/settings'); await shot(`reglages-${k}`);
    await page.goto('/settings/plus'); await shot(`reglages-ia-${k}`);
    await page.goto('/settings/stats'); await shot(`stats-${k}`);
    await page.goto('/settings/comptes'); await shot(`comptes-${k}`);
    await page.goto(`/file/${encodeURIComponent(board)}`); await shot(`tableau-projet-${k}`);
    await page.goto('/chat/new'); await shot(`chat-vide-${k}`);
  }

  // une vraie conversation (avec recherche web), en clair
  await theme(page, 'studio-clair');
  await page.goto('/chat/new');
  const web = page.locator('[data-chat-web]');
  if ((await web.getAttribute('aria-pressed')) !== 'true') await web.click();
  await page.locator('.chat-input').fill(`C'est où Annecy ? ${pn}`);
  await page.locator('.chat-send').click();
  await expect(page.locator('.chat-msg.assistant').last()).toContainText('Haute-Savoie');
  await shot('chat-conversation');
  await page.locator('[data-composer-plus]').click();
  await shot('chat-menu-plus');
  await page.keyboard.press('Escape');

  // le chat occupe toute la largeur (plus de bande vide à droite)
  const gap = await page.evaluate(() => innerWidth - document.querySelector('.chat-view').getBoundingClientRect().right);
  expect(gap).toBeLessThan(2);

  // menu d'une discussion
  if (phone) await page.locator('.chat-back').click();
  const item = page.locator('.chat-item').first();
  await expect(item).toBeVisible();
  if (!phone) {
    await item.click({ button: 'right' });
  } else {
    const b = await item.boundingBox();
    const at = { pointerType: 'touch', isPrimary: true, bubbles: true, clientX: b.x + 20, clientY: b.y + b.height / 2 };
    await item.dispatchEvent('pointerdown', at);
    await page.waitForTimeout(700);
    await item.dispatchEvent('pointerup', at);
  }
  await expect(page.getByRole('menu', { name: 'Options du chat' })).toBeVisible();
  await shot('chat-menu');
  await page.keyboard.press('Escape');

  // v0.13.2 : documents de l'IA (aperçu diapos + tableur), barre sous la réponse, avis 👎, stats IA, recherche des réglages
  await page.goto('/chat/new');
  await page.locator('.chat-input').fill(`Fais-moi des documents ${pn}`);
  await page.locator('.chat-send').click();
  const docAnswer = page.locator('.chat-msg.assistant').last();
  await expect(docAnswer.locator('[data-ai-doc]')).toHaveCount(2);
  await docAnswer.locator('[data-ai-doc]').first().scrollIntoViewIfNeeded();
  await shot('chat-documents-diapos');
  await docAnswer.locator('[data-ai-doc]').last().scrollIntoViewIfNeeded();
  await shot('chat-documents-tableur');
  await docAnswer.locator('[data-rate="down"]').click();
  await expect(docAnswer.locator('[data-answer-feedback]')).toBeVisible();
  // v0.17.8 : la note de 0 à 10 d'abord, puis le commentaire apparaît
  await docAnswer.locator('[data-answer-feedback] [data-nps="6"]').click();
  await docAnswer.locator('[data-answer-feedback] textarea').fill('Il manque le prix des chaussures');
  await docAnswer.locator('[data-answer-feedback]').scrollIntoViewIfNeeded();
  await shot('chat-avis-commentaire');
  await docAnswer.locator('[data-feedback-send]').click();
  await expect(docAnswer.locator('[data-answer-comment]')).toBeVisible();
  await docAnswer.locator('[data-ai-modify]').last().click();
  await expect(page.locator('[data-edit-doc]')).toBeVisible();
  await shot('chat-modifier-avec-ia');
  for (const t of ['studio-clair', 'studio-sombre']) {
    await theme(page, t);
    await page.goto('/settings/stats');
    await page.locator('[data-ai-stats]').scrollIntoViewIfNeeded();
    await shot(`stats-ia-${t === 'studio-clair' ? 'clair' : 'sombre'}`);
  }
  await page.goto('/settings');
  await page.locator('[data-settings-find]').fill('ia');
  await shot('reglages-recherche');

  fs.writeFileSync(`${d}/mise-en-page.json`, JSON.stringify(report, null, 1));
  // résumé lisible dans le journal de la CI : ce qui dépasse de l'écran, écran par écran
  for (const [name, l] of Object.entries(report)) console.log(`[mise-en-page ${pn}] ${name} ${JSON.stringify({ width: l.width, scrollWidth: l.scrollWidth, overflow: l.overflow, zero: l.zero })}`);
  // rien ne doit faire défiler la page sur le côté
  for (const [name, l] of Object.entries(report)) expect(l.scrollWidth, name).toBeLessThanOrEqual(l.width + 1);
});
