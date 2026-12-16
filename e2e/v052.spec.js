// v0.5.2 : éditeur de tableaux dans l'éditeur visuel des notes. Rejoué sur ordinateur, iPhone et Android.
import { test, expect } from '@playwright/test';

const H = { 'X-ABM': '1' };
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
const uid = () => Math.random().toString(36).slice(2, 7);
const readNote = async (request, path) => (await (await request.get(`/api/v1/notes/${enc(path)}`, { headers: H })).json()).content;

test('éditeur visuel : un tableau Markdown se modifie comme un tableur', async ({ page, request }, ti) => {
  const p = `tableau-${ti.project.name}-${uid()}/Grille.md`;
  const src = '# Grille du jury\n\n| Partie | Points | Où en est Camille |\n| --- | --- | --- |\n| Contexte | 4 | OK, effectif à trancher (\\~10 ou \\~13) |\n| Conclusion | 4 | à écrire |\n\nFin.\n';
  const r = await request.put(`/api/v1/notes/${enc(p)}`, { headers: H, data: { content: src } });
  expect(r.ok()).toBeTruthy();
  await page.goto(`/note/${enc(p)}`);
  if (!(await page.locator('.editor-wrap.live').isVisible())) await page.locator('#mode-btn').click();
  const tbl = page.locator('.cm-lv-tbl');
  await expect(tbl).toBeVisible();
  await expect(tbl.locator('tr')).toHaveCount(3);
  await expect(tbl.locator('th .cm-lv-cell').nth(2)).toHaveValue('Où en est Camille');
  // les \ d'échappement ne se voient pas
  await expect(tbl.locator('td .cm-lv-cell').nth(2)).toHaveValue('OK, effectif à trancher (~10 ou ~13)');

  // on change une cellule, Maj+Tab passe à la précédente, le fichier suit quand on sort
  const cell = tbl.locator('td .cm-lv-cell').nth(5);
  await cell.fill('écrite le 14');
  await page.keyboard.press('Shift+Tab'); // reste dans le tableau, cellule d'avant
  await expect(tbl.locator('td .cm-lv-cell').nth(4)).toBeFocused();
  await page.locator('.cm-lv-h1').click(); // on quitte le tableau : il est réécrit
  await expect.poll(() => readNote(request, p), { timeout: 8000 }).toContain('| Conclusion | 4      | écrite le 14');
  const after = await readNote(request, p);
  expect(after).toContain('(\\~10 ou \\~13)'); // cellule non touchée : Markdown gardé tel quel
  expect(after).toContain('\n\nFin.\n');

  // + Ligne : une ligne vide arrive sous la ligne en cours, on y écrit
  await tbl.locator('td .cm-lv-cell').first().click();
  await page.getByRole('button', { name: 'Ajouter une ligne dessous' }).click();
  await expect(page.locator('.cm-lv-tbl tr')).toHaveCount(4);
  await page.keyboard.type('Support');
  await page.locator('.cm-lv-tbl td .cm-lv-cell').nth(4).click(); // une autre cellule
  await page.locator('.cm-lv-h1').click();
  await expect.poll(() => readNote(request, p), { timeout: 8000 }).toMatch(/\| Contexte .*\n\| Support +\| +\| +\|\n\| Conclusion/);

  // une pause pendant la frappe enregistre sans perdre la cellule ni le curseur
  const c2 = page.locator('.cm-lv-tbl td .cm-lv-cell').nth(4);
  await c2.click();
  await page.keyboard.type('abc');
  await page.waitForTimeout(1500);
  await expect.poll(() => readNote(request, p), { timeout: 8000 }).toMatch(/\| Support +\| abc +\|/);
  await page.keyboard.type('def');
  await expect(page.locator('.cm-lv-tbl td .cm-lv-cell').nth(4)).toBeFocused();
  await page.locator('.cm-lv-h1').click();
  await expect.poll(() => readNote(request, p), { timeout: 8000 }).toMatch(/\| Support +\| abcdef +\|/);
  if (ti.project.name !== 'android') await page.locator('.cm-lv-tbl').first().screenshot({ path: `test-results/tableau-${ti.project.name}.png` });

  // insérer un nouveau tableau depuis la barre d'outils
  await page.locator('.cm-lv-h1').click();
  await page.keyboard.press('Control+End');
  await page.locator('[data-act="table"]').click();
  await expect(page.locator('.cm-lv-tbl')).toHaveCount(2);
  await page.keyboard.type('Nom');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Rôle');
  await page.locator('.cm-lv-h1').click();
  await expect.poll(() => readNote(request, p), { timeout: 8000 }).toMatch(/Fin\.\n\n\| Nom +\| Rôle +\| Colonne 3 \|\n\| -+ \| -+ \| -+ \|/);

  // MD : le tableau repasse en Markdown brut tant que le curseur y reste
  await page.locator('.cm-lv-tbl').first().locator('th .cm-lv-cell').first().click();
  await page.getByRole('button', { name: 'Modifier le tableau en Markdown' }).first().click();
  await expect(page.locator('.cm-lv-tbl')).toHaveCount(1);
  await expect(page.locator('.cm-lv-table').first()).toContainText('| Partie');
  const scrollW = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(scrollW).toBeLessThanOrEqual(1);
});

test('liste de gauche : glisser une note sur un dossier, et des fichiers de l\'ordinateur', async ({ page, request }, ti) => {
  test.skip(ti.project.name !== 'ordinateur', 'glisser-déposer à la souris : ordinateur');
  const d = `rangement-${uid()}`;
  for (const p of [`${d}/A trier.md`, `${d}/Classeur/Index.md`]) {
    const r = await request.put(`/api/v1/notes/${enc(p)}`, { headers: H, data: { content: `# ${p}\n` } });
    expect(r.ok()).toBeTruthy();
  }
  await page.goto(`/note/${enc(`${d}/Classeur/Index.md`)}`);
  const folder = page.locator(`.tree-item[data-ctx-folder="${d}/Classeur"]`);
  await expect(folder).toBeVisible();
  // une note glissée sur un dossier y est déplacée
  await page.locator(`.tree-item[data-path="${d}/A trier.md"]`).dragTo(folder);
  await expect(page.locator(`.tree-item[data-path="${d}/Classeur/A trier.md"]`)).toBeVisible();
  expect((await request.get(`/api/v1/notes/${enc(`${d}/Classeur/A trier.md`)}`, { headers: H })).ok()).toBeTruthy();
  // des fichiers de l'ordinateur lâchés sur un dossier y sont importés
  await folder.evaluate((el) => {
    const dt = new DataTransfer();
    dt.items.add(new File(['Nom;Rôle\nCamille;stagiaire\n'], 'equipe.csv', { type: 'text/csv' }));
    dt.items.add(new File(['# Compte rendu\n'], 'Compte rendu.md', { type: 'text/markdown' }));
    for (const type of ['dragenter', 'dragover', 'drop']) el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  await expect(page.locator(`.tree-item[data-path="${d}/Classeur/equipe.csv"]`)).toBeVisible();
  await expect(page.locator(`.tree-item[data-path="${d}/Classeur/Compte rendu.md"]`)).toBeVisible();
});
