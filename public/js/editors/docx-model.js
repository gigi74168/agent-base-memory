// Lecture d'un .docx (WordprocessingML) pour l'affichage fidèle : styles, thème, numérotation, relations.
// Tout se passe dans le navigateur. On garde le XML d'origine : l'éditeur ne réécrit que ce qui a changé.
export const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
export const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
export const WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
export const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
export const PIC = 'http://schemas.openxmlformats.org/drawingml/2006/picture';
export const CT = 'http://schemas.openxmlformats.org/package/2006/content-types';

export const parseXml = (text) => {
  const d = new DOMParser().parseFromString(text, 'application/xml');
  if (d.getElementsByTagName('parsererror').length) throw new Error('XML illisible');
  return d;
};
export const kids = (el, local) => (el ? [...el.children].filter((c) => !local || c.localName === local) : []);
export const kid = (el, local) => (el ? [...el.children].find((c) => c.localName === local) || null : null);
export const deep = (el, local) => (el ? [...el.getElementsByTagNameNS('*', local)] : []);
export const wAttr = (el, name) => (el ? el.getAttributeNS(W, name) ?? el.getAttribute(`w:${name}`) : null);
export const rAttr = (el, name) => (el ? el.getAttributeNS(R, name) ?? el.getAttribute(`r:${name}`) : null);
const onOff = (el) => { if (!el) return null; const v = wAttr(el, 'val'); return !(v === '0' || v === 'false' || v === 'off'); };

export function resolvePath(base, target) {
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/'); parts.pop();
  for (const seg of target.split('/')) { if (seg === '..') parts.pop(); else if (seg !== '.' && seg) parts.push(seg); }
  return parts.join('/');
}
export const relsPathOf = (part) => { const i = part.lastIndexOf('/'); return `${part.slice(0, i + 1)}_rels/${part.slice(i + 1)}.rels`; };

// Relations d'une partie : rId → { type, target (chemin dans le zip ou URL), external }
export function readRels(zip, strFromU8, part) {
  const map = new Map();
  const data = zip[relsPathOf(part)];
  if (!data) return map;
  for (const r of deep(parseXml(strFromU8(data)), 'Relationship')) {
    const external = r.getAttribute('TargetMode') === 'External';
    const t = r.getAttribute('Target') || '';
    map.set(r.getAttribute('Id'), { type: (r.getAttribute('Type') || '').split('/').pop(), target: external ? t : resolvePath(part, t), raw: t, external });
  }
  return map;
}

// ---------- unités ----------
export const twip = (v) => (v == null || v === '' ? null : Number(v) / 15); // 1/20 pt → px (96 dpi)
export const emu = (v) => Number(v || 0) / 9525;
const hex = (v) => (v && /^[0-9a-f]{6}$/i.test(v) ? `#${v.toLowerCase()}` : null);

export const HIGHLIGHT = {
  yellow: '#ffff00', green: '#00ff00', cyan: '#00ffff', magenta: '#ff00ff', blue: '#0000ff', red: '#ff0000', darkBlue: '#000080', darkCyan: '#008080',
  darkGreen: '#008000', darkMagenta: '#800080', darkRed: '#800000', darkYellow: '#808000', darkGray: '#808080', lightGray: '#c0c0c0', black: '#000000', white: '#ffffff',
};

