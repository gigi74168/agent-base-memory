// Lecteur et éditeur de documents Word (.docx), dans le navigateur.
// Le fichier reste un .docx : on garde son XML d'origine et on ne réécrit que les paragraphes et tableaux modifiés.
// Les styles, la numérotation, les en-têtes, les images et tout ce qui n'est pas compris ici sont conservés tels quels.
import { T } from '../i18n.js';
import { h, ico, toast, debounce, isMobile, LS } from '../ui.js';
import { enc, files } from '../api.js';
import { loadVendor, tool, sep, popover } from './common.js';
import {
  W, R, REL, CT, parseXml, kids, kid, deep, wAttr, rAttr, readRels, relsPathOf, twip, emu, HIGHLIGHT, cssFont,
  readTheme, runProps, paraProps, runCss, paraCss, styleText, readStyles, stylesCss, cls, readNumbering, Counter, pageSetup, MIME, bulletChar,
} from './docx-model.js';

const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const RT = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';

// ordre imposé par Word dans w:rPr et w:pPr
const RPR_ORDER = ['rStyle', 'rFonts', 'b', 'bCs', 'i', 'iCs', 'caps', 'smallCaps', 'strike', 'dstrike', 'outline', 'shadow', 'emboss', 'imprint', 'noProof', 'snapToGrid', 'vanish', 'webHidden', 'color', 'spacing', 'w', 'kern', 'position', 'sz', 'szCs', 'highlight', 'u', 'effect', 'bdr', 'shd', 'fitText', 'vertAlign', 'rtl', 'cs', 'em', 'lang', 'eastAsianLayout', 'specVanish', 'oMath'];
const PPR_ORDER = ['pStyle', 'keepNext', 'keepLines', 'pageBreakBefore', 'framePr', 'widowControl', 'numPr', 'suppressLineNumbers', 'pBdr', 'shd', 'tabs', 'suppressAutoHyphens', 'kinsoku', 'wordWrap', 'overflowPunct', 'topLinePunct', 'autoSpaceDE', 'autoSpaceDN', 'bidi', 'adjustRightInd', 'snapToGrid', 'spacing', 'ind', 'contextualSpacing', 'mirrorIndents', 'suppressOverlap', 'jc', 'textDirection', 'textAlignment', 'textboxTightWrap', 'outlineLvl', 'divId', 'cnfStyle', 'rPr', 'sectPr', 'pPrChange'];
// contenus de paragraphe qu'on ne sait pas modifier sans risque : le paragraphe reste en lecture
const LOCKING = new Set(['ins', 'del', 'moveFrom', 'moveTo', 'oMath', 'oMathPara', 'sdt', 'customXml', 'smartTag', 'dir', 'bdo']);
const MARKERS = new Set(['bookmarkStart', 'bookmarkEnd', 'commentRangeStart', 'commentRangeEnd', 'permStart', 'permEnd', 'moveFromRangeStart', 'moveFromRangeEnd', 'moveToRangeStart', 'moveToRangeEnd']);
const SIMPLE_RUN = new Set(['rPr', 't', 'tab', 'br', 'cr', 'noBreakHyphen', 'softHyphen', 'lastRenderedPageBreak']);
const COLORS = ['#000000', '#595959', '#c00000', '#e36c09', '#bf8f00', '#00b050', '#0070c0', '#7030a0', '#ffffff'];
const MARKS = ['#ffff00', '#00ff00', '#00ffff', '#ff00ff', '#c0c0c0'];
const SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48, 72];
// contenu d'un paragraphe affiché, sans le numéro de liste (sert à voir s'il a changé)
const sigOf = (el) => {
  const c = el.cloneNode(true);
  c.querySelectorAll('.dx-num').forEach((n) => n.remove());
  return c.innerHTML;
};

