// Aperçu d'un document écrit par l'IA dans le chat (v0.13.2) : diapos, tableur, note, page web,
// tableau de projet, texte ou code. L'aperçu se fait dans le navigateur, sans rien enregistrer.
import { T, LOCALE } from './i18n.js';
import { withCsp, AI_FRAME_SANDBOX } from './frame-csp.js';
import { h, ico } from './ui.js';
import { renderMarkdown } from './md.js';
import { parseCSV } from './sheet-engine.js';

const MAX_ROWS = 60;
const MAX_COLS = 20;

// type de document d'après son nom
export function docKind(path = '') {
  const p = String(path).toLowerCase();
  if (p.endsWith('.slides.md')) return 'slides';
  if (p.endsWith('.board.json')) return 'board';
  if (/\.(csv|tsv)$/.test(p)) return 'sheet';
  if (/\.html?$/.test(p)) return 'page';
  if (/\.(md|markdown)$/.test(p)) return 'note';
  if (/\.(txt|log|text)$/.test(p) || !/\.[a-z0-9]+$/.test(p)) return 'text';
  return 'code';
}

export const DOC_LABEL = () => ({ slides: T('Présentation'), board: T('Tableau de projet'), sheet: T('Tableur'), page: T('Page web'), note: T('Note'), text: T('Texte'), code: T('Code') });
export const DOC_ICON = { slides: 'multiples-screens', board: 'board', sheet: 'grid', page: 'globe', note: 'paper', text: 'paper', code: 'code' };

// le code est-il montré d'abord (plutôt que l'aperçu) ?
export const codeFirst = (path) => docKind(path) === 'code';

// Petit résumé : « 5 diapos », « 12 lignes × 4 colonnes »…
export function docSummary(path, text) {
  const k = docKind(path);
  const s = String(text || '');
  if (k === 'slides') { const n = splitSlidesLite(s).length; return T('{n} diapo(s)', { n }); }
  if (k === 'sheet') { const rows = parseCSV(s, null, path.split('.').pop()).rows.filter((r) => r.some((c) => String(c).trim())); return T('{r} lignes × {c} colonnes', { r: Math.max(0, rows.length - 1), c: rows[0]?.length || 0 }); }
  if (k === 'board') { try { const b = JSON.parse(s); const cards = (b.columns || []).reduce((n, c) => n + (c.cards?.length || 0), 0); return T('{n} ticket(s)', { n: cards }); } catch { return T('JSON invalide'); } }
  const lines = s.replace(/\n$/, '').split('\n').length;
  return T('{n} ligne(s)', { n: new Intl.NumberFormat(LOCALE).format(lines) });
}

// même découpage que l'éditeur de diapos (une ligne avec seulement ---), sans l'en-tête YAML
function splitSlidesLite(text) {
  let body = String(text || '').replace(/\r/g, '');
  const fm = /^---\n[\s\S]*?\n---\n/.exec(body);
  if (fm && /^---\n[\w-]+\s*:/.test(fm[0])) body = body.slice(fm[0].length);
  const list = `\n${body}\n`.split(/\n[ \t]*-{3,}[ \t]*\n/).map((x) => x.replace(/^\n+|\n+$/g, ''));
  while (list.length > 1 && !list[0]) list.shift();
  return list.length ? list : [''];
}

// Aperçu d'un document. resolve : pour les liens [[…]] et images d'une note.
export function docPreview(path, text, { resolve = () => null } = {}) {
  const k = docKind(path);
  const box = h('div', { class: `ai-doc-preview kind-${k}`, 'data-doc-preview': k });
  try {
    if (k === 'slides') slidesPreview(box, path, text, resolve);
    else if (k === 'sheet') box.append(sheetPreview(path, text));
    else if (k === 'board') box.append(boardPreview(text));
    else if (k === 'page') box.append(pagePreview(text));
    else if (k === 'note') box.append(h('div', { class: 'ai-doc-paper md' }, renderMarkdown(text, { path, resolve }).fragment));
    else if (k === 'text') box.append(h('div', { class: 'ai-doc-paper plain', text }));
    else box.append(codePreview(path, text));
  } catch (e) {
    box.replaceChildren(h('p', { class: 'muted', text: T('Aperçu impossible : {msg}', { msg: e.message }) }));
  }
  return box;
}

// Diapos : une à la fois, avec Précédente / Suivante (et les flèches du clavier)
function slidesPreview(box, path, text, resolve) {
  const slides = splitSlidesLite(text);
  let i = 0;
  const stage = h('div', { class: 'ai-slides-stage', tabindex: '0', role: 'group', 'aria-roledescription': T('diaporama'), 'aria-label': T('Aperçu des diapos') });
  const count = h('span', { class: 'ai-slides-count', 'aria-live': 'polite' });
  const prev = h('button', { class: 'icon-btn small', type: 'button', 'aria-label': T('Diapo précédente'), 'data-slide-prev': '' }, ico('chevron-left', 'ic-s'));
  const next = h('button', { class: 'icon-btn small', type: 'button', 'aria-label': T('Diapo suivante'), 'data-slide-next': '' }, ico('chevron-right', 'ic-s'));
  const dots = h('div', { class: 'ai-slides-dots', 'aria-hidden': 'true' }, ...slides.map((_, k) => h('i', { onclick: () => show(k) })));
  let render = null;
  const allowHtmlSlides = new Set();
  const draw = () => {
    count.textContent = `${i + 1} / ${slides.length}`;
    prev.disabled = i === 0; next.disabled = i === slides.length - 1;
    [...dots.children].forEach((d, k) => d.classList.toggle('on', k === i));
    if (render) {
      stage.replaceChildren(render(slides[i], {
        path, resolve, cls: 'ai-slide',
        allowHtml: allowHtmlSlides.has(i),
        onRunHtml: () => { allowHtmlSlides.add(i); draw(); },
      }));
    } else stage.replaceChildren(h('div', { class: 'slide ai-slide' }, h('div', { class: 'slide-inner md' }, renderMarkdown(slides[i], { path, resolve }).fragment)));
  };
  const show = (k) => { i = Math.max(0, Math.min(slides.length - 1, k)); draw(); };
  prev.onclick = () => show(i - 1);
  next.onclick = () => show(i + 1);
  stage.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); show(i + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); show(i - 1); }
  });
  box.append(stage, h('div', { class: 'ai-slides-nav' }, prev, count, next, dots));
  draw();
  // le vrai rendu des diapos (mise en forme, colonnes, diapo de titre) arrive dès que l'éditeur est chargé
  import('./editors/slides.js').then((mod) => { render = mod.renderSlide; draw(); }).catch(() => {});
}

