// Aperçu de l'IA : un petit compteur glissé dans chaque boucle des scripts AFFICHÉS (jamais dans le fichier
// proposé). Sans lui, un « while (true) » écrit par l'IA gèlerait l'onglet de l'utilisateur, car tous les
// navigateurs n'isolent pas les cadres dans un processus à part. abmTick() est posé par preview-probe.js :
// il arrête une boucle qui tourne depuis plus de 3 secondes, avec une erreur que l'IA voit.
// Aucune ligne n'est ajoutée. Si le résultat ne se lit plus comme du JavaScript, on garde l'original.
import { checkJs } from './code-edit.js';

const WORD = /[\w$\u00aa-\uffff]/;
const BEFORE_REGEX = /(?:^|[(,=:[!&|?{};+\-*%~^<>]|\b(?:return|typeof|case|in|of|do|else|void|delete|throw|new|await|yield))$/;

export function guardLoops(code) {
  const add = []; // [position, texte]
  const parens = []; // boucles dont on attend la parenthèse fermante : 'for' ou null
  let last = ''; // derniers caractères utiles, pour reconnaître une expression régulière
  const push = (s) => { last = (last + s).slice(-12); };
  const skipString = (i, q) => { let k = i + 1; while (k < code.length && code[k] !== q && code[k] !== '\n') k += code[k] === '\\' ? 2 : 1; return k + 1; };
  const skipTemplate = (i) => {
    let k = i + 1;
    while (k < code.length) {
      if (code[k] === '\\') { k += 2; continue; }
      if (code[k] === '`') return k + 1;
      if (code[k] === '$' && code[k + 1] === '{') {
        let d = 1; k += 2;
        while (k < code.length && d) {
          const c = code[k];
          if (c === '`') { k = skipTemplate(k); continue; }
          if (c === '"' || c === "'") { k = skipString(k, c); continue; }
          if (c === '{') d++; else if (c === '}') d--;
          k++;
        }
        continue;
      }
      k++;
    }
    return k;
  };
  const skipSpace = (k) => {
    for (;;) {
      while (/\s/.test(code[k] || '')) k++;
      if (code.startsWith('//', k)) { const e = code.indexOf('\n', k); k = e === -1 ? code.length : e; } else if (code.startsWith('/*', k)) { const e = code.indexOf('*/', k); k = e === -1 ? code.length : e + 2; } else return k;
    }
  };
  for (let i = 0; i < code.length;) {
    const c = code[i];
    if (/\s/.test(c)) { i++; if (WORD.test(last.slice(-1))) push(' '); continue; }
    if (c === '/' && (code[i + 1] === '/' || code[i + 1] === '*')) { i = skipSpace(i); continue; }
    if (c === '"' || c === "'") { i = skipString(i, c); push('""'); continue; }
    if (c === '`') { i = skipTemplate(i); push('""'); continue; }
    if (c === '/' && BEFORE_REGEX.test(last.trimEnd())) {
      let k = i + 1; let set = false;
      while (k < code.length && code[k] !== '\n' && (set || code[k] !== '/')) { if (code[k] === '\\') k++; else if (code[k] === '[') set = true; else if (code[k] === ']') set = false; k++; }
      i = k + 1; push('""'); continue;
    }
    if (WORD.test(c)) {
      let k = i; while (k < code.length && WORD.test(code[k])) k++;
      const w = code.slice(i, k);
      const isLoop = (w === 'while' || w === 'for') && !last.trimEnd().endsWith('.');
      push(w); i = k;
      if (!isLoop) continue;
      let p = skipSpace(k);
      if (w === 'for' && /^await\b/.test(code.slice(p, p + 6))) p = skipSpace(p + 5);
      if (code[p] !== '(') continue;
      if (w === 'while') add.push([p + 1, 'abmTick(),']);
      parens.push(w === 'for' ? 'for' : null);
      push('('); i = p + 1;
      continue;
    }
    if (c === '(') parens.push(null);
    else if (c === ')' && parens.pop() === 'for') {
      const p = skipSpace(i + 1);
      if (code[p] === '{') add.push([p + 1, 'abmTick();']);
      else if (code[p] === ';') add.push([p, 'abmTick()']);
      else add.push([p, 'if(abmTick(),1) ']);
    }
    push(c); i++;
  }
  let out = ''; let at = 0;
  for (const [p, t] of add.sort((a, b) => a[0] - b[0])) { out += code.slice(at, p) + t; at = p; }
  return out + code.slice(at);
}

export async function guarded(code, { module = false } = {}) {
  if (code.length > 400_000) return code;
  const out = guardLoops(code);
  return out !== code && (await checkJs(out, { module })).length ? code : out;
}
