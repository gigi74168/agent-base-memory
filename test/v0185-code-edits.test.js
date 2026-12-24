// v0.18.5 : banc d'essai des modifications ratées typiques des modèles (surtout locaux), relevées dans les
// outils de Cline, Roo Code, Copilot Chat, Aider, Gemini CLI et Codex (docs/recherche/assistant-code.md).
// Deux exigences : ce qui est sans ambiguïté doit passer, et rien ne doit jamais s'écrire au mauvais endroit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { replaceText, leftOut, alike } from '../src/code-match.js';

const JS = `import { h } from './ui.js';

// Affiche le total du panier
export function total(items) {
  let sum = 0;
  for (const it of items) {
    sum += it.price  *  it.qty; // prix  aligné
  }

  return sum;
}

export function vide(items) {
  return items.length === 0;
}
`;
const TABS = 'function a() {\n\tif (x) {\n\t\tgo();\n\t}\n}\n';
const PY = 'class Panier:\n    def total(self):\n        somme = 0\n        for p in self.prix:\n            somme += p\n        return somme\n';
const HTML = '<ul class="menu">\n    <li><a href="/a">L’accueil</a></li>\n    <li><a href="/b">“Prix” – tarifs</a></li>\n</ul>\n';

// [nom, fichier, old_text, new_text, résultat attendu | null (doit être refusé), options]
export const CASES = [
  ['exact', JS, 'let sum = 0;', 'let sum = 1;', JS.replace('sum = 0', 'sum = 1')],
  ['fins de ligne Windows dans l\'appel', JS, '  let sum = 0;\r\n  for (const it of items) {', '  let sum = 5;\r\n  for (const it of items) {', JS.replace('sum = 0', 'sum = 5')],
  ['numéros de ligne recopiés', JS, '  5 |   let sum = 0;', '  5 |   let sum = 2;', JS.replace('sum = 0', 'sum = 2')],
  ['numéros recopiés, passage en double : le numéro tranche', 'a\nx = 1\nb\nx = 1\n', '  4 | x = 1', '  4 | x = 2', 'a\nx = 1\nb\nx = 2\n'],
  ['espaces en trop en fin de ligne', JS, '  let sum = 0;   \n  for (const it of items) {', '  let sum = 3;\n  for (const it of items) {', JS.replace('sum = 0', 'sum = 3')],
  ['marge oubliée', JS, 'for (const it of items) {\n  sum += it.price * it.qty; // prix aligné\n}', 'for (const it of items) {\n  if (!it.qty) continue;\n  sum += it.price * it.qty; // prix aligné\n}',
    JS.replace('items) {\n    sum', 'items) {\n    if (!it.qty) continue;\n    sum')], // la ligne non changée garde ses espaces
  ['bloc décalé', PY, 'def total(self):\n    somme = 0', 'def total(self):\n    """Total."""\n    somme = 0', PY.replace('somme = 0', '"""Total."""\n        somme = 0')],
  ['fichier à 4 espaces, modèle à 2', PY, 'def total(self):\n  somme = 0\n  for p in self.prix:\n    somme += p', 'def total(self):\n  somme = 0\n  for p in self.prix:\n    if p:\n      somme += p',
    PY.replace('            somme += p', '            if p:\n                somme += p')],
  ['fichier à tabulations, modèle à espaces', TABS, '  if (x) {\n    go();\n  }', '  if (x) {\n    go();\n    if (y) {\n      stop();\n    }\n  }', TABS.replace('\t\tgo();\n', '\t\tgo();\n\t\tif (y) {\n\t\t\tstop();\n\t\t}\n')],
  ['guillemets et tirets du clavier', HTML, '    <li><a href="/b">"Prix" - tarifs</a></li>', '    <li><a href="/b">"Prix" - tarifs 2026</a></li>', HTML.replace('– tarifs', '– tarifs 2026')],
  ['apostrophe droite, un bout de ligne', HTML, 'L\'accueil</a>', 'L\'accueil du site</a>', HTML.replace('accueil', 'accueil du site')],
  ['entités HTML', HTML, '&lt;ul class=&quot;menu&quot;&gt;', '&lt;ul class=&quot;menu grand&quot;&gt;', HTML.replace('"menu"', '"menu grand"')],
  ['guillemets échappés en trop', HTML, '<ul class=\\"menu\\">', '<ul class=\\"nav\\">', HTML.replace('"menu"', '"nav"')],
  ['retours à la ligne écrits en toutes lettres', JS, '  let sum = 0;\\n  for (const it of items) {', '  let sum = 9;\\n  for (const it of items) {', JS.replace('sum = 0', 'sum = 9')],
  ['ligne vide oubliée', JS, '    sum += it.price  *  it.qty; // prix  aligné\n  }\n  return sum;', '    sum += it.price  *  it.qty; // prix  aligné\n  }\n  return Math.round(sum);', JS.replace('return sum', 'return Math.round(sum)')],
  ['ligne vide en trop', JS, 'export function vide(items) {\n\n  return items.length === 0;\n}', 'export function vide(items) {\n\n  return !items.length;\n}', JS.replace('items.length === 0', '!items.length')],
  ['commentaire voisin mal recopié', JS, '// Affiche le total d\'un panier\nexport function total(items) {\n  let sum = 0;', '// Affiche le total d\'un panier\nexport function total(items) {\n  let sum = 7;', JS.replace('sum = 0', 'sum = 7')],
  ['supprimer', JS, 'export function vide(items) {\n  return items.length === 0;\n}\n', '', JS.replace(/export function vide[\s\S]*$/, '')],
  ['remplacer partout malgré la marge', 'a {\n  x: 1;\n}\nb {\n    x: 1;\n}\n', '\tx: 1;', '\tx: 2;', 'a {\n  x: 2;\n}\nb {\n    x: 2;\n}\n', { all: true }],
  // à refuser
  ['deux places', JS + JS, 'let sum = 0;', 'let sum = 1;', null],
  ['deux places à la marge près', 'if (a) {\n  go();\n}\nif (b) {\n    go();\n}\n', '\tgo();', '\tstop();', null],
  ['la ligne à changer n\'existe pas', JS, 'export function vide(items) {\n  return items.size === 0;\n}', 'export function vide(items) {\n  return items.size < 1;\n}', null],
  ['trou dans old_text', JS, 'export function total(items) {\n  ...\n  return sum;\n}', 'export function total(items) {\n  return 0;\n}', null],
  ['« reste du code » dans new_text', JS, '  let sum = 0;', '  let sum = 0;\n  // ... reste du code', null],
  ['« rest unchanged » dans new_text', HTML, '<ul class="menu">', '<ul class="menu">\n<!-- rest of the list unchanged -->', null],
  ['majuscules différentes', 'const A = 1;\nconst a = 2;\n', 'Const a = 1;', 'const a = 3;', null],
  ['rien à voir', JS, 'def zorglub():', 'x', null],
  ['deux blocs presque pareils', 'a1();\nb();\nc();\nd();\n\na2();\nb();\nc();\nd();\n', 'a3();\nb();\nc();\nd();', 'a3();\nb();\nc();\ne();', null],
];

