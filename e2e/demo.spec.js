// Vidéo de présentation du README (lancée seulement avec DEMO=1).
// Un faux curseur suit la souris pour qu'on voie où l'on clique.
// Conversion en GIF : scripts/demo-gif.sh (voir docs/developpement.md).
import { test, expect } from '@playwright/test';
import { copyFileSync, mkdirSync } from 'node:fs';
import { seedEditors } from './demo-content.mjs';

test.skip(!process.env.DEMO, 'vidéo du README : DEMO=1');
test.use({ viewport: { width: 1280, height: 800 }, video: { mode: 'on', size: { width: 1280, height: 800 } } });

// Curseur dessiné dans la page : flèche + cercle au clic.
const CURSOR = () => {
  const add = () => {
    if (document.getElementById('demo-cursor')) return;
    const c = document.createElement('div');
    c.id = 'demo-cursor';
    c.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M4 2l15 9.5-6.6 1.3 3.9 7.4-2.9 1.5-3.9-7.4L4 18.6z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    const ring = document.createElement('div');
    ring.id = 'demo-ring';
    const css = document.createElement('style');
    css.textContent = `#demo-cursor{position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;transform:translate(640px,400px);filter:drop-shadow(0 2px 3px rgba(0,0,0,.45))}
#demo-ring{position:fixed;left:0;top:0;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;border:3px solid #ff9500;z-index:2147483646;pointer-events:none;opacity:0;transform:scale(.3)}
#demo-ring.on{animation:demoRing .45s ease-out}
@keyframes demoRing{0%{opacity:.95;transform:scale(.3)}100%{opacity:0;transform:scale(1.4)}}`;
    document.documentElement.append(css, c, ring);
    const pos = (e) => { c.style.transform = `translate(${e.clientX - 4}px,${e.clientY - 2}px)`; };
    addEventListener('mousemove', pos, true);
    addEventListener('mousedown', (e) => { pos(e); ring.style.left = `${e.clientX}px`; ring.style.top = `${e.clientY}px`; ring.classList.remove('on'); void ring.offsetWidth; ring.classList.add('on'); }, true);
  };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', add); else add();
};

test('vidéo de présentation', async ({ page, request }, info) => {
  test.skip(info.project.name !== 'ordinateur');
  test.setTimeout(120_000);
  await seedEditors(request);
  await page.addInitScript(() => {
    localStorage.setItem('abm-theme', 'obsidian');
    localStorage.setItem('abm-open', JSON.stringify(['projets', 'documents']));
    localStorage.setItem('abm-mode', JSON.stringify('read'));
    localStorage.setItem('abm-right-closed', 'true');
  });
  // Le vrai plein écran du navigateur sans fenêtre déforme la vidéo : la présentation reste dans la page.
  await page.addInitScript(() => { Element.prototype.requestFullscreen = undefined; });
  await page.addInitScript(CURSOR);

  let x = 640, y = 400;
  const wait = (ms) => page.waitForTimeout(ms);
  const moveTo = async (loc, dx = 0, dy = 0) => {
    await loc.scrollIntoViewIfNeeded();
    const b = await loc.boundingBox();
    const tx = b.x + b.width / 2 + dx, ty = b.y + b.height / 2 + dy;
    const steps = Math.max(12, Math.round(Math.hypot(tx - x, ty - y) / 22));
    await page.mouse.move(tx, ty, { steps });
    x = tx; y = ty;
  };
  const click = async (loc, opts = {}) => {
    await moveTo(loc, opts.dx, opts.dy);
    await wait(180);
    await page.mouse.down(); await wait(70); await page.mouse.up();
    await wait(opts.after ?? 700);
  };
  const type = (text, delay = 55) => page.keyboard.type(text, { delay });
  const palette = async (q) => {
    await click(page.getByRole('button', { name: 'Rechercher (Ctrl+K)' }), { after: 400 });
    await type(q, 90);
    await wait(500);
    await page.keyboard.press('Enter');
    await wait(1100);
  };

  // 1. Accueil, puis une note et un lien entre notes
  await page.goto('/');
  await page.mouse.move(x, y);
  await expect(page.getByRole('heading', { name: 'Ta mémoire' })).toBeVisible();
  await wait(1400);
  await click(page.locator('.tree-item', { hasText: 'Bienvenue' }), { after: 1400 });
  await click(page.locator('article.md a.wikilink', { hasText: 'Projet Grafana' }), { after: 1500 });

  // 2. Le graphe
  await click(page.getByRole('button', { name: 'Vue graphe (Ctrl+G)' }), { after: 2600 });

  // 3. Le tableur : une formule en français
  await palette('budget');
  await expect(page.locator('td[data-r="5"][data-c="1"]')).toHaveText(/890,5/);
  await click(page.locator('td[data-r="7"][data-c="0"]'), { after: 300 });
  await page.keyboard.press('Enter');
  await page.locator('.cell-input').pressSequentially('Reste', { delay: 70 });
  await page.keyboard.press('Tab');
  await wait(300);
  await page.keyboard.press('Enter');
  await page.locator('.cell-input').pressSequentially('=1200-B6', { delay: 90 });
  await wait(300);
  await page.keyboard.press('Enter');
  await wait(1500);

  // 4. Le document
  await palette('compte rendu');
  const para = page.locator('.doc-page p').last();
  await click(para, { dx: (await para.boundingBox()).width / 2 - 4, after: 300 });
  await page.keyboard.press('End');
  await type(' Rendu le ');
  await click(page.getByRole('button', { name: 'Gras' }), { after: 200 });
  await type('12 janvier', 70);
  await click(page.getByRole('button', { name: 'Gras' }), { after: 200 });
  await type('.');
  await wait(1400);

  // 5. La présentation, en plein écran
  await palette('oral');
  await click(page.getByRole('button', { name: 'Présenter' }).first(), { after: 1500 });
  for (let i = 0; i < 3; i++) { await page.keyboard.press('ArrowRight'); await wait(1500); }
  await page.keyboard.press('Escape');
  await wait(800);

  // 6. Les thèmes
  for (let i = 0; i < 5; i++) await click(page.getByRole('button', { name: 'Changer de thème' }), { after: 1000 });
  await wait(600);

  const video = page.video();
  await page.close();
  mkdirSync('docs/demo', { recursive: true });
  copyFileSync(await video.path(), 'docs/demo/demo.webm');
});
