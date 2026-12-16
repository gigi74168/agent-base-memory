// Éditeur de présentations (.slides.md) : une note Markdown, une diapo par bloc séparé par « --- ».
import { T, LOCALE } from '../i18n.js';
import { h, ico, isMobile, toast, debounce } from '../ui.js';
import { renderMarkdown, splitFrontmatter } from '../md.js';
import { tool, sep, popover } from './common.js';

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

// Rend une diapo : titre seul = diapo de titre centrée ; « ||| » = deux colonnes.
export function renderSlide(md, { path, resolve, cls = '' } = {}) {
  const cols = md.split(/\n[ \t]*\|\|\|[ \t]*\n/);
  const slide = h('div', { class: `slide ${cls}`.trim() });
  const inner = h('div', { class: 'slide-inner md' });
  if (cols.length > 1) {
    const first = cols[0];
    const m = /^(#{1,2} .*)\n/.exec(`${first}\n`);
    if (m) inner.append(renderMarkdown(m[1], { path, resolve }).fragment);
    const rest = m ? first.slice(m[0].length) : first;
    inner.append(h('div', { class: 'slide-cols' }, [rest, ...cols.slice(1)].map((c) => h('div', {}, renderMarkdown(c, { path, resolve }).fragment))));
  } else inner.append(renderMarkdown(md, { path, resolve }).fragment);
  const blocks = [...inner.children].filter((el) => el.tagName !== 'HR');
  const isTitle = blocks.length && blocks.length <= 3 && blocks[0].tagName === 'H1';
  const isQuote = blocks.length && blocks[0].tagName === 'BLOCKQUOTE';
  if (isTitle) slide.classList.add('title-slide');
  if (isQuote) slide.classList.add('quote-slide');
  if (!md.trim()) inner.append(h('p', { class: 'slide-empty', text: T('Diapo vide') }));
  slide.append(inner);
  return slide;
}

export function slidesEditor(mount, { path, content, onChange, resolve, onPresent }) {
  let { fm, slides } = splitSlides(content);
  let cur = 0;
  const emit = () => onChange(joinSlides(fm, slides));

  const thumbs = h('div', { class: 'slide-thumbs', role: 'listbox', 'aria-label': T('Diapos') });
  const stage = h('div', { class: 'slide-stage' });
  const ta = h('textarea', { class: 'slide-src', 'aria-label': T('Texte de la diapo (Markdown)'), spellcheck: 'true', placeholder: `## ${T('Titre de la diapo')}\n\n- ${T('un point')}\n- ${T('un autre point')}` });
  const counter = h('span', { class: 'slide-counter' });

  const drawStage = () => { stage.replaceChildren(renderSlide(slides[cur], { path, resolve })); counter.textContent = `${cur + 1} / ${slides.length}`; };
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

  const addBtn = tool(h('span', { class: 'tb-txt', text: '+ Diapo' }), T('Nouvelle diapo (Ctrl+Entrée)'), (e) => addMenu(e.currentTarget), { class: 'icon-btn tb wide' });
  const toolbar = h('div', { class: 'toolbar slides-toolbar', role: 'toolbar', 'aria-label': T('Présentation') },
    addBtn, tool('i:copy', T('Dupliquer la diapo'), dup), tool('i:trash', T('Supprimer la diapo'), del),
    tool(h('span', { class: 'tb-txt', text: '↑' }), T('Monter la diapo'), () => moveBy(-1)), tool(h('span', { class: 'tb-txt', text: '↓' }), T('Descendre la diapo'), () => moveBy(1)),
    sep(),
    tool(h('span', { class: 'tb-txt', text: 'H' }), T('Titre'), line('## ')), tool(h('b', { text: 'G' }), T('Gras'), wrap('**', '**', 'gras')), tool('i:list', T('Liste'), line('- ')),
    tool(h('span', { class: 'tb-txt', text: '||' }), T('Deux colonnes'), () => { ta.setRangeText('\n\n|||\n\n', ta.selectionStart, ta.selectionEnd, 'end'); ta.focus(); ta.dispatchEvent(new Event('input')); }),
    tool('i:gallery', T('Image ([[image]])'), wrap('![[', ']]', 'image.png')),
    h('span', { class: 'grow' }), counter,
    h('button', { class: 'btn primary present-btn', type: 'button', onclick: () => present(slides, cur, { path, resolve }) }, ico('multiples-screens'), T('Présenter')));

  mount.replaceChildren(h('div', { class: 'slides-editor' }, toolbar, h('div', { class: 'slides-body' }, thumbs, h('div', { class: 'slides-main' }, stage, ta))));
  drawAll();
  onPresent?.(() => present(slides, cur, { path, resolve }));
  return {
    get content() { return joinSlides(fm, slides); },
    setContent(text) { ({ fm, slides } = splitSlides(text)); cur = Math.min(cur, slides.length - 1); drawAll(); },
    focus() { ta.focus(); },
    destroy() {},
  };
}

// Mode présentation plein écran : flèches, espace, clic, glisser du doigt, Échap pour sortir.
export function present(slides, start = 0, { path, resolve }) {
  let i = start;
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
