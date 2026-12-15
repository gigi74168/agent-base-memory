// Moteur du tableur : lecture/écriture CSV et calcul des formules (=SOMME(A1:A5)…).
// Sans eval : un petit analyseur maison, utilisable dans le navigateur et dans les tests Node.

// ---------- CSV ----------
export function detectDelimiter(text, ext = '') {
  if (/\.tsv$/i.test(ext)) return '\t';
  const sample = text.slice(0, 20000);
  const count = { ';': 0, ',': 0, '\t': 0 };
  let q = false;
  for (const ch of sample) {
    if (ch === '"') q = !q;
    else if (!q && ch in count) count[ch]++;
    else if (!q && ch === '\n' && (count[';'] + count[','] + count['\t']) > 40) break;
  }
  if (count['\t'] > count[';'] && count['\t'] > count[',']) return '\t';
  return count[';'] >= count[','] && count[';'] > 0 ? ';' : ',';
}

export function parseCSV(text, delimiter = null, ext = '') {
  const d = delimiter || detectDelimiter(text, ext);
  const rows = [];
  let row = [], cell = '', q = false, i = 0;
  const src = text.replace(/^﻿/, '');
  while (i < src.length) {
    const ch = src[i];
    if (q) {
      if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i += 2; continue; } q = false; i++; continue; }
      cell += ch; i++; continue;
    }
    if (ch === '"' && cell === '') { q = true; i++; continue; }
    if (ch === d) { row.push(cell); cell = ''; i++; continue; }
    if (ch === '\r') { i++; continue; }
    if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; continue; }
    cell += ch; i++;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return { rows, delimiter: d, bom: src.length !== text.length };
}

export function toCSV(rows, delimiter = ',', { bom = false } = {}) {
  // on retire les lignes et colonnes vides de la fin
  let last = rows.length - 1;
  while (last >= 0 && !(rows[last] || []).some((c) => c !== '' && c != null)) last--;
  const kept = rows.slice(0, last + 1).map((r) => {
    let e = r.length - 1;
    while (e >= 0 && (r[e] === '' || r[e] == null)) e--;
    return r.slice(0, e + 1);
  });
  const width = Math.max(0, ...kept.map((r) => r.length));
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /["\n\r]/.test(s) || s.includes(delimiter) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const body = kept.map((r) => Array.from({ length: width }, (_, i) => esc(r[i])).join(delimiter)).join('\n');
  return (bom ? '﻿' : '') + (body ? `${body}\n` : '');
}

// ---------- adresses ----------
export function colName(i) {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
export function colIndex(name) {
  let n = 0;
  for (const ch of name.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}
export function parseRef(ref) {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,6})$/.exec(ref);
  return m ? { c: colIndex(m[1]), r: Number(m[2]) - 1 } : null;
}
export const cellName = (r, c) => `${colName(c)}${r + 1}`;

// ---------- valeurs ----------
const ERR = (code) => ({ err: code });
export const isErr = (v) => v != null && typeof v === 'object' && 'err' in v;
const NUM_RE = /^[-+]?(\d+([.,]\d+)?|[.,]\d+)(e[-+]?\d+)?\s*%?$/i;
export function literal(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (s === '') return null;
  if (NUM_RE.test(s.replace(/[   ]/g, ''))) {
    const t = s.replace(/[   ]/g, '');
    const pct = t.endsWith('%');
    const n = Number(t.replace('%', '').replace(',', '.'));
    if (Number.isFinite(n)) return pct ? n / 100 : n;
  }
  const up = s.toUpperCase();
  if (up === 'VRAI' || up === 'TRUE') return true;
  if (up === 'FAUX' || up === 'FALSE') return false;
  return String(raw);
}
function toNum(v) {
  if (isErr(v)) throw v;
  if (v == null || v === '') return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const l = literal(v);
  if (typeof l === 'number') return l;
  throw ERR('#VALEUR!');
}
const toStr = (v) => {
  if (isErr(v)) throw v;
  if (v == null) return '';
  if (typeof v === 'boolean') return v ? 'VRAI' : 'FAUX';
  if (typeof v === 'number') return formatNumber(v, false);
  return String(v);
};
const toBool = (v) => {
  if (isErr(v)) throw v;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (v == null || v === '') return false;
  const up = String(v).toUpperCase();
  if (up === 'VRAI' || up === 'TRUE') return true;
  if (up === 'FAUX' || up === 'FALSE') return false;
  throw ERR('#VALEUR!');
};
export function formatNumber(n, grouping = true) {
  if (!Number.isFinite(n)) return '#NOMBRE!';
  const r = Math.round(n * 1e10) / 1e10;
  return r.toLocaleString('fr-FR', { maximumFractionDigits: 10, useGrouping: grouping }).replace(/ /g, ' ');
}

// ---------- analyse des formules ----------
function tokenize(src, decimalComma) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '"') {
      let s = ''; i++;
      while (i < src.length) { if (src[i] === '"') { if (src[i + 1] === '"') { s += '"'; i += 2; continue; } break; } s += src[i++]; }
      if (src[i] !== '"') throw ERR('#ERREUR!');
      i++; out.push({ t: 'str', v: s }); continue;
    }
    const num = /^(\d+(\.\d+)?|\.\d+)(e[-+]?\d+)?/i.exec(src.slice(i));
    if (num) {
      let text = num[0]; i += text.length;
      if (decimalComma && !text.includes('.') && src[i] === ',' && /\d/.test(src[i + 1] || '')) {
        const frac = /^\d+/.exec(src.slice(i + 1))[0];
        text += `.${frac}`; i += 1 + frac.length;
      }
      out.push({ t: 'num', v: Number(text) }); continue;
    }
    const id = /^\$?[A-Za-z_][A-Za-z0-9_.]*\$?\d*/.exec(src.slice(i));
    if (id) { out.push({ t: 'id', v: id[0] }); i += id[0].length; continue; }
    const two = src.slice(i, i + 2);
    if (['<=', '>=', '<>'].includes(two)) { out.push({ t: 'op', v: two }); i += 2; continue; }
    if ('+-*/^&=<>%(),;:'.includes(ch)) { out.push({ t: 'op', v: ch }); i++; continue; }
    throw ERR('#ERREUR!');
  }
  return out;
}