test('banc d\'essai : modifications ratées typiques', () => {
  for (const [name, file, old, neu, want, opts] of CASES) {
    const r = replaceText(file, old, neu, opts);
    if (want == null) assert.ok(r.error && r.text == null, `devait être refusé : ${name}`);
    else assert.equal(r.text, want, `${name} ${r.error || ''}`);
  }
});

test('les refus disent quoi faire', () => {
  const err = (name) => { const c = CASES.find((x) => x[0] === name); return replaceText(c[1], c[2], c[3], c[5]).error; };
  assert.match(err('trou dans old_text'), /every line must be real/);
  assert.match(err('« reste du code » dans new_text'), /leaves code out \("\/\/ \.\.\. reste du code"\)/);
  assert.match(err('la ligne à changer n\'existe pas'), / 14 \|   return items\.length === 0;[\s\S]*not there: return items\.size === 0;/);
  assert.match(replaceText(JS.replace('sum = 0', 'sum = 100'), 'let sum = 0;', 'let sum = 100;').error, /already in the file \(line 5\)/);
  const near = replaceText(JS, '// Affiche le total d\'un panier\nexport function total(items) {\n  let sum = 0;', '// Affiche le total d\'un panier\nexport function total(items) {\n  let sum = 7;');
  assert.deepEqual([near.how, near.kept, near.from], ['near', [3], 5]);
});

test('code laissé de côté : reconnu, sans gêner le vrai code', () => {
  const bad = ['// ...', '/* ... existing code ... */', '<!-- reste inchangé -->', '{/* ... rest of component ... */}', '# ... (rest of the function)', '...', '// reste du code inchangé', '// existing code here', '/* unchanged */', '(rest of methods ...)', '// Reste du fichier identique…'];
  for (const l of bad) assert.equal(leftOut(`a\n  ${l}\nb`, { ext: 'js' }).length, 1, l);
  const good = ['...props,', 'const [a, ...rest] = b;', '// Attends...', '// the rest of the items go to the cart', '<p>Chargement…</p>', "placeholder: 'Rechercher...',", '// original size', '// keep existing order', '* ...options', 'return [...rest];', '// existing code path is slower', '# previous'];
  for (const l of good) assert.deepEqual(leftOut(`a\n  ${l}\nb`, { ext: 'js' }), [], l);
  assert.deepEqual(leftOut('def f():\n    ...\n', { ext: 'py' }), []);
  assert.deepEqual(leftOut('Et ainsi de suite\n...\n', { ext: 'md' }), []);
  assert.deepEqual(leftOut('// ...\nx', { ext: 'js', known: 'a\n  // ...' }), []);
});

test('gros fichier : rapide, et ressemblance bornée', () => {
  const big = Array.from({ length: 12_000 }, (_, i) => `const valeur${i} = calcule(${i}, "texte ${i}");`).join('\n');
  const t0 = Date.now();
  assert.ok(replaceText(big, 'const valeur9000 = calcule(9000);\nrien();\nencore();\nplus();', 'x').error);
  assert.ok(replaceText(big, `${big}\nfin`, 'x').error);
  assert.ok(Date.now() - t0 < 4000, `${Date.now() - t0} ms`);
  assert.ok(alike('// total d\'un panier', '// total du panier') > 0.8 && alike('abc', 'xyz') === 0);
});