// polices de remplacement libres (mêmes mesures) quand celles de Word manquent
const FONT_FALLBACK = {
  calibri: '"Calibri", "Carlito", "Segoe UI", sans-serif', cambria: '"Cambria", "Caladea", Georgia, serif',
  arial: 'Arial, "Liberation Sans", Helvetica, sans-serif', 'times new roman': '"Times New Roman", "Liberation Serif", Times, serif',
  'courier new': '"Courier New", "Liberation Mono", monospace', aptos: '"Aptos", "Calibri", "Carlito", sans-serif',
  'segoe ui': '"Segoe UI", system-ui, sans-serif', verdana: 'Verdana, "DejaVu Sans", sans-serif', georgia: 'Georgia, serif',
  helvetica: 'Helvetica, Arial, "Liberation Sans", sans-serif', 'calibri light': '"Calibri Light", "Carlito", sans-serif',
};
export const cssFont = (name) => {
  if (!name) return null;
  const k = name.toLowerCase();
  if (FONT_FALLBACK[k]) return FONT_FALLBACK[k];
  const generic = /mono|courier|consol/.test(k) ? 'monospace' : /times|serif|garamond|georgia|cambria|book/.test(k) && !/sans/.test(k) ? 'serif' : 'sans-serif';
  return `"${name.replace(/"/g, '')}", ${generic}`;
};

// ---------- thème ----------
export function readTheme(zip, strFromU8, rels) {
  const t = [...rels.values()].find((r) => r.type === 'theme');
  const out = { major: null, minor: null };
  if (!t || !zip[t.target]) return out;
  const d = parseXml(strFromU8(zip[t.target]));
  const latin = (n) => deep(deep(d, n)[0], 'latin')[0]?.getAttribute('typeface') || null;
  out.major = latin('majorFont'); out.minor = latin('minorFont');
  return out;
}

// Propriétés de caractère → objet simple (seulement ce que l'on sait afficher)
export function runProps(rPr, theme) {
  const o = {};
  if (!rPr) return o;
  const f = kid(rPr, 'rFonts');
  if (f) {
    const th = wAttr(f, 'asciiTheme');
    o.font = wAttr(f, 'ascii') || wAttr(f, 'hAnsi') || (th ? (th.startsWith('major') ? theme.major : theme.minor) : null) || undefined;
    if (!o.font) delete o.font;
  }
  for (const [tag, key] of [['b', 'bold'], ['i', 'italic'], ['strike', 'strike'], ['dstrike', 'strike'], ['caps', 'caps'], ['smallCaps', 'smallCaps'], ['vanish', 'hidden']]) {
    const v = onOff(kid(rPr, tag)); if (v != null) o[key] = v;
  }
  const u = kid(rPr, 'u'); if (u) o.underline = wAttr(u, 'val') !== 'none';
  const c = kid(rPr, 'color'); if (c && hex(wAttr(c, 'val'))) o.color = hex(wAttr(c, 'val'));
  const sz = kid(rPr, 'sz'); if (sz) o.size = Number(wAttr(sz, 'val')) / 2;
  const hl = kid(rPr, 'highlight'); if (hl && HIGHLIGHT[wAttr(hl, 'val')]) o.bg = HIGHLIGHT[wAttr(hl, 'val')];
  const shd = kid(rPr, 'shd'); if (!o.bg && shd && hex(wAttr(shd, 'fill'))) o.bg = hex(wAttr(shd, 'fill'));
  const va = kid(rPr, 'vertAlign'); if (va) o.vert = wAttr(va, 'val');
  const sp = kid(rPr, 'spacing'); if (sp) o.spacing = twip(wAttr(sp, 'val'));
  return o;
}

