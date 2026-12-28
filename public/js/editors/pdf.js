// Lecteur et éditeur de PDF.
// Lecture : pdf.js (Mozilla) dessine les pages, on peut zoomer, chercher et sélectionner le texte.
// Modification : formes (rectangle, rond, flèche), dessin libre, surligneur, zones de texte,
// et pages (tourner, déplacer, supprimer, ajouter une page blanche, ajouter un autre PDF).
// À l'enregistrement, pdf-lib écrit un vrai PDF : les ajouts font partie des pages.
import { T } from '../i18n.js';
import { h, ico, glyph, iconBtn, isMobile, LS, toast, debounce, downloadBlob } from '../ui.js';
import { files, enc } from '../api.js';
import { popover } from './common.js';

const PX = 96 / 72; // 1 point PDF = 1,333 px CSS à 100 %
const COLORS = ['#e5484d', '#f76b15', '#ffc53d', '#30a46c', '#0090ff', '#8e4ec6', '#111111', '#ffffff'];
const TOOLS = [
  ['select', T('Sélection : choisir, déplacer, modifier'), '⌖'],
  ['pen', T('Dessin libre'), '✎'],
  ['hl', T('Surligner'), '▮'],
  ['rect', T('Rectangle'), '▭'],
  ['ellipse', T('Rond'), '◯'],
  ['arrow', T('Flèche'), '➜'],
  ['text', T('Zone de texte'), 'T'],
];
const SVGNS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}) => { const e = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v); return e; };

let pdfjsP = null;
async function loadPdfjs() {
  pdfjsP ||= import('/vendor/pdfjs/pdf.min.js').then((m) => { m.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.js'; return m; });
  return pdfjsP;
}
const openPdf = async (bytes) => {
  const pdfjs = await loadPdfjs();
  return pdfjs.getDocument({
    data: bytes.slice(), // pdf.js garde sa copie
    cMapUrl: '/vendor/pdfjs/cmaps/', cMapPacked: true,
    standardFontDataUrl: '/vendor/pdfjs/standard_fonts/',
    wasmUrl: '/vendor/pdfjs/wasm/',
    isEvalSupported: false, enableXfa: false,
  }).promise;
};

// Même calcul que pdf.js : points de la page (repère PDF, y vers le haut) ↔ pixels à l'écran.
export function viewport(view, rotation, scale) {
  const [x0, y0, x1, y1] = view;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const r = ((rotation % 360) + 360) % 360;
  const [A, B, C, D] = r === 90 ? [0, 1, 1, 0] : r === 180 ? [-1, 0, 0, 1] : r === 270 ? [0, -1, -1, 0] : [1, 0, 0, -1];
  let ox, oy, width, height;
  if (A === 0) { ox = Math.abs(cy - y0) * scale; oy = Math.abs(cx - x0) * scale; width = Math.abs(y1 - y0) * scale; height = Math.abs(x1 - x0) * scale; }
  else { ox = Math.abs(cx - x0) * scale; oy = Math.abs(cy - y0) * scale; width = Math.abs(x1 - x0) * scale; height = Math.abs(y1 - y0) * scale; }
  const t = [A * scale, B * scale, C * scale, D * scale, ox - A * scale * cx - C * scale * cy, oy - B * scale * cx - D * scale * cy];
  const det = t[0] * t[3] - t[1] * t[2];
  return {
    width, height, scale, rotation: r,
    toView: ([x, y]) => [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]],
    toPdf: ([vx, vy]) => [(t[3] * (vx - t[4]) - t[2] * (vy - t[5])) / det, (-t[1] * (vx - t[4]) + t[0] * (vy - t[5])) / det],
  };
}

// Découpe le texte en lignes qui tiennent dans la largeur (mêmes mesures à l'écran et dans le PDF).
let measureCtx = null;
export function wrapLines(text, width, size) {
  measureCtx ||= document.createElement('canvas').getContext('2d');
  measureCtx.font = `${size}px Helvetica, Arial, sans-serif`;
  const fits = (s) => measureCtx.measureText(s).width <= width;
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const word of para.split(/(\s+)/)) {
      if (!word) continue;
      const next = line + word;
      if (!line || fits(next)) { line = next; continue; }
      out.push(line.trimEnd());
      line = word.trimStart();
      // un mot plus long que la zone : on le coupe
      while (line && !fits(line)) {
        let n = line.length - 1;
        while (n > 1 && !fits(line.slice(0, n))) n--;
        out.push(line.slice(0, n)); line = line.slice(n);
      }
    }
    out.push(line);
  }
  return out;
}

const hexRgb = (hex) => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
const norm = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])];
const arrowHead = (a, b, w) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
  const ux = dx / L, uy = dy / L, len = Math.max(9, w * 4), ang = 0.5;
  const rot = (s) => [b[0] - len * (ux * Math.cos(s * ang) - uy * Math.sin(s * ang)), b[1] - len * (uy * Math.cos(s * ang) + ux * Math.sin(s * ang))];
  return [rot(1), rot(-1)];
};

