// v0.4 : pages web en direct, modèles 3D, intégrations dans les notes, couleurs qui ne sont pas des tags.
// Rejoué sur ordinateur, iPhone et Android, comme le reste.
import { test, expect } from '@playwright/test';

const uid = () => Math.random().toString(36).slice(2, 7);
const H = { 'X-ABM': '1' };
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
async function putFile(request, path, content) {
  const r = await request.put(`/api/v1/files/${enc(path)}`, { headers: H, data: { content } });
  expect(r.ok(), await r.text()).toBeTruthy();
}
async function upload(request, path, buf) {
  const r = await request.post(`/api/v1/files?path=${encodeURIComponent(path)}`, { headers: { ...H, 'Content-Type': 'application/octet-stream' }, data: buf });
  expect(r.ok(), await r.text()).toBeTruthy();
}
async function noHorizontalScroll(page) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over, 'la page ne doit pas défiler de côté').toBeLessThanOrEqual(1);
}

// Un cube en STL texte : 12 triangles.
function cubeStl() {
  const v = [[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]].map((p) => p.map((x) => x * 20));
  const f = [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]];
  const facet = (t) => `facet normal 0 0 0\nouter loop\n${t.map((i) => `vertex ${v[i].join(' ')}`).join('\n')}\nendloop\nendfacet`;
  return Buffer.from(`solid cube\n${f.map(facet).join('\n')}\nendsolid cube\n`);
}

