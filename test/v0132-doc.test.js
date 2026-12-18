// v0.13.2 : logique des aperçus de documents de l'IA (type, résumé, message « Modifier avec l'IA »).
// Le rendu lui-même (diapos, tableur, page) se voit dans le navigateur : tests e2e/v0132.spec.js.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.localStorage = { getItem: () => 'fr', setItem() {} };
globalThis.document ??= { documentElement: {}, addEventListener() {}, createElement: () => ({}) };
const { docKind, docSummary, docEditPrompt, codeFirst } = await import('../public/js/doc-preview.js');
const { codeBlocks } = await import('../public/js/ai-stream.js');

test('type de document d’après le nom', () => {
  assert.equal(docKind('Cours/Réseaux.slides.md'), 'slides');
  assert.equal(docKind('Projet.board.json'), 'board');
  assert.equal(docKind('Budget.csv'), 'sheet');
  assert.equal(docKind('notes.TSV'), 'sheet');
  assert.equal(docKind('site/index.html'), 'page');
  assert.equal(docKind('Résumé.md'), 'note');
  assert.equal(docKind('liste.txt'), 'text');
  assert.equal(docKind('LISEZMOI'), 'text');
  assert.equal(docKind('app.py'), 'code');
  assert.equal(docKind('data.json'), 'code');
  assert.ok(codeFirst('app.js'));
  assert.ok(!codeFirst('Budget.csv'));
});

test('résumé : diapos, lignes × colonnes, tickets, lignes', () => {
  assert.equal(docSummary('a.slides.md', '# Un\n---\n# Deux\n\n---\n# Trois'), '3 diapo(s)');
  assert.equal(docSummary('a.slides.md', '---\ntheme: sombre\n---\n# Un\n---\n# Deux'), '2 diapo(s)');
  assert.equal(docSummary('a.csv', 'Nom,Prix,Qté\nCâble,5,2\nSwitch,30,1\n\n'), '2 lignes × 3 colonnes');
  assert.equal(docSummary('a.csv', 'Nom;Prix\nCâble;5'), '1 lignes × 2 colonnes');
  assert.equal(docSummary('a.board.json', JSON.stringify({ columns: [{ cards: [{}, {}] }, { cards: [{}] }, {}] })), '3 ticket(s)');
  assert.equal(docSummary('a.board.json', '{pas du json'), 'JSON invalide');
  assert.equal(docSummary('a.py', 'a = 1\nb = 2\n'), '2 ligne(s)');
});

test('« Modifier avec l’IA » : le document part en entier, dans un bloc que le chat sait relire', () => {
  const p = docEditPrompt({ path: 'Budget.csv', text: 'Nom,Prix\nCâble,5\n' });
  assert.match(p, /^Document to modify: Budget\.csv/);
  const [blk] = codeBlocks(p);
  assert.equal(blk.path, 'Budget.csv');
  assert.equal(blk.lang, 'csv');
  assert.equal(blk.code, 'Nom,Prix\nCâble,5');
  assert.match(p, /COMPLETE modified document/);
  // un document qui contient déjà ``` : la clôture est plus longue, le bloc reste entier
  const md = '# Note\n```js\nconsole.log(1)\n```\nFin';
  const q = docEditPrompt({ path: 'Note.md', text: md });
  const blocks = codeBlocks(q);
  assert.equal(blocks[0].path, 'Note.md');
  assert.equal(blocks[0].code, md);
  assert.equal(codeBlocks(docEditPrompt({ path: 'p.board.json', text: '{}' }))[0].lang, 'json');
  assert.equal(codeBlocks(docEditPrompt({ path: 'i.html', text: '<p>' }))[0].lang, 'html');
  assert.equal(codeBlocks(docEditPrompt({ path: 'a.slides.md', text: '# A' }))[0].lang, 'markdown');
});