// --- écriture du PDF (pdf-lib) ---
export async function buildPdf(docs, pages, { title } = {}) {
  const L = await import('/vendor/pdflib.js');
  const out = await L.PDFDocument.create();
  const loaded = [];
  for (const d of docs) {
    try { loaded.push(d ? await L.PDFDocument.load(d.bytes, { updateMetadata: false }) : null); } catch (e) {
      if (/encrypt/i.test(e.message)) throw new Error(T('Ce PDF est protégé : il ne peut pas être modifié ici.'));
      throw e;
    }
  }
  if (loaded[0]) {
    const src = loaded[0];
    try { const t = src.getTitle(); if (t) out.setTitle(t); const a = src.getAuthor(); if (a) out.setAuthor(a); } catch { /* sans titre */ }
  }
  if (title && !out.getTitle()) out.setTitle(title);
  out.setProducer('Agent Base Memory');
  // chaque page n'est copiée qu'une fois, en un seul passage par document (ressources partagées)
  const copies = new Map();
  for (let di = 0; di < docs.length; di++) {
    const idx = [...new Set(pages.filter((p) => !p.blank && p.doc === di).map((p) => p.index))];
    if (!idx.length) continue;
    const got = await out.copyPages(loaded[di], idx);
    idx.forEach((i, k) => copies.set(`${di}:${i}`, got[k]));
  }
  const font = await out.embedFont(L.StandardFonts.Helvetica);
  const charset = new Set(font.getCharacterSet());
  const clean = (s) => [...s].map((ch) => (charset.has(ch.codePointAt(0)) ? ch : '?')).join('');
  for (const pg of pages) {
    const p = pg.blank ? out.addPage([pg.view[2] - pg.view[0], pg.view[3] - pg.view[1]]) : out.addPage(copies.get(`${pg.doc}:${pg.index}`));
    p.setRotation(L.degrees((pg.rot0 + pg.rot) % 360));
    if (!pg.annots.length) continue;
    p.translateContent(0, 0); // isole le contenu d'origine (q … Q) avant d'ajouter nos dessins
    for (const a of pg.annots) {
      const col = L.rgb(...hexRgb(a.c || '#e5484d'));
      const stroke = { borderColor: col, borderWidth: a.w || 2, borderLineCap: L.LineCapStyle.Round };
      const path = (pts) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${(-y).toFixed(2)}`).join(' ');
      if (a.t === 'rect') { const [x, y, w, hh] = norm(a.a, a.b); p.drawRectangle({ x, y, width: w, height: hh, ...stroke }); }
      else if (a.t === 'hl') { const [x, y, w, hh] = norm(a.a, a.b); p.drawRectangle({ x, y, width: w, height: hh, color: col, opacity: 0.38, blendMode: L.BlendMode.Multiply }); }
      else if (a.t === 'ellipse') { const [x, y, w, hh] = norm(a.a, a.b); p.drawEllipse({ x: x + w / 2, y: y + hh / 2, xScale: w / 2, yScale: hh / 2, ...stroke }); }
      else if (a.t === 'arrow') { const [l, r] = arrowHead(a.a, a.b, a.w || 2); p.drawSvgPath(`${path([a.a, a.b])} ${path([l, a.b, r])}`, { x: 0, y: 0, ...stroke }); }
      else if (a.t === 'ink' && a.pts.length > 1) p.drawSvgPath(path(a.pts), { x: 0, y: 0, ...stroke });
      else if (a.t === 'text' && a.text.trim()) {
        const rad = (a.ang * Math.PI) / 180, dir = [Math.cos(rad), Math.sin(rad)], down = [dir[1], -dir[0]];
        wrapLines(a.text, a.bw, a.s).forEach((line, i) => {
          if (!line) return;
          const d = a.s * (0.97 + i * 1.25);
          p.drawText(clean(line), { x: a.at[0] + down[0] * d, y: a.at[1] + down[1] * d, size: a.s, font, color: col, rotate: L.degrees(a.ang) });
        });
      }
    }
  }
  return out.save();
}

export async function pdfView(mount, { path, size, setState }) {
  const bytes = new Uint8Array(await files.raw(path));
  let pdf;
  try { pdf = await openPdf(bytes); } catch (e) {
    const msg = e?.name === 'PasswordException' ? T('Ce PDF est protégé par un mot de passe : il ne peut pas être lu ici.') : T('Ce PDF est illisible ou abîmé.');
    mount.replaceChildren(h('div', { class: 'doc' }, h('h1', { text: path.split('/').pop() }), h('p', { text: msg }),
      h('a', { class: 'btn', href: `/files/${enc(path)}`, download: path.split('/').pop() }, ico('download', 'ic-s'), T('Télécharger'))));
    return { saver: null, destroy() {}, refresh() {} };
  }
  const docs = [{ bytes, pdf }];
  let pages = [];
  for (let i = 0; i < pdf.numPages; i++) {
    const pg = await pdf.getPage(i + 1);
    pages.push({ doc: 0, index: i, rot0: pg.rotate, rot: 0, view: pg.view, annots: [] });
  }
  const proxies = new Map(); // `${doc}:${index}` → page pdf.js
  const getProxy = async (pg) => {
    const k = `${pg.doc}:${pg.index}`;
    if (!proxies.has(k)) proxies.set(k, docs[pg.doc].pdf.getPage(pg.index + 1));
    return proxies.get(k);
  };

  // --- état de l'éditeur ---
  let editing = false;
  let tool = LS.get('abm-pdf-tool', 'pen');
  let color = LS.get('abm-pdf-color', COLORS[0]);
  let width = LS.get('abm-pdf-width', 2);
  let zoom = LS.get('abm-pdf-zoom', 'fit');
  let sel = null; // { pg, k }
  let dirty = false, saving = false;
  const undo = [];
  const snap = () => JSON.stringify(pages.map((p) => ({ ...p, view: [...p.view] })));
  const remember = () => { undo.push(snap()); if (undo.length > 60) undo.shift(); syncUndo(); };

  // --- interface ---
  const scroller = h('div', { class: 'pdf-pages', tabindex: '-1' });
  const pageNum = h('input', { class: 'input pdf-num', type: 'text', inputmode: 'numeric', 'aria-label': T('Page'), value: '1' });
  const pageTotal = h('span', { class: 'pdf-total' });
  const zoomLbl = h('button', { class: 'btn ghost small pdf-zoom', type: 'button', title: T('Ajuster à la largeur'), onclick: () => setZoom('fit') });
  const search = h('input', { class: 'input pdf-search', type: 'search', placeholder: T('Chercher dans le PDF…'), 'aria-label': T('Chercher dans le PDF') });
  const hits = h('span', { class: 'pdf-hits', 'aria-live': 'polite' });
  const editBtn = h('button', { class: 'btn primary small pdf-edit', type: 'button', onclick: () => setEditing(!editing) });
  const undoBtn = iconBtn('arrow-left', T('Annuler (Ctrl+Z)'), () => doUndo(), { class: 'icon-btn pdf-undo' });
  const delBtn = iconBtn('trash', T('Supprimer l’élément choisi (Suppr)'), () => deleteSel(), { class: 'icon-btn pdf-del' });
  const toolBtns = TOOLS.map(([id, label, sign]) => h('button', { class: 'icon-btn pdf-tool', type: 'button', title: label, 'aria-label': label, 'data-tool': id, 'aria-pressed': 'false', onclick: () => setTool(id) }, glyph(h('span', { class: 'glyph', text: sign }))));
  const swatch = h('button', { class: 'icon-btn pdf-color', type: 'button', title: T('Couleur'), 'aria-label': T('Couleur'), onclick: (e) => colorMenu(e.currentTarget) }, h('span', { class: 'dot' }));
  const widthBtn = h('button', { class: 'btn ghost small pdf-width', type: 'button', title: T('Épaisseur ou taille du texte'), onclick: (e) => widthMenu(e.currentTarget) });
  const readTools = h('div', { class: 'pdf-group' },
    iconBtn('arrow-up', T('Page précédente'), () => goPage(curPage() - 1), { class: 'icon-btn' }),
    h('label', { class: 'pdf-pager' }, pageNum, pageTotal),
    iconBtn('arrow-up', T('Page suivante'), () => goPage(curPage() + 1), { class: 'icon-btn flip' }),
    h('span', { class: 'sep' }),
    h('button', { class: 'icon-btn', type: 'button', title: T('Dézoomer'), 'aria-label': T('Dézoomer'), onclick: () => setZoom(curScale() / PX / 1.2) }, h('span', { class: 'glyph', text: '−' })),
    zoomLbl,
    h('button', { class: 'icon-btn', type: 'button', title: T('Zoomer'), 'aria-label': T('Zoomer'), onclick: () => setZoom(curScale() / PX * 1.2) }, h('span', { class: 'glyph', text: '+' })),
    h('span', { class: 'sep' }),
    h('span', { class: 'pdf-find' }, search, hits));
  const editTools = h('div', { class: 'pdf-group pdf-edit-tools' }, ...toolBtns, h('span', { class: 'sep' }), swatch, widthBtn, h('span', { class: 'sep' }), undoBtn, delBtn,
    h('button', { class: 'btn ghost small', type: 'button', onclick: (e) => addMenu(e.currentTarget) }, ico('plus', 'ic-s'), h('span', { text: T('Pages') })));
  const bar = h('div', { class: 'pdf-bar toolbar', role: 'toolbar', 'aria-label': T('Lecteur PDF') }, editBtn, h('span', { class: 'sep' }), readTools, editTools, h('span', { class: 'grow' }),
    h('a', { class: 'icon-btn pdf-dl', href: `/files/${enc(path)}`, download: path.split('/').pop(), title: T('Télécharger'), 'aria-label': T('Télécharger') }, ico('download')));
  const root = h('div', { class: 'pdf-app' }, bar, scroller);
  mount.replaceChildren(root);

  // --- pages ---
  const els = []; // un élément par page affichée
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) { const el = en.target; el._visible = en.isIntersecting; if (en.isIntersecting) drawPage(el); }
  }, { root: null, rootMargin: '800px 0px' });
  const fitWidth = () => Math.max(200, (scroller.clientWidth || mount.clientWidth || 800) - (isMobile() ? 16 : 48));
  const scaleOf = (pg) => {
    if (zoom !== 'fit') return zoom * PX;
    const vp = viewport(pg.view, pg.rot0 + pg.rot, 1);
    return Math.min(fitWidth() / vp.width, 2.5 * PX);
  };
  const curScale = () => (pages[0] ? scaleOf(pages[0]) : PX);
  function layout() {
    io.disconnect();
    const keep = scroller.scrollTop / Math.max(1, scroller.scrollHeight);
    els.length = 0;
    scroller.replaceChildren(...pages.map((pg, i) => {
      const vp = viewport(pg.view, pg.rot0 + pg.rot, scaleOf(pg));
      const el = h('div', { class: 'pdf-page', 'data-page': String(i + 1), style: { width: `${vp.width}px`, height: `${vp.height}px` } });
      el._pg = pg; el._vp = vp; el._drawn = null;
      el.append(h('div', { class: 'pdf-num-badge', text: `${i + 1}` }));
      const ink = svg('svg', { class: 'pdf-ink', width: vp.width, height: vp.height, viewBox: `0 0 ${vp.width} ${vp.height}` });
      const texts = h('div', { class: 'pdf-texts' });
      el.append(ink, texts);
      el._ink = ink; el._texts = texts;
      if (editing) el.append(pageTools(i));
      drawAnnots(el);
      els.push(el);
      io.observe(el);
      return el;
    }));
    pageTotal.textContent = `/ ${pages.length}`;
    zoomLbl.textContent = `${Math.round(curScale() / PX * 100)} %`;
    zoomLbl.classList.toggle('on', zoom === 'fit');
    if (keep) scroller.scrollTop = keep * scroller.scrollHeight;
  }
  async function drawPage(el) {
    const pg = el._pg, vp = el._vp;
    const key = `${vp.width}x${vp.height}:${vp.rotation}`;
    if (el._drawn === key || pg.blank) return;
    el._drawn = key;
    const page = await getProxy(pg);
    const pv = page.getViewport({ scale: vp.scale, rotation: vp.rotation });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const k = Math.min(dpr, Math.sqrt(16e6 / (pv.width * pv.height)));
    const canvas = h('canvas', { class: 'pdf-canvas', width: Math.floor(pv.width * k), height: Math.floor(pv.height * k), 'aria-label': T('Page {n}', { n: el.dataset.page }), role: 'img' });
    canvas.style.width = `${pv.width}px`; canvas.style.height = `${pv.height}px`;
    try {
      await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport: pv, transform: k !== 1 ? [k, 0, 0, k, 0, 0] : null }).promise;
    } catch (e) { if (e?.name !== 'RenderingCancelledException') console.warn(e); return; }
    if (el._drawn !== key) return;
    el.querySelector('.pdf-canvas')?.remove();
    el.querySelector('.textLayer')?.remove();
    el.prepend(canvas);
    // texte invisible par-dessus : sélection, copier-coller et recherche
    const { TextLayer } = await loadPdfjs();
    const tl = h('div', { class: 'textLayer' });
    tl.style.setProperty('--total-scale-factor', String(vp.scale));
    tl.style.setProperty('--scale-factor', String(vp.scale));
    canvas.after(tl);
    try { await new TextLayer({ textContentSource: page.streamTextContent(), container: tl, viewport: pv }).render(); } catch { /* pas de texte */ }
    markHits(el);
    el.dataset.ready = '1';
  }

  // --- dessins posés sur la page ---
  function drawAnnots(el) {
    const pg = el._pg, vp = el._vp, ink = el._ink, texts = el._texts;
    ink.replaceChildren(); texts.replaceChildren();
    pg.annots.forEach((a, k) => {
      const isSel = sel && sel.pg === pg && sel.k === k;
      if (a.t === 'text') {
        const v0 = vp.toView(a.at);
        const rad = (a.ang * Math.PI) / 180;
        const v1 = vp.toView([a.at[0] + Math.cos(rad), a.at[1] + Math.sin(rad)]);
        const deg = (Math.atan2(v1[1] - v0[1], v1[0] - v0[0]) * 180) / Math.PI;
        const box = h('div', { class: `pdf-text${isSel ? ' sel' : ''}`, 'data-k': String(k), style: { left: `${v0[0]}px`, top: `${v0[1]}px`, width: `${a.bw * vp.scale}px`, fontSize: `${a.s * vp.scale}px`, color: a.c, transform: `rotate(${deg}deg)` } },
          ...wrapLines(a.text || '', a.bw, a.s).map((l) => h('div', { class: 'ln', text: l || ' ' })));
        if (isSel) box.append(h('span', { class: 'pdf-handle', 'data-handle': 'w', title: T('Largeur de la zone') }));
        texts.append(box);
        return;
      }
      const g = svg('g', { 'data-k': String(k), class: isSel ? 'sel' : null });
      const w = Math.max(1, (a.w || 2) * vp.scale);
      const attrs = { stroke: a.c, 'stroke-width': w, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
      let shape = null, hit = null;
      if (a.t === 'rect' || a.t === 'hl' || a.t === 'ellipse') {
        const [x, y, ww, hh] = norm(vp.toView(a.a), vp.toView(a.b));
        if (a.t === 'ellipse') shape = svg('ellipse', { cx: x + ww / 2, cy: y + hh / 2, rx: ww / 2, ry: hh / 2, ...attrs });
        else if (a.t === 'hl') shape = svg('rect', { x, y, width: ww, height: hh, fill: a.c, 'fill-opacity': '0.38', style: 'mix-blend-mode:multiply' });
        else shape = svg('rect', { x, y, width: ww, height: hh, ...attrs });
        hit = shape.cloneNode(); hit.setAttribute('class', 'hit');
      } else {
        const pts = a.t === 'ink' ? a.pts.map((p) => vp.toView(p)) : [vp.toView(a.a), vp.toView(a.b)];
        let d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
        if (a.t === 'arrow') { const [l, r] = arrowHead(pts[0], pts[1], w); d += ` M${l[0]} ${l[1]} L${pts[1][0]} ${pts[1][1]} L${r[0]} ${r[1]}`; }
        shape = svg('path', { d, ...attrs });
        hit = svg('path', { d, class: 'hit' });
      }
      g.append(hit, shape);
      ink.append(g);
    });
  }
  const redrawPage = (pg) => { const el = els.find((x) => x._pg === pg); if (el) drawAnnots(el); };
  const elOf = (pg) => els.find((x) => x._pg === pg);

  // --- dessiner, déplacer ---
  let drag = null;
  const local = (el, e) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  scroller.addEventListener('pointerdown', (e) => {
    if (!editing || e.button > 0) return;
    const el = e.target.closest('.pdf-page'); if (!el) return;
    if (e.target.closest('.pdf-page-tools, .pdf-text-edit')) return;
    const pg = el._pg, vp = el._vp;
    const v = local(el, e);
    if (tool === 'select') {
      const handle = e.target.closest('[data-handle]');
      const hitEl = e.target.closest('[data-k]');
      if (!hitEl) { select(null); return; }
      const k = Number(hitEl.dataset.k);
      const wasSel = sel && sel.pg === pg && sel.k === k;
      select({ pg, k });
      e.preventDefault();
      drag = { mode: handle ? 'width' : 'move', el, pg, k, start: v, before: snap(), moved: false, wasSel, orig: JSON.parse(JSON.stringify(pg.annots[k])) };
      el.setPointerCapture?.(e.pointerId);
      return;
    }
    if (tool === 'text') {
      e.preventDefault();
      // un clic sur une zone de texte existante la modifie
      const hitEl = e.target.closest('.pdf-text[data-k]');
      if (hitEl) { select({ pg, k: Number(hitEl.dataset.k) }); editText(el, Number(hitEl.dataset.k)); return; }
      remember();
      const at = vp.toPdf(v);
      const p1 = vp.toPdf([v[0] + 1, v[1]]);
      const ang = (Math.atan2(p1[1] - at[1], p1[0] - at[0]) * 180) / Math.PI;
      const s = Math.round(LS.get('abm-pdf-textsize', 14));
      const bw = Math.min(260, vp.width - v[0] - 8) / vp.scale;
      pg.annots.push({ t: 'text', at, ang, bw: Math.max(60, bw), s, c: color, text: '' });
      const k = pg.annots.length - 1;
      sel = { pg, k };
      drawAnnots(el);
      editText(el, k, { fresh: true });
      return;
    }
    e.preventDefault();
    el.setPointerCapture?.(e.pointerId);
    const temp = svg(tool === 'ellipse' ? 'ellipse' : tool === 'pen' || tool === 'arrow' ? 'path' : 'rect', {
      class: 'temp', stroke: color, 'stroke-width': Math.max(1, width * vp.scale), fill: tool === 'hl' ? color : 'none', 'fill-opacity': tool === 'hl' ? '0.38' : null, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    });
    if (tool === 'hl') temp.setAttribute('stroke', 'none');
    el._ink.append(temp);
    drag = { mode: 'draw', el, pg, start: v, pts: [v], temp };
  });
  scroller.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const v = local(drag.el, e);
    const vp = drag.el._vp;
    if (drag.mode === 'draw') {
      const [a, b] = [drag.start, v];
      if (tool === 'pen') {
        const last = drag.pts[drag.pts.length - 1];
        if (Math.hypot(v[0] - last[0], v[1] - last[1]) < 1.5) return;
        drag.pts.push(v);
        drag.temp.setAttribute('d', drag.pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' '));
      } else if (tool === 'arrow') {
        const [l, r] = arrowHead(a, b, width * vp.scale);
        drag.temp.setAttribute('d', `M${a[0]} ${a[1]} L${b[0]} ${b[1]} M${l[0]} ${l[1]} L${b[0]} ${b[1]} L${r[0]} ${r[1]}`);
      } else {
        const [x, y, w, hh] = norm(a, b);
        if (tool === 'ellipse') { drag.temp.setAttribute('cx', x + w / 2); drag.temp.setAttribute('cy', y + hh / 2); drag.temp.setAttribute('rx', w / 2); drag.temp.setAttribute('ry', hh / 2); }
        else { drag.temp.setAttribute('x', x); drag.temp.setAttribute('y', y); drag.temp.setAttribute('width', w); drag.temp.setAttribute('height', hh); }
      }
      return;
    }
    const a = drag.pg.annots[drag.k];
    if (!a) return;
    if (Math.hypot(v[0] - drag.start[0], v[1] - drag.start[1]) > 3) drag.moved = true;
    if (!drag.moved) return;
    if (drag.mode === 'width') {
      const o = drag.orig;
      a.bw = Math.max(40 / vp.scale, o.bw + (v[0] - drag.start[0]) / vp.scale);
    } else {
      const p0 = vp.toPdf(drag.start), p1 = vp.toPdf(v);
      const dx = p1[0] - p0[0], dy = p1[1] - p0[1];
      const mv = (p) => [p[0] + dx, p[1] + dy];
      const o = drag.orig;
      if (o.pts) a.pts = o.pts.map(mv);
      if (o.a) { a.a = mv(o.a); a.b = mv(o.b); }
      if (o.at) a.at = mv(o.at);
    }
    drawAnnots(drag.el);
  });
  const endDrag = (e) => {
    if (!drag) return;
    const d = drag; drag = null;
    if (d.mode !== 'draw') {
      if (d.moved) { undo.push(d.before); syncUndo(); changed(); }
      else if (e?.type === 'pointerup' && d.mode === 'move' && d.wasSel && d.pg.annots[d.k]?.t === 'text') editText(d.el, d.k); // 2e toucher : on écrit
      return;
    }
    d.temp.remove();
    if (e?.type === 'pointercancel') return;
    const vp = d.el._vp;
    const end = e ? local(d.el, e) : d.start;
    const small = Math.hypot(end[0] - d.start[0], end[1] - d.start[1]) < 4;
    let a = null;
    if (tool === 'pen') { if (d.pts.length > 1) a = { t: 'ink', pts: d.pts.map((p) => vp.toPdf(p)), c: color, w: width }; }
    else if (!small) a = { t: tool, a: vp.toPdf(d.start), b: vp.toPdf(end), c: tool === 'hl' && color === COLORS[0] ? '#ffc53d' : color, w: width };
    if (!a) return;
    remember();
    d.pg.annots.push(a);
    drawAnnots(d.el);
    changed();
  };
  scroller.addEventListener('pointerup', endDrag);
  scroller.addEventListener('pointercancel', endDrag);
  // double-clic (ou double toucher) sur une zone de texte : on la modifie
  scroller.addEventListener('dblclick', (e) => {
    if (!editing) return;
    const t = e.target.closest('.pdf-text[data-k]'); const el = e.target.closest('.pdf-page');
    if (t && el) editText(el, Number(t.dataset.k));
  });

  function editText(el, k, { fresh = false } = {}) {
    const pg = el._pg, a = pg.annots[k];
    if (!a || a.t !== 'text') return;
    el.querySelector('.pdf-text-edit')?.remove();
    const before = fresh ? null : snap();
    const box = el._texts.querySelector(`.pdf-text[data-k="${k}"]`);
    const ta = h('textarea', { class: 'pdf-text-edit', 'aria-label': T('Texte de la zone'), rows: '1', spellcheck: 'true', placeholder: T('Écris ici…') });
    ta.value = a.text;
    Object.assign(ta.style, { left: box.style.left, top: box.style.top, width: box.style.width, fontSize: box.style.fontSize, color: a.c, transform: box.style.transform });
    box.style.visibility = 'hidden';
    el.append(ta);
    const grow = () => { ta.style.height = 'auto'; ta.style.height = `${ta.scrollHeight}px`; };
    ta.addEventListener('input', grow);
    ta.addEventListener('keydown', (e) => { if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); ta.blur(); } e.stopPropagation(); });
    ta.addEventListener('blur', () => {
      const text = ta.value.replace(/\s+$/, '');
      ta.remove();
      if (!text.trim()) {
        // zone vide : on l'enlève (une nouvelle zone vide ne compte pas comme une modification)
        pg.annots.splice(k, 1); sel = null;
        if (fresh) { undo.pop(); syncUndo(); } else { undo.push(before); syncUndo(); changed(); }
      } else if (text !== a.text) {
        if (before) { undo.push(before); syncUndo(); }
        a.text = text; changed();
      }
      drawAnnots(el);
    });
    ta.focus({ preventScroll: true });
    requestAnimationFrame(grow);
  }

  function select(s) {
    const prev = sel; sel = s;
    if (prev?.pg) redrawPage(prev.pg);
    if (s?.pg && s.pg !== prev?.pg) redrawPage(s.pg);
    delBtn.disabled = !sel;
    if (sel) {
      const a = sel.pg.annots[sel.k];
      if (a) { color = a.c || color; syncColor(); }
    }
  }
  function deleteSel() {
    if (!sel) return;
    remember();
    sel.pg.annots.splice(sel.k, 1);
    const pg = sel.pg; sel = null; delBtn.disabled = true;
    redrawPage(pg); changed();
  }
  function doUndo() {
    if (!undo.length) return;
    const prev = JSON.parse(undo.pop());
    pages = prev; sel = null;
    layout(); syncUndo(); changed({ keepUndo: true });
  }
  const syncUndo = () => { undoBtn.disabled = !undo.length; };

  // --- pages : tourner, déplacer, supprimer, ajouter ---
  function pageTools(i) {
    const btn = (sign, label, fn, cls = '') => h('button', { class: `icon-btn ${cls}`, type: 'button', title: label, 'aria-label': label, onclick: fn }, typeof sign === 'string' ? glyph(h('span', { class: 'glyph', text: sign })) : sign);
    return h('div', { class: 'pdf-page-tools', role: 'toolbar', 'aria-label': T('Page {n}', { n: i + 1 }) },
      h('span', { class: 'pdf-pt-num', text: T('Page {n}', { n: i + 1 }) }),
      btn('↻', T('Tourner la page'), () => { remember(); pages[i].rot = (pages[i].rot + 90) % 360; layout(); changed(); }),
      btn(ico('arrow-up', 'ic-s'), T('Monter la page'), () => movePage(i, -1)),
      btn(ico('arrow-up', 'ic-s'), T('Descendre la page'), () => movePage(i, 1), 'flip'),
      btn('＋', T('Ajouter une page blanche après'), () => { remember(); const ref = pages[i]; const vp = viewport(ref.view, ref.rot0 + ref.rot, 1); pages.splice(i + 1, 0, { blank: true, doc: -1, index: -1, rot0: 0, rot: 0, view: [0, 0, vp.width, vp.height], annots: [] }); layout(); changed(); }),
      btn(ico('trash', 'ic-s'), T('Supprimer la page'), () => {
        if (pages.length < 2) { toast(T('Un PDF garde au moins une page.'), { err: true }); return; }
        remember(); pages.splice(i, 1); sel = null; layout(); changed();
        toast(T('Page supprimée (Annuler pour la remettre)'));
      }, 'danger'));
  }
  function movePage(i, d) {
    const j = i + d; if (j < 0 || j >= pages.length) return;
    remember(); [pages[i], pages[j]] = [pages[j], pages[i]]; layout(); changed();
    requestAnimationFrame(() => els[j]?.scrollIntoView({ block: 'nearest' }));
  }
  function addMenu(anchor) {
    popover(anchor, [
      { label: T('Page blanche à la fin'), icon: 'paper', run: () => { remember(); const ref = pages[pages.length - 1]; const vp = viewport(ref.view, ref.rot0 + ref.rot, 1); pages.push({ blank: true, doc: -1, index: -1, rot0: 0, rot: 0, view: [0, 0, vp.width, vp.height], annots: [] }); layout(); changed(); requestAnimationFrame(() => els[els.length - 1]?.scrollIntoView({ block: 'start' })); } },
      { label: T('Ajouter un PDF de la mémoire…'), icon: 'books', run: () => pickFromBase() },
      { label: T('Ajouter un PDF de l’appareil…'), icon: 'upload', run: () => pickFromDevice() },
    ], { label: T('Pages') });
  }
  async function appendPdf(buf, name) {
    const b = new Uint8Array(buf);
    if (String.fromCharCode(...b.slice(0, 5)) !== '%PDF-') { toast(T('Ce fichier n\'est pas un PDF valide'), { err: true }); return; }
    let other;
    try { other = await openPdf(b); } catch { toast(T('Ce PDF est illisible ou protégé.'), { err: true }); return; }
    remember();
    docs.push({ bytes: b, pdf: other });
    const di = docs.length - 1;
    for (let i = 0; i < other.numPages; i++) {
      const pg = await other.getPage(i + 1);
      pages.push({ doc: di, index: i, rot0: pg.rotate, rot: 0, view: pg.view, annots: [] });
    }
    layout(); changed();
    toast(T('{n} pages ajoutées depuis « {name} »', { n: other.numPages, name }));
  }
  function pickFromDevice() {
    const inp = h('input', { type: 'file', accept: 'application/pdf,.pdf', class: 'hidden' });
    inp.onchange = async () => { const f = inp.files?.[0]; inp.remove(); if (f) await appendPdf(await f.arrayBuffer(), f.name); };
    document.body.append(inp); inp.click();
  }
  async function pickFromBase() {
    const list = (await files.list('pdf').catch(() => [])).filter((f) => f.path !== path);
    if (!list.length) { toast(T('Aucun autre PDF dans la mémoire.')); return; }
    popover(addBtnAnchor(), list.slice(0, 40).map((f) => ({ label: f.path, icon: 'books', run: async () => appendPdf(await files.raw(f.path), f.path.split('/').pop()) })), { label: T('Choisir un PDF') });
  }
  const addBtnAnchor = () => editTools.querySelector('.btn.ghost.small') || bar;

  // --- outils, couleur, épaisseur ---
  function setTool(id) {
    tool = id; LS.set('abm-pdf-tool', id);
    toolBtns.forEach((b) => { const on = b.dataset.tool === id; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    root.dataset.tool = id;
    if (id !== 'select') select(null);
    syncWidth();
  }
  const syncColor = () => { swatch.querySelector('.dot').style.background = color; };
  function colorMenu(anchor) {
    closePops();
    const pop = h('div', { class: 'pop pdf-colors', role: 'menu', 'aria-label': T('Couleur') }, COLORS.map((c) => h('button', { class: `pdf-sw${c === color ? ' on' : ''}`, type: 'button', role: 'menuitemradio', 'aria-checked': String(c === color), 'aria-label': c, style: { background: c }, onclick: () => {
      color = c; LS.set('abm-pdf-color', c); syncColor(); pop.remove();
      if (sel) { const a = sel.pg.annots[sel.k]; if (a) { remember(); a.c = c; redrawPage(sel.pg); changed(); } }
    } })));
    placePop(pop, anchor);
  }
  function widthMenu(anchor) {
    const isText = tool === 'text' || (sel && sel.pg.annots[sel.k]?.t === 'text');
    const opts = isText ? [10, 12, 14, 18, 24, 32, 48] : [1, 2, 3, 5, 8];
    popover(anchor, opts.map((n) => ({ label: isText ? `${n} pt` : `${n} pt`, run: () => {
      if (isText) LS.set('abm-pdf-textsize', n); else { width = n; LS.set('abm-pdf-width', n); }
      if (sel) { const a = sel.pg.annots[sel.k]; if (a) { remember(); if (a.t === 'text') a.s = n; else a.w = n; redrawPage(sel.pg); changed(); } }
      syncWidth();
    } })), { label: isText ? T('Taille du texte') : T('Épaisseur') });
  }
  function syncWidth() {
    const a = sel ? sel.pg.annots[sel.k] : null;
    const isText = tool === 'text' || a?.t === 'text';
    widthBtn.textContent = isText ? `${a?.t === 'text' ? a.s : LS.get('abm-pdf-textsize', 14)} pt` : `${a && a.t !== 'text' ? a.w : width} pt`;
  }
  const closePops = () => document.querySelectorAll('.pdf-colors').forEach((p) => p.remove());
  function placePop(pop, anchor) {
    document.body.append(pop);
    const r = anchor.getBoundingClientRect();
    pop.style.left = `${Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 8))}px`;
    pop.style.top = `${r.bottom + 6}px`;
    setTimeout(() => document.addEventListener('pointerdown', function off(e) { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('pointerdown', off, true); } }, true));
  }

  function setEditing(on) {
    editing = on;
    root.classList.toggle('editing', on);
    editBtn.replaceChildren(ico(on ? 'check' : 'pen', 'ic-s'), h('span', { text: on ? T('Terminer') : T('Modifier') }));
    editBtn.title = on ? T('Revenir à la lecture') : T('Dessiner, écrire, gérer les pages');
    sel = null;
    if (!on) { flush(); }
    layout();
  }

  // --- zoom, pages, recherche ---
  function setZoom(z) {
    zoom = z === 'fit' ? 'fit' : Math.min(5, Math.max(0.25, Math.round(z * 100) / 100));
    LS.set('abm-pdf-zoom', zoom);
    layout();
  }
  function curPage() {
    const top = scroller.getBoundingClientRect().top + 80;
    let n = 1;
    for (const el of els) { if (el.getBoundingClientRect().top <= top) n = Number(el.dataset.page); else break; }
    return n;
  }
  function goPage(n) {
    n = Math.max(1, Math.min(pages.length, n));
    els[n - 1]?.scrollIntoView({ block: 'start' });
    pageNum.value = String(n);
  }
  pageNum.addEventListener('change', () => goPage(Number(pageNum.value) || 1));
  pageNum.addEventListener('focus', () => pageNum.select());
  const onScroll = debounce(() => { if (document.activeElement !== pageNum) pageNum.value = String(curPage()); }, 80);
  window.addEventListener('scroll', onScroll, true);

  const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  let found = [], foundAt = -1, textCache = new Map();
  async function pageText(pg) {
    const k = `${pg.doc}:${pg.index}`;
    if (pg.blank) return '';
    if (!textCache.has(k)) textCache.set(k, (await getProxy(pg)).getTextContent().then((tc) => fold(tc.items.map((it) => it.str).join(' '))));
    return textCache.get(k);
  }
  function markHits(el) {
    const q = fold(search.value.trim());
    el.querySelectorAll('.textLayer span').forEach((s) => s.classList.toggle('hit', !!q && fold(s.textContent).includes(q)));
  }
  const runSearch = debounce(async () => {
    const q = fold(search.value.trim());
    found = []; foundAt = -1;
    els.forEach(markHits);
    if (!q) { hits.textContent = ''; return; }
    for (let i = 0; i < pages.length; i++) if ((await pageText(pages[i])).includes(q)) found.push(i);
    hits.textContent = found.length ? '' : T('Aucun résultat');
    if (found.length) nextHit();
  }, 250);
  function nextHit(back = false) {
    if (!found.length) return;
    foundAt = (foundAt + (back ? -1 : 1) + found.length) % found.length;
    goPage(found[foundAt] + 1);
    hits.textContent = T('page {i} ({k}/{n})', { i: found[foundAt] + 1, k: foundAt + 1, n: found.length });
  }
  search.addEventListener('input', runSearch);
  search.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); nextHit(e.shiftKey); } });

  const onKey = (e) => {
    if (!root.isConnected) return;
    const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'f' && !typing) { e.preventDefault(); search.focus(); return; }
    if (!editing || typing) return;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); doUndo(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { e.preventDefault(); deleteSel(); }
    else if (e.key === 'Escape' && sel) select(null);
  };
  document.addEventListener('keydown', onKey);
  const ro = new ResizeObserver(debounce(() => { if (zoom === 'fit' && !drag) layout(); }, 150));
  ro.observe(mount);

  // --- enregistrement ---
  const save = async () => {
    if (!dirty || saving) return;
    saving = true;
    setState?.(T('Enregistrement…'), 'saving');
    try {
      const out = await buildPdf(docs, pages, { title: path.split('/').pop().replace(/\.pdf$/i, '') });
      await files.upload(path, new Blob([out], { type: 'application/pdf' }), { overwrite: true });
      dirty = false;
      setState?.(T('Enregistré'), '');
    } catch (e) {
      setState?.(T('Non enregistré'), 'err');
      toast(T(e.message || 'Erreur'), { err: true, ms: 5000 });
    } finally { saving = false; }
    if (dirty) schedule();
  };
  const schedule = debounce(() => save(), 1800);
  function changed() {
    dirty = true;
    setState?.(T('Modifié'), 'dirty');
    schedule();
  }
  async function flush() { schedule.cancel(); if (dirty) await save(); }
  const saver = {
    get dirty() { return dirty; }, set dirty(v) { dirty = v; },
    save: () => { schedule.cancel(); return save(); }, flush, schedule,
  };

  setTool(tool); syncColor(); syncWidth(); syncUndo(); delBtn.disabled = true;
  setEditing(false);
  return {
    saver,
    toolbar: [],
    async refresh() { /* un PDF changé ailleurs se relit à la prochaine ouverture */ },
    async destroy() {
      await flush().catch(() => {});
      io.disconnect(); ro.disconnect();
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      for (const d of docs) d.pdf?.destroy?.();
    },
    get pages() { return pages; },
    download: () => buildPdf(docs, pages).then((b) => downloadBlob(path.split('/').pop(), new Blob([b], { type: 'application/pdf' }))),
    size,
  };
}
