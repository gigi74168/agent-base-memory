// v0.18.5 : les 5 thèmes appliqués partout. Chaque thème parcourt les écrans principaux (notes, éditeurs,
// réglages, chat, assistant, partage, connexion…) et on y cherche ce qui n'a pas suivi : une surface claire
// oubliée en thème sombre, une surface sombre en thème clair, un texte illisible sur son fond.
// SHOTS=dossier : garde aussi une capture de chaque écran.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { seedEditors } from './demo-content.mjs';

test.use({ actionTimeout: 8000 });
const H = { 'X-ABM': '1' };
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
const THEMES = { 'studio-clair': true, 'studio-sombre': false, obsidian: false, oled: false, galet: false }; // clair ?
const F = '```';
const ANSWER = `Voici ce que j'ai trouvé dans tes **notes** [1], avec un [lien](https://exemple.fr) et du \`code\`.

> Une citation courte.

- [x] Réserver le train
- [ ] Choisir l'hôtel

${F}js
// une boucle toute simple
const total = [1, 2, 3].map((n) => n * 2);
${F}

${F}csv file=Budget/Rome.csv
poste,montant
Train,120
Hôtel,310
${F}

${F}questionnaire
{"title":"Ton voyage","questions":[{"q":"Tu pars avec qui ?","options":["Seul","En famille"]},{"q":"Quand ?","options":["En mai","En juin"]}]}
${F}

${F}artifact title="Budget"
<!doctype html><html><body style="margin:0;font:16px sans-serif"><h1>Budget</h1></body></html>
${F}
`;
const cube = () => {
  const v = [[0, 0, 0], [20, 0, 0], [20, 20, 0], [0, 20, 0], [0, 0, 20], [20, 0, 20], [20, 20, 20], [0, 20, 20]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return Buffer.from(`solid c\n${f.map((t) => `facet normal 0 0 0\nouter loop\n${t.map((i) => `vertex ${v[i].join(' ')}`).join('\n')}\nendloop\nendfacet`).join('\n')}\nendsolid c\n`);
};

let ids = null;
let before = null;
async function seed(request) {
  if (ids) return ids;
  before = await (await request.get('/api/v1/code-ai')).json();
  await request.put('/api/v1/code-ai', { headers: H, data: { provider: 'ollama', url: 'http://127.0.0.1:9', model: 'm', chatEnabled: true, chatModel: 'llama3.1:8b' } });
  await seedEditors(request);
  await request.put(`/api/v1/files/${enc('projets/Site.board.json')}`, { headers: H, data: { content: JSON.stringify({ title: 'Refonte du site', columns: [
    { name: 'À faire', cards: [{ title: 'Page d\'accueil', priority: 'high', area: 'Front', project: 'Site', people: ['Paul', 'Léa'] }, { title: 'Formulaire', priority: 'medium' }, { title: 'Idées', priority: 'low' }] },
    { name: 'En cours', cards: [{ title: 'Connexion', priority: 'urgent', area: 'Backend', people: ['Tom'] }] }, { name: 'Fait' }] }) } });
  await request.post(`/api/v1/files?path=${encodeURIComponent('documents/Cube.stl')}`, { headers: { ...H, 'Content-Type': 'application/octet-stream' }, data: cube() });
  const pdf = await PDFDocument.create(); const font = await pdf.embedFont(StandardFonts.Helvetica);
  pdf.addPage([595, 842]).drawText('Rapport de test', { x: 60, y: 760, size: 28, font });
  await request.post(`/api/v1/files?path=${encodeURIComponent('documents/Rapport.pdf')}`, { headers: { ...H, 'Content-Type': 'application/pdf' }, data: Buffer.from(await pdf.save()) });
  const chat = await (await request.post('/api/v1/chats', { headers: H, data: { title: 'Voyage à Rome', messages: [
    { role: 'user', content: 'Prépare mon week-end à Rome' },
    { role: 'assistant', content: ANSWER, thought: { ms: 3200, text: 'Je regarde **les notes** puis je compare les `prix`.', steps: ['Cherche dans ta base', 'Écrit la réponse'] },
      search: { queries: [{ q: 'train Paris Rome', n: 2 }, { q: 'hôtel Rome mai', n: 1 }], sources: [{ title: 'Trains de nuit', url: 'https://trains.example/rome', q: 'train Paris Rome' }, { title: 'Où dormir', url: 'https://hotels.example/rome', q: 'hôtel Rome mai' }] } },
  ] } })).json();
  const share = await (await request.post('/api/v1/shares', { headers: H, data: { path: 'projets', type: 'folder', mode: 'read', pin: '4821' } })).json();
  ids = { chat: chat.id, share: share.id };
  return ids;
}

// les autres tests partagent ce serveur : l'IA et le partage reviennent comme avant
test.afterAll(async ({ request }) => {
  if (!ids) return;
  const { provider, url, model, chatEnabled, chatModel } = before;
  await request.put('/api/v1/code-ai', { headers: H, data: { provider, url, model, chatEnabled, chatModel } });
  await request.delete(`/api/v1/shares/${ids.share}`, { headers: H });
  await request.delete(`/api/v1/chats/${ids.chat}`, { headers: H });
});

// Ce qui détonne à l'écran, vu par le navigateur.
const audit = (page, light) => page.evaluate((isLight) => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 1;
  const g = cv.getContext('2d', { willReadFrequently: true });
  const memo = new Map();
  const rgba = (c) => {
    if (!memo.has(c)) { g.clearRect(0, 0, 1, 1); g.fillStyle = c; g.fillRect(0, 0, 1, 1); const d = g.getImageData(0, 0, 1, 1).data; memo.set(c, [d[0], d[1], d[2], d[3] / 255]); }
    return memo.get(c);
  };
  const lum = (c) => { const [r, v, b] = c.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * v + 0.0722 * b; };
  const over = (t, u) => [0, 1, 2].map((i) => t[i] * t[3] + u[i] * (1 - t[3])).concat(1);
  const probe = document.createElement('i'); document.body.append(probe);
  const token = (n) => { probe.style.color = `var(${n})`; return rgba(getComputedStyle(probe).color).join(); };
  // les seules grandes surfaces qui ont le droit d'être à l'envers du thème : celles que le thème a choisies
  const meant = new Set(['--accent', '--accent-2', '--ink', '--bubble-bg', '--switch-on', '--ok', '--warn', '--danger', '--info'].map(token));
  probe.remove();
  // les documents gardent leur papier blanc ; une photo ou une page web a ses propres couleurs ; un aperçu montre un autre thème ;
  // le remplissage d'un bouton à maintenir est découpé tant qu'on n'appuie pas
  const DOCS = '.pdf-page, .dx-page, iframe, img, svg, canvas, video, .qr, .html-slide, .preview[data-theme], .avatar, .fav, .accent-swatch, .avatar-swatch, .stats-bars, .tok-cells, .dz-badge, .hc-fill';
  // à l'envers exprès, mais leur texte est vérifié comme les autres : messages, info-bulles, boutons pleins en plein fondu
  const FLIPPED = '.toast, .fx-tip, .btn.primary';
  const name = (el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${[...el.classList].slice(0, 3).map((c) => `.${c}`).join('')}`;
  const seen = (el, r) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const ground = (el) => { // le fond vraiment vu derrière un élément
    const stack = [];
    for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e); if (/gradient/.test(s.backgroundImage) && !/^radial-gradient/.test(s.backgroundImage)) return null; const c = rgba(s.backgroundColor); if (c[3] > 0) stack.push(c); if (c[3] === 1) break; }
    return stack.reduceRight((u, t) => over(t, u), isLight ? [255, 255, 255, 1] : [0, 0, 0, 1]);
  };
  const surfaces = []; const texts = [];
  for (const el of document.querySelectorAll('body, body *')) {
    if (el.closest(DOCS)) continue;
    const r = el.getBoundingClientRect();
    if (!seen(el, r)) continue;
    const s = getComputedStyle(el);
    const bg = rgba(s.backgroundColor);
    if (bg[3] > 0.6 && r.width * r.height > 1500 && !meant.has(bg.join()) && !el.closest(FLIPPED)) {
      const l = lum(bg);
      if (isLight ? l < 0.25 : l > 0.25) surfaces.push(`${name(el)} ${s.backgroundColor}`);
    }
    // texte : l'élément porte lui-même des lettres
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) || el.closest(':disabled, [aria-disabled="true"], [aria-hidden="true"]')) continue;
    if (s.color === 'rgba(0, 0, 0, 0)' || r.width < 4) continue;
    let o = 1; for (let e = el; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity);
    if (o < 0.95) continue; // éléments volontairement discrets
    const under = ground(el); if (!under) continue;
    const fg = over(rgba(s.color), under);
    const [a, b] = [lum(fg), lum(under)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    if (ratio < 4.5) texts.push(`${name(el)} « ${el.textContent.trim().slice(0, 24)} » ${ratio.toFixed(2)}`);
  }
  return { surfaces: [...new Set(surfaces)], texts: [...new Set(texts)] };
}, light);

for (const [theme, light] of Object.entries(THEMES)) {
  test(`${theme} : aucun écran oublié`, async ({ page, request, browser }, ti) => {
    test.setTimeout(240_000);
    const { chat, share } = await seed(request);
    const phone = ti.project.name !== 'ordinateur';
    // l'appareil est réglé à l'envers du thème : rien ne doit plus le suivre
    await page.emulateMedia({ colorScheme: light ? 'dark' : 'light', reducedMotion: 'reduce' });
    const init = ([t]) => { localStorage.setItem('abm-theme', t); localStorage.setItem('abm-tour-done', 'true'); localStorage.setItem('abm-open', '["projets","documents"]'); };
    await page.addInitScript(init, [theme]);
    const bad = [];
    const look = async (name, p = page) => {
      await p.waitForTimeout(500);
      if (process.env.SHOTS) { const d = `${process.env.SHOTS}/${ti.project.name}`; fs.mkdirSync(d, { recursive: true }); await p.screenshot({ path: `${d}/${name}-${theme}.png` }); }
      expect(await p.evaluate(() => document.documentElement.dataset.theme), name).toBe(theme);
      const a = await audit(p, light);
      bad.push(...a.surfaces.map((x) => `${name} : surface ${x}`), ...a.texts.map((x) => `${name} : texte ${x}`));
      expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${name} déborde`).toBeLessThanOrEqual(1);
    };
    const see = async (url, name, ready) => { await page.goto(url); if (ready) await expect(page.locator(ready).first()).toBeVisible(); await look(name); };

    await see('/', 'accueil', '.home-hero, .doc');
    await see('/note/Bienvenue.md', 'note', 'article.md');
    await page.evaluate(() => localStorage.setItem('abm-mode', '"edit"'));
    await see(`/note/${enc('projets/Réseau du stage.md')}`, 'edition', '.cm-content, .editor');
    await page.evaluate(() => localStorage.setItem('abm-mode', '"read"'));
    await see('/browse/documents', 'explorateur', '.exp-item');
    await see('/search?q=stage', 'recherche', '.input');
    await see('/trash', 'corbeille');
    await see(`/file/${enc('projets/sauvegarde.py')}`, 'code', '.cm-content');
    await page.locator('.ai-open-btn').first().click(); await look('assistant-code');
    await see(`/file/${enc('documents/Budget.csv')}`, 'tableur', '.grid td');
    await page.locator('td[data-r="2"][data-c="1"]').click(); await look('tableur-selection');
    await see(`/file/${enc('documents/Compte rendu.html')}`, 'document', '.doc-page');
    await see(`/file/${enc('projets/Site.board.json')}`, 'kanban', '.board-card');
    await see(`/note/${enc('projets/Oral de stage.slides.md')}`, 'diapos', '.slide');
    await see(`/file/${enc('documents/Rapport.pdf')}`, 'pdf', '.pdf-canvas');
    await see(`/file/${enc('documents/Cube.stl')}`, 'modele3d', '.model-stage');
    await page.goto('/graph'); await page.waitForTimeout(1500); await look('carte');
    await see('/chat/new', 'chat-vide', '.chat-welcome');
    await page.locator('[data-composer-plus], .cp-plus').first().click(); await look('chat-menu');
    await see(`/chat/${chat}`, 'chat', '.chat-msg.assistant');
    await page.locator('.ai-think-head').first().click(); await page.locator('.ai-web-head').first().click();
    await page.locator('.ai-think-head').first().scrollIntoViewIfNeeded(); await look('chat-reflexion');
    await page.locator('.ai-ask').first().scrollIntoViewIfNeeded(); await look('chat-questionnaire');
    await page.locator('.ai-artifact').first().scrollIntoViewIfNeeded(); await look('chat-mini-page');
    for (const s of ['apparence', 'profil', 'son', 'editeur', 'securite', 'plus', 'agents', 'memoire', 'partages', 'comptes', 'internet', 'stats', 'apropos']) await see(`/settings/${s}`, `reglages-${s}`, '.settings');
    // visite guidée, puis un message et une info-bulle
    await page.getByRole('button', { name: 'Revoir la visite guidée' }).click(); await expect(page.locator('.tour-bubble')).toBeVisible(); await look('visite');
    await page.goto('/note/Bienvenue.md'); await expect(page.locator('article.md')).toBeVisible();
    await page.evaluate(async () => { const { toast } = await import('/js/ui.js'); toast('Note enregistrée'); toast('Le serveur ne répond pas', { err: true }); });
    await look('messages');
    if (!phone) {
      await see('/note/Bienvenue.md', 'note-2', 'article.md');
      await page.locator('.tree-item[data-ctx-path], .tree-item.is-note, .tree-item').first().click({ button: 'right' }); await look('menu');
      await page.keyboard.press('Escape'); await page.keyboard.press('Control+k'); await look('palette');
      await page.keyboard.press('Escape');
    } else { await page.goto('/'); await page.locator('.bottom-nav [data-nav="files"]').click(); await look('tiroir'); }
    // sans compte : connexion, puis un partage
    const ctx = await browser.newContext({ ...ti.project.use, storageState: { cookies: [], origins: [] }, colorScheme: light ? 'dark' : 'light', reducedMotion: 'reduce' });
    await ctx.addInitScript(init, [theme]);
    const p2 = await ctx.newPage();
    await p2.goto('/'); await expect(p2.locator('.auth-card')).toBeVisible(); await look('connexion', p2);
    await p2.goto(`/s/${share}`); await expect(p2.locator('.auth-card, .share-app').first()).toBeVisible(); await look('partage-code', p2);
    await p2.goto('/oauth/authorize?client_id=inconnu'); await expect(p2.locator('.auth-card')).toBeVisible(); await look('connexion-mcp', p2);
    await ctx.close();
    expect(bad).toEqual([]);
  });
}

