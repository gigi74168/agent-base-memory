// Rendu Markdown sûr : [[wikilinks]], ![[images]], #tags, images relatives, SVG en ligne, le tout nettoyé par DOMPurify.
import { T } from './i18n.js';
import { enc } from './api.js';

const IMG_EXT = /\.(png|jpe?g|gif|webp|avif|svg)$/i;
const TAG_RE = /(^|[\s(,;])#([\p{L}\p{N}_][\p{L}\p{N}_\-/]*)/gu;
const WEB_EXT = /\.html?$/i;
const MODEL_EXT = /\.(glb|gltf|obj|stl|3mf|ply)$/i;
// Un nombre pur (#12) ou une couleur (#fff, #4a6fa5) n'est pas un tag ; #cafe (sans chiffre) en reste un.
// Même règle que le serveur (src/markdown.js) : ni nombre, ni couleur hexadécimale.
export const isRealTag = (t) => !/^\d+$/.test(t) && !(/^(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(t) && (/\d/.test(t) || /^(.)\1+$/i.test(t)));

export function splitFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return { fm: null, body: text };
  return { fm: m[1], body: text.slice(m[0].length) };
}

// Résolution d'un lien, comme côté serveur : chemin exact, relatif, puis par nom de fichier.
export function makeResolver(notePaths, filePaths) {
  const byName = new Map();
  const add = (p) => {
    const n = p.split('/').pop().toLowerCase();
    const cur = byName.get(n);
    if (!cur || p.length < cur.length) byName.set(n, p);
  };
  notePaths.forEach(add); filePaths.forEach(add);
  const all = new Map([...notePaths, ...filePaths].map((p) => [p.toLowerCase(), p]));
  return (target, fromPath = '') => {
    let t = target.trim().replace(/\\/g, '/');
    if (!t) return null;
    const isFile = IMG_EXT.test(t) || (/\.[a-z0-9]{2,5}$/i.test(t) && !/\.md$/i.test(t));
    if (!isFile && !/\.md$/i.test(t)) t += '.md';
    const dir = fromPath.includes('/') ? fromPath.slice(0, fromPath.lastIndexOf('/')) : '';
    const cands = [];
    if (t.includes('/')) { cands.push(normalize(dir ? `${dir}/${t}` : t)); cands.push(normalize(t)); }
    else cands.push(dir ? `${dir}/${t}` : t);
    for (const c of cands) { const hit = all.get(c.toLowerCase()); if (hit) return hit; }
    return byName.get(t.split('/').pop().toLowerCase()) || null;
  };
}

function normalize(p) {
  const out = [];
  for (const part of p.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop(); else out.push(part);
  }
  return out.join('/');
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Transforme le texte hors des blocs de code.
function outsideCode(text, fn) {
  return text.split(/(^```[\s\S]*?^```[ \t]*$|^~~~[\s\S]*?^~~~[ \t]*$|`[^`\n]*`)/m).map((part, i) => (i % 2 ? part : fn(part))).join('');
}

let _marked = null;
function markedInstance() {
  if (_marked) return _marked;
  _marked = new window.marked.Marked({ gfm: true, breaks: false, async: false });
  _marked.use({ renderer: { checkbox({ checked }) { return `<span class="abm-task" data-checked="${checked ? 1 : 0}"></span> `; } } });
  return _marked;
}

// v0.17.8 : le résumé automatique (bloc <!-- abm-resume --> en bas de la note) s'affiche en carte
// bien visible en haut de la note, et plus en citation perdue tout en bas.
export const AUTO_SUM_RE = /\n*<!-- abm-resume v=[0-9a-f]{6,40} -->\n([\s\S]*?)\n<!-- \/abm-resume -->\n?/;
export function autoSummaryOf(text) {
  const m = String(text ?? '').match(AUTO_SUM_RE);
  if (!m) return '';
  return m[1].split('\n').map((l) => l.replace(/^>\s?/, '')).join('\n').replace(/^\s*\*\*[^*]{1,40}\*\*\s*:\s*/, '').trim();
}
function autoSummaryCard(summary) {
  const card = document.createElement('aside');
  card.className = 'auto-sum-card';
  card.dataset.autoSum = '';
  const head = document.createElement('div');
  head.className = 'auto-sum-head';
  head.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M12 2l1.8 5.4L19 9l-5.2 1.6L12 16l-1.8-5.4L5 9l5.2-1.6zM19 14l.9 2.6 2.6.9-2.6.9L19 21l-.9-2.6-2.6-.9 2.6-.9z"/></svg>';
  const b = document.createElement('b');
  b.textContent = T('Résumé IA');
  head.append(b);
  const body = document.createElement('div');
  body.className = 'auto-sum-text';
  body.innerHTML = window.DOMPurify.sanitize(markedInstance().parse(summary), { USE_PROFILES: { html: true }, FORBID_ATTR: ['style'], FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe'] });
  card.append(head, body);
  return card;
}

export function renderMarkdown(text, { path = '', resolve, allowStyle = false }) {
  const split = splitFrontmatter(text);
  const { fm } = split;
  const autoSum = autoSummaryOf(split.body);
  const body = autoSum ? split.body.replace(AUTO_SUM_RE, '\n') : split.body;
  let src = outsideCode(body, (part) => part
    .replace(/!\[\[([^\[\]\n|]+?)(?:\|([^\]\n]*))?\]\]/g, (_m, target, size) => {
      const r = resolve(target.split('#')[0], path);
      if (r && IMG_EXT.test(r)) {
        const w = size && /^\d+$/.test(size.trim()) ? ` width="${size.trim()}"` : '';
        return `<img src="/files/${enc(r)}" alt="${esc(target)}"${w} loading="lazy">`;
      }
      if (r && (WEB_EXT.test(r) || MODEL_EXT.test(r))) {
        const hgt = size && /^\d+$/.test(size.trim()) ? size.trim() : '';
        return `\n\n<div class="abm-embed" data-embed="${WEB_EXT.test(r) ? 'web' : 'model'}" data-target="${esc(r)}" data-size="${hgt}"></div>\n\n`;
      }
      if (r) return `<a class="wikilink" data-target="${esc(r)}">${esc(target)}</a>`;
      return `<span class="callout-missing">${esc(target)} (${esc(T('introuvable'))})</span>`;
    })
    .replace(/\[\[([^\[\]\n]+?)\]\]/g, (_m, inner) => {
      const [targetPart, alias] = inner.split('|');
      const target = targetPart.split('#')[0].trim();
      const r = resolve(target, path);
      const label = (alias || targetPart).trim();
      return r
        ? `<a class="wikilink" data-target="${esc(r)}">${esc(label)}</a>`
        : `<a class="wikilink missing" data-create="${esc(target)}" title="${esc(T('Cette note n\'existe pas encore : clique pour la créer'))}">${esc(label)}</a>`;
    })
    .replace(TAG_RE, (_m, pre, tag) => (!isRealTag(tag) ? _m : `${pre}<a class="tag" data-tag="${esc(tag)}">#${esc(tag)}</a>`)));

  const html = markedInstance().parse(src);
  const clean = window.DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true, svg: true, svgFilters: true },
    ADD_ATTR: ['data-target', 'data-create', 'data-tag', 'data-checked', 'data-embed', 'data-size', 'loading'],
    FORBID_TAGS: ['style', 'foreignObject', 'form', 'input', 'button', 'textarea', 'select', 'iframe', 'object', 'embed'],
    // Les diapos acceptent l'attribut style (mise en page libre) : elles sont enfermées dans leur cadre (contain).
    FORBID_ATTR: allowStyle ? [] : ['style'],
    ALLOW_DATA_ATTR: false,
  });
  // marked produit des cases à cocher : on les remet après le nettoyage, sans attribut dangereux
  const tpl = document.createElement('template');
  tpl.innerHTML = clean;
  const root = tpl.content;
  if (autoSum) {
    const card = autoSummaryCard(autoSum);
    const first = root.firstElementChild;
    if (first && /^H1$/.test(first.tagName)) first.after(card); else root.prepend(card);
  }
  // images relatives -> /files/…
  const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
  root.querySelectorAll('img[src]').forEach((img) => {
    const s = img.getAttribute('src');
    if (/^(https?:|data:|\/files\/|blob:)/i.test(s)) return;
    let decoded = s;
    try { decoded = decodeURIComponent(s); } catch { /* garde */ }
    const p = normalize(s.startsWith('/') ? decoded : (dir ? `${dir}/${decoded}` : decoded));
    img.setAttribute('src', `/files/${enc(p)}`);
    img.setAttribute('loading', 'lazy');
  });
  root.querySelectorAll('a[href]').forEach((a) => {
    const h = a.getAttribute('href');
    if (/^[a-z][a-z0-9+.-]*:/i.test(h)) { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener noreferrer'); return; }
    if (h.startsWith('#')) return;
    let decoded = h; try { decoded = decodeURIComponent(h.split('#')[0]); } catch { /* garde */ }
    const r = resolve(decoded.replace(/\.md$/i, ''), path);
    if (r) { a.classList.add('wikilink'); a.dataset.target = r; a.removeAttribute('href'); }
  });
  // pages web et modèles 3D intégrés : construits ici, après le nettoyage
  root.querySelectorAll('div.abm-embed[data-embed][data-target]').forEach((div) => {
    const target = div.dataset.target;
    const px = Math.min(Math.max(Number(div.dataset.size) || 0, 160), 1600);
    const fig = document.createElement('figure');
    fig.className = `embed-${div.dataset.embed}`;
    const cap = document.createElement('figcaption');
    const link = document.createElement('a');
    link.className = 'wikilink';
    link.dataset.target = target;
    link.textContent = target.split('/').pop();
    cap.append(link);
    if (div.dataset.embed === 'web') {
      const frame = document.createElement('iframe');
      frame.className = 'web-preview';
      frame.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads allow-forms allow-pointer-lock');
      frame.setAttribute('referrerpolicy', 'no-referrer');
      frame.setAttribute('loading', 'lazy');
      frame.title = target.split('/').pop();
      frame.src = `/view/${enc(target)}`;
      if (div.dataset.size) frame.style.height = `${px}px`;
      fig.append(frame, cap);
    } else {
      const holder = document.createElement('div');
      holder.className = 'model-embed';
      if (div.dataset.size) holder.style.height = `${px}px`;
      fig.append(holder, cap);
      import('./editors/model.js').then(({ embedModel }) => embedModel(holder, target)).catch(() => {});
    }
    div.replaceWith(fig);
  });
  // tâches : marked pose un repère, on le remplace par une vraie case (gérée par l'appli)
  root.querySelectorAll('span.abm-task').forEach((span, i) => {
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = span.dataset.checked === '1';
    box.dataset.task = String(i);
    box.setAttribute('aria-label', T('Tâche'));
    span.closest('li')?.classList.add('task');
    span.replaceWith(box);
  });
  return { fragment: root, frontmatter: fm };
}

// Coche/décoche la n-ième tâche dans le texte source.
export function toggleTask(text, index) {
  let i = -1;
  return text.replace(/^(\s*[-*+]\s+)\[( |x|X)\]/gm, (m, pre, v) => {
    i++;
    if (i !== index) return m;
    return `${pre}[${v === ' ' ? 'x' : ' '}]`;
  });
}