// La page teste elle-même son isolement : pas de cookie, pas d'accès à l'API de l'appli.
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Oral</title>
<style>body{font-family:sans-serif;background:#0d1117;color:#fff}</style></head>
<body><h1 id="t">avant</h1><p id="iso">…</p><p id="api">…</p>
<script>
document.getElementById('t').textContent = 'Script exécuté';
try { document.cookie; document.getElementById('iso').textContent = 'cookies lisibles'; }
catch (e) { document.getElementById('iso').textContent = 'isolée'; }
fetch(location.origin === 'null' ? '/api/v1/notes' : '/api/v1/notes').then((r) => r.status).catch(() => 'bloqué')
  .then((s) => { document.getElementById('api').textContent = String(s); });
</script></body></html>`;

test('page web : aperçu en direct, scripts isolés, bascule de modes', async ({ page, request }) => {
  const p = `pages/Oral ${uid()}.html`;
  await putFile(request, p, PAGE);
  await page.goto(`/file/${encodeURI(p)}`);
  const frame = page.frameLocator('iframe.web-preview');
  await expect(frame.locator('#t')).toHaveText('Script exécuté');
  await expect(frame.locator('#iso')).toHaveText('isolée');
  await expect(frame.locator('#api')).toHaveText('bloqué');
  await expect(page.locator('iframe.web-preview')).toHaveAttribute('sandbox', /allow-scripts/);
  await expect(page.locator('iframe.web-preview')).not.toHaveAttribute('sandbox', /allow-same-origin/);
  const tab = page.getByRole('link', { name: 'Ouvrir la page dans un nouvel onglet' });
  await expect(tab).toHaveAttribute('href', new RegExp('^/view/pages/'));
  // passer en code HTML puis revenir à l'aperçu
  await page.locator('.mode-switch[data-mode="code"]').click();
  await expect(page.locator('.mode-switch[data-mode="code"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('iframe.web-preview')).toHaveCount(0);
  await expect(page.locator('.cm-content, textarea').first()).toBeVisible();
  await expect(tab).toBeHidden();
  await page.locator('.mode-switch[data-mode="web"]').click();
  await expect(page.frameLocator('iframe.web-preview').locator('#t')).toHaveText('Script exécuté');
  await noHorizontalScroll(page);
});

test('page web sans script : ouverte en mise en page, comme avant', async ({ page, request }) => {
  const p = `docs/Simple ${uid()}.html`;
  await putFile(request, p, '<!doctype html><html><body><h1>Simple</h1><p>texte</p></body></html>');
  await page.goto(`/file/${encodeURI(p)}`);
  await expect(page.locator('.doc-page').getByRole('heading', { name: 'Simple' })).toBeVisible();
  await expect(page.locator('.mode-switch[data-mode="doc"]')).toHaveAttribute('aria-pressed', 'true');
});

test('modèle 3D : affiché, rotation, recentrage', async ({ page, request }) => {
  const p = `3d/cube-${uid()}.stl`;
  await upload(request, p, cubeStl());
  await page.goto(`/file/${encodeURI(p)}`);
  const stage = page.getByTestId('model-stage');
  await expect(stage.locator('canvas')).toBeVisible({ timeout: 15_000 });
  await expect(stage.locator('.model-status')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('.model-details')).toContainText('12 triangles');
  await expect(page.locator('.model-details')).toContainText('20 × 20 × 20');
  const rot = page.getByRole('button', { name: 'Rotation' });
  await expect(rot).toHaveAttribute('aria-pressed', 'true');
  await rot.click();
  await expect(rot).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Recentrer' }).click();
  const box = await stage.boundingBox();
  expect(box.height).toBeGreaterThan(200);
  await noHorizontalScroll(page);
});

test('modèle 3D abîmé : message clair, pas de plantage', async ({ page, request }) => {
  const p = `3d/casse-${uid()}.obj`;
  await upload(request, p, Buffer.from('ceci nest pas un modele'));
  await page.goto(`/file/${encodeURI(p)}`);
  await expect(page.locator('.model-status.err')).toContainText('Impossible d’afficher ce modèle', { timeout: 15_000 });
  await expect(page.locator('.model-status.err')).toContainText('aucune forme');
});

test('note : page et modèle intégrés, une couleur n\'est pas un tag', async ({ page, request }) => {
  const id = uid();
  await putFile(request, `pages/Démo ${id}.html`, PAGE);
  await upload(request, `3d/piece-${id}.stl`, cubeStl());
  const name = `Intégrations ${id}`;
  const r = await request.put(`/api/v1/notes/${encodeURIComponent(name)}.md`, { headers: H, data: { content: `# ${name}\n\nCouleur du thème : #4a6fa5 et #fff. Sujet #démo\n\n![[pages/Démo ${id}.html|300]]\n\n![[3d/piece-${id}.stl]]\n` } });
  expect(r.ok(), await r.text()).toBeTruthy();
  await page.goto(`/note/${encodeURIComponent(name)}.md`);
  const web = page.locator('figure.embed-web iframe');
  await expect(web).toBeVisible();
  await expect(page.frameLocator('figure.embed-web iframe').locator('#t')).toHaveText('Script exécuté');
  const h = (await web.boundingBox()).height;
  expect(Math.round(h)).toBeGreaterThanOrEqual(290);
  expect(Math.round(h)).toBeLessThanOrEqual(310);
  const model = page.locator('figure.embed-model');
  await model.scrollIntoViewIfNeeded();
  await expect(model.locator('canvas')).toBeVisible({ timeout: 15_000 });
  const tags = page.locator('.preview a.tag, .note-body a.tag, article a.tag');
  await expect(tags.filter({ hasText: '#démo' })).toHaveCount(1);
  await expect(tags.filter({ hasText: '#4a6fa5' })).toHaveCount(0);
  await expect(tags.filter({ hasText: '#fff' })).toHaveCount(0);
  const meta = await (await request.get(`/api/v1/notes/${encodeURIComponent(name)}.md`)).json();
  expect(meta.tags).toEqual(['démo']);
  await noHorizontalScroll(page);
});

// ---------- clic droit (ordinateur) et appui long (téléphone) ----------
const mobile = (testInfo) => testInfo.project.name !== 'ordinateur';
// Appui long simulé : le doigt reste posé ~0,65 s, puis se relève (le « clic » qui suit doit être ignoré).
async function longPress(page, loc) {
  await loc.scrollIntoViewIfNeeded();
  const b = await loc.boundingBox();
  const init = { pointerType: 'touch', isPrimary: true, pointerId: 7, bubbles: true, cancelable: true, clientX: b.x + b.width / 2, clientY: b.y + b.height / 2 };
  await loc.dispatchEvent('pointerdown', init);
  await page.waitForTimeout(650);
  await loc.dispatchEvent('pointerup', init);
  await loc.dispatchEvent('click');
}
async function openMenu(page, loc, testInfo) {
  if (mobile(testInfo)) await longPress(page, loc);
  else await loc.click({ button: 'right' });
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  return menu;
}
async function showTree(page, testInfo, folder = null) {
  if (mobile(testInfo)) await page.locator('.bottom-nav [data-nav="files"]').click();
  if (!folder) return;
  const f = page.locator(`.tree-item[data-ctx-folder="${folder}"]`);
  await expect(f).toBeVisible();
  if ((await f.getAttribute('aria-expanded')) !== 'true') await f.click();
}

