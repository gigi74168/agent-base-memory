// Modifications de code écrites par l'IA : les blocs « file=chemin lines=12-18 » d'une réponse et leur
// application à un texte. Module pur (ni DOM ni traduction), partagé par l'interface et par le serveur
// (src/code-tools.js), pour que les deux comprennent exactement la même chose.

// Tous les blocs de code d'un texte Markdown, dans l'ordre (le n-ième correspond au n-ième <pre> affiché).
// path : le fichier visé par « file=chemin » (null : le fichier ouvert ou la sélection).
export function codeBlocks(markdown) {
  const out = [];
  const re = /^ {0,3}(`{3,}|~{3,})([^\n`]*)\n([\s\S]*?)\n? {0,3}\1[ \t]*$/gm;
  let m;
  while ((m = re.exec(String(markdown || '')))) {
    const info = m[2].trim();
    // v0.18.5 : un chemin avec des espaces s'écrit entre guillemets
    const file = info.match(/(?:^|\s)(?:file|path)=(?:"([^"]+)"|'([^']+)'|["']?([^\s"']+))/i);
    // v0.17.8 : modification de quelques lignes seulement : lines=12-18 (remplace), after=12 (insère)
    const lines = info.match(/(?:^|\s)lines?=["']?(\d+)(?:\s*[-–:]\s*(\d+))?/i);
    const after = info.match(/(?:^|\s)after=["']?(\d+)/i);
    // v0.18.5 : empreinte des lignes visées (posée par l'appli, jamais par l'IA)
    const sum = info.match(/(?:^|\s)sum=([a-z0-9]+)/)?.[1] || null;
    const range = lines ? { from: Number(lines[1]), to: Math.max(Number(lines[1]), Number(lines[2] || lines[1])) } : after ? { after: Number(after[1]) } : null;
    // v0.18.5 : blocs « SEARCH / REPLACE » (modèle sans outils) : le serveur les change en lignes à appliquer.
    // Le chemin peut aussi être écrit juste au-dessus, comme beaucoup de modèles l'ont appris.
    const edits = range ? null : searchReplace(m[3]);
    const above = edits && !file ? edits.path || /(?:^|\n)[ \t*`#]*([^\s*`][^\n*`]*\.\w{1,8})[*`: \t]*\n+$/.exec(markdown.slice(Math.max(0, m.index - 300), m.index))?.[1] : null;
    const path = file ? (file[1] || file[2] || file[3]).replace(/^\.?\/+/, '') : above ? above.trim().replace(/^\.?\/+/, '') : null;
    // refused= : modification écartée par le serveur (passage introuvable, code laissé de côté)
    const refused = info.match(/(?:^|\s)refused=(\w+)/)?.[1] || null;
    out.push({ lang: info.split(/\s+/)[0] || '', info, path, code: range && !sum ? stripNumbers(m[3]) : m[3], range, ...(sum ? { sum } : {}), ...(edits ? { edits: edits.list } : {}), ...(refused ? { refused } : {}), at: m.index, end: m.index + m[0].length });
  }
  return out;
}

// « <<<<<<< SEARCH … ======= … >>>>>>> REPLACE », une ou plusieurs fois → { path, list: [{ old, neu }] }, ou null.
export function searchReplace(code) {
  const lines = String(code ?? '').split('\n');
  const list = [];
  let path = null; let old = null; let neu = null;
  for (const l of lines) {
    if (old == null) {
      if (/^\s*[<-]{5,9} ?SEARCH>?\s*$/.test(l)) old = [];
      else if (l.trim() && !list.length) { if (path) return null; path = l.trim(); }
      else if (l.trim()) return null;
    } else if (neu == null) {
      if (/^={5,9}\s*$/.test(l)) neu = []; else old.push(l);
    } else if (/^\s*[>+]{5,9} ?REPLACE>?\s*$/.test(l)) { list.push({ old: old.join('\n'), neu: neu.join('\n') }); old = null; neu = null; } else neu.push(l);
  }
  return list.length && old == null && (!path || /^[^<>|]{1,200}\.\w{1,8}$/.test(path)) ? { path, list } : null;
}

// L'IA recopie parfois les numéros de ligne qu'on lui montre (« 12 | code ») : on les enlève.
export function stripNumbers(code) {
  const lines = String(code).split('\n');
  return lines.length && lines.some((l) => l.trim()) && lines.every((l) => !l.trim() || /^\s*\d+ \| ?/.test(l)) ? lines.map((l) => l.replace(/^\s*\d+ \| ?/, '')).join('\n') : String(code);
}

// Petite empreinte de quelques lignes : sert à voir qu'elles n'ont pas changé depuis la réponse.
export function lineSum(lines) {
  let x = 0x811c9dc5;
  for (const ch of lines.map((l) => l.replace(/\s+$/, '')).join('\n')) x = Math.imul(x ^ ch.codePointAt(0), 0x01000193) >>> 0;
  return x.toString(36);
}

// v0.17.8 : applique des modifications de lignes (numéros de la version vue par l'IA) à un texte.
// edits : [{ range: { from, to } | { after }, code, sum }]. Les plus basses d'abord, pour garder les numéros justes.
// done : modifications déjà appliquées au texte (même numérotation), pour décaler les suivantes.
// v0.18.5 : avec une empreinte (sum), si les lignes ont bougé (tu as tapé pendant que l'IA travaillait), on
// les retrouve ; si elles ont changé, on refuse au lieu d'écrire au mauvais endroit.
export function applyLineEdits(text, edits, done = []) {
  const eol = /\r\n/.test(String(text ?? '')) ? '\r\n' : '\n';
  const lines = String(text ?? '').split(/\r?\n/);
  const trailing = lines.length > 1 && lines[lines.length - 1] === '';
  if (trailing) lines.pop();
  const start = (e) => (e.range.after != null ? e.range.after + 0.5 : e.range.from);
  const shiftAt = (pos) => done.filter((d) => start(d) < pos).reduce((n, d) => n + d.delta, 0);
  const sorted = [...edits].sort((a, b) => start(b) - start(a));
  const applied = [];
  const gone = (e) => Object.assign(new Error('lines_gone'), { code: 'lines_gone', range: { from: e.range.after ?? e.range.from, to: e.range.after ?? e.range.to } });
  // place (indice 0) de n lignes qui ont cette empreinte, au plus près de « at » ; -1 si introuvable
  const locate = (sum, at, n) => {
    const ok = (i) => i >= 0 && i + n <= lines.length && lineSum(lines.slice(i, i + n)) === sum;
    if (ok(at)) return at;
    const hits = [];
    for (let i = 0; i + n <= lines.length && hits.length < 2; i++) if (ok(i)) hits.push(i);
    return hits.length === 1 ? hits[0] : -1;
  };
  for (const e of sorted) {
    const add = e.code === '' ? [] : String(e.code).replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
    const shift = shiftAt(start(e));
    if (e.range.after != null) {
      let at = Math.min(Math.max(0, e.range.after + shift), lines.length);
      if (e.sum && e.sum !== 'top' && at > 0) { const i = locate(e.sum, at - 1, 1); if (i === -1) throw gone(e); at = i + 1; }
      lines.splice(at, 0, ...add);
      applied.push({ ...e, delta: add.length });
    } else {
      let from = Math.max(1, e.range.from + shift);
      if (e.sum) { const i = locate(e.sum, from - 1, e.range.to - e.range.from + 1); if (i === -1) throw gone(e); from = i + 1; }
      const to = e.sum ? from + e.range.to - e.range.from : Math.max(from, e.range.to + shift);
      if (from > lines.length + 1) throw gone(e);
      const removed = Math.min(to, lines.length) - from + 1;
      lines.splice(from - 1, Math.max(0, removed), ...add);
      applied.push({ ...e, delta: add.length - Math.max(0, removed) });
    }
  }
  return { text: lines.join(eol) + (trailing ? eol : ''), applied };
}
