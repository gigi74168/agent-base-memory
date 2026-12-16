// Vidéo de présentation du README (lancée seulement avec DEMO=1).
// Un faux curseur suit la souris pour qu'on voie où l'on clique.
// Conversion en GIF : scripts/demo-gif.sh (voir docs/developpement.md).
import { test, expect } from '@playwright/test';
import { copyFileSync, mkdirSync } from 'node:fs';
import { seedEditors } from './demo-content.mjs';
import { docx } from './office-fixtures.mjs';

// ces tests écrivent dans l'éditeur Markdown brut (l'éditeur visuel a ses propres tests dans v05-outils.spec.js)
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { if (localStorage.getItem('abm-editor') == null) localStorage.setItem('abm-editor', '"markdown"'); });
});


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
  test.setTimeout(180_000);
  await seedEditors(request);
  await request.post(`/api/v1/files?path=${encodeURIComponent('documents/Rapport de stage.docx')}&overwrite=true`, {
    headers: { 'X-ABM': '1', 'Content-Type': 'application/octet-stream' },
    data: docx([['Heading1', 'Rapport de stage'], [null, 'Quatre semaines chez un hébergeur : réseau, supervision et tableaux de bord.'], ['Heading2', 'Missions'], [null, 'Découpage en VLAN, mise à jour des switchs, alertes Grafana.']]),
  });
  await page.addInitScript(() => {
    localStorage.setItem('abm-theme', 'obsidian');
    localStorage.setItem('abm-open', JSON.stringify(['projets', 'documents']));
    localStorage.setItem('abm-mode', JSON.stringify('read'));
    localStorage.setItem('abm-split', 'true');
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
    const steps = Math.max(10, Math.round(Math.hypot(tx - x, ty - y) / 26));
    await page.mouse.move(tx, ty, { steps });
    x = tx; y = ty;
  };
  const click = async (loc, opts = {}) => {
    await moveTo(loc, opts.dx, opts.dy);
    await wait(150);
    await page.mouse.down(); await wait(60); await page.mouse.up();
    await wait(opts.after ?? 600);
  };
  const type = (text, delay = 45) => page.keyboard.type(text, { delay });
  const palette = async (q, pick) => {
    await click(page.getByRole('button', { name: 'Rechercher (Ctrl+K)' }), { after: 300 });
    await type(q, 75);
    await wait(400);
    if (pick) await click(page.locator('.palette-item', { hasText: pick }).first(), { after: 1000 });
    else { await page.keyboard.press('Enter'); await wait(1000); }
  };

  // 1. Accueil, une note, une case à cocher, un lien entre notes et ses rétroliens
  await page.goto('/');
  await page.mouse.move(x, y);
  await expect(page.getByRole('heading', { name: 'Ta mémoire' })).toBeVisible();
  await wait(1200);
  await click(page.locator('.tree-item', { hasText: 'Bienvenue' }), { after: 900 });
  await click(page.locator('article.md input[type=checkbox]').last(), { after: 700 });
  await click(page.locator('article.md a.wikilink', { hasText: 'Projet Grafana' }), { after: 900 });
  await click(page.getByRole('button', { name: 'Liens et rétroliens' }), { after: 1400 });
  await click(page.getByRole('button', { name: 'Liens et rétroliens' }), { after: 300 });

  // 2. Écrire en Markdown avec l'aperçu à côté et la suggestion de [[liens]]
  await click(page.getByRole('button', { name: /^Modifier/ }), { after: 700 });
  const ed = page.locator('textarea.editor');
  await click(ed, { after: 200 });
  await page.keyboard.press('Control+End');
  await type('\n\n## Prochaine étape\nRelier au **réseau** : [[Rés', 40);
  await wait(500);
  await click(page.locator('.suggest .palette-item', { hasText: 'Réseau du stage' }).first(), { after: 300 });
  await type(' #todo', 60);
  await wait(1300);
  await click(page.getByRole('button', { name: /^Lecture/ }), { after: 1000 });

  // 3. Recherche plein texte et carte des notes
  await palette('vlan', 'dans le texte');
  await wait(600);
  await click(page.getByRole('button', { name: 'Vue graphe (Ctrl+G)' }), { after: 2400 });

  // 4. Le menu Nouveau
  await click(page.getByRole('button', { name: 'Nouveau…', exact: true }), { after: 1300 });
  await page.keyboard.press('Escape');
  await wait(300);

  // 5. Le tableur : une formule en français
  await palette('budget');
  await expect(page.locator('td[data-r="5"][data-c="1"]')).toHaveText(/890,5/);
  await click(page.locator('td[data-r="7"][data-c="0"]'), { after: 250 });
  await page.keyboard.press('Enter');
  await page.locator('.cell-input').pressSequentially('Reste', { delay: 60 });
  await page.keyboard.press('Tab');
  await wait(250);
  await page.keyboard.press('Enter');
  await page.locator('.cell-input').pressSequentially('=1200-B6', { delay: 80 });
  await wait(250);
  await page.keyboard.press('Enter');
  await wait(1300);

  // 6. Le document
  await palette('compte rendu');
  const para = page.locator('.doc-page p').last();
  await click(para, { dx: (await para.boundingBox()).width / 2 - 4, after: 250 });
  await page.keyboard.press('End');
  await type(' Rendu le ');
  await click(page.getByRole('button', { name: 'Gras' }), { after: 150 });
  await type('12 janvier', 60);
  await click(page.getByRole('button', { name: 'Gras' }), { after: 150 });
  await type('.');
  await wait(1100);

  // 7. Un fichier Word : aperçu, puis copie modifiable
  await palette('rapport de stage.docx');
  await expect(page.locator('.doc-preview h1')).toHaveText('Rapport de stage');
  await wait(900);
  await click(page.getByRole('button', { name: 'Modifier une copie' }), { after: 1500 });

  // 8. La présentation, en plein écran
  await palette('oral');
  await click(page.getByRole('button', { name: 'Présenter' }).first(), { after: 1300 });
  for (let i = 0; i < 3; i++) { await page.keyboard.press('ArrowRight'); await wait(1300); }
  await page.keyboard.press('Escape');
  await wait(600);

  // 9. L'éditeur de code
  await palette('sauvegarde');
  await wait(1500);

  // 10. Les jetons des agents IA (API et MCP)
  await click(page.getByRole('button', { name: 'Réglages' }), { after: 500 });
  const agents = page.getByRole('heading', { name: /Agents IA/ });
  await agents.scrollIntoViewIfNeeded();
  await moveTo(agents);
  await wait(1700);

  // 11. Les thèmes
  for (let i = 0; i < 5; i++) await click(page.getByRole('button', { name: 'Changer de thème' }), { after: 900 });
  await wait(500);

  const video = page.video();
  await page.close();
  mkdirSync('docs/demo', { recursive: true });
  copyFileSync(await video.path(), 'docs/demo/demo.webm');
});