function parse(tokens) {
  let p = 0;
  const peek = () => tokens[p];
  const isOp = (v) => peek()?.t === 'op' && peek().v === v;
  const eat = (v) => { if (!isOp(v)) throw ERR('#ERREUR!'); p++; };
  const bin = (next, ops) => () => {
    let left = next();
    while (peek()?.t === 'op' && ops.includes(peek().v)) { const op = tokens[p++].v; left = { k: 'bin', op, a: left, b: next() }; }
    return left;
  };
  const primary = () => {
    const tk = tokens[p++];
    if (!tk) throw ERR('#ERREUR!');
    if (tk.t === 'num') return { k: 'val', v: tk.v };
    if (tk.t === 'str') return { k: 'val', v: tk.v };
    if (tk.t === 'op' && tk.v === '(') { const e = expr(); eat(')'); return e; }
    if (tk.t === 'id') {
      const name = tk.v.toUpperCase();
      if (isOp('(')) {
        p++;
        const args = [];
        if (!isOp(')')) {
          for (;;) {
            if (isOp(';') || isOp(',') || isOp(')')) args.push({ k: 'val', v: null });
            else args.push(expr());
            if (isOp(';') || isOp(',')) { p++; continue; }
            break;
          }
        }
        eat(')');
        return { k: 'fn', name, args };
      }
      if (isOp(':')) {
        p++;
        const end = tokens[p++];
        if (end?.t !== 'id' && end?.t !== 'num') throw ERR('#ERREUR!');
        return { k: 'range', a: tk.v, b: String(end.v) };
      }
      if (name === 'VRAI' || name === 'TRUE') return { k: 'val', v: true };
      if (name === 'FAUX' || name === 'FALSE') return { k: 'val', v: false };
      if (parseRef(tk.v)) return { k: 'ref', ref: tk.v };
      throw ERR('#NOM?');
    }
    throw ERR('#ERREUR!');
  };
  const postfix = () => { let e = primary(); while (isOp('%')) { p++; e = { k: 'pct', a: e }; } return e; };
  const unary = () => {
    if (isOp('-')) { p++; return { k: 'neg', a: unary() }; }
    if (isOp('+')) { p++; return unary(); }
    return postfix();
  };
  const power = bin(unary, ['^']);
  const term = bin(power, ['*', '/']);
  const additive = bin(term, ['+', '-']);
  const concat = bin(additive, ['&']);
  const expr = bin(concat, ['=', '<>', '<', '>', '<=', '>=']);
  const tree = expr();
  if (p !== tokens.length) throw ERR('#ERREUR!');
  return tree;
}

