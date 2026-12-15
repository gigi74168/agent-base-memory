// Moteur du tableur : CSV et formules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCSV, toCSV, detectDelimiter, Sheet, colName, colIndex, shiftFormula, isErr } from '../public/js/sheet-engine.js';

test('CSV : séparateur, guillemets, retours à la ligne', () => {
  assert.equal(detectDelimiter('a;b;c\n1;2;3'), ';');
  assert.equal(detectDelimiter('a,b\n1,2'), ',');
  assert.equal(detectDelimiter('a\tb', 'x.tsv'), '\t');
  const { rows, delimiter } = parseCSV('nom;note\n"Dupont; Jean";"il a dit ""oui""\nfin"\n');
  assert.equal(delimiter, ';');
  assert.deepEqual(rows, [['nom', 'note'], ['Dupont; Jean', 'il a dit "oui"\nfin']]);
  assert.equal(toCSV(rows, ';'), 'nom;note\n"Dupont; Jean";"il a dit ""oui""\nfin"\n');
  assert.equal(toCSV([['a', '', ''], ['', ''], ['']], ','), 'a\n');
  assert.equal(parseCSV('﻿a,b').bom, true);
});

test('colonnes : A, Z, AA', () => {
  assert.equal(colName(0), 'A'); assert.equal(colName(25), 'Z'); assert.equal(colName(26), 'AA');
  assert.equal(colIndex('AB'), 27);
});

test('formules : calculs, fonctions françaises et anglaises, erreurs', () => {
  const s = new Sheet([
    ['10', '3,5', '=A1+B1', '=SOMME(A1:B2)', '=SUM(A1,B1)'],
    ['2', '', '=A1/A3', '=MOYENNE(A1:A2)', '=SI(A1>5;"grand";"petit")'],
    ['0', 'x', '=C3', '=A1*B3', '=ARRONDI(B1*3;1)'],
    ['=NB(A1:B3)', '=CONCAT("a";A2;"b")', '=A:A', '=SIERREUR(1/0;"oups")', '=MAX(A1:A3)-MIN(A1:A3)'],
    ['=2^3+50%', '=1,5*2', '=ET(VRAI;A1>1)', '=NBVAL(A1:B3)', '=A1&" €"'],
  ], { decimalComma: true });
  const v = (r, c) => s.value(r, c);
  assert.equal(v(0, 2), 13.5);
  assert.equal(v(0, 3), 15.5);
  assert.equal(v(0, 4), 13.5);
  assert.deepEqual(v(1, 2), { err: '#DIV/0!' });
  assert.equal(v(1, 3), 6);
  assert.equal(v(1, 4), 'grand');
  assert.deepEqual(v(2, 2), { err: '#CYCLE!' });
  assert.ok(isErr(v(2, 3)));
  assert.equal(v(2, 4), 10.5);
  assert.equal(v(3, 0), 4);
  assert.equal(v(3, 1), 'a2b');
  assert.equal(v(3, 3), 'oups');
  assert.equal(v(3, 4), 10);
  assert.equal(v(4, 0), 8.5);
  assert.equal(v(4, 1), 3);
  assert.equal(v(4, 2), true);
  assert.equal(v(4, 3), 5);
  assert.equal(v(4, 4), '10 €');
  assert.deepEqual(new Sheet([['=INCONNU(1)']]).value(0, 0), { err: '#NOM?' });
  assert.deepEqual(new Sheet([['=1+']]).value(0, 0), { err: '#ERREUR!' });
  assert.equal(s.display(0, 3).text, '15,5');
});

test('formules : pas d\'exécution de code', () => {
  const s = new Sheet([['=constructor("return 1")()'], ['=__proto__'], ['=A1.toString']]);
  for (let r = 0; r < 3; r++) assert.ok(isErr(s.value(r, 0)));
});

test('recopie : décalage des références relatives', () => {
  assert.equal(shiftFormula('=A1+$B$2+C$3+$D4', 1, 1), '=B2+$B$2+D$3+$D5');
  assert.equal(shiftFormula('=SOMME(A1:A3)&"A1"', 2, 0), '=SOMME(A3:A5)&"A1"');
  assert.equal(shiftFormula('=A1', -1, 0), '=#REF!');
});
