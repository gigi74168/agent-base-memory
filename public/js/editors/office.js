// Lecture des fichiers Word, Excel et PowerPoint (aperçu) et conversion en copie modifiable.
// Rien n'est envoyé ailleurs : tout est lu dans le navigateur.
import { T } from '../i18n.js';
import { h, ico, fmtSize } from '../ui.js';
import { enc, files } from '../api.js';
import { loadVendor, loadMammoth, sanitizeHtml, KINDS, kindOf, stem } from './common.js';
import { readOnlyGrid } from './sheet.js';
import { toCSV, colIndex, formatNumber } from '../sheet-engine.js';
import { newDocumentHtml } from './doc.js';
import { joinSlides, renderSlide } from './slides.js';

const xml = (text) => new DOMParser().parseFromString(text, 'application/xml');
const byTag = (node, name) => [...node.getElementsByTagNameNS('*', name)];
const attrNS = (el, local) => { for (const a of el.attributes) if (a.localName === local && a.namespaceURI) return a.value; return null; }; // r:id (pas l'id simple)
const resolveTarget = (base, target) => {
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/'); parts.pop();
  for (const seg of target.split('/')) { if (seg === '..') parts.pop(); else if (seg !== '.') parts.push(seg); }
  return parts.join('/');
};
function rels(zip, strFromU8, relPath, base) {
  const map = new Map();
  if (!zip[relPath]) return map;
  for (const r of byTag(xml(strFromU8(zip[relPath])), 'Relationship')) map.set(r.getAttribute('Id'), resolveTarget(base, r.getAttribute('Target')));
  return map;
}

// ---- Excel (.xlsx) : valeurs calculées seulement, une feuille = un tableau ----
export async function readXlsx(buf) {
  const { unzipSync, strFromU8 } = await loadVendor();
  const zip = unzipSync(new Uint8Array(buf));
  const wb = xml(strFromU8(zip['xl/workbook.xml'] || new Uint8Array()));
  const relMap = rels(zip, strFromU8, 'xl/_rels/workbook.xml.rels', 'xl/workbook.xml');
  const shared = zip['xl/sharedStrings.xml'] ? byTag(xml(strFromU8(zip['xl/sharedStrings.xml'])), 'si').map((si) => byTag(si, 't').map((t) => t.textContent).join('')) : [];
  const sheets = [];
  for (const s of byTag(wb, 'sheet')) {
    const target = relMap.get(attrNS(s, 'id'));
    const data = target && zip[target];
    if (!data) continue;
    const rows = [];
    for (const c of byTag(xml(strFromU8(data)), 'c')) {
      const ref = /^([A-Z]+)(\d+)$/.exec(c.getAttribute('r') || '');
      if (!ref) continue;
      const r = Number(ref[2]) - 1, col = colIndex(ref[1]);
      if (r > 5000 || col > 200) continue;
      const t = c.getAttribute('t');
      const v = byTag(c, 'v')[0]?.textContent ?? '';
      let val;
      if (t === 's') val = shared[Number(v)] ?? '';
      else if (t === 'inlineStr') val = byTag(c, 't').map((x) => x.textContent).join('');
      else if (t === 'b') val = v === '1' ? 'VRAI' : 'FAUX';
      else val = /^-?\d+(\.\d+)?(E[+-]?\d+)?$/i.test(v) ? formatNumber(Number(v), false) : v; // nombres à la française
      (rows[r] ||= [])[col] = val;
    }
    const width = Math.max(0, ...rows.filter(Boolean).map((r) => r.length));
    sheets.push({ name: s.getAttribute('name') || `Feuille ${sheets.length + 1}`, rows: Array.from(rows, (r) => Array.from({ length: width }, (_, i) => (r?.[i] ?? ''))) });
  }
  return sheets;
}

// ---- PowerPoint (.pptx) : textes et titres de chaque diapo ----
export async function readPptx(buf) {
  const { unzipSync, strFromU8 } = await loadVendor();
  const zip = unzipSync(new Uint8Array(buf));
  const pres = xml(strFromU8(zip['ppt/presentation.xml'] || new Uint8Array()));
  const relMap = rels(zip, strFromU8, 'ppt/_rels/presentation.xml.rels', 'ppt/presentation.xml');
  const out = [];
  for (const id of byTag(pres, 'sldId')) {
    const target = relMap.get(attrNS(id, 'id'));
    if (!target || !zip[target]) continue;
    const doc = xml(strFromU8(zip[target]));
    let title = '';
    const lines = [];
    for (const sp of byTag(doc, 'sp')) {
      const ph = byTag(sp, 'ph')[0];
      const type = ph?.getAttribute('type') || '';
      const paras = byTag(sp, 'p').filter((p) => p.namespaceURI?.includes('drawingml')).map((p) => ({ text: byTag(p, 't').map((t) => t.textContent).join('').trim(), lvl: Number(byTag(p, 'pPr')[0]?.getAttribute('lvl') || 0) })).filter((p) => p.text);
      if (!paras.length) continue;
      if (/title/i.test(type) && !title) { title = paras.map((p) => p.text).join(' '); continue; }
      const bulleted = paras.length > 1 || type === 'body' || ph?.getAttribute('idx');
      for (const p of paras) lines.push(bulleted ? `${'  '.repeat(p.lvl)}- ${p.text}` : p.text);
      lines.push('');
    }
    const md = [title ? `${out.length === 0 ? '#' : '##'} ${title}` : '', '', ...lines].join('\n').replace(/\n{3,}/g, '\n\n').trim();
    out.push(md);
  }
  return out;
}

