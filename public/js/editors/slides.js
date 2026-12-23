// Éditeur de présentations (.slides.md) : une note Markdown, une diapo par bloc séparé par « --- ».
import { T, LOCALE } from '../i18n.js';
import { h, ico, isMobile, toast, debounce } from '../ui.js';
import { renderMarkdown, splitFrontmatter } from '../md.js';
import { tool, sep, popover, contextMenu } from './common.js';

export const newSlidesMd = (title) => `---
type: presentation
---

# ${title}

${T('Ton nom')} · ${new Date().toLocaleDateString(LOCALE, { month: 'long', year: 'numeric' })}

---

## ${T('Première partie')}

- ${T('Une idée importante')}
- ${T('Une deuxième idée')}
- ${T('Une conclusion')}
`;

const SEP_RE = /\n[ \t]*-{3,}[ \t]*\n/;
export function splitSlides(text) {
  const { fm, body } = splitFrontmatter(text || '');
  const slides = `\n${body.replace(/\r/g, '')}\n`.split(SEP_RE).map((s) => s.replace(/^\n+|\n+$/g, ''));
  if (slides.length > 1 && slides[0] === '' && !fm) slides.shift();
  return { fm, slides: slides.length ? slides : [''] };
}
export function joinSlides(fm, slides) {
  return `${fm != null ? `---\n${fm}\n---\n\n` : ''}${slides.map((s) => s.trim()).join('\n\n---\n\n')}\n`;
}

const TEMPLATES = [
  { label: T('Titre'), icon: 'star', get md() { return `# ${T('Titre')}\n\n${T('Sous-titre')}`; } },
  { label: T('Titre et liste'), icon: 'list', get md() { return `## ${T('Titre')}\n\n- ${T('Premier point')}\n- ${T('Deuxième point')}\n- ${T('Troisième point')}`; } },
  { label: T('Deux colonnes'), icon: 'multiples-screens', get md() { return `## ${T('Titre')}\n\n${T('Colonne de gauche')}\n\n|||\n\n${T('Colonne de droite')}`; } },
  { label: T('Grande citation'), icon: 'bookmark', get md() { return `> ${T('Une phrase qui marque.')}\n\n— ${T('Auteur')}`; } },
  { label: T('Image'), icon: 'gallery', get md() { return `## ${T('Titre')}\n\n![[image.png]]`; } },
  { label: T('Vide'), icon: 'paper', md: '' },
];

// Réglages d'une diapo, gardés en tête de son texte : <!-- diapo: fond=#1e293b; image=photo.jpg; align=centre; texte=clair; cachee -->
// Un commentaire HTML : il reste invisible partout ailleurs (aperçu Markdown, autres éditeurs).
const OPT_RE = /^[ \t]*<!--\s*diapo\s*:([\s\S]*?)-->[ \t]*(?:\r?\n|$)/i;
const COLOR_RE = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
export function slideOptions(md = '') {
  const m = OPT_RE.exec(md);
  const opts = {};
  if (m) for (const part of m[1].split(';')) {
    const [k, ...v] = part.split('=');
    const key = k.trim().toLowerCase();
    if (key) opts[key] = v.length ? v.join('=').trim() : true;
  }
  return { opts, body: m ? md.slice(m[0].length) : md };
}
export function setSlideOptions(md, opts) {
  const { body } = slideOptions(md);
  const parts = Object.entries(opts).filter(([, v]) => v !== '' && v != null && v !== false)
    .map(([k, v]) => (v === true ? k : `${k}=${String(v).replace(/[;\n]|-->/g, ' ').trim()}`));
  return parts.length ? `<!-- diapo: ${parts.join('; ')} -->\n${body.replace(/^\n+/, '')}` : body.replace(/^\n+/, '');
}
export const isHiddenSlide = (md) => !!slideOptions(md).opts.cachee;

