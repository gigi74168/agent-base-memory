// Rendu Markdown sûr : [[wikilinks]], ![[images]], #tags, images relatives, SVG en ligne, le tout nettoyé par DOMPurify.
import { T } from './i18n.js';
import { enc } from './api.js';

const IMG_EXT = /\.(png|jpe?g|gif|webp|avif|svg)$/i;
const TAG_RE = /(^|[\s(,;])#([\p{L}\p{N}_][\p{L}\p{N}_\-/]*)/gu;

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

export function renderMarkdown(text, { path = '', resolve }) {
  const { fm, body } = splitFrontmatter(text);
  let src = outsideCode(body, (part) => part
    .replace(/!\[\[([^\[\]\n|]+?)(?:\|([^\]\n]*))?\]\]/g, (_m, target, size) => {
      const r = resolve(target.split('#')[0], path);
      if (r && IMG_EXT.test(r)) {
        const w = size && /^\d+$/.test(size.trim()) ? ` width="${size.trim()}"` : '';
        return `<img src="/files/${enc(r)}" alt="${esc(target)}"${w} loading="lazy">`;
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
    .replace(TAG_RE, (_m, pre, tag) => (/^\d+$/.test(tag) ? _m : `${pre}<a class="tag" data-tag="${esc(tag)}">#${esc(tag)}</a>`)));

  const html = markedInstance().parse(src);
  const clean = window.DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true, svg: true, svgFilters: true },
    ADD_ATTR: ['data-target', 'data-create', 'data-tag', 'data-checked', 'loading'],
    FORBID_TAGS: ['style', 'foreignObject', 'form', 'input', 'button', 'textarea', 'select', 'iframe', 'object', 'embed'],
    FORBID_ATTR: ['style'],
    ALLOW_DATA_ATTR: false,
  });
  // marked produit des cases à cocher : on les remet après le nettoyage, sans attribut dangereux
  const tpl = document.createElement('template');
  tpl.innerHTML = clean;
  const root = tpl.content;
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
