// Analyse d'une note Markdown : frontmatter YAML, titre, tags, [[wikilinks]], liens et images.
import YAML from 'yaml';

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

export function parseFrontmatter(text) {
  const m = FRONTMATTER_RE.exec(text);
  if (!m) return { data: {}, body: text };
  let data = {};
  try {
    const parsed = YAML.parse(m[1]);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed;
  } catch {
    // frontmatter invalide : on le garde comme du texte, sans métadonnées
    return { data: {}, body: text };
  }
  return { data, body: text.slice(m[0].length) };
}

// Retire les blocs de code et le code en ligne, pour ne pas y chercher de liens ni de tags.
export function stripCode(body) {
  return body
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, '')
    .replace(/`[^`\n]*`/g, '');
}

const WIKILINK_RE = /(!?)\[\[([^\[\]\n]+?)\]\]/g;
const MDLINK_RE = /(!?)\[([^\]\n]*)\]\(<?([^)\s>]+)>?(?:\s+"[^"]*")?\)/g;
const TAG_RE = /(^|[\s(,;])#([\p{L}\p{N}_][\p{L}\p{N}_\-/]*)/gu;

export function extractWikilinks(body) {
  const out = [];
  for (const m of stripCode(body).matchAll(WIKILINK_RE)) {
    const raw = m[2];
    const [targetPart, alias] = raw.split('|');
    const target = targetPart.split('#')[0].split('^')[0].trim();
    if (!target) continue;
    out.push({ target, alias: alias?.trim() || null, embed: m[1] === '!' });
  }
  return out;
}

// Liens Markdown classiques vers des fichiers locaux (pas les URL http).
export function extractMarkdownLinks(body) {
  const out = [];
  for (const m of stripCode(body).matchAll(MDLINK_RE)) {
    let href = m[3];
    if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#')) continue;
    href = href.split('#')[0].split('?')[0];
    try { href = decodeURIComponent(href); } catch { /* garde tel quel */ }
    if (!href) continue;
    out.push({ target: href, embed: m[1] === '!' });
  }
  return out;
}

// Un nombre pur (#12) ou une couleur (#fff, #4a6fa5, #4a6fa5cc) n'est pas un tag.
// Un mot en lettres a-f sans chiffre (#cafe, #bad) reste un tag.
// Un « tag » qui n'est qu'un nombre (#12) ou une couleur (#4a6fa5, #fff, #000000) n'en est pas un.
// Un mot fait de lettres a-f (#cafe, #facade) reste un tag, sauf une seule lettre répétée (#fff, #aaaaaa).
export function isRealTag(t) {
  if (/^\d+$/.test(t)) return false;
  if (/^(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(t) && (/\d/.test(t) || /^(.)\1+$/i.test(t))) return false;
  return true;
}

function normalizeTag(t) {
  return String(t).trim().replace(/^#/, '');
}

export function extractTags(data, body) {
  const tags = new Set();
  let fm = data?.tags ?? data?.tag;
  if (typeof fm === 'string') fm = fm.split(/[,\s]+/);
  if (Array.isArray(fm)) for (const t of fm) if (t != null && normalizeTag(t)) tags.add(normalizeTag(t));
  const text = stripCode(body).replace(/^#{1,6}\s.*$/gm, (line) => line.replace(/^#{1,6}\s/, ''));
  for (const m of text.matchAll(TAG_RE)) {
    if (!isRealTag(m[2])) continue;
    tags.add(m[2]);
  }
  return [...tags].sort((a, b) => a.localeCompare(b, 'fr'));
}

export function extractTitle(data, body, fallback) {
  if (typeof data?.title === 'string' && data.title.trim()) return data.title.trim();
  const h1 = /^#\s+(.+?)\s*#*\s*$/m.exec(stripCode(body));
  if (h1) return h1[1].trim();
  return fallback;
}

export function analyzeNote(text, fallbackTitle) {
  const { data, body } = parseFrontmatter(text);
  return {
    frontmatter: data,
    title: extractTitle(data, body, fallbackTitle),
    tags: extractTags(data, body),
    wikilinks: extractWikilinks(body),
    mdlinks: extractMarkdownLinks(body),
  };
}