test('premier lancement : les 5 thèmes', async ({ browser }, ti) => {
  test.setTimeout(120_000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abm-themes-'));
  const quiet = { log() {}, info() {}, warn() {}, error() {} };
  const app = await createApp(loadConfig({ DATA_DIR: dir, SETUP_TOKEN: 'code-install', GIT_HISTORY: 'false' }), { log: quiet });
  const srv = app.app.listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
  const bad = [];
  for (const [theme, light] of Object.entries(THEMES)) {
    const ctx = await browser.newContext({ ...ti.project.use, storageState: { cookies: [], origins: [] }, reducedMotion: 'reduce' });
    await ctx.addInitScript((t) => localStorage.setItem('abm-theme', t), theme);
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${srv.address().port}/`);
    for (const [k, name] of [[0, 'bienvenue'], [1, 'reglages'], [2, 'structure'], [3, 'compte']]) {
      if (k) await page.getByRole('button', { name: k === 1 ? 'Commencer' : 'Continuer' }).click();
      await page.waitForTimeout(500);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${ti.project.name}/debut-${name}-${theme}.png` });
      const a = await audit(page, light);
      bad.push(...a.surfaces.map((x) => `${theme} ${name} : surface ${x}`), ...a.texts.map((x) => `${theme} ${name} : texte ${x}`));
    }
    await ctx.close();
  }
  srv.close(); await app.close(); fs.rmSync(dir, { recursive: true, force: true });
  expect(bad).toEqual([]);
});