export async function docxView(mount, { path, size, setState, prompt }) {
  const { unzipSync, zipSync, strFromU8, strToU8 } = await loadVendor();
  let zip;
  try { zip = unzipSync(new Uint8Array(await files.raw(path))); } catch {
    return failed(mount, path, T('Ce fichier Word est illisible ou abîmé.'));
  }
  // partie principale
  const pkgRels = readRels(zip, strFromU8, '');
  const mainPart = [...pkgRels.values()].find((r) => r.type === 'officeDocument')?.target || 'word/document.xml';
  if (!zip[mainPart]) return failed(mount, path, T('Ce fichier Word est illisible ou abîmé.'));
  let doc;
  try { doc = parseXml(strFromU8(zip[mainPart])); } catch { return failed(mount, path, T('Ce fichier Word est illisible ou abîmé.')); }
  const bodyXml = deep(doc, 'body')[0];
  if (!bodyXml) return failed(mount, path, T('Ce fichier Word est illisible ou abîmé.'));
  const docRels = readRels(zip, strFromU8, mainPart);
  const theme = readTheme(zip, strFromU8, docRels);
  const relOf = (type) => [...docRels.values()].find((r) => r.type === type)?.target;
  const styles = readStyles(zip, strFromU8, theme, relOf('styles'));
  let numberingPart = relOf('numbering');
  const numbering = readNumbering(zip, strFromU8, numberingPart);
  const finalSect = kid(bodyXml, 'sectPr');
  const page = pageSetup(finalSect);

  // ---------- mémoire du XML d'origine ----------
  const keep = [];
  const keepId = (node) => { keep.push(node); return String(keep.length - 1); };
  const blobUrls = new Map();
  const mediaUrl = (target) => {
    if (!blobUrls.has(target)) {
      const data = zip[target];
      const ext = target.split('.').pop().toLowerCase();
      blobUrls.set(target, data && MIME[ext] ? URL.createObjectURL(new Blob([data], { type: MIME[ext] })) : null);
    }
    return blobUrls.get(target);
  };
  let footnoteNo = 0;
  let counter = new Counter(numbering);
  const orig = new WeakMap(); // paragraphe affiché → son état d'origine

  // ---------- rendu ----------
  function renderBlocks(container, nodes, ctx) {
    for (const n of nodes) {
      const name = n.localName;
      if (name === 'p') container.append(renderPara(n, ctx));
      else if (name === 'tbl') container.append(renderTable(n, ctx));
      else if (name === 'sectPr' || name === 'tcPr' || name === 'trPr' || name === 'tblPr') continue;
      else if (name === 'sdt') {
        const box = h('div', { class: 'dx-lock dx-sdt', contenteditable: 'false', 'data-keep': keepId(n), title: T('Zone protégée du document (sommaire, champ…) : elle reste telle quelle.') });
        renderBlocks(box, kids(kid(n, 'sdtContent')), { ...ctx, editable: false });
        container.append(box);
      } else if (name === 'altChunk' || name === 'customXml') {
        const box = h('div', { class: 'dx-lock', contenteditable: 'false', 'data-keep': keepId(n) });
        renderBlocks(box, deep(n, 'p').filter((p) => p.parentNode === n || name === 'altChunk'), { ...ctx, editable: false });
        container.append(box);
      } else container.append(h('div', { class: 'dx-mark', contenteditable: 'false', 'data-keep': keepId(n) }));
    }
  }

  function paraNum(direct, styleId) {
    const st = styles.para.get(styleId);
    return direct.num || st?.para.num || null;
  }

  function renderPara(p, ctx) {
    const pPr = kid(p, 'pPr');
    const direct = paraProps(pPr);
    const own = wAttr(kid(pPr, 'pStyle'), 'val') || '';
    const styleId = own || styles.defaultPara || '';
    const locked = !ctx.editable || deep(p, '*').some((e) => LOCKING.has(e.localName));
    const el = h('p', { class: `dx-p ${styleId ? cls(styleId) : ''}${locked ? ' dx-lock' : ''}${direct.pageBreak ? ' dx-pb' : ''}`, 'data-p': keepId(p) });
    if (locked) { el.setAttribute('contenteditable', 'false'); el.dataset.keep = el.dataset.p; }
    el.dataset.style = own;
    if (direct.num) { el.dataset.numId = direct.num.id || ''; el.dataset.ilvl = String(direct.num.ilvl || 0); }
    const css = paraCss({ ...direct, num: undefined, pageBreak: undefined });
    el.style.cssText = styleText(css);
    for (const c of kids(p)) renderInline(el, c, ctx);
    if (!el.textContent && !el.querySelector('img, .dx-atom, br')) el.append(h('br'));
    return el;
  }

  function atom(node, content, extra = '') {
    return h('span', { class: `dx-atom ${extra}`, contenteditable: 'false', 'data-keep': keepId(node) }, content);
  }

  function renderInline(host, n, ctx) {
    const name = n.localName;
    if (name === 'pPr' || name === 'proofErr') return;
    if (name === 'r') { host.append(renderRun(n, ctx)); return; }
    if (name === 'hyperlink') {
      const rel = ctx.rels.get(rAttr(n, 'id'));
      const shell = n.cloneNode(false);
      const a = h('a', { class: 'dx-link', 'data-link': keepId(shell), href: rel?.external ? rel.target : '#', title: rel?.external ? rel.target : (wAttr(n, 'anchor') || '') });
      for (const c of kids(n)) renderInline(a, c, ctx);
      host.append(a);
      return;
    }
    if (MARKERS.has(name)) { host.append(h('span', { class: 'dx-mark', contenteditable: 'false', 'data-keep': keepId(n) })); return; }
    if (name === 'fldSimple') {
      const inner = h('span', {});
      for (const c of kids(n)) renderInline(inner, c, { ...ctx, editable: false });
      host.append(atom(n, inner, 'dx-field'));
      return;
    }
    // ins / smartTag / etc. : on affiche le contenu (le paragraphe est verrouillé)
    if (n.children.length) { for (const c of kids(n)) renderInline(host, c, ctx); return; }
    host.append(h('span', { class: 'dx-mark', contenteditable: 'false', 'data-keep': keepId(n) }));
  }

  function runSpan(rPr) {
    const props = runProps(rPr, theme);
    const rStyle = wAttr(kid(rPr, 'rStyle'), 'val');
    const span = h('span', { class: `dx-r${rStyle ? ` ${cls(rStyle)}-c` : ''}`, 'data-rk': rPr ? keepId(rPr) : '' });
    span.style.cssText = styleText(runCss(props));
    return { span, props };
  }

  function renderRun(r, ctx) {
    const rPr = kid(r, 'rPr');
    const { span, props } = runSpan(rPr);
    const complex = kids(r).some((c) => !SIMPLE_RUN.has(c.localName) || (c.localName === 'br' && ['page', 'column'].includes(wAttr(c, 'type'))));
    if (props.hidden) return h('span', { class: 'dx-mark', contenteditable: 'false', 'data-keep': keepId(r) });
    if (complex) {
      span.removeAttribute('data-rk');
      for (const c of kids(r)) {
        const n = c.localName;
        if (n === 't') span.append(c.textContent);
        else if (n === 'tab' || n === 'ptab') span.append('\t');
        else if (n === 'br') {
          const type = wAttr(c, 'type');
          if (type === 'page') span.append(h('span', { class: 'dx-pagebreak', text: T('Saut de page') }));
          else if (type === 'column') span.append(h('span', { class: 'dx-pagebreak', text: T('Saut de colonne') }));
          else span.append(h('br'));
        } else if (n === 'drawing' || n === 'pict' || n === 'object' || n === 'AlternateContent') span.append(renderGraphic(c, ctx));
        else if (n === 'footnoteReference' || n === 'endnoteReference') span.append(h('sup', { class: 'dx-fn', text: String(++footnoteNo) }));
        else if (n === 'sym') { const ch = String.fromCharCode(parseInt(wAttr(c, 'char') || '25A1', 16)); span.append(bulletChar(ch)); }
        else if (n === 'fldChar' || n === 'instrText' || n === 'delText' || n === 'commentReference' || n === 'annotationRef') { /* invisible */ }
        else if (n === 'noBreakHyphen') span.append('\u2011');
        else if (n === 'softHyphen') span.append('\u00ad');
      }
      const isPageBreak = !!span.querySelector('.dx-pagebreak');
      return h('span', { class: `dx-atom${span.textContent || span.querySelector('img, .dx-shape') ? '' : ' dx-mark'}${isPageBreak ? ' dx-atom-block' : ''}`, contenteditable: 'false', 'data-keep': keepId(r) }, span);
    }
    for (const c of kids(r)) {
      const n = c.localName;
      if (n === 't') span.append(c.textContent);
      else if (n === 'tab') span.append('\t');
      else if (n === 'br' || n === 'cr') span.append(h('br'));
      else if (n === 'noBreakHyphen') span.append('\u2011');
      else if (n === 'softHyphen') span.append('\u00ad');
    }
    return span;
  }

  function renderGraphic(g, ctx) {
    const blip = deep(g, 'blip')[0];
    const vml = deep(g, 'imagedata')[0];
    const rid = blip ? rAttr(blip, 'embed') || rAttr(blip, 'link') : vml ? rAttr(vml, 'id') : null;
    const ext = deep(g, 'extent')[0];
    let w = ext ? emu(ext.getAttribute('cx')) : 0, ht = ext ? emu(ext.getAttribute('cy')) : 0;
    if (!w) {
      const shape = deep(g, 'shape')[0] || deep(g, 'rect')[0];
      const st = shape?.getAttribute('style') || '';
      const pt = (k) => { const m = new RegExp(`${k}:([\\d.]+)(pt|in|px)?`).exec(st); return m ? Number(m[1]) * (m[2] === 'in' ? 96 : m[2] === 'px' ? 1 : 4 / 3) : 0; };
      w = pt('width'); ht = pt('height');
    }
    const url = rid ? (() => { const rel = ctx.rels.get(rid); return rel && !rel.external ? mediaUrl(rel.target) : null; })() : null;
    const alt = deep(g, 'docPr')[0]?.getAttribute('descr') || deep(g, 'docPr')[0]?.getAttribute('name') || '';
    const size = { width: w ? `${Math.round(w)}px` : null, height: ht ? `${Math.round(ht)}px` : null };
    if (url) {
      const img = h('img', { src: url, alt, draggable: 'false' });
      if (size.width) img.style.width = size.width;
      if (size.height) img.style.height = size.height;
      return img;
    }
    const txt = deep(g, 'txbxContent')[0];
    const box = h('span', { class: 'dx-shape', title: T('Forme ou objet (conservé tel quel)') });
    if (size.width) box.style.width = size.width;
    if (size.height && !txt) box.style.height = size.height;
    if (txt) { for (const p of kids(txt, 'p')) box.append(h('span', { class: 'dx-shape-line', text: deep(p, 't').map((t) => t.textContent).join('') })); } else box.append(ico('gallery', 'ic-s'));
    return box;
  }

  function renderTable(tbl, ctx) {
    const tblPr = kid(tbl, 'tblPr');
    const styleId = wAttr(kid(tblPr, 'tblStyle'), 'val');
    const borders = kid(tblPr, 'tblBorders') || kid(styles.table.get(styleId)?.tbl, 'tblBorders');
    const side = (n) => { const b = kid(borders, n); return b ? (n === 'insideH' || n === 'insideV' ? styleBorder(b) : styleBorder(b)) : null; };
    const inner = side('insideH') || side('insideV') || side('top');
    const table = h('table', { class: 'dx-tbl', 'data-t': keepId(tbl) });
    const outer = side('top');
    if (outer) table.style.border = outer;
    const jc = wAttr(kid(tblPr, 'jc'), 'val');
    if (jc === 'center') table.style.margin = '6px auto';
    const tw = kid(tblPr, 'tblW');
    if (tw && wAttr(tw, 'type') === 'pct') table.style.width = `${Number(wAttr(tw, 'w')) / 50}%`;
    else if (tw && wAttr(tw, 'type') === 'dxa') table.style.width = `${twip(wAttr(tw, 'w'))}px`;
    const grid = kids(kid(tbl, 'tblGrid'), 'gridCol').map((g) => twip(wAttr(g, 'w')) || 0);
    if (grid.length) table.append(h('colgroup', {}, grid.map((w) => h('col', { style: w ? { width: `${w}px` } : null }))));
    const rows = kids(tbl, 'tr');
    // fusions verticales : on compte les cellules « continue » sous une cellule « restart »
    const layout = rows.map((tr) => { let col = 0; return kids(tr, 'tc').map((tc) => { const tcPr = kid(tc, 'tcPr'); const span = Number(wAttr(kid(tcPr, 'gridSpan'), 'val') || 1); const vm = kid(tcPr, 'vMerge'); const cell = { tc, col, span, vm: vm ? (wAttr(vm, 'val') === 'restart' ? 'restart' : 'continue') : null }; col += span; return cell; }); });
    const tbody = h('tbody');
    rows.forEach((tr, ri) => {
      const trEl = h('tr', { 'data-tr': keepId(tr) });
      const trH = kid(kid(tr, 'trPr'), 'trHeight');
      if (trH) trEl.style.height = `${twip(wAttr(trH, 'val'))}px`;
      for (const cell of layout[ri]) {
        const tcPr = kid(cell.tc, 'tcPr');
        const td = h('td', { 'data-tc': keepId(cell.tc) });
        if (cell.span > 1) td.colSpan = cell.span;
        if (cell.vm === 'continue') td.classList.add('dx-vm');
        if (cell.vm === 'restart') {
          let n = 1;
          for (let k = ri + 1; k < rows.length; k++) { const below = layout[k].find((c) => c.col === cell.col); if (below?.vm === 'continue') n++; else break; }
          td.rowSpan = n;
        }
        if (inner) td.style.border = inner;
        const cb = kid(tcPr, 'tcBorders');
        if (cb) for (const s of ['top', 'bottom', 'left', 'right']) { const b = kid(cb, s) || kid(cb, s === 'left' ? 'start' : s === 'right' ? 'end' : s); if (b) td.style[`border${s[0].toUpperCase()}${s.slice(1)}`] = styleBorder(b) || 'none'; }
        const shd = kid(tcPr, 'shd'); const fill = wAttr(shd, 'fill');
        if (fill && /^[0-9a-f]{6}$/i.test(fill)) td.style.backgroundColor = `#${fill}`;
        const va = wAttr(kid(tcPr, 'vAlign'), 'val'); if (va) td.style.verticalAlign = va === 'center' ? 'middle' : va;
        renderBlocks(td, kids(cell.tc).filter((c) => c.localName !== 'tcPr'), ctx);
        trEl.append(td);
      }
      tbody.append(trEl);
    });
    table.append(tbody);
    return h('div', { class: 'dx-tbl-wrap' }, table);
  }
  const styleBorder = (b) => {
    const val = wAttr(b, 'val');
    if (!val || val === 'nil' || val === 'none') return null;
    const w = Math.max(1, Math.round(Number(wAttr(b, 'sz') || 4) / 8 * 1.333));
    const c = wAttr(b, 'color');
    return `${w}px ${/dash/.test(val) ? 'dashed' : /dot/.test(val) ? 'dotted' : val === 'double' ? 'double' : 'solid'} ${c && /^[0-9a-f]{6}$/i.test(c) ? `#${c}` : 'currentColor'}`;
  };

  // en-têtes et pieds de page (affichés, non modifiables ici)
  function renderHeaderFooter(kind) {
    const refs = kids(finalSect, `${kind}Reference`);
    const ref = refs.find((r) => wAttr(r, 'type') === 'default') || refs[0];
    const rel = ref && docRels.get(rAttr(ref, 'id'));
    if (!rel || !zip[rel.target]) return null;
    try {
      const part = parseXml(strFromU8(zip[rel.target]));
      const box = h('div', { class: `dx-hf dx-${kind}`, contenteditable: 'false', title: kind === 'header' ? T('En-tête (non modifiable ici)') : T('Pied de page (non modifiable ici)') });
      renderBlocks(box, kids(part.documentElement), { rels: readRels(zip, strFromU8, rel.target), editable: false });
      return box.textContent.trim() || box.querySelector('img') ? box : null;
    } catch { return null; }
  }

  // ---------- numéros et puces ----------
  function renumber() {
    counter = new Counter(numbering);
    for (const el of body.querySelectorAll('.dx-p')) {
      const styleId = el.dataset.style || styles.defaultPara || '';
      const num = el.dataset.numId != null && el.dataset.numId !== '' ? { id: el.dataset.numId, ilvl: Number(el.dataset.ilvl || 0) } : el.dataset.numId === '' ? null : styles.para.get(styleId)?.para.num || null;
      let label = el.querySelector(':scope > .dx-num');
      const res = num && num.id !== '0' ? counter.next(num.id, num.ilvl) : null;
      if (!res) { label?.remove(); el.style.removeProperty('--dx-left'); el.style.removeProperty('--dx-hang'); el.classList.remove('dx-li'); continue; }
      if (!label) { label = h('span', { class: 'dx-num', contenteditable: 'false' }); el.prepend(label); }
      if (label.textContent !== res.label) label.textContent = res.label;
      el.classList.add('dx-li');
      const lp = res.lvl.para || {};
      el.style.setProperty('--dx-left', `${lp.left ?? 24 * (num.ilvl + 1)}px`);
      el.style.setProperty('--dx-hang', `${-(lp.first ?? -18)}px`);
    }
  }

  // ---------- interface ----------
  const css = h('style', { text: stylesCss(styles) });
  const body = h('div', { class: 'dx-body', spellcheck: 'false' });
  renderBlocks(body, kids(bodyXml), { rels: docRels, editable: true });
  const header = renderHeaderFooter('header'), footer = renderHeaderFooter('footer');
  const sheet = h('div', { class: 'dx-page' }, header, body, footer);
  sheet.style.cssText = `--dx-w: ${page.w}px; --dx-h: ${page.h}px; padding: ${page.top}px ${page.right}px ${page.bottom}px ${page.left}px;`;
  const scroller = h('div', { class: 'dx-scroll' }, h('div', { class: 'dx-zoom' }, sheet));
  renumber();
  const snap = (el) => ({ sig: sigOf(el), style: el.dataset.style || '', numId: el.dataset.numId, ilvl: el.dataset.ilvl, align: el.style.textAlign || '', indLeft: el.dataset.indLeft });
  for (const el of body.querySelectorAll('.dx-p')) orig.set(el, snap(el));

  let editing = false;
  let zoom = LS.get('abm-docx-zoom', 'fit');
  const editBtn = h('button', { class: 'btn primary small dx-edit', type: 'button', onclick: () => setEditing(!editing) });
  const zoomLbl = h('button', { class: 'btn ghost small dx-zoom-lbl', type: 'button', title: T('Ajuster à la largeur'), onclick: () => setZoom('fit') });
  const styleSel = h('select', { class: 'input dx-style', 'aria-label': T('Style du paragraphe'), onchange: () => { applyStyle(styleSel.value); } });
  const sizeSel = h('select', { class: 'input dx-size', 'aria-label': T('Taille du texte'), onchange: () => { if (sizeSel.value) applySize(Number(sizeSel.value)); } },
    h('option', { value: '', text: T('Taille') }), SIZES.map((s) => h('option', { value: String(s), text: String(s).replace('.', ',') })));
  const usefulStyles = () => {
    const used = new Set([...body.querySelectorAll('.dx-p')].map((p) => p.dataset.style).filter(Boolean));
    const ids = [...styles.para.keys()].filter((id) => used.has(id) || id === styles.defaultPara || /^(heading|titre)[1-4]$|^title$|^subtitle$|^quote$|^listparagraph$/i.test(id) || /^(heading|titre) ?[1-4]$|^title$|^subtitle$|^quote$/i.test(styles.names.get(id) || ''));
    return ids.length ? ids : [''];
  };
  const prettyStyle = (id) => {
    const n = (styles.names.get(id) || id || T('Normal'));
    return { Normal: T('Normal'), normal: T('Normal'), Title: T('Titre du document'), title: T('Titre du document'), Subtitle: T('Sous-titre'), Quote: T('Citation'), 'List Paragraph': T('Paragraphe de liste') }[n]
      || n.replace(/^heading (\d)$/i, (_, d) => T('Titre {n}', { n: d }));
  };
  function fillStyles() { styleSel.replaceChildren(...usefulStyles().map((id) => h('option', { value: id, text: prettyStyle(id) }))); }
  fillStyles();

  const editTools = h('div', { class: 'dx-group dx-edit-tools' },
    tool(h('span', { class: 'tb-txt', text: '↶' }), T('Annuler (Ctrl+Z)'), () => exec('undo')),
    tool(h('span', { class: 'tb-txt', text: '↷' }), T('Rétablir (Ctrl+Y)'), () => exec('redo')),
    sep(), styleSel, sizeSel, sep(),
    tool(h('b', { text: 'G' }), T('Gras (Ctrl+B)'), () => exec('bold')),
    tool(h('i', { text: 'I' }), T('Italique (Ctrl+I)'), () => exec('italic')),
    tool(h('u', { text: 'S' }), T('Souligné (Ctrl+U)'), () => exec('underline')),
    tool(h('s', { text: 'ab' }), T('Barré'), () => exec('strikeThrough')),
    tool(h('span', { class: 'dx-swatch', text: 'A' }), T('Couleur du texte'), (e) => palette(e.currentTarget, COLORS, (c) => exec('foreColor', c), T('Couleur du texte'))),
    tool(h('span', { class: 'dx-swatch mark', text: 'ab' }), T('Surligner'), (e) => palette(e.currentTarget, MARKS, (c) => exec('hiliteColor', c), T('Surligner'), true)),
    sep(),
    tool(h('span', { class: 'tb-txt', text: '⇤' }), T('Aligner à gauche'), () => align('left')),
    tool(h('span', { class: 'tb-txt', text: '≡' }), T('Centrer'), () => align('center')),
    tool(h('span', { class: 'tb-txt', text: '⇥' }), T('Aligner à droite'), () => align('right')),
    tool(h('span', { class: 'tb-txt', text: '☰' }), T('Justifier'), () => align('justify')),
    sep(),
    tool('i:dot-list', T('Liste à puces'), () => toggleList('bullet')),
    tool(h('span', { class: 'tb-txt', text: '1.' }), T('Liste numérotée'), () => toggleList('decimal')),
    tool(h('span', { class: 'tb-txt', text: '⇠' }), T('Diminuer le retrait'), () => indent(-1)),
    tool(h('span', { class: 'tb-txt', text: '⇢' }), T('Augmenter le retrait'), () => indent(1)),
    sep(),
    tool('i:link', T('Ajouter un lien'), () => addLink()),
    tool('i:gallery', T('Insérer une image'), () => pickImage()),
    tool('i:grid', T('Tableau'), (e) => tableMenu(e.currentTarget)),
    tool('i:dots-horizontal', T('Plus d\'actions'), (e) => popover(e.currentTarget, [
      { label: T('Saut de page'), icon: 'plus', run: () => pageBreak() },
      { label: T('Effacer la mise en forme'), icon: 'cross', run: () => exec('removeFormat') },
    ])));
  const readTools = h('div', { class: 'dx-group' },
    h('button', { class: 'icon-btn', type: 'button', title: T('Dézoomer'), 'aria-label': T('Dézoomer'), onclick: () => setZoom(curZoom() / 1.15) }, h('span', { class: 'glyph', text: '−' })),
    zoomLbl,
    h('button', { class: 'icon-btn', type: 'button', title: T('Zoomer'), 'aria-label': T('Zoomer'), onclick: () => setZoom(curZoom() * 1.15) }, h('span', { class: 'glyph', text: '+' })));
  const bar = h('div', { class: 'dx-bar toolbar', role: 'toolbar', 'aria-label': T('Document Word') }, editBtn, h('span', { class: 'sep' }), readTools, editTools, h('span', { class: 'grow' }),
    h('a', { class: 'icon-btn', href: `/files/${enc(path)}`, download: path.split('/').pop(), title: T('Télécharger'), 'aria-label': T('Télécharger') }, ico('download')));
  const root = h('div', { class: 'docx-app' }, css, bar, scroller);
  mount.replaceChildren(root);

  // sur téléphone, « ajuster » remet le texte à la largeur de l'écran (comme Word sur mobile) au lieu de rapetisser la page
  const reflow = () => zoom === 'fit' && scroller.clientWidth < page.w * 0.8 && isMobile();
  function curZoom() { return zoom === 'fit' ? (reflow() ? 1 : fitZoom()) : zoom; }
  function fitZoom() { const avail = scroller.clientWidth - (isMobile() ? 16 : 48); return Math.max(0.3, Math.min(1.25, avail / page.w)); }
  function setZoom(z) {
    zoom = z === 'fit' ? 'fit' : Math.max(0.3, Math.min(3, z));
    LS.set('abm-docx-zoom', zoom);
    const v = curZoom();
    sheet.style.zoom = String(v);
    root.classList.toggle('dx-reflow', reflow());
    zoomLbl.textContent = `${Math.round(v * 100)} %`;
    zoomLbl.classList.toggle('on', zoom === 'fit');
  }
  const ro = new ResizeObserver(debounce(() => { if (zoom === 'fit') setZoom('fit'); }, 120));
  ro.observe(scroller);
  setZoom(zoom);

  function setEditing(on) {
    editing = on;
    root.classList.toggle('editing', on);
    body.contentEditable = on ? 'true' : 'false';
    editBtn.replaceChildren(ico(on ? 'check' : 'pen', 'ic-s'), h('span', { text: on ? T('Terminé') : T('Modifier') }));
    editBtn.setAttribute('aria-pressed', String(on));
    if (on) {
      try { document.execCommand('styleWithCSS', false, true); document.execCommand('defaultParagraphSeparator', false, 'p'); } catch { /* ancien navigateur */ }
      if (!isMobile()) { body.focus({ preventScroll: true }); }
    } else flush();
  }

  // ---------- actions d'édition ----------
  function exec(cmd, val = null) {
    if (!editing) return;
    body.focus({ preventScroll: true });
    restoreRange();
    document.execCommand(cmd, false, val);
    changed();
  }
  let lastRange = null;
  document.addEventListener('selectionchange', onSel);
  function onSel() {
    const s = getSelection();
    if (!s.rangeCount || !body.contains(s.anchorNode)) return;
    lastRange = s.getRangeAt(0).cloneRange();
    const p = blockOf(s.anchorNode);
    if (p) {
      const id = p.dataset.style || styles.defaultPara || '';
      if (![...styleSel.options].some((o) => o.value === id)) styleSel.append(h('option', { value: id, text: prettyStyle(id) }));
      styleSel.value = id;
      const fs = parseFloat(getComputedStyle(s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement).fontSize) * 0.75;
      sizeSel.value = SIZES.includes(Math.round(fs * 2) / 2) ? String(Math.round(fs * 2) / 2) : '';
    }
  }
  function restoreRange() {
    const s = getSelection();
    if (lastRange && (!s.rangeCount || !body.contains(s.anchorNode))) { s.removeAllRanges(); s.addRange(lastRange); }
  }
  const blockOf = (node) => (node?.nodeType === 1 ? node : node?.parentElement)?.closest?.('.dx-p') || null;
  function selectedParas() {
    restoreRange();
    const s = getSelection();
    if (!s.rangeCount) return [];
    const r = s.getRangeAt(0);
    const all = [...body.querySelectorAll('.dx-p:not(.dx-lock)')];
    const out = all.filter((p) => r.intersectsNode(p));
    const first = blockOf(r.startContainer);
    return out.length ? out : first ? [first] : [];
  }
  function applyStyle(id) {
    for (const p of selectedParas()) {
      p.dataset.style = id === styles.defaultPara ? '' : id;
      [...p.classList].filter((c) => c.startsWith('s-')).forEach((c) => p.classList.remove(c));
      if (id) p.classList.add(cls(id));
    }
    renumber(); changed();
  }
  function applySize(pt) {
    if (!editing) return;
    exec('fontSize', '7');
    for (const el of body.querySelectorAll('font[size="7"], span[style*="xxx-large"]')) {
      if (el.tagName === 'FONT') { const s = h('span', { style: { fontSize: `${pt}pt` } }); s.append(...el.childNodes); el.replaceWith(s); } else el.style.fontSize = `${pt}pt`;
    }
    changed();
  }
  function align(a) {
    for (const p of selectedParas()) p.style.textAlign = a;
    changed();
  }
  function palette(anchor, colors, run, label, withNone = false) {
    const pop = popover(anchor, [], { label });
    pop.classList.add('dx-palette');
    pop.replaceChildren(...colors.map((c) => h('button', { class: 'dx-color', type: 'button', title: c, 'aria-label': c, style: { background: c }, onmousedown: (e) => e.preventDefault(), onclick: () => { pop.remove(); run(c); } })),
      withNone ? h('button', { class: 'dx-color none', type: 'button', title: T('Aucune'), 'aria-label': T('Aucune'), onmousedown: (e) => e.preventDefault(), onclick: () => { pop.remove(); run('transparent'); } }, ico('cross', 'ic-s')) : null);
  }

  // listes : on réutilise une liste du document, ou on en crée une
  function listNumId(kind) {
    for (const [id, n] of numbering.nums) {
      const l0 = numbering.abstract.get(n.abs)?.[0];
      if (l0 && (kind === 'bullet' ? l0.fmt === 'bullet' : l0.fmt === 'decimal')) return id;
    }
    return createList(kind);
  }
  let numberingDirty = false, relsDirty = false, typesDirty = false;
  function createList(kind) {
    if (!numbering.doc) {
      numbering.doc = parseXml(`${XML_HEAD}<w:numbering xmlns:w="${W}"/>`);
      numberingPart = 'word/numbering.xml';
      addRel('numbering', 'numbering.xml');
      addOverride('/word/numbering.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml');
    }
    const root = numbering.doc.documentElement;
    const ids = (tag, attr) => kids(root, tag).map((e) => Number(wAttr(e, attr)) || 0);
    const absId = String(Math.max(0, ...ids('abstractNum', 'abstractNumId')) + 1);
    const numId = String(Math.max(0, ...ids('num', 'numId')) + 1);
    const bullets = ['•', '◦', '▪'];
    const fmts = ['decimal', 'lowerLetter', 'lowerRoman'];
    const levels = Array.from({ length: 9 }, (_, i) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${kind === 'bullet' ? 'bullet' : fmts[i % 3]}"/><w:lvlText w:val="${kind === 'bullet' ? bullets[i % 3] : `%${i + 1}.`}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 * (i + 1)}" w:hanging="360"/></w:pPr></w:lvl>`).join('');
    const frag = parseXml(`<w:x xmlns:w="${W}"><w:abstractNum w:abstractNumId="${absId}"><w:multiLevelType w:val="hybridMultilevel"/>${levels}</w:abstractNum><w:num w:numId="${numId}"><w:abstractNumId w:val="${absId}"/></w:num></w:x>`);
    const [abs, num] = kids(frag.documentElement);
    const firstNum = kid(root, 'num');
    root.insertBefore(numbering.doc.importNode(abs, true), firstNum || null); // les abstractNum avant les num
    root.append(numbering.doc.importNode(num, true));
    numbering.abstract.set(absId, Array.from({ length: 9 }, (_, i) => ({ start: 1, fmt: kind === 'bullet' ? 'bullet' : fmts[i % 3], text: kind === 'bullet' ? bullets[i % 3] : `%${i + 1}.`, para: { left: 48 * (i + 1), first: -24 } })));
    numbering.nums.set(numId, { abs: absId, overrides: new Map() });
    numberingDirty = true;
    return numId;
  }
  function toggleList(kind) {
    const paras = selectedParas();
    if (!paras.length) return;
    const isKind = (p) => { const id = p.dataset.numId; if (!id) return false; const l0 = counter.level(id, 0); return l0 && (kind === 'bullet') === (l0.fmt === 'bullet'); };
    const off = paras.every(isKind);
    const id = off ? '' : listNumId(kind);
    for (const p of paras) { if (off) { p.dataset.numId = ''; delete p.dataset.ilvl; } else { p.dataset.numId = id; p.dataset.ilvl = p.dataset.ilvl || '0'; } }
    renumber(); changed();
  }
  function indent(d) {
    for (const p of selectedParas()) {
      if (p.dataset.numId) p.dataset.ilvl = String(Math.max(0, Math.min(8, Number(p.dataset.ilvl || 0) + d)));
      else {
        const cur = p.dataset.indLeft != null ? Number(p.dataset.indLeft) : Math.round((parseFloat(p.style.paddingLeft) || 0) * 15);
        const next = Math.max(0, cur + d * 720);
        p.dataset.indLeft = String(next);
        p.style.paddingLeft = `${next / 15}px`;
      }
    }
    renumber(); changed();
  }

  // relations, types de contenu, médias
  const relsDoc = zip[relsPathOf(mainPart)] ? parseXml(strFromU8(zip[relsPathOf(mainPart)])) : parseXml(`${XML_HEAD}<Relationships xmlns="${REL}"/>`);
  const typesDoc = parseXml(strFromU8(zip['[Content_Types].xml']));
  function addRel(type, target, external = false) {
    const used = new Set(deep(relsDoc, 'Relationship').map((r) => r.getAttribute('Id')));
    let n = used.size + 1; while (used.has(`rId${n}`)) n++;
    const id = `rId${n}`;
    const el = relsDoc.createElementNS(REL, 'Relationship');
    el.setAttribute('Id', id); el.setAttribute('Type', `${RT}/${type}`); el.setAttribute('Target', target);
    if (external) el.setAttribute('TargetMode', 'External');
    relsDoc.documentElement.append(el);
    docRels.set(id, { type, target: external ? target : `word/${target}`, external });
    relsDirty = true;
    return id;
  }
  function addOverride(partName, type) {
    if (deep(typesDoc, 'Override').some((o) => o.getAttribute('PartName') === partName)) return;
    const el = typesDoc.createElementNS(CT, 'Override'); el.setAttribute('PartName', partName); el.setAttribute('ContentType', type);
    typesDoc.documentElement.append(el); typesDirty = true;
  }
  function addDefault(ext, type) {
    if (deep(typesDoc, 'Default').some((d) => d.getAttribute('Extension')?.toLowerCase() === ext)) return;
    const el = typesDoc.createElementNS(CT, 'Default'); el.setAttribute('Extension', ext); el.setAttribute('ContentType', type);
    typesDoc.documentElement.prepend(el); typesDirty = true;
  }

  function insertAtCaret(node) {
    restoreRange();
    const s = getSelection();
    if (!s.rangeCount || !body.contains(s.anchorNode)) { const last = body.querySelector('.dx-p:last-of-type') || body; last.append(node); return; }
    const r = s.getRangeAt(0);
    r.deleteContents(); r.insertNode(node);
    r.setStartAfter(node); r.collapse(true); s.removeAllRanges(); s.addRange(r);
  }
  function addLink() {
    if (!editing) return;
    restoreRange();
    const text = getSelection().toString();
    const saved = lastRange?.cloneRange();
    prompt?.(T('Ajouter un lien'), [{ name: 'url', label: T('Adresse'), placeholder: 'https://…' }, ...(text ? [] : [{ name: 'text', label: T('Texte affiché'), placeholder: T('mon lien') }])], T('Ajouter'), ({ url, text: label }) => {
      url = String(url || '').trim();
      if (!/^(https?:|mailto:)/i.test(url)) throw new Error(T('Adresse invalide : elle doit commencer par https:// ou mailto:'));
      lastRange = saved;
      const rid = addRel('hyperlink', url, true);
      const shell = doc.createElementNS(W, 'w:hyperlink');
      shell.setAttributeNS(R, 'r:id', rid);
      shell.setAttributeNS(W, 'w:history', '1');
      const a = h('a', { class: 'dx-link', 'data-link': keepId(shell), href: url, title: url });
      const linkStyle = styles.char.has('Hyperlink') ? 'Hyperlink' : null;
      const inner = h('span', { class: `dx-r${linkStyle ? ` ${cls(linkStyle)}-c` : ''}`, 'data-rk': linkStyle ? keepId(rPrWithStyle(linkStyle)) : '' });
      if (!linkStyle) inner.style.cssText = 'color: #0563c1; text-decoration-line: underline';
      inner.textContent = text || label || url;
      a.append(inner);
      body.focus({ preventScroll: true });
      insertAtCaret(a);
      changed();
    });
  }
  const rPrWithStyle = (id) => { const rPr = doc.createElementNS(W, 'w:rPr'); const st = doc.createElementNS(W, 'w:rStyle'); st.setAttributeNS(W, 'w:val', id); rPr.append(st); return rPr; };

  let imageNo = 0;
  function pickImage() {
    if (!editing) return;
    const saved = lastRange?.cloneRange();
    const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif', style: { display: 'none' } });
    input.addEventListener('change', async () => {
      const f = input.files?.[0]; input.remove();
      if (!f) return;
      if (f.size > 20 * 1024 * 1024) { toast(T('Image trop lourde (20 Mo maximum).'), { err: true }); return; }
      const ext = f.type === 'image/png' ? 'png' : f.type === 'image/gif' ? 'gif' : 'jpeg';
      const bytes = new Uint8Array(await f.arrayBuffer());
      const url = URL.createObjectURL(f);
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; }).catch(() => null);
      if (!img) { toast(T('Image illisible.'), { err: true }); return; }
      const maxW = page.w - page.left - page.right;
      const scale = Math.min(1, maxW / img.naturalWidth);
      const w = Math.round(img.naturalWidth * scale), ht = Math.round(img.naturalHeight * scale);
      let name; do { name = `media/abm-image${Date.now().toString(36)}${imageNo++}.${ext}`; } while (zip[`word/${name}`]);
      zip[`word/${name}`] = bytes;
      blobUrls.set(`word/${name}`, url);
      addDefault(ext, MIME[ext]);
      const rid = addRel('image', name);
      const id = 9000 + imageNo;
      const cx = w * 9525, cy = ht * 9525;
      const xml = `<w:r xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Image ${id}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="Image ${id}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
      const run = doc.importNode(parseXml(xml).documentElement, true);
      const el = h('span', { class: 'dx-atom', contenteditable: 'false', 'data-keep': keepId(run) }, h('span', { class: 'dx-r' }, h('img', { src: url, alt: '', draggable: 'false', style: { width: `${w}px`, height: `${ht}px` } })));
      lastRange = saved;
      body.focus({ preventScroll: true });
      insertAtCaret(el);
      changed();
    });
    document.body.append(input);
    input.click();
  }

  function pageBreak() {
    if (!editing) return;
    const p = selectedParas()[0];
    const run = doc.importNode(parseXml(`<w:r xmlns:w="${W}"><w:br w:type="page"/></w:r>`).documentElement, true);
    const brP = h('p', { class: `dx-p ${styles.defaultPara ? cls(styles.defaultPara) : ''}`, 'data-style': '' },
      h('span', { class: 'dx-atom dx-atom-block', contenteditable: 'false', 'data-keep': keepId(run) }, h('span', { class: 'dx-pagebreak', text: T('Saut de page') })));
    const next = h('p', { class: `dx-p ${styles.defaultPara ? cls(styles.defaultPara) : ''}`, 'data-style': '' }, h('br'));
    const host = p?.closest('.dx-tbl-wrap') || p;
    if (host) host.after(brP, next); else body.append(brP, next);
    caretIn(next); changed();
  }
  function caretIn(p) { const r = document.createRange(); r.setStart(p, 0); r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r); lastRange = r.cloneRange(); }

  // tableaux
  const emptyPara = () => h('p', { class: `dx-p ${styles.defaultPara ? cls(styles.defaultPara) : ''}`, 'data-style': '' }, h('br'));
  function tableMenu(anchor) {
    const s = getSelection();
    const td = (s.anchorNode && body.contains(s.anchorNode) ? (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement).closest('td') : null) || (lastRange && (lastRange.startContainer.nodeType === 1 ? lastRange.startContainer : lastRange.startContainer.parentElement).closest('td'));
    const inTable = td && body.contains(td);
    popover(anchor, [
      { label: T('Insérer un tableau (3 × 3)'), icon: 'grid', run: () => insertTable(3, 3) },
      inTable ? '-' : null,
      inTable ? { label: T('Ligne au-dessus'), icon: 'plus', run: () => addRow(td, false) } : null,
      inTable ? { label: T('Ligne en dessous'), icon: 'plus', run: () => addRow(td, true) } : null,
      inTable ? { label: T('Colonne à gauche'), icon: 'plus', run: () => addCol(td, false) } : null,
      inTable ? { label: T('Colonne à droite'), icon: 'plus', run: () => addCol(td, true) } : null,
      inTable ? '-' : null,
      inTable ? { label: T('Supprimer la ligne'), icon: 'trash', run: () => delRow(td) } : null,
      inTable ? { label: T('Supprimer la colonne'), icon: 'trash', run: () => delCol(td) } : null,
      inTable ? { label: T('Supprimer le tableau'), icon: 'trash', danger: true, run: () => { td.closest('.dx-tbl-wrap').remove(); changed(); } } : null,
    ], { label: T('Tableau') });
  }
  function insertTable(r, c) {
    if (!editing) return;
    const table = h('table', { class: 'dx-tbl new' }, h('tbody', {}, Array.from({ length: r }, () => h('tr', {}, Array.from({ length: c }, () => h('td', {}, emptyPara()))))));
    const wrap = h('div', { class: 'dx-tbl-wrap' }, table);
    const p = selectedParas()[0];
    const host = p?.closest('.dx-tbl-wrap') || p;
    const after = emptyPara();
    if (host) host.after(wrap, after); else body.append(wrap, after);
    caretIn(table.querySelector('.dx-p'));
    changed();
  }
  const merged = (table) => !!table.querySelector('td[colspan]:not([colspan="1"]), td[rowspan]:not([rowspan="1"]), td.dx-vm');
  function blankCell(from) {
    const td = h('td', { 'data-tc': from?.dataset.tc || '' }, emptyPara());
    if (from) td.style.cssText = from.style.cssText;
    td.dataset.fresh = '1';
    return td;
  }
  function addRow(td, below) {
    const tr = td.closest('tr');
    const row = h('tr', { 'data-tr': tr.dataset.tr || '' }, [...tr.children].map((c) => { const n = blankCell(c); n.colSpan = c.colSpan; if (c.classList.contains('dx-vm')) n.classList.remove('dx-vm'); return n; }));
    tr[below ? 'after' : 'before'](row);
    row.classList.add('dx-born');
    caretIn(row.querySelector('.dx-p')); changed();
  }
  function colIndex(td) { return [...td.parentElement.children].indexOf(td); }
  function addCol(td, right) {
    const table = td.closest('table');
    if (merged(table)) { toast(T('Ce tableau a des cellules fusionnées : ajoute plutôt la colonne dans Word.'), { err: true }); return; }
    const i = colIndex(td);
    for (const tr of table.querySelectorAll(':scope > tbody > tr')) { const ref = tr.children[i]; const n = blankCell(ref); if (ref) ref[right ? 'after' : 'before'](n); else tr.append(n); }
    table.dataset.cols = 'changed';
    table.querySelector('colgroup')?.remove();
    changed();
  }
  function delRow(td) {
    const table = td.closest('table');
    td.closest('tr').remove();
    if (!table.querySelector('tr')) table.closest('.dx-tbl-wrap').remove();
    changed();
  }
  function delCol(td) {
    const table = td.closest('table');
    if (merged(table)) { toast(T('Ce tableau a des cellules fusionnées : supprime plutôt la colonne dans Word.'), { err: true }); return; }
    const i = colIndex(td);
    for (const tr of table.querySelectorAll(':scope > tbody > tr')) tr.children[i]?.remove();
    table.dataset.cols = 'changed';
    table.querySelector('colgroup')?.remove();
    if (!table.querySelector('td')) table.closest('.dx-tbl-wrap').remove();
    changed();
  }

  // clavier et collage
  body.addEventListener('keydown', (e) => {
    if (!editing) return;
    const mod = e.ctrlKey || e.metaKey;
    const fmt = { b: 'bold', i: 'italic', u: 'underline' }[e.key.toLowerCase()];
    if (mod && !e.altKey && !e.shiftKey && fmt) { e.preventDefault(); exec(fmt); return; }
    // comme dans Word : Retour arrière au début d'un point de liste enlève d'abord la puce, Entrée sur un point vide termine la liste
    if ((e.key === 'Backspace' || e.key === 'Enter') && !mod && !e.shiftKey) {
      const s = getSelection();
      const p = s.isCollapsed ? blockOf(s.anchorNode) : null;
      if (p?.classList.contains('dx-li') && !p.classList.contains('dx-lock')) {
        const before = document.createRange();
        before.setStart(p, 0); before.setEnd(s.anchorNode, s.anchorOffset);
        const frag = before.cloneContents(); frag.querySelectorAll('.dx-num').forEach((n) => n.remove());
        const atStart = !frag.textContent && !frag.querySelector('img, .dx-atom');
        const empty = !sigOf(p).replace(/<br>/g, '').replace(/<[^>]+>/g, '').length && !p.querySelector('img, .dx-atom');
        if ((e.key === 'Backspace' && atStart) || (e.key === 'Enter' && empty)) {
          e.preventDefault();
          const lvl = Number(p.dataset.ilvl || 0);
          if (lvl > 0) p.dataset.ilvl = String(lvl - 1); else { p.dataset.numId = ''; delete p.dataset.ilvl; }
          renumber(); changed();
          return;
        }
      }
    }
    if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      const p = blockOf(getSelection().anchorNode);
      if (p?.dataset.numId) indent(e.shiftKey ? -1 : 1);
      else if (!e.shiftKey) document.execCommand('insertText', false, '\t');
    }
  });
  body.addEventListener('paste', (e) => {
    if (!editing) return;
    e.preventDefault();
    const text = (e.clipboardData.getData('text/plain') || '').replace(/\r\n?/g, '\n');
    text.split('\n').forEach((line, i) => { if (i) document.execCommand('insertParagraph'); if (line) document.execCommand('insertText', false, line); });
  });
  body.addEventListener('drop', (e) => { if (editing) e.preventDefault(); });
  body.addEventListener('click', (e) => {
    const a = e.target.closest('a.dx-link');
    if (!a) return;
    e.preventDefault();
    if ((!editing || e.ctrlKey || e.metaKey) && /^(https?:|mailto:)/i.test(a.getAttribute('href') || '')) window.open(a.href, '_blank', 'noopener');
  });
  const renumberSoon = debounce(() => renumber(), 250);
  body.addEventListener('input', () => { changed(); renumberSoon(); });

  // ---------- écriture du .docx ----------
  const setOrdered = (parent, child, order) => {
    const name = child.localName;
    const old = kid(parent, name); if (old) old.remove();
    const idx = order.indexOf(name);
    const before = [...parent.children].find((c) => order.indexOf(c.localName) > idx);
    parent.insertBefore(child, before || null);
  };
  const wEl = (name, attrs = {}) => {
    const el = doc.createElementNS(W, `w:${name}`);
    for (const [k, v] of Object.entries(attrs)) el.setAttributeNS(W, `w:${k}`, String(v));
    return el;
  };

  // propriétés de caractère lues sur les éléments (le plus proche gagne)
  function chainProps(chain) {
    const o = {};
    const set = (k, v) => { if (o[k] === undefined && v !== undefined) o[k] = v; };
    for (let i = chain.length - 1; i >= 0; i--) {
      const e = chain[i];
      const t = e.tagName;
      if (t === 'B' || t === 'STRONG') set('bold', true);
      if (t === 'I' || t === 'EM') set('italic', true);
      if (t === 'U' || t === 'INS') set('underline', true);
      if (t === 'S' || t === 'STRIKE' || t === 'DEL') set('strike', true);
      if (t === 'SUP') set('vert', 'superscript');
      if (t === 'SUB') set('vert', 'subscript');
      if (t === 'FONT' && e.getAttribute('color')) set('color', normColor(e.getAttribute('color')));
      const st = e.style;
      if (!st) continue;
      if (st.fontWeight) set('bold', st.fontWeight === 'bold' || st.fontWeight === 'bolder' || Number(st.fontWeight) >= 600);
      if (st.fontStyle) set('italic', st.fontStyle === 'italic' || st.fontStyle === 'oblique');
      const deco = st.textDecorationLine || st.textDecoration;
      if (deco) {
        if (/none/.test(deco)) { set('underline', false); set('strike', false); } else { set('underline', /underline/.test(deco) ? true : undefined); set('strike', /line-through/.test(deco) ? true : undefined); }
      }
      if (st.color) set('color', normColor(st.color));
      if (st.backgroundColor) set('bg', normColor(st.backgroundColor) || 'none');
      if (st.fontSize) {
        const v = parseFloat(st.fontSize);
        if (/^[\d.]+(pt|px)$/.test(st.fontSize) && v) set('size', /px/.test(st.fontSize) ? Math.round(v * 0.75 * 2) / 2 : v);
        else set('size', 'keep'); // exposant, taille relative : on garde celle d'origine
      }
      if (st.fontFamily) set('font', st.fontFamily.split(',')[0].trim().replace(/^["']|["']$/g, ''));
      if (st.verticalAlign === 'super' || st.verticalAlign === 'sub') set('vert', st.verticalAlign === 'super' ? 'superscript' : 'subscript');
      else if (st.verticalAlign === 'baseline') set('vert', 'baseline');
    }
    return o;
  }
  function normColor(c) {
    if (!c || c === 'transparent' || c === 'inherit' || c === 'initial') return null;
    const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(c);
    if (m) { if (m[4] !== undefined && Number(m[4]) === 0) return null; return `#${[m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('')}`; }
    if (/^#[0-9a-f]{6}$/i.test(c)) return c.toLowerCase();
    if (/^#[0-9a-f]{3}$/i.test(c)) return `#${c.slice(1).split('').map((x) => x + x).join('')}`.toLowerCase();
    const probe = h('span', { style: { color: c } }); document.body.append(probe); const v = getComputedStyle(probe).color; probe.remove();
    return v && v !== c ? normColor(v) : null;
  }

  function buildRPr(chain) {
    const rkEl = [...chain].reverse().find((e) => e.dataset?.rk !== undefined && e.classList?.contains('dx-r'));
    const base = rkEl?.dataset.rk ? keep[Number(rkEl.dataset.rk)] : null;
    const rPr = base ? base.cloneNode(true) : wEl('rPr');
    const was = runProps(base, theme);
    const now = chainProps(chain.slice(1)); // sans le paragraphe
    const onoff = (name, v, prev) => {
      if (v === prev) return;
      if (v === undefined) { kid(rPr, name)?.remove(); return; }
      setOrdered(rPr, v ? wEl(name) : wEl(name, { val: 0 }), RPR_ORDER);
    };
    onoff('b', now.bold, was.bold);
    onoff('i', now.italic, was.italic);
    if (now.strike !== was.strike) { kid(rPr, 'dstrike')?.remove(); onoff('strike', now.strike, undefined); }
    if (now.underline !== was.underline) {
      if (now.underline === undefined) kid(rPr, 'u')?.remove();
      else setOrdered(rPr, wEl('u', { val: now.underline ? 'single' : 'none' }), RPR_ORDER);
    }
    const lc = (v) => (v ? String(v).toLowerCase() : null);
    if (now.size === 'keep') now.size = was.size;
    if (lc(now.color) !== lc(was.color)) {
      if (!now.color) kid(rPr, 'color')?.remove(); else setOrdered(rPr, wEl('color', { val: now.color.slice(1).toUpperCase() }), RPR_ORDER);
    }
    const bg = now.bg === 'none' ? null : now.bg || null;
    if (lc(bg) !== lc(was.bg)) {
      kid(rPr, 'highlight')?.remove(); kid(rPr, 'shd')?.remove();
      if (bg) {
        const name = Object.entries(HIGHLIGHT).find(([, v]) => v === bg)?.[0];
        if (name) setOrdered(rPr, wEl('highlight', { val: name }), RPR_ORDER);
        else setOrdered(rPr, wEl('shd', { val: 'clear', color: 'auto', fill: bg.slice(1).toUpperCase() }), RPR_ORDER);
      }
    }
    if ((now.size || null) !== (was.size || null)) {
      kid(rPr, 'sz')?.remove(); kid(rPr, 'szCs')?.remove();
      if (now.size) { setOrdered(rPr, wEl('sz', { val: Math.round(now.size * 2) }), RPR_ORDER); setOrdered(rPr, wEl('szCs', { val: Math.round(now.size * 2) }), RPR_ORDER); }
    }
    if (now.font && now.font !== was.font) {
      const f = kid(rPr, 'rFonts') || wEl('rFonts');
      for (const a of ['asciiTheme', 'hAnsiTheme', 'cstheme']) { f.removeAttributeNS(W, a); f.removeAttribute(`w:${a}`); }
      f.setAttributeNS(W, 'w:ascii', now.font); f.setAttributeNS(W, 'w:hAnsi', now.font); f.setAttributeNS(W, 'w:cs', now.font);
      setOrdered(rPr, f, RPR_ORDER);
    }
    const vert = now.vert === 'baseline' ? undefined : now.vert;
    if (vert !== was.vert) { if (!vert) kid(rPr, 'vertAlign')?.remove(); else setOrdered(rPr, wEl('vertAlign', { val: vert }), RPR_ORDER); }
    return rPr.children.length ? rPr : null;
  }

  // contenu en ligne d'un paragraphe → liste d'éléments XML (runs, liens, marques)
  function inlineXml(p) {
    const items = [];
    const walk = (node, chain, out) => {
      if (node.nodeType === 3) { if (node.data) out.push({ t: 'text', text: node.data, rPr: buildRPr(chain) }); return; }
      if (node.nodeType !== 1) return;
      const el = node;
      if (el.classList.contains('dx-num')) return;
      if (el.dataset.keep != null) { out.push({ t: 'keep', node: keep[Number(el.dataset.keep)].cloneNode(true) }); return; }
      if (el.tagName === 'BR') { out.push({ t: 'br', rPr: buildRPr(chain) }); return; }
      if (el.tagName === 'IMG') return; // image sans origine (collée) : ignorée
      if (el.tagName === 'A' && el.dataset.link != null) {
        const sub = [];
        for (const c of el.childNodes) walk(c, [...chain, el], sub);
        out.push({ t: 'link', shell: keep[Number(el.dataset.link)], items: sub });
        return;
      }
      for (const c of el.childNodes) walk(c, [...chain, el], out);
    };
    for (const c of p.childNodes) walk(c, [p], items);
    // un paragraphe vide garde seulement son <br> de remplissage : rien à écrire
    if (items.length === 1 && items[0].t === 'br') return [];
    return emitRuns(items);
  }
  function emitRuns(items) {
    const out = [];
    let run = null, key = null;
    const flush = () => { if (run) out.push(run); run = null; key = null; };
    const ser = new XMLSerializer();
    for (const it of items) {
      if (it.t === 'keep') { flush(); out.push(it.node); continue; }
      if (it.t === 'link') { flush(); const l = it.shell.cloneNode(false); for (const c of emitRuns(it.items)) l.append(c); out.push(l); continue; }
      const k = it.rPr ? ser.serializeToString(it.rPr) : '';
      if (!run || k !== key) { flush(); run = wEl('r'); if (it.rPr) run.append(it.rPr.cloneNode(true)); key = k; }
      if (it.t === 'br') { run.append(wEl('br')); continue; }
      it.text.split('\t').forEach((part, i) => {
        if (i) run.append(wEl('tab'));
        if (!part) return;
        const t = wEl('t'); t.setAttributeNS(XML_NS, 'xml:space', 'preserve'); t.textContent = part; run.append(t);
      });
    }
    flush();
    return out;
  }

  const fldBalance = (node) => { let b = 0; for (const f of deep(node, 'fldChar')) { const t = wAttr(f, 'fldCharType'); if (t === 'begin') b++; else if (t === 'end') b--; } return b; };
  function paraXml(el, { stripSect = false } = {}) {
    const src = el.dataset.p != null ? keep[Number(el.dataset.p)] : null;
    const o = orig.get(el);
    const same = o && src && sigOf(el) === o.sig && (el.dataset.style || '') === o.style && el.dataset.numId === o.numId && el.dataset.ilvl === o.ilvl && (el.style.textAlign || '') === o.align && el.dataset.indLeft === o.indLeft;
    if (same && !(stripSect && deep(kid(src, 'pPr'), 'sectPr').length)) return src.cloneNode(true);
    const p = wEl('p');
    if (src) for (const a of src.attributes) if (!/paraId|textId/.test(a.localName)) p.setAttributeNode(a.cloneNode());
    const pPr = kid(src, 'pPr')?.cloneNode(true) || wEl('pPr');
    if (stripSect) kid(pPr, 'sectPr')?.remove();
    const style = el.dataset.style || '';
    if (style) setOrdered(pPr, wEl('pStyle', { val: style }), PPR_ORDER); else kid(pPr, 'pStyle')?.remove();
    if (el.dataset.numId === '') {
      const styleHasNum = !!styles.para.get(style || styles.defaultPara)?.para.num;
      if (styleHasNum) { const np = wEl('numPr'); np.append(wEl('ilvl', { val: 0 }), wEl('numId', { val: 0 })); setOrdered(pPr, np, PPR_ORDER); } else kid(pPr, 'numPr')?.remove();
    } else if (el.dataset.numId) {
      const np = wEl('numPr'); np.append(wEl('ilvl', { val: el.dataset.ilvl || 0 }), wEl('numId', { val: el.dataset.numId })); setOrdered(pPr, np, PPR_ORDER);
      if (!o?.numId) kid(pPr, 'ind')?.remove(); // le retrait vient de la liste
    }
    const al = el.style.textAlign || '';
    if (!o || al !== o.align) {
      if (al) setOrdered(pPr, wEl('jc', { val: { justify: 'both', left: 'left', start: 'left', center: 'center', right: 'right', end: 'right' }[al] || 'left' }), PPR_ORDER);
      else kid(pPr, 'jc')?.remove();
    }
    if (el.dataset.indLeft != null && (!o || el.dataset.indLeft !== o.indLeft)) {
      const ind = kid(pPr, 'ind') || wEl('ind');
      ind.removeAttributeNS(W, 'start'); ind.setAttributeNS(W, 'w:left', el.dataset.indLeft);
      setOrdered(pPr, ind, PPR_ORDER);
    }
    if (pPr.children.length) p.append(pPr);
    const content = inlineXml(el);
    // champs (sommaire, numéros de page…) abîmés par une suppression : on garde seulement le texte
    if (src && fldBalance(src) === 0 && content.some((n) => fldBalance(n) !== 0 || deep(n, 'fldChar').length) && content.reduce((b, n) => b + fldBalance(n), 0) !== 0) {
      for (const n of content) for (const f of [...deep(n, 'fldChar'), ...deep(n, 'instrText')]) f.parentNode?.localName === 'r' && f.parentNode.remove();
    }
    for (const n of content) p.append(n);
    return p;
  }

  function cellXml(td, tcSrc, width) {
    const tc = wEl('tc');
    const tcPr = tcSrc ? kid(tcSrc, 'tcPr')?.cloneNode(true) : null;
    if (td.dataset.fresh) kid(tcPr, 'vMerge')?.remove();
    const pr = tcPr || wEl('tcPr');
    if (width != null) { const w = kid(pr, 'tcW') || wEl('tcW'); w.setAttributeNS(W, 'w:w', String(width)); w.setAttributeNS(W, 'w:type', 'dxa'); if (!kid(pr, 'tcW')) pr.prepend(w); }
    if (pr.children.length) tc.append(pr);
    let any = false;
    for (const c of blocksXml(td)) { tc.append(c); any = true; }
    if (!any || tc.lastElementChild?.localName !== 'p') tc.append(wEl('p'));
    return tc;
  }
  function tableXml(table) {
    const src = table.dataset.t != null ? keep[Number(table.dataset.t)] : null;
    const rows = [...table.querySelectorAll(':scope > tbody > tr')];
    const cols = Math.max(1, ...rows.map((tr) => [...tr.children].reduce((n, td) => n + (td.colSpan || 1), 0)));
    const tbl = wEl('tbl');
    if (src) for (const a of src.attributes) tbl.setAttributeNode(a.cloneNode());
    let tblPr = src ? kid(src, 'tblPr')?.cloneNode(true) : null;
    if (!tblPr) {
      tblPr = wEl('tblPr');
      if (styles.table.has('TableGrid')) tblPr.append(wEl('tblStyle', { val: 'TableGrid' }));
      else { const b = wEl('tblBorders'); for (const s of ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']) b.append(wEl(s, { val: 'single', sz: 4, space: 0, color: 'auto' })); tblPr.append(b); }
      tblPr.append(wEl('tblW', { w: 0, type: 'auto' }), wEl('tblLook', { val: '04A0', firstRow: 1, lastRow: 0, firstColumn: 1, lastColumn: 0, noHBand: 0, noVBand: 1 }));
    }
    tbl.append(tblPr);
    const srcGrid = src ? kid(src, 'tblGrid') : null;
    const content = Math.round((page.w - page.left - page.right) * 15);
    let widths = null;
    if (srcGrid && kids(srcGrid, 'gridCol').length === cols && table.dataset.cols !== 'changed') tbl.append(srcGrid.cloneNode(true));
    else {
      const old = srcGrid ? kids(srcGrid, 'gridCol').map((g) => Number(wAttr(g, 'w')) || 0) : [];
      const total = old.reduce((a, b) => a + b, 0) || content;
      widths = Array.from({ length: cols }, () => Math.floor(total / cols));
      const g = wEl('tblGrid'); for (const w of widths) g.append(wEl('gridCol', { w })); tbl.append(g);
    }
    for (const tr of rows) {
      const trSrc = tr.dataset.tr ? keep[Number(tr.dataset.tr)] : null;
      const row = wEl('tr');
      if (trSrc) for (const a of trSrc.attributes) if (!/paraId|textId/.test(a.localName)) row.setAttributeNode(a.cloneNode());
      for (const c of kids(trSrc)) if (c.localName === 'tblPrEx' || c.localName === 'trPr') row.append(c.cloneNode(true));
      let col = 0;
      for (const td of tr.children) {
        const tcSrc = td.dataset.tc ? keep[Number(td.dataset.tc)] : null;
        const span = td.colSpan || 1;
        const w = widths ? widths.slice(col, col + span).reduce((a, b) => a + b, 0) : null;
        const tc = cellXml(td, tcSrc, w);
        if (!tcSrc && span > 1) { const pr = kid(tc, 'tcPr') || wEl('tcPr'); setOrdered(pr, wEl('gridSpan', { val: span }), ['cnfStyle', 'tcW', 'gridSpan', 'hMerge', 'vMerge']); if (!kid(tc, 'tcPr')) tc.prepend(pr); }
        row.append(tc);
        col += span;
      }
      tbl.append(row);
    }
    return tbl;
  }
  function blocksXml(container) {
    const out = [];
    const nodes = [...container.childNodes];
    // repère le dernier paragraphe de chaque origine (une coupure de section ne doit pas être doublée)
    const lastOf = new Map();
    for (const n of nodes) if (n.nodeType === 1 && n.dataset?.p != null) lastOf.set(n.dataset.p, n);
    let loose = null; // texte tapé hors paragraphe
    const flushLoose = () => { if (loose) { out.push(paraXml(loose)); loose = null; } };
    for (const n of nodes) {
      if (n.nodeType === 3) { if (n.data.trim()) { loose ||= h('p', { class: 'dx-p' }); loose.append(n.cloneNode()); } continue; }
      if (n.nodeType !== 1) continue;
      const el = n;
      if (el.classList.contains('dx-tbl-wrap')) { flushLoose(); const t = el.querySelector(':scope > table'); if (t) out.push(tableXml(t)); continue; }
      if (el.tagName === 'TABLE') { flushLoose(); out.push(tableXml(el)); continue; }
      if (el.dataset.keep != null && !el.classList.contains('dx-p')) {
        flushLoose();
        const k = keep[Number(el.dataset.keep)];
        if (['p', 'tbl', 'sdt', 'altChunk', 'customXml', 'bookmarkStart', 'bookmarkEnd'].includes(k.localName)) out.push(k.cloneNode(true));
        continue;
      }
      if (el.classList.contains('dx-p') && el.classList.contains('dx-lock') && el.dataset.keep != null) { flushLoose(); out.push(keep[Number(el.dataset.keep)].cloneNode(true)); continue; }
      if (el.tagName === 'P' || el.tagName === 'DIV' || /^H[1-6]$/.test(el.tagName) || el.tagName === 'LI') {
        flushLoose();
        if (!el.classList.contains('dx-p')) {
          // bloc créé par le navigateur (rare) : paragraphe simple
          const p = h('p', { class: 'dx-p' }); p.append(...[...el.childNodes].map((c) => c.cloneNode(true)));
          if (el.querySelector('.dx-p, table')) { out.push(...blocksXml(el)); continue; }
          out.push(paraXml(p)); continue;
        }
        out.push(paraXml(el, { stripSect: el.dataset.p != null && lastOf.get(el.dataset.p) !== el }));
        continue;
      }
      loose ||= h('p', { class: 'dx-p' }); loose.append(el.cloneNode(true));
    }
    flushLoose();
    return out;
  }

  // marques orphelines (signets, commentaires) après suppression : retirées
  function tidy(root) {
    for (const [start, end] of [['bookmarkStart', 'bookmarkEnd'], ['commentRangeStart', 'commentRangeEnd']]) {
      const s = new Set(deep(root, start).map((e) => wAttr(e, 'id'))), e = new Set(deep(root, end).map((x) => wAttr(x, 'id')));
      for (const x of deep(root, start)) if (!e.has(wAttr(x, 'id'))) x.remove();
      for (const x of deep(root, end)) if (!s.has(wAttr(x, 'id'))) x.remove();
    }
  }

  function buildDocx() {
    const blocks = blocksXml(body);
    if (!blocks.some((b) => b.localName === 'p' || b.localName === 'tbl' || b.localName === 'sdt')) blocks.push(wEl('p'));
    if (blocks.at(-1).localName === 'tbl') blocks.push(wEl('p')); // Word veut un paragraphe après un tableau final
    const sect = finalSect ? finalSect.cloneNode(true) : null;
    bodyXml.replaceChildren(...blocks, ...(sect ? [sect] : []));
    tidy(bodyXml);
    const ser = new XMLSerializer();
    const out = { ...zip };
    out[mainPart] = strToU8(XML_HEAD + ser.serializeToString(doc.documentElement));
    if (numberingDirty && numbering.doc) out[numberingPart] = strToU8(XML_HEAD + ser.serializeToString(numbering.doc.documentElement));
    if (relsDirty) out[relsPathOf(mainPart)] = strToU8(XML_HEAD + ser.serializeToString(relsDoc.documentElement));
    if (typesDirty) out['[Content_Types].xml'] = strToU8(XML_HEAD + ser.serializeToString(typesDoc.documentElement));
    return zipSync(out, { level: 6 });
  }

  // ---------- enregistrement ----------
  let dirty = false, saving = false;
  const save = async () => {
    if (!dirty || saving) return;
    saving = true;
    dirty = false;
    setState?.(T('Enregistrement…'), 'saving');
    try {
      const bytes = buildDocx();
      await files.upload(path, new Blob([bytes], { type: DOCX_TYPE }), { overwrite: true });
      setState?.(T('Enregistré'), '');
    } catch (e) {
      dirty = true;
      setState?.(T('Non enregistré'), 'err');
      toast(T(e.message || 'Erreur'), { err: true, ms: 5000 });
    } finally { saving = false; }
    if (dirty) schedule();
  };
  const schedule = debounce(() => save(), 1500);
  function changed() { if (!editing) return; dirty = true; setState?.(T('Modifié'), 'dirty'); schedule(); }
  async function flush() { schedule.cancel(); if (dirty) await save(); }
  const saver = { get dirty() { return dirty; }, set dirty(v) { dirty = v; }, save: () => { schedule.cancel(); return save(); }, flush, schedule };

  setEditing(false);
  return {
    saver,
    toolbar: [],
    async refresh() { /* un .docx changé ailleurs se relit à la prochaine ouverture */ },
    async destroy() {
      await flush().catch(() => {});
      ro.disconnect();
      document.removeEventListener('selectionchange', onSel);
      for (const u of blobUrls.values()) if (u) URL.revokeObjectURL(u);
    },
    build: buildDocx,
    size,
  };
}

function failed(mount, path, msg) {
  mount.replaceChildren(h('div', { class: 'doc' }, h('h1', { text: path.split('/').pop() }), h('p', { text: msg }),
    h('a', { class: 'btn', href: `/files/${enc(path)}`, download: path.split('/').pop() }, ico('download', 'ic-s'), T('Télécharger'))));
  return { saver: null, destroy() {}, refresh() {} };
}