// Notes de l'orateur : à partir d'une ligne « Note : » ou « Notes : » (comme reveal.js), jusqu'à la fin de la diapo.
// Elles ne s'affichent pas sur la diapo, seulement sous l'éditeur.
const NOTES_RE = /(^|\n)[ \t]*(?:Notes?|Note de l['’]orateur|Speaker notes?)[ \t]*:[ \t]*/i;
// En-tête de note (citation avec des [[liens]] ou des #tags juste avant le titre) : utile dans la note, pas sur la diapo.
const HEADER_RE = /^(?:[ \t]*>.*(?:\n|$))+\s*(?=#{1,3} )/;
export function slideParts(raw = '') {
  const { opts, body } = slideOptions(raw);
  let md = body;
  let header = '';
  const hm = HEADER_RE.exec(md);
  if (hm && /\[\[|(^|\s)#[\p{L}\d]/u.test(hm[0])) { header = hm[0].trim(); md = md.slice(hm[0].length); }
  let notes = '';
  const nm = NOTES_RE.exec(md);
  if (nm) { notes = md.slice(nm.index + nm[0].length).trim(); md = md.slice(0, nm.index); }
  return { opts, md: md.replace(/\s+$/, ''), notes, header };
}

// Le texte trop long est réduit pour tenir dans la diapo, au lieu d'en sortir.
const fitObs = typeof ResizeObserver === 'function' ? new ResizeObserver((entries) => { for (const e of entries) fitSlide(e.target); }) : null;
export function fitSlide(slide) {
  const inner = slide.querySelector('.slide-inner');
  if (!inner || !slide.isConnected || !inner.clientHeight) return;
  let fit = 1;
  inner.style.setProperty('--fit', '1');
  while (inner.scrollHeight > inner.clientHeight + 1 && fit > 0.42) {
    fit = Math.round((fit - 0.06) * 100) / 100;
    inner.style.setProperty('--fit', String(fit));
  }
  slide.classList.toggle('fitted', fit < 1);
}

// Rend une diapo : titre seul = diapo de titre ; « ||| » = deux colonnes.
// Polices proposées pour « police= » (sinon, le nom est pris tel quel s'il est simple).
const FONTS = { sans: 'var(--font)', serif: 'Georgia, "Times New Roman", serif', mono: 'var(--font-mono)', manuscrite: '"Comic Sans MS", "Segoe Print", cursive', arrondie: 'ui-rounded, "SF Pro Rounded", var(--font)' };
function applyLook(slide, opts) {
  if (opts.fond && COLOR_RE.test(opts.fond)) { slide.style.background = opts.fond; slide.classList.add('has-bg'); }
  else if (opts.fond && /^(?:linear|radial|conic)-gradient\([#\w\s%,.()-]+\)$/i.test(opts.fond) && !/url\(/i.test(opts.fond)) { slide.style.background = opts.fond; slide.classList.add('has-bg'); }
  if (opts.couleur && COLOR_RE.test(opts.couleur)) slide.style.setProperty('--slide-color', opts.couleur), slide.classList.add('has-color');
  if (opts.police) {
    const f = FONTS[String(opts.police).toLowerCase()] || (/^[\w \-]{2,40}$/.test(opts.police) ? `"${opts.police}", var(--font)` : null);
    if (f) slide.style.setProperty('--slide-font', f), slide.classList.add('has-font');
  }
  const t = Number(String(opts.taille || '').replace(',', '.').replace(/%$/, '')) || 0;
  if (t) slide.style.setProperty('--slide-scale', String(Math.min(Math.max(t > 5 ? t / 100 : t, 0.5), 2)));
  if (opts.align === 'centre' || opts.align === 'center') slide.classList.add('align-center');
  if (opts.texte === 'clair') slide.classList.add('text-light');
  if (opts.texte === 'sombre') slide.classList.add('text-dark');
  if (opts.cachee) slide.classList.add('is-hidden');
}

const HTML_STARTER = `<style>
  body { margin: 0; height: 100vh; display: grid; place-items: center; font: 600 64px system-ui, sans-serif; background: #0f172a; color: #f8fafc; }
</style>
<svg width="220" height="220" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="40" fill="none" stroke="#a78bfa" stroke-width="8"/></svg>
<h1>Ma diapo libre</h1>`;

// Diapo « libre » (<!-- diapo: html -->) : du HTML/CSS/JS complet, affiché à 1280×720 dans un cadre isolé,
// mis à l'échelle de la diapo. Les images /files/… de la base sont passées en data: (le cadre n'a pas tes cookies).
const FRAME_W = 1280; const FRAME_H = 720;
const frameObs = typeof ResizeObserver === 'function' ? new ResizeObserver((entries) => {
  for (const e of entries) { const f = e.target.querySelector(':scope > .slide-frame'); if (f) f.style.transform = `scale(${e.contentRect.width / FRAME_W})`; }
}) : null;
// Images seulement (SVG compris : en data: dans une image, il ne peut rien exécuter)
const IMG_EXT_RE = /\.(png|jpe?g|gif|webp|avif|svg)$/i;
const IMG_MIME_RE = /^image\/(png|jpeg|gif|webp|avif|svg\+xml)(?:;|$)/i;
const CSS_URL_RE = /url\(\s*(?:"(\/files\/[^"]*)"|'(\/files\/[^']*)'|(\/files\/[^"'()\s]*))\s*\)/gi;
const dataUrlCache = new Map();
function blobToDataUrl(b) {
  return new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => res(null); fr.readAsDataURL(b); });
}
export async function inlineFiles(html, {
  fetchImpl = globalThis.fetch,
  parseHtml = (s) => new DOMParser().parseFromString(s, 'text/html'),
  origin = globalThis.location?.origin || 'http://localhost',
  toDataUrl = blobToDataUrl,
} = {}) {
  const source = String(html || '');
  if (!source.includes('/files/')) return source;
  const doc = parseHtml(source);
  const useCache = fetchImpl === globalThis.fetch && toDataUrl === blobToDataUrl;
  const localCache = new Map();
  let fetched = 0;
  let changed = false;
  const loadRef = async (ref) => {
    const r = await fetchImpl(ref, { credentials: 'same-origin' });
    if (!r?.ok) return null;
    const ct = r.headers?.get?.('content-type') || '';
    if (ct && !IMG_MIME_RE.test(ct)) return null;
    const b = await r.blob();
    if (!b || b.size > 8 * 1024 * 1024 || !IMG_MIME_RE.test(b.type || '')) return null;
    return toDataUrl(b);
  };
  const inline = async (ref) => {
    let u;
    try { u = new URL(ref, origin); } catch { return null; }
    if (u.origin !== origin || !u.pathname.startsWith('/files/') || !IMG_EXT_RE.test(u.pathname)) return null;
    const cache = useCache ? dataUrlCache : localCache;
    if (!cache.has(ref)) {
      if (fetched >= 40) return null;
      fetched++;
      cache.set(ref, loadRef(ref).catch(() => null));
    }
    return cache.get(ref);
  };
  const inlineCss = async (css) => {
    let out = css;
    for (const m of css.matchAll(CSS_URL_RE)) {
      const url = await inline(m[1] ?? m[2] ?? m[3]);
      if (url) out = out.split(m[0]).join(`url("${url}")`);
    }
    return out;
  };
  // <img src>, <image href> d'un dessin SVG, puis les fonds en CSS (style="" et <style>) ; jamais les scripts
  for (const [sel, attr] of [['img[src]', 'src'], ['image[href]', 'href'], ['image', 'xlink:href']]) {
    for (const el of doc.querySelectorAll(sel)) {
      const ref = el.getAttribute(attr) || '';
      const url = ref.startsWith('/files/') ? await inline(ref) : null;
      if (url) { el.setAttribute(attr, url); changed = true; }
    }
  }
  for (const el of doc.querySelectorAll('[style*="/files/"]')) {
    const css = el.getAttribute('style'); const out = await inlineCss(css);
    if (out !== css) { el.setAttribute('style', out); changed = true; }
  }
  for (const el of doc.querySelectorAll('style')) {
    const out = await inlineCss(el.textContent);
    if (out !== el.textContent) { el.textContent = out; changed = true; }
  }
  if (!changed) return source;
  const doctype = /^\s*<!doctype\b[^>]*>/i.exec(source)?.[0] || '';
  return doctype ? `${doctype}\n${doc.documentElement.outerHTML}` : doc.documentElement.outerHTML;
}
function htmlSlide(slide, html) {
  slide.classList.add('html-slide');
  const frame = h('iframe', { class: 'slide-frame', title: T('Diapo libre (HTML)'), sandbox: 'allow-scripts allow-popups allow-popups-to-escape-sandbox', referrerpolicy: 'no-referrer', loading: 'lazy', tabindex: '-1' });
  frame.width = FRAME_W; frame.height = FRAME_H;
  const onMsg = async (e) => {
    if (!frame.isConnected && !slide.isConnected) { window.removeEventListener('message', onMsg); return; }
    if (e.source !== frame.contentWindow || e.data?.type !== 'abm-slide-ready') return;
    const out = await inlineFiles(html);
    frame.contentWindow?.postMessage({ type: 'abm-slide', html: out }, '*');
    slide.dataset.drawn = '1';
  };
  window.addEventListener('message', onMsg);
  frame.src = '/view-frame/slide';
  slide.append(frame);
  frameObs?.observe(slide);
  return slide;
}

export function renderSlide(raw, { path, resolve, cls = '', allowHtml = true, onRunHtml = null } = {}) {
  const { opts: o0 } = slideOptions(raw);
  if (o0.html) {
    if (!allowHtml) {
      const slide = h('div', { class: `slide html-slide-blocked ${cls}`.trim() },
        h('p', { class: 'slide-empty', text: T('Diapo libre (HTML)') }),
        onRunHtml ? h('button', { type: 'button', class: 'btn small', text: T('Afficher la diapo HTML'), onclick: onRunHtml }) : null);
      applyLook(slide, o0);
      return slide;
    }
    const slide = h('div', { class: `slide ${cls}`.trim() });
    applyLook(slide, o0);
    return htmlSlide(slide, slideOptions(raw).body);
  }
  const { opts, md } = slideParts(raw);
  const cols = md.split(/\n[ \t]*\|\|\|[ \t]*\n/);
  const slide = h('div', { class: `slide ${cls}`.trim() });
  const inner = h('div', { class: 'slide-inner md' });
  if (cols.length > 1) {
    const first = cols[0];
    const m = /^(#{1,2} .*)\n/.exec(`${first}\n`);
    if (m) inner.append(renderMarkdown(m[1], { path, resolve, allowStyle: true }).fragment);
    const rest = m ? first.slice(m[0].length) : first;
    inner.append(h('div', { class: 'slide-cols' }, [rest, ...cols.slice(1)].map((c) => h('div', {}, renderMarkdown(c, { path, resolve, allowStyle: true }).fragment))));
  } else inner.append(renderMarkdown(md, { path, resolve, allowStyle: true }).fragment);
  const blocks = [...inner.children].filter((el) => el.tagName !== 'HR');
  // diapo de titre : un grand titre et une ou deux lignes de texte, sans liste ni tableau
  const isTitle = blocks.length && blocks.length <= 5 && blocks[0].tagName === 'H1' && blocks.slice(1).every((b) => b.tagName === 'P')
    && blocks.slice(1).reduce((n, b) => n + b.textContent.length, 0) < 240;
  const isQuote = blocks.length && blocks[0].tagName === 'BLOCKQUOTE';
  if (isTitle) slide.classList.add('title-slide');
  if (isQuote) slide.classList.add('quote-slide');
  if (!md.trim()) inner.append(h('p', { class: 'slide-empty', text: T('Diapo vide') }));
  applyLook(slide, opts);
  if (opts.image) {
    const p = resolve?.(String(opts.image), path);
    if (p) { slide.style.backgroundImage = `url("/files/${p.split('/').map(encodeURIComponent).join('/')}")`; slide.classList.add('has-bg', 'has-bg-img'); }
  }
  slide.append(inner);
  if (fitObs) fitObs.observe(slide);
  inner.querySelectorAll('img').forEach((img) => img.addEventListener('load', () => fitSlide(slide), { once: true }));
  return slide;
}

export function slidesEditor(mount, { path, content, onChange, resolve, onPresent, pickImage, dialog }) {
  let { fm, slides } = splitSlides(content);
  let cur = 0;
  const emit = () => onChange(joinSlides(fm, slides));

  const thumbs = h('div', { class: 'slide-thumbs', role: 'listbox', 'aria-label': T('Diapos') });
  const stage = h('div', { class: 'slide-stage' });
  const ta = h('textarea', { class: 'slide-src', 'aria-label': T('Texte de la diapo (Markdown)'), spellcheck: 'true', placeholder: `## ${T('Titre de la diapo')}\n\n- ${T('un point')}\n- ${T('un autre point')}` });
  const counter = h('span', { class: 'slide-counter' });

  const notesBox = h('div', { class: 'slide-notes', hidden: true });
  const drawStage = () => {
    stage.replaceChildren(renderSlide(slides[cur], { path, resolve }));
    counter.textContent = `${cur + 1} / ${slides.length}`;
    const { notes, header } = slideOptions(slides[cur]).opts.html ? { notes: '', header: '' } : slideParts(slides[cur]);
    notesBox.hidden = !notes && !header;
    notesBox.replaceChildren(
      header ? h('p', { class: 'slide-notes-head' }, ico('info', 'ic-s'), h('span', { text: T('L’en-tête de la note (citation avec liens et tags) n’apparaît pas sur la diapo.') })) : '',
      notes ? h('div', {}, h('b', { text: T('Notes de l’orateur') }), h('p', { text: notes })) : '');
  };
  const drawStageSoon = debounce(drawStage, 120);
  const drawThumb = (i) => {
    const b = h('button', { class: `thumb${i === cur ? ' on' : ''}`, type: 'button', role: 'option', 'aria-selected': String(i === cur), 'aria-label': `Diapo ${i + 1}`, draggable: isMobile() ? null : 'true', onclick: () => select(i) },
      h('span', { class: 'thumb-n', text: i + 1 }), renderSlide(slides[i], { path, resolve, cls: 'mini' }));
    b.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-slide', String(i)); b.classList.add('dragging'); });
    b.addEventListener('dragend', () => b.classList.remove('dragging'));
    b.addEventListener('dragover', (e) => { e.preventDefault(); b.classList.add('drop'); });
    b.addEventListener('dragleave', () => b.classList.remove('drop'));
    b.addEventListener('drop', (e) => {
      e.preventDefault(); b.classList.remove('drop');
      const from = Number(e.dataTransfer.getData('text/x-slide'));
      if (Number.isNaN(from) || from === i) return;
      const [s] = slides.splice(from, 1); slides.splice(i, 0, s); cur = i; emit(); drawAll();
    });
    return b;
  };
  const drawThumbs = () => { thumbs.replaceChildren(...slides.map((_, i) => drawThumb(i)), h('button', { class: 'thumb add', type: 'button', title: T('Nouvelle diapo'), 'aria-label': T('Nouvelle diapo'), onclick: (e) => addMenu(e.currentTarget) }, ico('plus'))); thumbs.children[cur]?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); };
  const refreshThumb = debounce(() => { const old = thumbs.children[cur]; if (old) old.replaceWith(drawThumb(cur)); }, 300);
  const drawAll = () => { ta.value = slides[cur]; drawStage(); drawThumbs(); };
  const select = (i) => { cur = Math.max(0, Math.min(slides.length - 1, i)); drawAll(); if (!isMobile()) ta.focus({ preventScroll: true }); };

  ta.addEventListener('input', () => { slides[cur] = ta.value; emit(); drawStageSoon(); refreshThumb(); });
  ta.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key === 'Enter') { e.preventDefault(); addSlide(TEMPLATES[1].md); }
    if (mod && e.key.toLowerCase() === 's') e.preventDefault();
    if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); select(cur + (e.key === 'ArrowDown' ? 1 : -1)); }
  });

  const addSlide = (md) => { slides.splice(cur + 1, 0, md); cur++; emit(); drawAll(); ta.focus(); ta.select(); };
  const addMenu = (anchor) => popover(anchor, TEMPLATES.map((t) => ({ label: t.label, icon: t.icon, run: () => addSlide(t.md) })));
  const dup = () => { slides.splice(cur + 1, 0, slides[cur]); cur++; emit(); drawAll(); };
  const del = () => { if (slides.length === 1) { slides[0] = ''; } else { slides.splice(cur, 1); cur = Math.min(cur, slides.length - 1); } emit(); drawAll(); };
  const moveBy = (d) => { const j = cur + d; if (j < 0 || j >= slides.length) return; [slides[cur], slides[j]] = [slides[j], slides[cur]]; cur = j; emit(); drawAll(); };
  const wrap = (before, after, ph) => () => {
    const { selectionStart: s, selectionEnd: e, value } = ta;
    const t = value.slice(s, e) || ph;
    ta.setRangeText(before + t + after, s, e, 'end'); ta.focus(); ta.dispatchEvent(new Event('input'));
  };
  const line = (prefix) => () => { const s = ta.selectionStart; const ls = ta.value.lastIndexOf('\n', s - 1) + 1; ta.setRangeText(prefix, ls, ls, 'end'); ta.focus(); ta.dispatchEvent(new Event('input')); };

  // Ajoute un bloc à la fin de la diapo affichée (depuis le menu du clic droit ou de l'appui long).
  const appendBlock = (md) => {
    const cur0 = slides[cur].replace(/\s+$/, '');
    slides[cur] = cur0 ? `${cur0}\n\n${md}` : md;
    emit(); drawAll();
  };
  const addImage = async () => {
    if (!pickImage) { appendBlock('![[image.png]]'); return; }
    const r = await pickImage();
    if (r?.markdown) appendBlock(r.markdown);
  };
  const settings = (i = cur) => slideSettings(i);
  const slideMenu = (i) => [
    { label: T('Paramètres de la diapo'), icon: 'gears', run: () => settings(i) },
    '-',
    { label: T('Nouvelle diapo après'), icon: 'plus', run: () => { cur = i; drawAll(); addMenu(thumbs.children[i] || stage); } },
    { label: T('Dupliquer la diapo'), icon: 'copy', run: () => { cur = i; dup(); } },
    { label: T('Monter la diapo'), icon: 'chevron-left', disabled: i === 0, run: () => { cur = i; moveBy(-1); } },
    { label: T('Descendre la diapo'), icon: 'chevron-right', disabled: i === slides.length - 1, run: () => { cur = i; moveBy(1); } },
    { label: isHiddenSlide(slides[i]) ? T('Afficher en présentation') : T('Masquer en présentation'), icon: isHiddenSlide(slides[i]) ? 'eye' : 'eye-off', run: () => { const { opts } = slideOptions(slides[i]); opts.cachee = !opts.cachee; slides[i] = setSlideOptions(slides[i], opts); cur = i; emit(); drawAll(); } },
    { label: T('Présenter à partir d’ici'), icon: 'multiples-screens', run: () => present(slides, i, { path, resolve }) },
    '-',
    { label: T('Supprimer la diapo'), icon: 'trash', danger: true, run: () => { cur = i; del(); } },
  ];
  contextMenu(thumbs, (_e, el) => slideMenu([...thumbs.children].indexOf(el)), { selector: '.thumb:not(.add)', label: T('Diapo') });
  contextMenu(stage, () => [
    { label: T('Ajouter une image'), icon: 'gallery', run: addImage },
    { label: T('Ajouter un titre'), icon: 'star', run: () => appendBlock(`## ${T('Titre')}`) },
    { label: T('Ajouter une liste'), icon: 'list', run: () => appendBlock(`- ${T('Premier point')}\n- ${T('Deuxième point')}`) },
    { label: T('Ajouter une citation'), icon: 'bookmark', run: () => appendBlock(`> ${T('Une phrase qui marque.')}`) },
    { label: T('Couper en deux colonnes'), icon: 'multiples-screens', run: () => appendBlock(`|||\n\n${T('Colonne de droite')}`) },
    '-',
    ...slideMenu(cur),
  ], { label: T('Diapo') });

  // Fenêtre des réglages : fond (couleur ou image), alignement, couleur du texte, diapo masquée.
  function slideSettings(i) {
    const { opts } = slideOptions(slides[i]);
    const color = h('input', { type: 'color', class: 'input color-in', value: COLOR_RE.test(opts.fond || '') && opts.fond.length === 7 ? opts.fond : '#1e293b', 'aria-label': T('Couleur de fond') });
    const useColor = h('input', { type: 'checkbox', checked: COLOR_RE.test(opts.fond || '') || null });
    color.addEventListener('input', () => { useColor.checked = true; });
    const img = h('input', { class: 'input', value: typeof opts.image === 'string' ? opts.image : '', placeholder: 'photo.jpg', 'aria-label': T('Image de fond') });
    const pickBtn = h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { const r = await pickImage?.(); if (r?.path) img.value = r.path; } }, ico('upload', 'ic-s'), h('span', { text: T('Choisir…') }));
    const sel = (name, value, choices) => h('select', { class: 'input', name }, choices.map(([v, l]) => h('option', { value: v, selected: v === value || null, text: l })));
    const align = sel('align', opts.align === 'centre' || opts.align === 'center' ? 'centre' : '', [['', T('À gauche')], ['centre', T('Centré')]]);
    const texte = sel('texte', opts.texte || '', [['', T('Automatique')], ['clair', T('Clair')], ['sombre', T('Foncé')]]);
    const hidden = h('input', { type: 'checkbox', checked: opts.cachee ? true : null });
    const font = sel('police', FONTS[String(opts.police || '').toLowerCase()] ? String(opts.police).toLowerCase() : '', [['', T('Celle du thème')], ['serif', T('Avec empattements')], ['mono', T('Machine à écrire')], ['arrondie', T('Arrondie')], ['manuscrite', T('Manuscrite')]]);
    const size = sel('taille', String(opts.taille || ''), [['', '100 %'], ['0.75', '75 %'], ['0.9', '90 %'], ['1.15', '115 %'], ['1.3', '130 %'], ['1.6', '160 %']]);
    const free = h('input', { type: 'checkbox', checked: opts.html ? true : null });
    const field = (label, ...kids) => h('div', { class: 'field' }, h('label', { text: label }), h('div', { class: 'row-inline' }, ...kids));
    const apply = () => {
      const next = { ...opts };
      next.fond = useColor.checked ? color.value : '';
      next.image = img.value.trim();
      next.align = align.value;
      next.texte = texte.value;
      next.cachee = hidden.checked;
      if (font.value || FONTS[String(opts.police || '').toLowerCase()]) next.police = font.value;
      next.taille = size.value;
      next.html = free.checked;
      if (free.checked && !opts.html && !slideOptions(slides[i]).body.trim()) slides[i] = setSlideOptions(`${HTML_STARTER}`, {});
      slides[i] = setSlideOptions(slides[i], next);
      cur = i; emit(); drawAll();
    };
    const body = [
      field(T('Couleur de fond'), h('label', { class: 'check' }, useColor, h('span', { text: T('Utiliser') })), color),
      field(T('Image de fond'), img, pickBtn),
      field(T('Alignement'), align),
      field(T('Couleur du texte'), texte),
      field(T('Police'), font),
      field(T('Taille du texte'), size),
      h('label', { class: 'check' }, free, h('span', { text: T('Diapo libre : HTML, CSS et JavaScript (dessins SVG, animations…)') })),
      h('label', { class: 'check' }, hidden, h('span', { text: T('Masquer cette diapo pendant la présentation') })),
    ];
    (dialog || fallbackDialog)(T('Paramètres de la diapo {n}', { n: i + 1 }), body, T('Appliquer'), apply);
  }
  const addBtn = tool(h('span', { class: 'tb-txt', text: '+ Diapo' }), T('Nouvelle diapo (Ctrl+Entrée)'), (e) => addMenu(e.currentTarget), { class: 'icon-btn tb wide' });
  const toolbar = h('div', { class: 'toolbar slides-toolbar', role: 'toolbar', 'aria-label': T('Présentation') },
    addBtn, tool('i:copy', T('Dupliquer la diapo'), dup), tool('i:trash', T('Supprimer la diapo'), del),
    tool(h('span', { class: 'tb-txt', text: '↑' }), T('Monter la diapo'), () => moveBy(-1)), tool(h('span', { class: 'tb-txt', text: '↓' }), T('Descendre la diapo'), () => moveBy(1)),
    sep(),
    tool(h('span', { class: 'tb-txt', text: 'H' }), T('Titre'), line('## ')), tool(h('b', { text: 'G' }), T('Gras'), wrap('**', '**', 'gras')), tool('i:list', T('Liste'), line('- ')),
    tool(h('span', { class: 'tb-txt', text: '||' }), T('Deux colonnes'), () => { ta.setRangeText('\n\n|||\n\n', ta.selectionStart, ta.selectionEnd, 'end'); ta.focus(); ta.dispatchEvent(new Event('input')); }),
    tool('i:gallery', T('Ajouter une image'), async () => {
      if (!pickImage) return wrap('![[', ']]', 'image.png')();
      const at = [ta.selectionStart, ta.selectionEnd];
      const r = await pickImage();
      if (!r?.markdown) return;
      const before = ta.value.slice(0, at[0]);
      ta.setRangeText(`${before && !before.endsWith('\n') ? '\n' : ''}${r.markdown}\n`, at[0], at[1], 'end');
      ta.dispatchEvent(new Event('input'));
    }),
    tool('i:gears', T('Paramètres de la diapo'), () => settings()),
    h('span', { class: 'grow' }), counter,
    h('button', { class: 'btn primary present-btn', type: 'button', onclick: () => present(slides, cur, { path, resolve }) }, ico('multiples-screens'), T('Présenter')));

  mount.replaceChildren(h('div', { class: 'slides-editor' }, toolbar, h('div', { class: 'slides-body' }, thumbs, h('div', { class: 'slides-main' }, stage, notesBox, ta))));
  drawAll();
  onPresent?.(() => present(slides, cur, { path, resolve }));
  return {
    get content() { return joinSlides(fm, slides); },
    setContent(text) { ({ fm, slides } = splitSlides(text)); cur = Math.min(cur, slides.length - 1); drawAll(); },
    settings,
    focus() { ta.focus(); },
    destroy() {},
  };
}

