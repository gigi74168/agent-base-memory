// Assistant de code : retrouver dans le fichier le passage que l'IA veut changer, même recopié de travers.
// Règles : du plus strict au plus tolérant ; à chaque étape une seule place possible, sinon on refuse ;
// et seules les lignes que l'IA change vraiment sont écrites. Les lignes de contexte gardent leur version
// du fichier (espaces, guillemets, indentation). Voir docs/recherche/assistant-code.md.
import { stripNumbers } from '../public/js/line-edits.js';

export const splitLines = (t) => { const l = String(t ?? '').split('\n'); if (l.length > 1 && l[l.length - 1] === '') l.pop(); return l; };
export const lineAt = (text, pos) => { let n = 1; for (let i = text.indexOf('\n'); i !== -1 && i < pos; i = text.indexOf('\n', i + 1)) n++; return n; };
const numberedFrom = (lines, start) => lines.map((l, i) => `${String(start + i).padStart(3)} | ${l}`).join('\n');

// ---------- code laissé de côté (« // ... reste du code ») ----------
const DOTS = /\.{3}|…/;
const LEFT = /(?<!\p{L})(?:rest|existing|unchanged|remaining|same as|previous|original|omitted|reste|existante?s?|inchangée?s?|identiques?|précédente?s?)(?!\p{L})/iu;
const LEFT_ALONE = /^(?:(?:the )?rest of (?:the |your |my )?(?:\w+ ){0,3}(?:here|unchanged|stays?|remains?|is|as)\b.*|(?:existing|remaining|previous) (?:code|content|html|css|js|functions?|styles?|rows?|items?) (?:here|unchanged|stays?|remains?|goes)\b.*|(?:unchanged|no changes?)(?: (?:code|lines?|here))?|(?:le |la )?reste (?:du |de la |des )?(?:\p{L}+ ){0,3}(?:ici|inchangée?|identique|ne change pas)|inchangée?s?|(?:code|contenu) (?:existant|inchangé|identique)(?: ici)?)$/iu;
// → [{ line, text }] : lignes qui remplacent du code par une annonce. known : texte où elles existent déjà.
export function leftOut(text, { ext = '', known = '' } = {}) {
  const prose = ['md', 'txt', 'markdown'].includes(ext);
  const have = new Set(String(known).split('\n').map((l) => l.trim()));
  const out = [];
  String(text ?? '').split('\n').forEach((raw, i) => {
    const l = raw.trim();
    if (!l || l.length > 160 || have.has(l)) return;
    const core = l.replace(/^(?:\{?\/\*+|\/\/+|#+|<!--|--|;+|%+)\s*/, '').replace(/\s*(?:\*+\/\}?|-->)$/, '').trim();
    const comment = core !== l || !core;
    const bare = core.replace(/^[([]\s*|\s*[)\]]$/g, '').trim();
    const only = /^(?:\.{3,}|…)$/.test(bare);
    const wrapped = bare !== core;
    if ((only && (comment ? !prose : !prose && !['py', 'pyi'].includes(ext)))
      || ((comment || wrapped) && !only && DOTS.test(bare) && /^(?:\.{3}|…)|(?:\.{3}|…)$/.test(bare) && LEFT.test(bare))
      || (comment && !prose && LEFT_ALONE.test(bare.replace(/[.…:]+$/, '')))) out.push({ line: i + 1, text: l.slice(0, 120) });
  });
  return out;
}

// ---------- réparer ce que le modèle a abîmé ----------
const ENT = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#x27;': "'", '&apos;': "'", '&nbsp;': '\u00a0', '&amp;': '&' };
const entities = (t) => t.replace(/&(?:lt|gt|quot|#39|#x27|apos|nbsp|amp);/g, (m) => ENT[m]);
// Échappements en trop (« \" » ou « \n » écrits en toutes lettres) : dans new_text, seulement ceux vus dans old_text.
const ESC = /\\([nt"'`/\\])/g;
const unescape = (t, kinds) => t.replace(ESC, (m, c) => (!kinds.has(c) ? m : c === 'n' ? '\n' : c === 't' ? '\t' : c));
function variants(old, neu) {
  const out = [{ old, neu, how: 'exact' }];
  const push = (o, n, how) => { if (o !== old && o.trim() && !out.some((v) => v.old === o)) out.push({ old: o, neu: n, how }); };
  push(entities(old), entities(neu), 'escapes');
  const kinds = new Set([...old.matchAll(ESC)].map((m) => m[1]));
  if (kinds.size) push(unescape(old, kinds), unescape(neu, kinds), 'escapes');
  return out;
}

// Signes de ponctuation « typographiques » → ceux du clavier. Un caractère pour un caractère : les positions restent justes.
const SIGNS = [[/[\u2018\u2019\u201a\u201b\u00b4]/g, "'"], [/[\u201c\u201d\u201e\u201f]/g, '"'], [/[\u2010-\u2015\u2212]/g, '-'], [/[\u00a0\u2002-\u200a\u202f\u205f]/g, ' ']];
const signs = (t) => SIGNS.reduce((s, [re, c]) => s.replace(re, c), t);

// ---------- comparaison de lignes ----------
const squash = (l) => l.trim().replace(/\s+/g, ' ');
const LEVELS = [
  { how: 'spaces', key: (l) => l.trimEnd() },
  { how: 'spaces', key: (l) => l.trim() },
  { how: 'spaces', key: squash },
  { how: 'signs', key: (l) => squash(signs(l)).normalize('NFC') },
];
const strictest = LEVELS[LEVELS.length - 1].key;
const lead = (l) => /^[ \t]*/.exec(l)[0];

// Ressemblance de deux lignes, de 0 à 1 (distance d'édition).
export function alike(a, b) {
  a = strictest(a).slice(0, 300); b = strictest(b).slice(0, 300);
  if (a === b) return 1;
  const max = Math.max(a.length, b.length);
  if (Math.min(a.length, b.length) < max * 0.5) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return 1 - prev[b.length] / max;
}

// Morceaux qui changent, en indices de lignes [a0, a1[ → [b0, b1[. join : réunit ceux séparés de 2 lignes au plus.
export function hunksOf(a, b, { join = 2 } = {}) {
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length; let eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  if (ea === s && eb === s) return [];
  const n = ea - s; const m = eb - s;
  if (n * m > 4_000_000) return [{ a0: s, a1: ea, b0: s, b1: eb }];
  const w = m + 1;
  const L = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i * w + j] = a[s + i] === b[s + j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
  const out = [];
  let i = 0; let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[s + i] === b[s + j]) { i++; j++; continue; }
    const h = { a0: s + i, b0: s + j };
    while ((i < n || j < m) && !(i < n && j < m && a[s + i] === b[s + j])) {
      if (j >= m || (i < n && L[(i + 1) * w + j] >= L[i * w + j + 1])) i++; else j++;
    }
    h.a1 = s + i; h.b1 = s + j;
    const prev = out[out.length - 1];
    if (prev && h.a0 - prev.a1 <= join) { prev.a1 = h.a1; prev.b1 = h.b1; } else out.push(h);
  }
  return out;
}

// ---------- écrire à la bonne place ----------
// Traduit l'indentation du modèle vers celle du fichier (tabulations, 2 ou 4 espaces, bloc recopié sans marge).
function indenter(pairs, all, lines) {
  const known = new Map(pairs.filter(([w]) => w.trim()).map(([w, h]) => [lead(w), lead(h)]));
  if ([...known].every(([w, h]) => w === h)) return (l) => l;
  const widths = (ls) => [...new Set(ls.filter((l) => l.trim()).map((l) => lead(l).length))].sort((x, y) => x - y);
  const step = (ws) => ws.slice(1).reduce((m, w, i) => Math.min(m, w - ws[i]), Infinity);
  const spans = [...known].map(([w, h]) => [w.length, h.length]).sort((x, y) => x[0] - y[0]);
  const [lo, hi] = [spans[0], spans[spans.length - 1]];
  const tab = [...known.values()].some((h) => h.includes('\t'));
  const sample = lines.length > 3000 ? lines.slice(0, 3000) : lines;
  const theirs = step(widths(all)); // pas du modèle
  const ours = tab ? 1 : step(widths(sample.filter((l) => l.trim() && !/^\s*\*/.test(l)))); // pas du fichier
  // deux niveaux connus donnent le rapport exact ; sinon on compare les pas
  const slope = hi[0] > lo[0] && hi[1] > lo[1] ? (hi[1] - lo[1]) / (hi[0] - lo[0]) : Number.isFinite(theirs) && Number.isFinite(ours) && [...known].some(([w, h]) => w.includes('\t') !== h.includes('\t') || (w.length && w.length * ours === h.length * theirs)) ? ours / theirs : 1;
  return (l) => {
    if (!l.trim()) return '';
    const g = lead(l);
    if (known.has(g)) return known.get(g) + l.slice(g.length);
    const [w, h] = [...known].reduce((best, k) => (Math.abs(k[0].length - g.length) < Math.abs(best[0].length - g.length) ? k : best));
    const width = Math.max(0, Math.round(h.length + (g.length - w.length) * slope));
    return (width <= h.length ? h.slice(0, width) : h + (tab ? '\t' : ' ').repeat(width - h.length)) + l.slice(g.length);
  };
}

// Une ligne changée : ce que l'IA n'a pas touché au début et à la fin garde les signes du fichier (« ’ », « “ »).
function keepSigns(file, was, now) {
  const f = file.trim(); const o = was.trim(); const n = now.trim();
  if (f === o || f.length !== o.length || signs(f) !== signs(o)) return now;
  let a = 0;
  while (a < o.length && a < n.length && o[a] === n[a]) a++;
  let z = 0;
  while (z < o.length - a && z < n.length - a && o[o.length - 1 - z] === n[n.length - 1 - z]) z++;
  return lead(now) + f.slice(0, a) + n.slice(a, n.length - z) + f.slice(f.length - z);
}

// lines[at[i]] est la ligne du fichier qui correspond à want[i] (-1 : ligne vide en trop chez l'IA).
function write(lines, want, add, at) {
  const fix = indenter(want.map((w, i) => (at[i] < 0 ? ['', ''] : [w, lines[at[i]]])), [...want, ...add], lines);
  const out = [...lines];
  const first = at.find((x) => x >= 0); const last = at.findLast((x) => x >= 0);
  let from = Infinity; let to = 0; let grow = 0;
  for (const h of hunksOf(want, add, { join: 0 }).reverse()) {
    const real = at.slice(h.a0, h.a1).filter((x) => x >= 0);
    const before = at.slice(0, h.a0).findLast((x) => x >= 0);
    const start = real.length ? real[0] : before != null ? before + 1 : first;
    const cut = real.length ? real[real.length - 1] - real[0] + 1 : 0;
    const same = h.a1 - h.a0 === h.b1 - h.b0;
    const put = add.slice(h.b0, h.b1).map((l, i) => (same && at[h.a0 + i] >= 0 ? fix(keepSigns(lines[at[h.a0 + i]], want[h.a0 + i], l)) : fix(l)));
    out.splice(start, cut, ...put);
    from = Math.min(from, start); to = Math.max(to, start + cut);
    grow += put.length - cut;
  }
  if (from === Infinity) { from = first; to = last + 1; }
  return { text: out.join('\n'), from: from + 1, to: Math.max(from + 1, to + grow) };
}

// ---------- remplacer un passage ----------
// → { text, from, to, count, how, kept } ou { error }. from/to : lignes changées dans le nouveau texte.
// how : exact, spaces, signs, escapes, near ; kept : lignes que l'IA avait mal recopiées, gardées telles quelles.
export function replaceText(text, oldText, newText, { all = false, ext = '' } = {}) {
  let old = String(oldText ?? '').replace(/\r\n/g, '\n');
  let neu = String(newText ?? '').replace(/\r\n/g, '\n');
  if (!old.trim()) return { error: 'old_text is empty. Copy the exact lines to replace into old_text (or use write_file for a new file).' };
  if (old === neu) return { error: 'old_text and new_text are identical: nothing to change.' };
  const lazy = leftOut(neu, { ext, known: `${text}\n${old}` });
  if (lazy.length) return { error: `new_text leaves code out ("${lazy[0].text}"). It would be written as it is and the real code would be lost. Give the real lines, or use a shorter old_text with only the lines that change.` };
  let hint = 0;
  if (!text.includes(old)) {
    // l'IA a recopié les numéros de ligne qu'on lui montre
    const o = stripNumbers(old);
    if (o !== old) { hint = Number(/^\s*(\d+) \|/m.exec(old)?.[1]) || 0; old = o; neu = stripNumbers(neu); }
  }
  if (old === neu) return { error: 'old_text and new_text are identical: nothing to change.' };
  for (const v of variants(old, neu)) {
    let hits = occurrences(text, v.old);
    if (hits.length > 1 && !all && hint) { const h = hits.filter((p) => lineAt(text, p) === hint); if (h.length === 1) hits = h; }
    if (hits.length > 1 && !all) return { error: many(hits.map((p) => lineAt(text, p))) };
    if (hits.length) {
      let out = ''; let last = 0;
      for (const p of hits) { out += text.slice(last, p) + v.neu; last = p + v.old.length; }
      out += text.slice(last);
      const from = lineAt(text, hits[0]);
      return { text: out, from, to: from + v.neu.replace(/\n$/, '').split('\n').length - 1, count: hits.length, how: v.how };
    }
  }
  const lines = text.split('\n');
  for (const v of variants(old, neu)) {
    const want = v.old.replace(/^(?:[ \t]*\n)+/, '').replace(/\s+$/, '').split('\n');
    const add = v.neu.trim() ? v.neu.replace(/^(?:[ \t]*\n)+/, '').replace(/\s+$/, '').split('\n') : [];
    if (want.join('\n') === add.join('\n')) continue;
    for (const { how, key } of LEVELS) {
      const keys = want.map(key); const mine = lines.map(key);
      let found = [];
      for (let i = 0; i + keys.length <= mine.length; i++) {
        let k = 0;
        while (k < keys.length && mine[i + k] === keys[k]) k++;
        if (k === keys.length) found.push(i);
      }
      if (!found.length) continue;
      if (found.length > 1 && hint && found.includes(hint - 1)) found = [hint - 1];
      if (found.length > 1 && !all) return { error: many(found.map((i) => i + 1)) };
      let r = null; let n = 0; let next = Infinity;
      for (const i of found.reverse()) {
        if (i + want.length > next) continue; // deux places qui se chevauchent : une seule
        r = write(r ? r.text.split('\n') : lines, want, add, want.map((_, k) => i + k));
        next = i; n++;
      }
      return { ...r, count: n, how: v.how === 'escapes' ? 'escapes' : how };
    }
    // même texte dans une seule ligne, aux guillemets et tirets près
    const flat = signs(text); const at = occurrences(flat, signs(v.old));
    if (at.length === 1 && v.old.length >= 6) {
      const file = text.slice(at[0], at[0] + v.old.length);
      const line = lineAt(text, at[0]);
      const put = v.old.includes('\n') ? v.neu : keepSigns(file, v.old, v.neu);
      return { text: text.slice(0, at[0]) + put + text.slice(at[0] + v.old.length), from: line, to: line + put.split('\n').length - 1, count: 1, how: 'signs' };
    }
    if (at.length > 1 && !all) return { error: many(at.map((p) => lineAt(text, p))) };
    const near = nearMatch(lines, want, add);
    if (near) return near;
  }
  const lost = leftOut(old, { ext: 'js', known: text });
  if (lost.length) return { error: `old_text contains "${lost[0].text}", which is not in the file: every line must be real. Use a shorter passage without gaps, or one edit per place.` };
  const done = neu.trim().length >= 12 && occurrences(text, neu.trim());
  if (done?.length) return { error: `old_text was not found, but new_text is already in the file (line ${lineAt(text, done[0])}): this change seems to be done already. Go on with the next step.` };
  return { error: `old_text was not found in the file. ${nearest(text, old)}`, near: true };
}
const many = (at) => `old_text appears ${at.length} times (lines ${at.slice(0, 8).join(', ')}${at.length > 8 ? '…' : ''}). Add a few lines before or after it so that it matches only one place, or set replace_all to true.`;

function occurrences(text, old) {
  const out = [];
  for (let i = text.indexOf(old); i !== -1 && out.length < 2000; i = text.indexOf(old, i + old.length)) out.push(i);
  return out;
}

// Le modèle a mal recopié une ou deux lignes de CONTEXTE (un commentaire, une ligne vide en plus ou en moins).
// Accepté seulement si les lignes qu'il change, elles, sont justes, et s'il n'y a qu'un endroit possible.
function nearMatch(lines, want, add) {
  const w = want.map((l, i) => ({ i, k: strictest(l) })).filter((x) => x.k);
  const f = lines.map((l, i) => ({ i, k: strictest(l) })).filter((x) => x.k);
  if (w.length < 3 || w.length > 200 || f.length > 20_000) return null;
  const bad = Math.floor(w.length / 3); // lignes fausses acceptées
  const found = [];
  for (let s = 0; s + w.length <= f.length; s++) {
    let miss = 0;
    for (let k = 0; k < w.length && miss <= bad; k++) if (f[s + k].k !== w[k].k) miss++;
    if (miss <= bad) found.push(s);
  }
  if (found.length !== 1) return null;
  const at = want.map(() => -1);
  w.forEach((x, k) => { at[x.i] = f[found[0] + k].i; });
  const changed = new Set();
  for (const h of hunksOf(want, add, { join: 0 })) for (let i = h.a0; i < h.a1; i++) changed.add(i);
  const kept = [];
  for (const { i, k } of w) {
    if (strictest(lines[at[i]]) === k) continue;
    if (changed.has(i) || alike(want[i], lines[at[i]]) < 0.7) return null;
    kept.push(at[i] + 1);
  }
  // lignes vides du fichier entre deux lignes supprimées : elles partent avec ; ailleurs, rien ne bouge
  return { ...write(lines, want, add, at), count: 1, how: kept.length ? 'near' : 'spaces', kept };
}

// Le passage du fichier qui ressemble le plus à ce que l'IA cherchait, avec ses numéros de ligne.
function nearest(text, old) {
  const words = (l) => new Set(l.toLowerCase().split(/[^\p{L}\p{N}_$]+/u).filter((w) => w.length > 1));
  const want = old.split('\n').filter((l) => l.trim()).slice(0, 30).map((l) => ({ t: l.trim(), w: words(l) }));
  const lines = splitLines(text);
  let best = { score: 0, at: 0 };
  const bags = lines.map(words);
  const close = (a, i) => {
    if (lines[i].trim() === a.t) return 1;
    if (!a.w.size || !bags[i].size) return 0;
    let n = 0;
    for (const w of a.w) if (bags[i].has(w)) n++;
    return (2 * n) / (a.w.size + bags[i].size) * 0.9;
  };
  for (let i = 0; i < lines.length && i < 6000; i++) {
    let s = 0;
    for (let k = 0; k < want.length && i + k < lines.length; k++) s += close(want[k], i + k);
    if (s > best.score) best = { score: s, at: i };
  }
  if (best.score < Math.max(0.4, want.length * 0.25)) return 'No similar passage exists: read the file again with read_file, then copy the lines exactly.';
  const a = Math.max(0, best.at - 1);
  const real = lines.slice(best.at, best.at + want.length).map((l) => l.trim());
  const wrong = want.find((x) => !real.includes(x.t));
  return `The closest passage is around line ${best.at + 1}:\n${numberedFrom(lines.slice(a, Math.min(lines.length, a + Math.min(want.length + 2, 16))), a + 1)}\n${wrong ? `This line of your old_text is not there: ${wrong.t.slice(0, 160)}\n` : ''}Copy the lines exactly (without the line numbers) and try again.`;
}
