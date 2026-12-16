// Éditeur de documents (.html) façon traitement de texte : titres, gras, listes, tableaux, images, liens.
import { T, LANG } from '../i18n.js';
import { h, ico, toast, isMobile } from '../ui.js';
import { api } from '../api.js';
import { sanitizeHtml, tool, sep, popover } from './common.js';

export const newDocumentHtml = (title) => `<!doctype html>
<html lang="${LANG}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
</head>
<body>
<h1>${escapeHtml(title)}</h1>
<p><br></p>
</body>
</html>
`;
export function escapeHtml(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

// Un HTML avec des scripts ou des formulaires s'ouvre en mode code pour ne rien perdre.
export const hasActiveContent = (html) => /<script[\s>]|\son[a-z]+\s*=|<form[\s>]|<iframe[\s>]|<style[\s>]/i.test(html);

export function splitHtml(content) {
  const doc = new DOMParser().parseFromString(content || '', 'text/html');
  return { doc, body: doc.body.innerHTML };
}
export function joinHtml(original, bodyHtml) {
  const { doc } = splitHtml(original);
  doc.body.innerHTML = bodyHtml;
  if (!doc.querySelector('meta[charset]')) { const m = doc.createElement('meta'); m.setAttribute('charset', 'utf-8'); doc.head.prepend(m); }
  const hasDoctype = /^\s*<!doctype/i.test(original || '');
  return `${hasDoctype || !original ? '<!doctype html>\n' : ''}${doc.documentElement.outerHTML}\n`;
}

const BLOCKS = [
  { tag: 'p', label: T('Texte') }, { tag: 'h1', label: T('Titre 1') }, { tag: 'h2', label: T('Titre 2') }, { tag: 'h3', label: T('Titre 3') },
  { tag: 'blockquote', label: T('Citation') }, { tag: 'pre', label: T('Code') },
];
const COLORS = [
  { label: T('Couleur normale'), v: '' }, { label: T('Rouge'), v: '#e5484d' }, { label: T('Orange'), v: '#f76b15' }, { label: T('Vert'), v: '#30a46c' },
  { label: T('Bleu'), v: '#0090ff' }, { label: T('Violet'), v: '#8e4ec6' }, { label: T('Gris'), v: '#8b8d98' },
];

export function docEditor(mount, { path, content, onChange, prompt }) {
  const original = { content };
  const page = h('div', { class: 'doc-page', contenteditable: 'true', spellcheck: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': T('Document') });
  page.innerHTML = sanitizeHtml(splitHtml(content).body) || '<p><br></p>';
  const words = h('span', { class: 'doc-count' });
  const emit = () => {
    const html = sanitizeHtml(page.innerHTML);
    original.content = joinHtml(original.content, html);
    onChange(original.content);
    countWords();
  };
  const countWords = () => {
    const n = (page.innerText.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
    words.textContent = `${n} mot${n > 1 ? 's' : ''}`;
  };
  const cmd = (name, value = null) => () => { page.focus({ preventScroll: true }); document.execCommand(name, false, value); emit(); refreshState(); };

  // garder la sélection pendant qu'une fenêtre est ouverte
  let saved = null;
  const keepSelection = () => { const s = getSelection(); if (s.rangeCount && page.contains(s.anchorNode)) saved = s.getRangeAt(0).cloneRange(); };
  const restoreSelection = () => { page.focus({ preventScroll: true }); if (saved) { const s = getSelection(); s.removeAllRanges(); s.addRange(saved); } };

  const blockBtn = h('button', { class: 'tb-select', type: 'button', title: T('Style du paragraphe'), onmousedown: (e) => e.preventDefault() }, h('span', { text: T('Texte') }), ico('chevron-down', 'ic-s'));
  blockBtn.onclick = () => popover(blockBtn, BLOCKS.map((b) => ({ label: b.label, run: () => { page.focus(); document.execCommand('formatBlock', false, b.tag); emit(); refreshState(); } })));
  const colorBtn = tool('i:color-theme', T('Couleur du texte'), () => popover(colorBtn, COLORS.map((c) => ({
    label: c.label, run: () => { page.focus(); if (c.v) document.execCommand('foreColor', false, c.v); else document.execCommand('removeFormat'); emit(); },
  }))));
  const fileInput = h('input', { type: 'file', accept: 'image/*', class: 'hidden', onchange: async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) await insertImage(f); } });
  const insertImage = async (file) => {
    try {
      const r = await api('POST', `/api/v1/images?note=${encodeURIComponent(path)}`, { body: file, headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name || 'image') } });
      restoreSelection();
      document.execCommand('insertHTML', false, `<img src="/files/${r.path.split('/').map(encodeURIComponent).join('/')}" alt="">`);
      emit();
    } catch (e) { toast(T('Image refusée : {msg}', { msg: T(e.message) }), { err: true }); }
  };
  const insertLink = () => {
    keepSelection();
    const text = saved?.toString() || '';
    prompt(T('Ajouter un lien'), [{ name: 'url', label: T('Adresse'), placeholder: 'https://…' }, ...(text ? [] : [{ name: 'text', label: T('Texte affiché'), placeholder: 'mon lien' }])], T('Ajouter'), ({ url, text: label }) => {
      if (!/^(https?:|mailto:|\/|#)/i.test(url)) throw new Error(T('Donne une adresse qui commence par https://'));
      restoreSelection();
      if (text) document.execCommand('createLink', false, url);
      else document.execCommand('insertHTML', false, `<a href="${escapeHtml(url)}">${escapeHtml(label || url)}</a>`);
      emit();
    });
  };
  const insertTable = () => {
    page.focus();
    const cells = (tag) => Array.from({ length: 3 }, () => `<${tag}><br></${tag}>`).join('');
    document.execCommand('insertHTML', false, `<table><thead><tr>${cells('th')}</tr></thead><tbody><tr>${cells('td')}</tr><tr>${cells('td')}</tr></tbody></table><p><br></p>`);
    emit();
  };
  const tableOps = (anchor) => {
    const cell = getSelection().anchorNode?.parentElement?.closest('td, th');
    if (!cell || !page.contains(cell)) { toast(T('Place le curseur dans un tableau.')); return; }
    const row = cell.parentElement, table = cell.closest('table'), idx = [...row.children].indexOf(cell);
    const run = (fn) => () => { fn(); emit(); };
    popover(anchor, [
      { label: T('Ligne en dessous'), icon: 'plus', run: run(() => { const r = row.cloneNode(true); r.querySelectorAll('td, th').forEach((c) => { c.innerHTML = '<br>'; }); if (row.parentElement.tagName === 'THEAD') table.tBodies[0]?.prepend(r); else row.after(r); }) },
      { label: T('Colonne à droite'), icon: 'plus', run: run(() => { table.querySelectorAll('tr').forEach((tr) => { const c = tr.children[idx]; const n = document.createElement(c?.tagName || 'td'); n.innerHTML = '<br>'; c ? c.after(n) : tr.append(n); }); }) },
      '-',
      { label: T('Supprimer la ligne'), icon: 'trash', run: run(() => row.remove()) },
      { label: T('Supprimer la colonne'), icon: 'trash', run: run(() => table.querySelectorAll('tr').forEach((tr) => tr.children[idx]?.remove())) },
      { label: T('Supprimer le tableau'), icon: 'trash', run: run(() => table.remove()) },
    ]);
  };
  const tbl = tool('i:grid', T('Tableau'), (e) => { const inTable = getSelection().anchorNode?.parentElement?.closest('td, th'); if (inTable && page.contains(inTable)) tableOps(e.currentTarget); else insertTable(); });

  const bold = tool(h('b', { text: 'G' }), T('Gras (Ctrl+B)'), cmd('bold'));
  const italic = tool(h('i', { text: 'I' }), T('Italique (Ctrl+I)'), cmd('italic'));
  const underline = tool(h('u', { text: 'S' }), T('Souligné (Ctrl+U)'), cmd('underline'));
  const strike = tool(h('s', { text: 'ab' }), T('Barré'), cmd('strikeThrough'));
  const ul = tool('i:list', T('Liste à puces'), cmd('insertUnorderedList'));
  const ol = tool(h('span', { class: 'tb-txt', text: '1.' }), T('Liste numérotée'), cmd('insertOrderedList'));
  const toolbar = h('div', { class: 'toolbar doc-toolbar', role: 'toolbar', 'aria-label': T('Mise en forme') },
    tool(h('span', { class: 'tb-txt', text: '↶' }), T('Annuler (Ctrl+Z)'), cmd('undo')),
    tool(h('span', { class: 'tb-txt', text: '↷' }), T('Rétablir (Ctrl+Y)'), cmd('redo')),
    sep(), blockBtn, sep(), bold, italic, underline, strike, colorBtn, sep(), ul, ol,
    tool(h('span', { class: 'tb-txt', text: '⇤' }), T('Aligner à gauche'), cmd('justifyLeft')),
    tool(h('span', { class: 'tb-txt', text: '⇔' }), T('Centrer'), cmd('justifyCenter')),
    tool(h('span', { class: 'tb-txt', text: '⇥' }), T('Aligner à droite'), cmd('justifyRight')),
    sep(), tool('i:link', T('Lien (Ctrl+K)'), insertLink), tool('i:gallery', T('Image'), () => { keepSelection(); fileInput.click(); }), tbl,
    tool(h('span', { class: 'tb-txt', text: '—' }), T('Ligne de séparation'), cmd('insertHorizontalRule')),
    tool(h('span', { class: 'tb-txt', text: 'Tx' }), T('Effacer la mise en forme'), cmd('removeFormat')),
    fileInput);

  const refreshState = () => {
    if (!page.contains(getSelection().anchorNode)) return;
    const on = (b, c) => b.classList.toggle('on', document.queryCommandState(c));
    on(bold, 'bold'); on(italic, 'italic'); on(underline, 'underline'); on(strike, 'strikeThrough'); on(ul, 'insertUnorderedList'); on(ol, 'insertOrderedList');
    const block = getSelection().anchorNode?.parentElement?.closest('p, h1, h2, h3, h4, blockquote, pre, li, td, th');
    const found = BLOCKS.find((b) => b.tag === block?.tagName.toLowerCase());
    blockBtn.firstChild.textContent = found ? found.label : T('Texte');
  };
  document.addEventListener('selectionchange', refreshState);

  page.addEventListener('input', emit);
  page.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); e.stopPropagation(); insertLink(); }
    if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); }
    if (mod && e.key.toLowerCase() === 'b') { e.stopPropagation(); setTimeout(emit, 0); }
    if (e.key === 'Tab' && getSelection().anchorNode?.parentElement?.closest('li')) { e.preventDefault(); document.execCommand(e.shiftKey ? 'outdent' : 'indent'); emit(); }
  });
  page.addEventListener('paste', (e) => {
    const imgs = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
    if (imgs.length) { e.preventDefault(); keepSelection(); imgs.forEach(insertImage); return; }
    const html = e.clipboardData?.getData('text/html');
    if (html) { e.preventDefault(); document.execCommand('insertHTML', false, sanitizeHtml(html, { FORBID_ATTR: ['id', 'class', 'style'] })); emit(); }
  });
  page.addEventListener('click', (e) => {
    const a = e.target.closest('a[href]');
    if (a && (e.ctrlKey || e.metaKey)) { e.preventDefault(); window.open(a.href, '_blank', 'noopener'); }
  });
  page.addEventListener('drop', (e) => {
    const imgs = [...(e.dataTransfer?.files || [])].filter((f) => f.type.startsWith('image/'));
    if (!imgs.length) return;
    e.preventDefault();
    const r = document.caretRangeFromPoint?.(e.clientX, e.clientY);
    if (r) { const s = getSelection(); s.removeAllRanges(); s.addRange(r); saved = r; }
    imgs.forEach(insertImage);
  });
  try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch { /* rien */ }
  countWords();

  mount.replaceChildren(h('div', { class: 'doc-editor' }, toolbar, h('div', { class: 'doc-scroll' }, page), h('div', { class: 'doc-status' }, words)));
  if (!isMobile()) setTimeout(() => page.focus({ preventScroll: true }), 50);
  return {
    get content() { return original.content; },
    setContent(text) { original.content = text; page.innerHTML = sanitizeHtml(splitHtml(text).body) || '<p><br></p>'; countWords(); },
    focus() { page.focus(); },
    destroy() { document.removeEventListener('selectionchange', refreshState); },
  };
}