test('menu d\'un fichier : dupliquer puis supprimer, sans quitter la page', async ({ page, request }, testInfo) => {
  const id = uid();
  const p = `ctx-${id}/Compte rendu.html`;
  await putFile(request, p, '<!doctype html><h1>CR</h1>');
  await request.put(`/api/v1/notes/${encodeURIComponent(`Ici ${id}`)}.md`, { headers: H, data: { content: `# Ici ${id}\n` } });
  await page.goto(`/note/${encodeURIComponent(`Ici ${id}`)}.md`);
  await showTree(page, testInfo, `ctx-${id}`);
  const item = page.locator(`.tree-item[data-path="${p}"]`);
  await expect(item).toBeVisible();
  const url = page.url();
  let menu = await openMenu(page, item, testInfo);
  expect(page.url(), 'l\'appui long n\'ouvre pas le fichier').toBe(url);
  await expect(menu.getByRole('menuitem', { name: 'Renommer ou déplacer' })).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Dupliquer' }).click();
  const copy = page.locator(`.tree-item[data-path="ctx-${id}/Compte rendu (copie).html"]`);
  await expect(copy).toBeVisible();
  const f = await (await request.get(`/api/v1/files/${enc(`ctx-${id}/Compte rendu (copie).html`)}`)).json();
  expect(f.content).toContain('<h1>CR</h1>');
  menu = await openMenu(page, copy, testInfo);
  await menu.getByRole('menuitem', { name: 'Supprimer' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Supprimer' }).click();
  await expect(copy).toHaveCount(0);
  expect(page.url(), 'on reste sur la note ouverte').toBe(url);
  await expect(item).toBeVisible();
});

test('menu d\'une note et d\'un dossier', async ({ page, request }, testInfo) => {
  const id = uid();
  await request.put(`/api/v1/notes/${encodeURIComponent(`dossier-${id}/Idée ${id}`)}.md`, { headers: H, data: { content: `# Idée ${id}\n\nTexte\n` } });
  await page.goto('/');
  await showTree(page, testInfo, `dossier-${id}`);
  const note = page.locator(`.tree-item[data-path="dossier-${id}/Idée ${id}.md"]`);
  await expect(note).toBeVisible();
  let menu = await openMenu(page, note, testInfo);
  await menu.getByRole('menuitem', { name: 'Dupliquer' }).click();
  await expect(page.locator(`.tree-item[data-path="dossier-${id}/Idée ${id} (copie).md"]`)).toBeVisible();
  // Échap ferme le menu
  menu = await openMenu(page, note, testInfo);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  // dossier : créer une note directement dedans
  const folder = page.locator(`.tree-item[data-ctx-folder="dossier-${id}"]`);
  menu = await openMenu(page, folder, testInfo);
  await menu.getByRole('menuitem', { name: 'Nouvelle note ici' }).click();
  await expect(page.locator('.folder-picker .fp-row.on')).toHaveAttribute('data-folder', `dossier-${id}`);
  await page.locator('#f-title').fill('Dedans');
  await page.getByRole('button', { name: 'Créer' }).click();
  await expect(page).toHaveURL(new RegExp(`/note/dossier-${id}/Dedans\\.md`));
});

test('diapos : clic droit ou appui long pour une image, des réglages et un masquage', async ({ page, request }, testInfo) => {
  const name = `Diapos ${uid()}`;
  await request.post('/api/v1/notes', { headers: H, data: { path: `${name}.slides.md`, content: `# ${name}\n\n---\n\n## Plan\n\n- Réseau\n\n---\n\n## Fin\n` } });
  await page.goto(`/note/${encodeURIComponent(name)}.slides.md`);
  await page.locator('#mode-btn').click();
  await expect(page.locator('.slides-editor')).toBeVisible();
  await page.locator('.thumb').nth(1).click();
  // menu de la diapo affichée : ajouter une image depuis le téléphone ou l'ordinateur
  let menu = await openMenu(page, page.locator('.slide-stage'), testInfo);
  await expect(menu.getByRole('menuitem', { name: 'Ajouter une image' })).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await menu.getByRole('menuitem', { name: 'Ajouter une image' }).click();
  await (await chooser).setFiles({ name: 'schema.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') });
  await expect(page.locator('.slide-stage img')).toBeVisible();
  // réglages : fond coloré, centré
  menu = await openMenu(page, page.locator('.slide-stage'), testInfo);
  await menu.getByRole('menuitem', { name: 'Paramètres de la diapo' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.locator('input[type=color]').fill('#1e293b');
  await dlg.locator('select').first().selectOption('centre');
  await dlg.getByRole('button', { name: 'Appliquer' }).click();
  await expect(page.locator('.slide-stage .slide')).toHaveClass(/align-center/);
  await expect(page.locator('.slide-stage .slide')).toHaveCSS('background-color', 'rgb(30, 41, 59)');
  // masquer la 3e diapo depuis sa vignette
  menu = await openMenu(page, page.locator('.thumb').nth(2), testInfo);
  await menu.getByRole('menuitem', { name: 'Masquer en présentation' }).click();
  await expect(page.locator('.thumb').nth(2).locator('.slide')).toHaveClass(/is-hidden/);
  await expect(page.locator('#save-state')).toHaveText('Enregistré', { timeout: 10_000 });
  const r = await (await request.get(`/api/v1/notes/${encodeURIComponent(name)}.slides.md`)).json();
  expect(r.content).toMatch(/<!-- diapo: fond=#1e293b; align=centre -->\n## Plan/);
  expect(r.content).toMatch(/<!-- diapo: cachee -->\n## Fin/);
  expect(r.content).toMatch(/!\[schema\]\(/);
  expect(r.tags ?? []).not.toContain('1e293b');
  // la présentation saute la diapo masquée
  await page.getByRole('button', { name: 'Présenter', exact: true }).click();
  await expect(page.locator('.present-count')).toHaveText('1 / 2');
  await page.locator('.present-close').click();
  await noHorizontalScroll(page);
});

// Diaporama importé d'une autre appli : en-tête de note (citation + tags + liens), notes de l'orateur, diapos très remplies.
// Contenu inventé, même forme que les vrais.
const DECK = (name) => `> Présentation « ${name} » (6 diapos), importée le 16 déc 2026.
> #oral #stage #presentation · [[Index des oraux]] · [[Projet réseau]]
> Les captures restent dans l'original. Les « Note : » sont les notes orateur.

# Camille Martin.
ÉTUDE DE CAS · BAC PRO CIEL

**Stage**

4 semaines de stage · Lycée des Alpes · Stage chez Réseaux & Co

Oral du 12 janvier 2027

Note : 0:15 · Me présenter, annoncer le sujet.

---

# Sommaire

- 01 Contexte · 02 Existant · 03 Problématique
- 04 Besoins · 05 Solutions · 06 Choix
- 07 Réalisation · 08 Tests · 09 Conclusion
- Autre mission : écrans de supervision

Note : 0:15 · Annoncer le déroulement en une phrase.

---

# 02 · Le client et l'existant

- Internet · fibre 200 Mb + secours satellite
- **Pare-feu** : routage · VPN SSL
  - Wi-Fi invité : VLAN 15 · 192.168.15.0/24
  - Coworking · port X3 : 172.16.0.0/24
- Switchs 24 ports (rez-de-chaussée et 1er étage)
- **LAN principal 192.168.14.0/24** : tous les usages sur le même réseau
  - Serveurs : 2 hôtes de virtualisation (annuaire, fichiers, sauvegarde, archivage)
  - Stockage : NAS, sauvegarde locale + externe
  - Postes : ordinateurs, imprimantes
  - Wi-Fi et téléphonie
  - Énergie : panneaux solaires, borne de recharge

**Client :** cabinet d'environ 40 employés · **À prévoir :** remplacer le switch 24 ports par un 48 ports

Note : 1:30 · Avant : un seul réseau pour tout. Seuls le Wi-Fi invité et le coworking sont séparés. Ça marche, mais tout est mélangé, et le switch doit passer à 48 ports.

---

# 05 · Solutions possibles

| Critère | A · Réseaux séparés | B · VLAN |
|---|---|---|
| Coût | Matériel en plus | Switch 48 ports prévu |
| Efficacité | Isolation physique | Isolation logique + filtrage |
| Mise en œuvre | Plus de liens | Trunks, ports access |
| Maintenance | Dispersée | Centralisée |
| Cahier des charges | Non | Oui |

**Choix : B, les VLAN.** Moins cher · plus pratique pour l'équipe · simple et efficace · modulable · prise en main à distance facile.

**Inconvénients :** postes et serveurs restent ensemble · config plus technique · une erreur peut couper un service · point unique de panne · ports à documenter.

Note : 1:15 · Comparaison théorique.

---

# 03 · Problématique

**Comment segmenter le réseau du client en VLAN tout en limitant la coupure de service ?**

---

## Merci

Place à vos questions.
`;

test('présentation importée : en-tête et notes hors des diapos, texte qui tient, listes alignées', async ({ page, request }) => {
  const name = `Oral importé ${uid()}`;
  const path = `oraux/${name}.slides.md`;
  const r = await request.post('/api/v1/notes', { headers: H, data: { path, content: DECK(name) } });
  expect(r.ok(), await r.text()).toBeTruthy();
  await page.goto(`/note/${enc(path)}`);
  const cards = page.locator('.slide-card');
  await expect(cards).toHaveCount(6);
  const first = cards.nth(0).locator('.slide');
  await expect(first.locator('h1')).toHaveText('Camille Martin.');
  await expect(first.locator('blockquote')).toHaveCount(0);
  await expect(first.locator('a.tag')).toHaveCount(0);
  await expect(first).toHaveClass(/title-slide/);
  await expect(page.locator('.slide')).not.toContainText(['Note : 0:15']);
  // le sommaire n'est pas une diapo de titre, et ses puces restent avec leur texte
  const sommaire = cards.nth(1).locator('.slide');
  await expect(sommaire).not.toHaveClass(/title-slide/);
  await expect(sommaire.locator('li').first()).toHaveCSS('text-align', 'left');
  // aucune diapo ne déborde : le texte trop long est réduit
  await page.waitForTimeout(300);
  const overflow = await page.locator('.slide-card .slide-inner').evaluateAll((els) => els.map((e) => e.scrollHeight - e.clientHeight));
  for (const [i, o] of overflow.entries()) expect(o, `diapo ${i + 1} déborde de ${o}px`).toBeLessThanOrEqual(1);
  await expect(cards.nth(2).locator('.slide')).toHaveClass(/fitted/);
  // en présentation aussi
  await cards.nth(2).click();
  const shown = page.locator('.present .slide-inner');
  await expect(shown.locator('h1')).toHaveText("02 · Le client et l'existant");
  await page.waitForTimeout(300);
  expect(await shown.evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1);
  await page.locator('.present-close').click();
  // dans l'éditeur, les notes de l'orateur s'affichent sous la diapo
  await page.locator('#mode-btn').click();
  await expect(page.locator('.slide-notes')).toContainText('Me présenter, annoncer le sujet.');
  await expect(page.locator('.slide-notes')).toContainText('n’apparaît pas sur la diapo');
  await page.locator('.thumb').nth(4).click();
  await expect(page.locator('.slide-notes')).toBeHidden();
  await noHorizontalScroll(page);
  // le texte de la note n'a pas bougé
  const saved = await (await request.get(`/api/v1/notes/${enc(path)}`)).json();
  expect(saved.content).toBe(DECK(name));
});