// ---------- fonctions (noms anglais et français) ----------
const flat = (args) => args.flat(Infinity);
const nums = (args) => flat(args).filter((v) => {
  if (isErr(v)) throw v;
  return typeof v === 'number';
});
const scalarArgs = (args) => args.map((a) => (Array.isArray(a) ? a.flat(Infinity)[0] ?? null : a));
const FUNCS = {
  SUM: (a) => nums(a).reduce((s, x) => s + x, 0),
  AVERAGE: (a) => { const n = nums(a); if (!n.length) throw ERR('#DIV/0!'); return n.reduce((s, x) => s + x, 0) / n.length; },
  MIN: (a) => { const n = nums(a); return n.length ? Math.min(...n) : 0; },
  MAX: (a) => { const n = nums(a); return n.length ? Math.max(...n) : 0; },
  MEDIAN: (a) => { const n = nums(a).sort((x, y) => x - y); if (!n.length) throw ERR('#NOMBRE!'); const m = n.length >> 1; return n.length % 2 ? n[m] : (n[m - 1] + n[m]) / 2; },
  COUNT: (a) => nums(a).length,
  COUNTA: (a) => flat(a).filter((v) => v != null && v !== '').length,
  COUNTBLANK: (a) => flat(a).filter((v) => v == null || v === '').length,
  ROUND: (a) => { const [x, d] = scalarArgs(a); const f = 10 ** toNum(d ?? 0); return Math.round(toNum(x) * f) / f; },
  INT: (a) => Math.floor(toNum(scalarArgs(a)[0])),
  ABS: (a) => Math.abs(toNum(scalarArgs(a)[0])),
  SQRT: (a) => { const x = toNum(scalarArgs(a)[0]); if (x < 0) throw ERR('#NOMBRE!'); return Math.sqrt(x); },
  POWER: (a) => { const [x, y] = scalarArgs(a); return toNum(x) ** toNum(y); },
  MOD: (a) => { const [x, y] = scalarArgs(a).map(toNum); if (y === 0) throw ERR('#DIV/0!'); return x - y * Math.floor(x / y); },
  IF: null, // paresseux, géré à part
  IFERROR: null,
  AND: (a) => flat(a).every(toBool),
  OR: (a) => flat(a).some(toBool),
  NOT: (a) => !toBool(scalarArgs(a)[0]),
  CONCAT: (a) => flat(a).map(toStr).join(''),
  LEN: (a) => toStr(scalarArgs(a)[0]).length,
  UPPER: (a) => toStr(scalarArgs(a)[0]).toUpperCase(),
  LOWER: (a) => toStr(scalarArgs(a)[0]).toLowerCase(),
  TRIM: (a) => toStr(scalarArgs(a)[0]).trim().replace(/\s+/g, ' '),
  TODAY: () => new Date().toLocaleDateString('fr-FR'),
};
const ALIASES = {
  SOMME: 'SUM', MOYENNE: 'AVERAGE', MEDIANE: 'MEDIAN', NB: 'COUNT', NBVAL: 'COUNTA', NB_VIDE: 'COUNTBLANK', 'NB.VIDE': 'COUNTBLANK',
  ARRONDI: 'ROUND', ENT: 'INT', RACINE: 'SQRT', PUISSANCE: 'POWER', SI: 'IF', SIERREUR: 'IFERROR', ET: 'AND', OU: 'OR', NON: 'NOT',
  CONCATENER: 'CONCAT', CONCATENATE: 'CONCAT', CONCATENATION: 'CONCAT', NBCAR: 'LEN', MAJUSCULE: 'UPPER', MINUSCULE: 'LOWER', SUPPRESPACE: 'TRIM',
  AUJOURDHUI: 'TODAY', "AUJOURD'HUI": 'TODAY',
};
export const FUNCTION_NAMES = [...Object.keys(FUNCS), ...Object.keys(ALIASES)].sort();

