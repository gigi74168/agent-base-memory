// Tableaux Markdown (| a | b |) : lecture en lignes/cellules et réécriture propre, colonnes alignées.
// Utilisé par l'éditeur visuel des notes pour modifier un tableau comme dans un tableur.

// Coupe une ligne en cellules, sur les | qui ne sont ni échappés (\|) ni dans du `code`.
export function splitRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = [];
  let cur = '';
  let code = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && s[i + 1] === '|') { cur += '\\|'; i++; continue; }
    if (ch === '`') code = !code;
    if (ch === '|' && !code) { cells.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

const ALIGN = { left: ':---', center: ':---:', right: '---:', none: '---' };

export function parseTable(src) {
  const lines = src.replace(/\r/g, '').split('\n').filter((l) => l.trim() !== '');
  if (lines.length < 2) return null;
  const head = splitRow(lines[0]);
  const delim = splitRow(lines[1]);
  if (!delim.every((d) => /^:?-+:?$/.test(d.replace(/\s/g, '')))) return null;
  const aligns = head.map((_, i) => {
    const d = (delim[i] || '---').replace(/\s/g, '');
    if (d.startsWith(':') && d.endsWith(':')) return 'center';
    if (d.endsWith(':')) return 'right';
    if (d.startsWith(':')) return 'left';
    return 'none';
  });
  const rows = [head, ...lines.slice(2).map(splitRow)].map((r) => {
    const row = r.slice(0, head.length);
    while (row.length < head.length) row.push('');
    return row;
  });
  return { rows, aligns };
}

// Texte d'une cellule tel qu'on le tape -> Markdown d'une cellule (une seule ligne, | échappé).
export const cellToMd = (text) => String(text ?? '').replace(/\r/g, '').trim()
  .replace(/\n/g, '<br>').replace(/\\\|/g, '|').replace(/\|/g, '\\|');
// Markdown d'une cellule -> texte à modifier (sans les \ d'échappement ni les <br>).
export const mdToCell = (md) => String(md ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/\\([!-/:-@[-`{-~])/g, '$1');

const width = (s) => [...s].length;
export function serializeTable({ rows, aligns }) {
  const cols = Math.max(1, ...rows.map((r) => r.length));
  const al = Array.from({ length: cols }, (_, i) => aligns[i] || 'none');
  const grid = rows.map((r) => Array.from({ length: cols }, (_, i) => r[i] ?? ''));
  const w = al.map((a, i) => Math.max(ALIGN[a].length, ...grid.map((r) => width(r[i]))));
  const pad = (s, i) => {
    const n = w[i] - width(s);
    if (al[i] === 'right') return ' '.repeat(n) + s;
    if (al[i] === 'center') return ' '.repeat(Math.floor(n / 2)) + s + ' '.repeat(Math.ceil(n / 2));
    return s + ' '.repeat(n);
  };
  const line = (cells) => `| ${cells.join(' | ')} |`;
  const delim = al.map((a, i) => {
    const n = w[i];
    if (a === 'left') return `:${'-'.repeat(n - 1)}`;
    if (a === 'right') return `${'-'.repeat(n - 1)}:`;
    if (a === 'center') return `:${'-'.repeat(n - 2)}:`;
    return '-'.repeat(n);
  });
  return [line(grid[0].map(pad)), line(delim), ...grid.slice(1).map((r) => line(r.map(pad)))].join('\n');
}