export function paraProps(pPr) {
  const o = {};
  if (!pPr) return o;
  const jc = wAttr(kid(pPr, 'jc'), 'val'); if (jc) o.align = { both: 'justify', distribute: 'justify', start: 'left', end: 'right' }[jc] || jc;
  const sp = kid(pPr, 'spacing');
  if (sp) {
    if (wAttr(sp, 'before') != null) o.before = twip(wAttr(sp, 'before'));
    if (wAttr(sp, 'after') != null) o.after = twip(wAttr(sp, 'after'));
    const line = wAttr(sp, 'line'), rule = wAttr(sp, 'lineRule') || 'auto';
    if (line != null) o.line = rule === 'auto' ? { mult: Number(line) / 240 } : { px: twip(line) };
  }
  const ind = kid(pPr, 'ind');
  if (ind) {
    const left = wAttr(ind, 'left') ?? wAttr(ind, 'start'), right = wAttr(ind, 'right') ?? wAttr(ind, 'end');
    if (left != null) o.left = twip(left);
    if (right != null) o.right = twip(right);
    if (wAttr(ind, 'firstLine') != null) o.first = twip(wAttr(ind, 'firstLine'));
    if (wAttr(ind, 'hanging') != null) o.first = -twip(wAttr(ind, 'hanging'));
  }
  if (onOff(kid(pPr, 'pageBreakBefore'))) o.pageBreak = true;
  if (onOff(kid(pPr, 'contextualSpacing'))) o.contextual = true;
  const shd = kid(pPr, 'shd'); if (shd && hex(wAttr(shd, 'fill'))) o.bg = hex(wAttr(shd, 'fill'));
  const bdr = kid(pPr, 'pBdr');
  if (bdr) for (const side of ['top', 'bottom', 'left', 'right']) { const b = kid(bdr, side); if (b) o[`bd_${side}`] = borderCss(b); }
  const np = kid(pPr, 'numPr');
  if (np) o.num = { id: wAttr(kid(np, 'numId'), 'val'), ilvl: Number(wAttr(kid(np, 'ilvl'), 'val') || 0) };
  return o;
}

export function borderCss(b) {
  const val = wAttr(b, 'val');
  if (!val || val === 'nil' || val === 'none') return 'none';
  const w = Math.max(1, Math.round(Number(wAttr(b, 'sz') || 4) / 8 * 1.333));
  const color = hex(wAttr(b, 'color')) || 'currentColor';
  const style = /dash/.test(val) ? 'dashed' : /dot/.test(val) ? 'dotted' : val === 'double' ? 'double' : 'solid';
  return `${val === 'double' ? Math.max(3, w) : w}px ${style} ${color}`;
}

// Objet → CSS
export function runCss(o) {
  const s = {};
  if (o.font) s['font-family'] = cssFont(o.font);
  if (o.bold != null) s['font-weight'] = o.bold ? '700' : '400';
  if (o.italic != null) s['font-style'] = o.italic ? 'italic' : 'normal';
  const deco = [];
  if (o.underline) deco.push('underline');
  if (o.strike) deco.push('line-through');
  if (o.underline != null || o.strike != null) s['text-decoration-line'] = deco.join(' ') || 'none';
  if (o.color) s.color = o.color;
  if (o.size) s['font-size'] = `${o.size}pt`;
  if (o.bg) s['background-color'] = o.bg;
  if (o.caps) s['text-transform'] = 'uppercase';
  if (o.smallCaps) s['font-variant'] = 'small-caps';
  if (o.vert === 'superscript') { s['vertical-align'] = 'super'; s['font-size'] = s['font-size'] ? `calc(${s['font-size']} * .65)` : '.65em'; }
  if (o.vert === 'subscript') { s['vertical-align'] = 'sub'; s['font-size'] = s['font-size'] ? `calc(${s['font-size']} * .65)` : '.65em'; }
  if (o.spacing) s['letter-spacing'] = `${o.spacing}px`;
  return s;
}
export function paraCss(o) {
  const s = {};
  if (o.align) s['text-align'] = o.align;
  if (o.before != null) s['margin-top'] = `${o.before}px`;
  if (o.after != null) s['margin-bottom'] = `${o.after}px`;
  if (o.line) s['line-height'] = o.line.mult ? String(Math.max(.8, o.line.mult * 1.17).toFixed(3)) : `${o.line.px}px`;
  if (o.left != null) s['padding-left'] = `${o.left}px`;
  if (o.right != null) s['padding-right'] = `${o.right}px`;
  if (o.first != null) s['text-indent'] = `${o.first}px`;
  if (o.bg) s['background-color'] = o.bg;
  for (const side of ['top', 'bottom', 'left', 'right']) if (o[`bd_${side}`]) s[`border-${side}`] = o[`bd_${side}`];
  return s;
}
export const styleText = (s) => Object.entries(s).map(([k, v]) => `${k}: ${v}`).join('; ');