// ---------- feuille ----------
export class Sheet {
  constructor(rows = [], { decimalComma = false } = {}) {
    this.rows = rows;
    this.decimalComma = decimalComma;
    this.cache = new Map();
    this.compiled = new Map();
  }
  raw(r, c) { return this.rows[r]?.[c] ?? ''; }
  setRaw(r, c, v) {
    while (this.rows.length <= r) this.rows.push([]);
    const row = this.rows[r];
    while (row.length <= c) row.push('');
    row[c] = v;
    this.cache.clear();
  }
  invalidate() { this.cache.clear(); }
  get height() { return this.rows.length; }
  get width() { return Math.max(0, ...this.rows.map((r) => r.length)); }

  // valeur calculée (nombre, texte, booléen, null ou { err })
  value(r, c, stack = new Set()) {
    const key = `${r},${c}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const raw = this.raw(r, c);
    let v;
    if (typeof raw === 'string' && raw.startsWith('=') && raw.length > 1) {
      if (stack.has(key)) return ERR('#CYCLE!');
      stack.add(key);
      try {
        let tree = this.compiled.get(raw);
        if (!tree) {
          const dc = this.decimalComma || raw.includes(';') || !raw.includes('(');
          tree = parse(tokenize(raw.slice(1), dc));
          this.compiled.set(raw, tree);
        }
        v = this.evalNode(tree, stack);
        if (Array.isArray(v)) v = v.flat(Infinity)[0] ?? null;
        if (typeof v === 'number' && !Number.isFinite(v)) v = ERR('#NOMBRE!');
      } catch (e) { v = isErr(e) ? e : ERR('#ERREUR!'); }
      stack.delete(key);
    } else v = literal(raw);
    this.cache.set(key, v);
    return v;
  }

  range(a, b, stack) {
    const colOnly = (x) => /^\$?[A-Za-z]{1,3}$/.test(x);
    let ra, rb;
    if (colOnly(a) && colOnly(b)) {
      ra = { c: colIndex(a.replace(/\$/g, '')), r: 0 }; rb = { c: colIndex(b.replace(/\$/g, '')), r: Math.max(0, this.height - 1) };
    } else if (/^\d+$/.test(a) && /^\d+$/.test(b)) {
      ra = { r: Number(a) - 1, c: 0 }; rb = { r: Number(b) - 1, c: Math.max(0, this.width - 1) };
    } else { ra = parseRef(a); rb = parseRef(b); }
    if (!ra || !rb) throw ERR('#REF!');
    const out = [];
    for (let r = Math.min(ra.r, rb.r); r <= Math.max(ra.r, rb.r); r++) {
      const line = [];
      for (let c = Math.min(ra.c, rb.c); c <= Math.max(ra.c, rb.c); c++) line.push(this.value(r, c, stack));
      out.push(line);
    }
    return out;
  }

  evalNode(n, stack) {
    switch (n.k) {
      case 'val': return n.v;
      case 'ref': { const { r, c } = parseRef(n.ref); const v = this.value(r, c, stack); if (isErr(v)) throw v; return v; }
      case 'range': return this.range(n.a, n.b, stack);
      case 'neg': return -toNum(this.scalar(n.a, stack));
      case 'pct': return toNum(this.scalar(n.a, stack)) / 100;
      case 'bin': {
        const a = this.scalar(n.a, stack), b = this.scalar(n.b, stack);
        switch (n.op) {
          case '+': return toNum(a) + toNum(b);
          case '-': return toNum(a) - toNum(b);
          case '*': return toNum(a) * toNum(b);
          case '/': { const d = toNum(b); if (d === 0) throw ERR('#DIV/0!'); return toNum(a) / d; }
          case '^': return toNum(a) ** toNum(b);
          case '&': return toStr(a) + toStr(b);
          default: return compare(a, b, n.op);
        }
      }
      case 'fn': return this.call(n, stack);
      default: throw ERR('#ERREUR!');
    }
  }
  scalar(node, stack) {
    const v = this.evalNode(node, stack);
    if (Array.isArray(v)) { const f = v.flat(Infinity); if (f.length !== 1) throw ERR('#VALEUR!'); return f[0]; }
    if (isErr(v)) throw v;
    return v;
  }
  call(n, stack) {
    const name = Object.hasOwn(ALIASES, n.name) ? ALIASES[n.name] : n.name;
    if (name === 'IF') {
      const [cond, yes, no] = n.args;
      if (!cond) throw ERR('#ERREUR!');
      return toBool(this.scalar(cond, stack)) ? (yes ? this.scalar(yes, stack) : true) : (no ? this.scalar(no, stack) : false);
    }
    if (name === 'IFERROR') {
      try { return this.scalar(n.args[0], stack); } catch (e) { if (!isErr(e)) throw e; return n.args[1] ? this.scalar(n.args[1], stack) : ''; }
    }
    const fn = Object.hasOwn(FUNCS, name) ? FUNCS[name] : null;
    if (!fn) throw ERR('#NOM?');
    const args = n.args.map((a) => this.evalNode(a, stack));
    return fn(args);
  }

  // texte affiché dans la cellule
  display(r, c) {
    const raw = this.raw(r, c);
    const v = this.value(r, c);
    if (isErr(v)) return { text: v.err, err: true };
    if (typeof raw === 'string' && raw.startsWith('=')) {
      if (typeof v === 'number') return { text: formatNumber(v), num: true };
      if (typeof v === 'boolean') return { text: v ? 'VRAI' : 'FAUX', num: false };
      return { text: v == null ? '' : String(v) };
    }
    return { text: raw, num: typeof v === 'number' };
  }
}

function compare(a, b, op) {
  const norm = (x) => (x == null ? '' : x);
  let x = norm(a), y = norm(b);
  if (typeof x === 'string' && typeof y === 'string') { x = x.toLowerCase(); y = y.toLowerCase(); }
  else if (typeof x !== typeof y) {
    const nx = literal(x), ny = literal(y);
    if (typeof nx === 'number' && typeof ny === 'number') { x = nx; y = ny; } else { x = String(x); y = String(y); }
  }
  switch (op) {
    case '=': return x === y;
    case '<>': return x !== y;
    case '<': return x < y;
    case '>': return x > y;
    case '<=': return x <= y;
    case '>=': return x >= y;
    default: throw ERR('#ERREUR!');
  }
}

// Décale les références relatives d'une formule (copier-coller, recopie vers le bas).
export function shiftFormula(raw, dr, dc) {
  if (typeof raw !== 'string' || !raw.startsWith('=')) return raw;
  let out = '', q = false;
  const re = /(\$?)([A-Za-z]{1,3})(\$?)(\d{1,6})(?![A-Za-z0-9_(])/y;
  for (let i = 0; i < raw.length;) {
    const ch = raw[i];
    if (ch === '"') { q = !q; out += ch; i++; continue; }
    if (!q && !/[A-Za-z0-9_.]/.test(raw[i - 1] || '')) {
      re.lastIndex = i;
      const m = re.exec(raw);
      if (m) {
        const c = m[1] ? colIndex(m[2]) : colIndex(m[2]) + dc;
        const r = m[3] ? Number(m[4]) - 1 : Number(m[4]) - 1 + dr;
        out += c < 0 || r < 0 ? '#REF!' : `${m[1]}${colName(c)}${m[3]}${r + 1}`;
        i += m[0].length; continue;
      }
    }
    out += ch; i++;
  }
  return out;
}