// Mode présentation plein écran : flèches, espace, clic, glisser du doigt, Échap pour sortir.
export function present(all, start = 0, { path, resolve }) {
  // les diapos masquées ne sont pas montrées ; on démarre sur la première visible à partir de « start »
  const shown = all.map((md, k) => [md, k]).filter(([md]) => !isHiddenSlide(md));
  const slides = shown.length ? shown.map(([md]) => md) : all;
  let i = Math.max(0, shown.findIndex(([, k]) => k >= start));
  if (!shown.length) i = Math.min(start, all.length - 1);
  const holder = h('div', { class: 'present-slide' });
  const bar = h('div', { class: 'present-bar' }, h('i'));
  const count = h('div', { class: 'present-count' });
  const close = h('button', { class: 'icon-btn present-close', type: 'button', 'aria-label': T('Quitter la présentation'), title: T('Quitter (Échap)') }, ico('cross'));
  const overlay = h('div', { class: 'present', role: 'dialog', 'aria-modal': 'true', 'aria-label': T('Présentation'), tabindex: '-1' }, holder, bar, count, close);
  const show = (dir = 0) => {
    const el = renderSlide(slides[i], { path, resolve, cls: dir > 0 ? 'enter-next' : dir < 0 ? 'enter-prev' : 'enter' });
    holder.replaceChildren(el);
    bar.firstChild.style.width = `${((i + 1) / slides.length) * 100}%`;
    count.textContent = `${i + 1} / ${slides.length}`;
  };
  const go = (d) => { const j = Math.max(0, Math.min(slides.length - 1, i + d)); if (j !== i) { i = j; show(d); } };
  const exit = () => {
    document.removeEventListener('keydown', onKey, true);
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    overlay.classList.add('out'); setTimeout(() => overlay.remove(), 220);
  };
  const onKey = (e) => {
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) { e.preventDefault(); go(1); }
    else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) { e.preventDefault(); go(-1); }
    else if (e.key === 'Home') { e.preventDefault(); i = 0; show(-1); }
    else if (e.key === 'End') { e.preventDefault(); i = slides.length - 1; show(1); }
    else if (e.key === 'Escape') { e.preventDefault(); exit(); }
    e.stopPropagation();
  };
  overlay.addEventListener('click', (e) => { if (e.target.closest('.present-close, a')) return; go(e.clientX > innerWidth / 3 ? 1 : -1); });
  close.addEventListener('click', exit);
  let x0 = null;
  overlay.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  overlay.addEventListener('touchend', (e) => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 50) { e.preventDefault(); go(dx < 0 ? 1 : -1); } x0 = null; });
  document.addEventListener('fullscreenchange', function onFs() { if (!document.fullscreenElement && document.body.contains(overlay) && overlay.dataset.fs) { document.removeEventListener('fullscreenchange', onFs); exit(); } });
  document.addEventListener('keydown', onKey, true);
  document.body.append(overlay);
  show();
  overlay.focus();
  if (overlay.requestFullscreen && !isMobile()) overlay.requestFullscreen().then(() => { overlay.dataset.fs = '1'; }).catch(() => {});
  if (slides.length === 1 && !slides[0].trim()) toast(T('Présentation vide'));
}

// Fenêtre simple, si l'appli ne fournit pas la sienne.
function fallbackDialog(title, body, okLabel, onOk) {
  const overlay = h('div', { class: 'overlay' });
  const close = () => { overlay.remove(); box.remove(); };
  const box = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('h3', { text: title }), ...body,
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, T('Annuler')),
      h('button', { class: 'btn primary', type: 'button', onclick: () => { onOk(); close(); } }, okLabel)));
  overlay.addEventListener('click', close);
  document.body.append(overlay, box);
}