// ---------- styles.xml ----------
export function readStyles(zip, strFromU8, theme, stylesPart) {
  const out = { para: new Map(), char: new Map(), table: new Map(), defaultPara: null, defaults: { run: {}, para: {} }, names: new Map() };
  if (!stylesPart || !zip[stylesPart]) return out;
  const d = parseXml(strFromU8(zip[stylesPart]));
  const dd = deep(d, 'docDefaults')[0];
  if (dd) {
    out.defaults.run = runProps(deep(kid(dd, 'rPrDefault'), 'rPr')[0], theme);
    out.defaults.para = paraProps(deep(kid(dd, 'pPrDefault'), 'pPr')[0]);
  }
  const raw = new Map();
  for (const s of kids(d.documentElement, 'style')) {
    const id = wAttr(s, 'styleId'); if (!id) continue;
    raw.set(id, s);
    out.names.set(id, wAttr(kid(s, 'name'), 'val') || id);
  }
  const resolve = (id, seen = new Set()) => {
    const s = raw.get(id); if (!s || seen.has(id)) return { run: {}, para: {}, tbl: null };
    seen.add(id);
    const base = wAttr(kid(s, 'basedOn'), 'val');
    const parent = base ? resolve(base, seen) : { run: {}, para: {}, tbl: null };
    const tblPr = kid(s, 'tblPr');
    return {
      run: { ...parent.run, ...runProps(kid(s, 'rPr'), theme) },
      para: { ...parent.para, ...paraProps(kid(s, 'pPr')) },
      tbl: tblPr && kid(tblPr, 'tblBorders') ? tblPr : parent.tbl,
    };
  };
  for (const [id, s] of raw) {
    const type = wAttr(s, 'type');
    const r = resolve(id);
    const entry = { id, name: out.names.get(id), ...r, outline: Number(wAttr(kid(kid(s, 'pPr'), 'outlineLvl'), 'val') ?? NaN) };
    if (type === 'paragraph') {
      out.para.set(id, entry);
      if (wAttr(s, 'default') === '1' || wAttr(s, 'default') === 'true') out.defaultPara = id;
    } else if (type === 'character') out.char.set(id, entry);
    else if (type === 'table') out.table.set(id, entry);
  }
  if (!out.defaultPara && out.para.has('Normal')) out.defaultPara = 'Normal';
  return out;
}

// CSS des styles, rangé sous .dx-page
export const cls = (id) => `s-${String(id).replace(/[^A-Za-z0-9_-]/g, '_')}`;
export function stylesCss(styles) {
  const rules = [];
  const base = { ...styles.defaults.run };
  const basePara = { ...styles.defaults.para };
  rules.push(`.dx-page { ${styleText(runCss(base))}; }`);
  rules.push(`.dx-page .dx-p { ${styleText(paraCss(basePara))}; }`);
  for (const [id, s] of styles.para) rules.push(`.dx-page .dx-p.${cls(id)} { ${styleText({ ...paraCss(s.para), ...runCss(s.run) })}; }`);
  for (const [id, s] of styles.char) rules.push(`.dx-page .${cls(id)}-c { ${styleText(runCss(s.run))}; }`);
  return rules.join('\n');
}

// ---------- numérotation ----------
const ROMAN = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
const roman = (n) => { let out = ''; for (const [v, s] of ROMAN) while (n >= v) { out += s; n -= v; } return out; };
const letter = (n) => { let s = ''; while (n > 0) { n--; s = String.fromCharCode(97 + (n % 26)) + s; n = Math.floor(n / 26); } return s; };
export function fmtNum(n, fmt) {
  switch (fmt) {
    case 'lowerLetter': return letter(n);
    case 'upperLetter': return letter(n).toUpperCase();
    case 'lowerRoman': return roman(n);
    case 'upperRoman': return roman(n).toUpperCase();
    case 'decimalZero': return String(n).padStart(2, '0');
    case 'none': return '';
    default: return String(n);
  }
}
// puces des polices Symbol / Wingdings → caractères lisibles
const BULLETS = { '\uf0b7': '•', '\uf0a7': '▪', '\uf0d8': '➢', '\uf0fc': '✓', '\uf076': '❖', '\uf0a8': '◆', o: '◦', '§': '▪', '·': '•' };
export const bulletChar = (t) => BULLETS[t] || t || '•';