// ---- Word (.docx) : HTML propre via mammoth ----
export async function readDocx(buf) {
  const mammoth = await loadMammoth();
  const r = await mammoth.convertToHtml({ arrayBuffer: buf });
  return { html: sanitizeHtml(r.value), warnings: (r.messages || []).length };
}

function card(path, size, { lead, actions = [] }) {
  const k = KINDS[kindOf(path)] || KINDS.other;
  return h('div', { class: 'file-card' },
    h('div', { class: 'file-card-ico' }, ico(k.icon)),
    h('div', { class: 'file-card-body' }, h('strong', { text: path.split('/').pop() }), h('small', { text: [k.label, size != null ? fmtSize(size) : ''].filter(Boolean).join(' · ') }), lead ? h('p', { text: lead }) : null,
      h('div', { class: 'file-card-actions' }, ...actions,
        h('a', { class: 'btn', href: `/files/${enc(path)}`, target: '_blank', rel: 'noopener' }, ico('external-link', 'ic-s'), T('Ouvrir')),
        h('a', { class: 'btn', href: `/files/${enc(path)}`, download: path.split('/').pop() }, ico('download', 'ic-s'), T('Télécharger')))));
}

// Vue d'un fichier qui n'est pas modifiable tel quel. onCopy(nom, contenu) crée une copie modifiable.
export async function officeView(mount, { path, kind, size, onCopy }) {
  const loading = h('div', { class: 'editor-loading' }, h('span', { class: 'spinner' }), T('Lecture du fichier…'));
  mount.replaceChildren(loading);
  const base = stem(path);
  try {
    if (kind === 'image') {
      mount.replaceChildren(h('div', { class: 'image-view' }, h('img', { src: `/files/${enc(path)}`, alt: path.split('/').pop() })), card(path, size, {}));
      return;
    }
    if (kind === 'docx') {
      const { html } = await readDocx(await files.raw(path));
      const copy = h('button', { class: 'btn primary', type: 'button', onclick: () => onCopy(`${base}.html`, newDocumentHtml(base).replace(/<body>[\s\S]*<\/body>/, `<body>\n${html}\n</body>`)) }, ico('pen', 'ic-s'), T('Modifier une copie'));
      mount.replaceChildren(card(path, size, { lead: T('Aperçu du document Word. Pour le modifier, crée une copie (document .html) : la mise en page fine (marges, polices exactes, en-têtes) n’est pas reprise.'), actions: [copy] }),
        h('article', { class: 'doc-preview doc-page md' }, (() => { const t = document.createElement('template'); t.innerHTML = html || `<p><em>${T('Document vide')}</em></p>`; return t.content; })()));
      return;
    }
    if (kind === 'xlsx') {
      const sheets = await readXlsx(await files.raw(path));
      if (!sheets.length) throw new Error(T('aucune feuille trouvée'));
      let cur = 0;
      const gridHost = h('div', { class: 'sheet-editor readonly' });
      const tabs = h('div', { class: 'sheet-tabs', role: 'tablist' });
      const draw = () => {
        tabs.replaceChildren(...sheets.map((s, i) => h('button', { class: `sheet-tab${i === cur ? ' on' : ''}`, type: 'button', role: 'tab', 'aria-selected': String(i === cur), onclick: () => { cur = i; draw(); } }, s.name)));
        gridHost.replaceChildren(readOnlyGrid(sheets[cur].rows));
      };
      const copy = h('button', { class: 'btn primary', type: 'button', onclick: () => {
        const s = sheets[cur];
        onCopy(`${base}${sheets.length > 1 ? ` - ${s.name}` : ''}.csv`, toCSV(s.rows, ';', { bom: true }));
      } }, ico('pen', 'ic-s'), T('Modifier une copie'));
      mount.replaceChildren(card(path, size, { lead: T('Aperçu du classeur Excel (valeurs calculées). Pour le modifier, crée une copie de la feuille affichée en tableur (.csv) : les formules, couleurs et largeurs ne sont pas reprises.'), actions: [copy] }), sheets.length > 1 ? tabs : '', gridHost);
      draw();
      return;
    }
    if (kind === 'pptx') {
      const slides = await readPptx(await files.raw(path));
      const copy = h('button', { class: 'btn primary', type: 'button', onclick: () => onCopy(`${base}.slides.md`, joinSlides('type: presentation', slides.length ? slides : [`# ${base}`])) }, ico('pen', 'ic-s'), T('Modifier une copie'));
      mount.replaceChildren(card(path, size, { lead: T('Aperçu des textes de la présentation (diapos : {n}). Pour la modifier, crée une copie (présentation .slides.md) : les images, couleurs et animations ne sont pas reprises.', { n: slides.length }), actions: [copy] }),
        h('div', { class: 'pptx-preview' }, slides.map((md, i) => h('figure', {}, renderSlide(md, { path, resolve: () => null, cls: 'mini', allowHtml: false }), h('figcaption', { text: T('Diapo {n}', { n: i + 1 }) })))));
      return;
    }
    const lead = kind === 'pdf' ? T('Le PDF s’ouvre dans un nouvel onglet (lecteur de ton navigateur).')
      : kind === 'office' ? T('Ce format (OpenDocument ou ancien Office) n’a pas d’aperçu ici. Enregistre-le en .docx, .xlsx ou .pptx pour l’afficher.')
        : T('Pas d’aperçu pour ce type de fichier.');
    mount.replaceChildren(card(path, size, { lead }));
  } catch (e) {
    mount.replaceChildren(card(path, size, { lead: T('Impossible de lire ce fichier ({msg}). Tu peux toujours l’ouvrir ou le télécharger.', { msg: e.message ? T(e.message) : T('format inattendu') }) }));
  }
}