test('barre du navigateur, anciens thèmes et réglages d\'Apparence par-dessus', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.addInitScript(() => { if (!sessionStorage.getItem('fait')) { localStorage.setItem('abm-theme', 'paul'); sessionStorage.setItem('fait', '1'); } });
  const html = page.locator('html');
  const root = (v) => page.evaluate((k) => getComputedStyle(document.documentElement).getPropertyValue(k).trim(), v);
  await page.goto('/settings/apparence');
  await expect(html).toHaveAttribute('data-theme', 'studio-clair');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#f4f4f5');
  // l'appareil passe en sombre : le thème ne bouge plus
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'studio-clair');
  await expect(page.locator('.theme-card')).toHaveCount(5);
  for (const id of Object.keys(THEMES)) {
    await page.locator(`.theme-card[data-theme-id="${id}"]`).click();
    await expect(html).toHaveAttribute('data-theme', id);
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', await root('--bg'));
  }
  // accent, arrondi, contraste et ombres restent prioritaires sur le thème (Galet, ici)
  await page.locator('[data-accent="#eab308"]').click();
  await expect.poll(() => root('--accent')).toBe('#eab308');
  await expect(page.locator('.btn.primary, .apv-btn').first()).toHaveCSS('background-color', 'rgb(234, 179, 8)');
  await expect(page.locator('.apv-btn')).toHaveCSS('color', 'rgb(17, 17, 17)');
  await page.locator('[data-look-radius]').fill('2');
  await expect.poll(() => root('--radius-ctl')).toBe('1px');
  await page.locator('[data-look-contrast] [data-value="fort"]').click();
  await expect.poll(async () => (await root('--text-2')) === (await root('--text'))).toBe(true);
  await page.locator('[data-look-shadow] [data-value="aucune"]').click();
  await expect.poll(() => root('--shadow-l')).toBe('none');
  await page.locator('[data-look-font] [data-value="mono"]').click();
  await expect(page.locator('.ap-cat-h').first()).toHaveCSS('font-family', /JetBrains Mono/);
});

test('page de rendu : ?theme= accepte aussi les anciens noms', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  for (const [asked, got] of [['galet', 'galet'], ['paul-sombre', 'studio-sombre'], ['basique', 'studio-clair'], ['studio', 'studio-clair'], ['nimporte', 'studio-sombre']]) {
    await page.goto(`/render?path=Bienvenue.md&theme=${asked}`);
    await expect(page.locator('html')).toHaveAttribute('data-render', 'ok');
    await expect(page.locator('html')).toHaveAttribute('data-theme', got);
  }
});