function sheetPreview(path, text) {
  const rows = parseCSV(String(text || ''), null, path.split('.').pop()).rows.filter((r) => r.some((c) => String(c).trim()));
  if (!rows.length) return h('p', { class: 'muted', text: T('Tableur vide') });
  const head = rows[0].slice(0, MAX_COLS);
  const body = rows.slice(1, MAX_ROWS + 1);
  const num = (v) => /^-?[\d\s.,]+%?$/.test(String(v).trim()) && /\d/.test(v);
  const table = h('table', { class: 'ai-sheet' },
    h('thead', {}, h('tr', {}, h('th', { class: 'ai-sheet-n', text: '' }), ...head.map((c) => h('th', { text: c })))),
    h('tbody', {}, ...body.map((r, k) => h('tr', {}, h('td', { class: 'ai-sheet-n', text: String(k + 1) }), ...head.map((_, c) => h('td', { class: num(r[c] ?? '') ? 'num' : '', text: r[c] ?? '' }))))));
  const wrap = h('div', { class: 'ai-sheet-wrap' }, table);
  const more = rows.length - 1 - body.length;
  return more > 0 || rows[0].length > MAX_COLS
    ? h('div', {}, wrap, h('small', { class: 'muted', text: T('Aperçu : les {n} premières lignes.', { n: body.length }) }))
    : wrap;
}

function boardPreview(text) {
  let b;
  try { b = JSON.parse(String(text || '')); } catch { return h('p', { class: 'muted', text: T('JSON invalide : le tableau ne peut pas s\'afficher.') }); }
  const cols = Array.isArray(b?.columns) ? b.columns.slice(0, 8) : [];
  const prio = (p) => (['low', 'medium', 'high', 'urgent'].includes(p) ? p : 'none');
  const cardEl = (card) => h('div', { class: `ai-board-card prio-${prio(card?.priority)}` },
    h('span', { text: String(card?.title || '') }),
    card?.area || card?.project ? h('small', { text: [card.area, card.project].filter(Boolean).join(' · ') }) : '');
  const colEl = (c) => h('div', { class: 'ai-board-col' },
    h('div', { class: 'ai-board-head' }, h('span', { text: String(c?.name || '') }), h('small', { text: String(c?.cards?.length || 0) })),
    ...(Array.isArray(c?.cards) ? c.cards.slice(0, 12) : []).map(cardEl));
  return h('div', { class: 'ai-board' },
    b?.title ? h('b', { class: 'ai-board-title', text: String(b.title) }) : '',
    h('div', { class: 'ai-board-cols' }, ...cols.map(colEl)));
}

// Page web : en direct dans un cadre isolé (pas d'accès à l'appli ni à tes cookies)
function pagePreview(text) {
  const frame = h('iframe', { class: 'ai-page-frame', title: T('Aperçu de la page'), sandbox: AI_FRAME_SANDBOX, referrerpolicy: 'no-referrer', loading: 'lazy' });
  frame.srcdoc = withCsp(text);
  return frame;
}

function codePreview(path, text) {
  const lines = String(text || '').replace(/\n$/, '').split('\n');
  return h('div', { class: 'ai-code-view', 'data-lang': path.split('.').pop() },
    h('ol', {}, ...lines.slice(0, 400).map((l) => h('li', { text: l || ' ' }))),
    lines.length > 400 ? h('small', { class: 'muted', text: T('… {n} lignes de plus', { n: lines.length - 400 }) }) : '');
}

// Message envoyé à l'IA pour modifier un document qu'elle a écrit (gardé avec ton message)
export function docEditPrompt(doc) {
  const lang = docKind(doc.path) === 'sheet' ? 'csv' : docKind(doc.path) === 'board' ? 'json' : docKind(doc.path) === 'page' ? 'html' : docKind(doc.path) === 'code' ? doc.path.split('.').pop() : 'markdown';
  const body = String(doc.text || '').replace(/\n$/, '');
  // clôture plus longue que tout bloc ``` déjà dans le document
  const fence = '`'.repeat(Math.max(3, ...[...body.matchAll(/`{3,}/g)].map((m) => m[0].length + 1)));
  return `Document to modify: ${doc.path}\n${fence}${lang} file=${doc.path}\n${body}\n${fence}\nReturn the COMPLETE modified document in a single code block with the same file= path, then say in one sentence what you changed.`;
}