export function readNumbering(zip, strFromU8, part) {
  const out = { abstract: new Map(), nums: new Map(), doc: null };
  if (!part || !zip[part]) return out;
  const d = parseXml(strFromU8(zip[part]));
  out.doc = d;
  for (const a of kids(d.documentElement, 'abstractNum')) {
    const levels = [];
    for (const l of kids(a, 'lvl')) {
      const i = Number(wAttr(l, 'ilvl') || 0);
      levels[i] = {
        start: Number(wAttr(kid(l, 'start'), 'val') ?? 1), fmt: wAttr(kid(l, 'numFmt'), 'val') || 'decimal',
        text: wAttr(kid(l, 'lvlText'), 'val') ?? '', para: paraProps(kid(l, 'pPr')),
      };
    }
    out.abstract.set(wAttr(a, 'abstractNumId'), levels);
  }
  for (const n of kids(d.documentElement, 'num')) {
    const overrides = new Map();
    for (const o of kids(n, 'lvlOverride')) { const so = kid(o, 'startOverride'); if (so) overrides.set(Number(wAttr(o, 'ilvl')), Number(wAttr(so, 'val'))); }
    out.nums.set(wAttr(n, 'numId'), { abs: wAttr(kid(n, 'abstractNumId'), 'val'), overrides });
  }
  return out;
}

// Compteurs de listes, dans l'ordre du document
export class Counter {
  constructor(numbering) { this.n = numbering; this.counts = new Map(); }
  level(numId, ilvl) { const num = this.n.nums.get(String(numId)); return num ? this.n.abstract.get(num.abs)?.[ilvl] || null : null; }
  next(numId, ilvl) {
    const num = this.n.nums.get(String(numId));
    if (!num) return null;
    const levels = this.n.abstract.get(num.abs) || [];
    const lvl = levels[ilvl]; if (!lvl) return null;
    const key = num.abs;
    const c = this.counts.get(key) || [];
    const start = (i) => (num.overrides.has(i) ? num.overrides.get(i) : levels[i]?.start ?? 1);
    c[ilvl] = c[ilvl] == null ? start(ilvl) : c[ilvl] + 1;
    for (let i = ilvl + 1; i < 9; i++) c[i] = undefined;
    this.counts.set(key, c);
    if (lvl.fmt === 'bullet') return { label: bulletChar(lvl.text), lvl, bullet: true };
    const label = lvl.text.replace(/%(\d)/g, (_, k) => fmtNum(c[k - 1] ?? start(k - 1), levels[k - 1]?.fmt || 'decimal'));
    return { label, lvl, bullet: false };
  }
}

// ---------- section (taille de page, marges) ----------
export function pageSetup(sectPr) {
  const sz = kid(sectPr, 'pgSz'), mar = kid(sectPr, 'pgMar');
  const o = { w: twip(wAttr(sz, 'w')) || 794, h: twip(wAttr(sz, 'h')) || 1123, top: 96, bottom: 96, left: 96, right: 96 };
  if (wAttr(sz, 'orient') === 'landscape' && o.w < o.h) [o.w, o.h] = [o.h, o.w];
  if (mar) for (const k of ['top', 'bottom', 'left', 'right']) { const v = twip(wAttr(mar, k)); if (v != null) o[k] = Math.abs(v); }
  return o;
}

export const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml', tif: 'image/tiff', tiff: 'image/tiff' };
