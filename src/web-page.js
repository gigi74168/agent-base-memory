// Page web → texte propre pour l'IA (v0.18.5) : le contenu principal seulement (ni menus, ni scripts, ni
// texte caché), le titre, la date, les liens utiles, puis un découpage en parties ou une recherche de passages.
// Un petit analyseur HTML tolérant, sans dépendance et sans récursion : les pages viennent de n'importe où.
import { fetchPage } from './web-guard.js';

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', eacute: 'é', egrave: 'è', ecirc: 'ê', euml: 'ë', agrave: 'à', acirc: 'â', auml: 'ä', ccedil: 'ç', icirc: 'î', iuml: 'ï', ocirc: 'ô', ouml: 'ö', ugrave: 'ù', ucirc: 'û', uuml: 'ü', ntilde: 'ñ', szlig: 'ß', oelig: 'œ', aelig: 'æ', laquo: '«', raquo: '»', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', bdquo: '„', hellip: '…', mdash: '—', ndash: '–', middot: '·', bull: '•', euro: '€', pound: '£', yen: '¥', cent: '¢', copy: '©', reg: '®', trade: '™', deg: '°', plusmn: '±', times: '×', divide: '÷', frac12: '½', frac14: '¼', sup2: '²', sup3: '³', rarr: '→', larr: '←', thinsp: ' ', ensp: ' ', emsp: ' ', shy: '', zwnj: '', zwj: '', aacute: 'á', iacute: 'í', oacute: 'ó', uacute: 'ú', igrave: 'ì', ograve: 'ò', atilde: 'ã', otilde: 'õ', aring: 'å', oslash: 'ø', iexcl: '¡', iquest: '¿', ordm: 'º', ordf: 'ª', sect: '§', para: '¶', micro: 'µ', sup1: '¹', frac34: '¾', permil: '‰', minus: '−', le: '≤', ge: '≥', ne: '≠', asymp: '≈', infin: '∞', uarr: '↑', darr: '↓', harr: '↔', check: '✓', lsaquo: '‹', rsaquo: '›', sbquo: '‚', dagger: '†', prime: '′', Prime: '″', numsp: ' ', emsp13: ' ', nbhy: '-' };
for (const [k, up] of [['eacute', 'É'], ['egrave', 'È'], ['ecirc', 'Ê'], ['agrave', 'À'], ['acirc', 'Â'], ['ccedil', 'Ç'], ['ocirc', 'Ô'], ['icirc', 'Î'], ['ucirc', 'Û'], ['ouml', 'Ö'], ['uuml', 'Ü'], ['auml', 'Ä'], ['oelig', 'Œ']]) ENT[k[0].toUpperCase() + k.slice(1)] = up;
// &#146; et ses voisins : du windows-1252 écrit en nombres, que tous les navigateurs corrigent
const CP1252 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';
const codePoint = (n) => (n >= 0x80 && n <= 0x9f ? CP1252[n - 0x80] : n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '');
export const decodeEntities = (s) => String(s).replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z][a-z0-9]{1,30}));?/gi, (m, x, d, name) => (x ? codePoint(parseInt(x, 16)) : d ? codePoint(Number(d)) : ENT[name] ?? m));
// caractères invisibles : ils servent surtout à cacher des consignes dans une page
const INVISIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]|[\u{e0000}-\u{e007f}]/gu;
export const visible = (s) => String(s).replace(INVISIBLE, '');
const flat = (s) => visible(decodeEntities(s)).replace(/\s+/g, ' ').trim();

const VOID = new Set('area base br col embed hr img input link meta source track wbr'.split(' '));
const RAW = new Set(['script', 'style', 'textarea', 'title', 'noscript', 'template', 'iframe', 'xmp', 'noembed', 'noframes']);
const DROP = new Set('script style noscript template iframe svg math canvas object embed audio video nav footer aside button select option input textarea dialog menu head form'.split(' '));
const BLOCK = new Set('p div section article main header ul ol dl dt dd table thead tbody tfoot tr blockquote figure figcaption details summary address fieldset hr h1 h2 h3 h4 h5 h6 li pre'.split(' '));
const JUNK = /(?:^|[\s_-])(?:nav|navbar|navigation|menu|dropdown|sidebar|breadcrumbs?|footer|cookies?|consent|gdpr|banner|advert(?:isement)?s?|ads?|promo|sponsor(?:ed)?|share|sharing|social|newsletter|subscribe|related|recommended|popup|modal|toolbar|pagination|skip-link|sr-only|visually-hidden|screen-reader-text|noprint|mw-editsection|toc|navbox|reflist|linenos|linenodiv|line-numbers|gutter|hash-link|headerlink|anchorjs-link|heading-anchor)(?:$|[\s_-])/i;
const JUNK_ROLE = /^(?:navigation|banner|contentinfo|complementary|search|dialog|alertdialog|menu|menubar|toolbar)$/i;
// encadré d'une doc ou fiche d'un wiki écrits en <aside> : du contenu, pas une colonne de côté
const KEEP_ASIDE = /(?:admonition|callout|infobox|starlight-aside|(?:^|[\s_-])(?:note|tip|warning|caution|danger|important|info)(?:$|[\s_-]))/i;
const COMMENTS = /(?:^|\s)(?:comments?|comments-area|comment-?list|comments-section|commentaires|disqus_thread)(?:$|\s)/i;
// une balise qui en ferme une autre restée ouverte
const CLOSES = { li: ['li'], dt: ['dt', 'dd'], dd: ['dt', 'dd'], tr: ['tr', 'td', 'th'], td: ['td', 'th'], th: ['td', 'th'], option: ['option'] };
const SCOPE = new Set(['ul', 'ol', 'dl', 'table', 'body']);
const MAX_DEPTH = 200;
const MAX_NODES = 120_000;

function attrsOf(s) {
  const out = {};
  for (const m of s.slice(0, 6000).matchAll(/([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g)) {
    const k = m[1].toLowerCase();
    if (!(k in out)) out[k] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return out;
}

// Arbre léger : { tag, attrs, kids: [nœud | texte] }. Chaque caractère n'est lu qu'une fois.
export function parseHtml(html) {
  const src = String(html || '');
  const root = { tag: '#root', attrs: {}, kids: [] };
  const meta = []; // <meta>, <title>, <base>, données JSON-LD
  const stack = [root];
  let nodes = 0;
  let i = 0;
  const top = () => stack[stack.length - 1];
  const text = (t) => { if (t) top().kids.push(t); };
  while (i < src.length && nodes < MAX_NODES) {
    const lt = src.indexOf('<', i);
    if (lt === -1) { text(src.slice(i)); break; }
    if (lt > i) text(src.slice(i, lt));
    const c = src[lt + 1];
    if (src.startsWith('<!--', lt)) { const e = src.indexOf('-->', lt + 4); if (e === -1) break; i = e + 3; continue; }
    if (c === '!' || c === '?') { const e = src.indexOf('>', lt); if (e === -1) break; i = e + 1; continue; }
    const name = src.slice(lt, lt + 40).match(/^<(\/?)([a-z][a-z0-9:-]*)/i);
    if (!name) { text('<'); i = lt + 1; continue; }
    // fin de la balise, en sautant les valeurs entre guillemets
    let e = lt + name[0].length;
    for (let q = ''; e < src.length; e++) {
      const ch = src[e];
      if (q) { if (ch === q) q = ''; } else if (ch === '>') break;
      else if ((ch === '"' || ch === "'") && /[=\s]/.test(src[e - 1])) q = ch;
    }
    if (e >= src.length) break;
    const tag = name[2].toLowerCase();
    i = e + 1;
    nodes++;
    if (name[1]) {
      for (let k = stack.length - 1; k > 0; k--) if (stack[k].tag === tag) { stack.length = k; break; }
      continue;
    }
    const attrs = attrsOf(src.slice(lt + name[0].length, e));
    if (tag === 'meta' || tag === 'base') { meta.push({ tag, attrs }); continue; }
    if (RAW.has(tag)) {
      const re = new RegExp(`</${tag}(?=[\\s>/])`, 'gi');
      re.lastIndex = i;
      const m = re.exec(src);
      const body = src.slice(i, m ? m.index : src.length);
      if (tag === 'title' || (tag === 'script' && /ld\+json/i.test(attrs.type || ''))) meta.push({ tag, attrs, body: body.slice(0, 200_000) });
      if (!m) break;
      const gt = src.indexOf('>', m.index);
      if (gt === -1) break;
      i = gt + 1;
      continue;
    }
    const closes = CLOSES[tag];
    if (closes) for (let k = stack.length - 1; k > 0 && !SCOPE.has(stack[k].tag); k--) if (closes.includes(stack[k].tag)) { stack.length = k; break; }
    if (BLOCK.has(tag) && top().tag === 'p') stack.length--;
    // </head> est facultatif : le début du corps le ferme
    if (tag === 'body' || BLOCK.has(tag)) { const k = stack.findIndex((x) => x.tag === 'head'); if (k > 0) stack.length = k; }
    const node = { tag, attrs, kids: [] };
    top().kids.push(node);
    if (!VOID.has(tag) && !/\/\s*$/.test(src.slice(Math.max(lt, e - 3), e)) && stack.length < MAX_DEPTH) stack.push(node);
  }
  return { root, meta };
}

const hidden = (a) => 'hidden' in a || /^true$/i.test(a['aria-hidden'] || '') || /(?:display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?:px|em|rem|%)?\s*(?:;|$))/i.test(a.style || '');
const faded = (a) => /opacity\s*:\s*0(?:\.0+)?\s*(?:;|$)/i.test(a.style || '');
// à jeter à coup sûr, ou d'après le nom de sa classe (à vérifier : « has-sidebar » peut être toute la page)
const hard = (n) => (DROP.has(n.tag) && !(n.tag === 'form' && bigForm(n)) && !(n.tag === 'aside' && KEEP_ASIDE.test(n.attrs.class || ''))) || hidden(n.attrs) || JUNK_ROLE.test(n.attrs.role || '');
const soft = (n) => !['body', 'html', 'main', 'article'].includes(n.tag) && JUNK.test(`${n.attrs.class || ''} ${n.attrs.id || ''}`.slice(0, 400));
// certains sites (ASP.NET) mettent toute la page dans un formulaire
const bigForm = (n) => n.kids.some((k) => typeof k === 'object' && ['main', 'article', 'section', 'div', 'table'].includes(k.tag));

// Longueur de texte et de texte de liens de chaque nœud (parcours en pile : pas de récursion), et ce qui
// est à jeter (n.drop). Un bloc au nom suspect mais qui porte une bonne part du texte est gardé.
const own = (n) => n.len - n.link;
const textOf = (n, max = 200) => { let t = ''; const todo = [n]; while (todo.length && t.length < max) { const x = todo.pop(); if (typeof x === 'string') t += ` ${x}`; else for (let i = x.kids.length - 1; i >= 0; i--) todo.push(x.kids[i]); } return flat(t.slice(0, max)); };
const commentTitle = (n) => {
  let seen = 0;
  const todo = [n];
  while (todo.length && seen++ < 12) { const x = todo.pop(); if (/^h[2-5]$/.test(x.tag)) return /comment|réaction|avis des lecteurs/i.test(textOf(x)); for (let i = x.kids.length - 1; i >= 0; i--) if (typeof x.kids[i] === 'object') todo.push(x.kids[i]); }
  return false;
};
const linky = (n, all) => ['td', 'div', 'ul', 'ol', 'table', 'section', 'p'].includes(n.tag) && n.anchors > 3 && n.link > 0.8 * n.len && n.len < 0.25 * all;
// easy : deuxième essai, quand le premier n'a presque rien gardé (page qui apparaît en fondu, noms de classes trompeurs)
function measure(root, easy = false) {
  const order = [];
  const todo = [root];
  while (todo.length) { const n = todo.pop(); n.drop = hard(n) || (!easy && faded(n.attrs)); order.push(n); for (const k of n.kids) if (typeof k === 'object') todo.push(k); }
  const count = () => {
    for (let i = order.length - 1; i >= 0; i--) {
      const n = order[i];
      n.len = 0; n.link = 0; n.anchors = 0;
      if (n.drop) continue;
      for (const k of n.kids) {
        if (typeof k === 'string') n.len += k.trim().length;
        else { n.len += k.len; n.link += k.link; n.anchors += k.anchors; }
      }
      if (n.tag === 'a') { n.link = n.len; n.anchors = 1; }
    }
  };
  count();
  const all = own(root);
  if (!easy) {
    for (const n of order) if (!n.drop && soft(n) && own(n) < 0.3 * all) n.drop = true;
    // les commentaires sous un article (« 12 commentaires »), pas les réponses d'un forum
    for (const n of order) if (!n.drop && COMMENTS.test(`${n.attrs.class || ''} ${n.attrs.id || ''}`) && own(n) < 0.6 * all && commentTitle(n)) n.drop = true;
  }
  count();
  return order;
}

// Le cœur de la page : <article>, <main> ou l'équivalent s'il porte l'essentiel du texte, sinon le <body>.
function mainNode(root, easy) {
  const order = measure(root, easy);
  const all = own(root);
  const best = (test) => order.filter(test).sort((a, b) => own(b) - own(a))[0];
  const main = best((n) => n.tag === 'main' || /^main$/i.test(n.attrs.role || ''));
  const within = main && own(main) > 200 ? main : null;
  const article = best((n) => n.tag === 'article' || /articleBody/i.test(n.attrs.itemprop || ''));
  // un seul grand article : lui ; plusieurs petits (une liste de brèves) : toute la zone principale
  if (article && own(article) > 200 && own(article) > 0.5 * own(within || root)) return article;
  if (within) return within;
  const body = best((n) => /^(?:content|main|main-content|mw-content-text|article|post|bodyContent)$/i.test(n.attrs.id || '') || /(?:^|\s)(?:entry-content|post-content|article-body|article-content|markdown-body)(?:\s|$)/i.test(n.attrs.class || ''));
  if (body && own(body) > 200 && own(body) > 0.4 * all) return body;
  for (const n of order) if (n.tag === 'header') n.drop = true; // l'en-tête du site
  // ni zone principale ni article : les colonnes de liens (le menu d'une vieille page en tableaux) s'en vont
  if (all > 300) for (const n of order) if (linky(n, all)) n.drop = true;
  return root;
}

// Un tableau de données (par opposition à un tableau de mise en page, ou à du code numéroté) : en-têtes, ni tableau
// ni bloc de code dedans, cases courtes. Ses cases tiennent sur une ligne.
function dataTable(t) {
  let th = false; let cells = 0; let len = 0;
  const todo = [...t.kids];
  while (todo.length) {
    const n = todo.pop();
    if (typeof n === 'string') { len += n.trim().length; continue; }
    if (n.drop) continue;
    if (n.tag === 'table' || n.tag === 'pre') return false;
    if (n.tag === 'th' || n.tag === 'thead' || n.tag === 'caption') th = true;
    if (n.tag === 'td' || n.tag === 'th') cells++;
    for (const k of n.kids) todo.push(k);
  }
  return cells > 1 && len / cells < (th ? 600 : 150);
}

// Texte lisible : titres « ## », listes « - », cellules « | », code gardé tel quel ; et les liens rencontrés.
function render(node, base) {
  const links = [];
  const parts = [];
  const put = (t) => parts.push(t);
  const todo = [{ n: node, pre: false, cell: false }];
  while (todo.length) {
    const it = todo.pop();
    if (it.end) { it.end(); continue; }
    const { n, pre, cell } = it;
    if (typeof n === 'string') { put(pre ? visible(decodeEntities(n)).replace(/\r?\n/g, '\u0001').replace(/ /g, '\u0002').replace(/\t/g, '\u0003') : visible(decodeEntities(n)).replace(/\s+/g, ' ')); continue; }
    if (n !== node && n.drop) continue;
    // appel de note « [1] » : il se confondrait avec nos numéros de source
    if (n.tag === 'sup' && (/(?:^|\s)reference(?:\s|$)/.test(n.attrs.class || '') || /^\[?\s*(?:\d{1,3}|[a-z]|note \d+)\s*\]$/i.test(textOf(n, 40)))) continue;
    if (n.tag === 'a' && /^(?:¶|#|§|🔗)?$/u.test(textOf(n, 10)) && /^#/.test(n.attrs.href || '')) continue;
    if (n.tag === 'table' && n.data === undefined) n.data = dataTable(n);
    const h = n.tag.match(/^h([1-6])$/);
    const isPre = pre || n.tag === 'pre';
    let after = '';
    if (n.tag === 'br') { put(pre ? '\u0001' : cell ? ' ' : '\n'); continue; }
    if (n.tag === 'img') { if (/math|tex|latex/i.test(n.attrs.class || '') && n.attrs.alt) put(` ${n.attrs.alt.slice(0, 500)} `); continue; } // une formule
    if (cell && n.tag !== 'code' && !['td', 'th', 'tr'].includes(n.tag)) { if (BLOCK.has(n.tag)) { put(' '); after = ' '; } } else if (n.tag === 'del' || n.tag === 's') { put('~~'); after = '~~'; } else if (n.tag === 'time') { put(' '); after = ' '; } else if (h) { put(`\n\n${'#'.repeat(Math.max(2, Number(h[1])))} `); after = '\n\n'; } else if (n.tag === 'li') put('\n- ');
    else if (n.tag === 'pre' && !pre) { put('\n\n```\u0001'); after = '\u0001```\n\n'; } else if (n.tag === 'td' || n.tag === 'th') after = ' | ';
    else if (n.tag === 'tr' || n.tag === 'dt' || n.tag === 'dd') put('\n');
    else if (n.tag === 'code' && !pre) { put('`'); after = '`'; } else if (BLOCK.has(n.tag)) { put('\n\n'); after = '\n\n'; }
    const from = parts.length;
    todo.push({ end: () => {
      if (n.tag === 'a' && n.attrs.href && links.length < 400) {
        const label = parts.slice(from).join('').replace(/[\u0001-\u0003\s]+/g, ' ').trim();
        try {
          const u = new URL(n.attrs.href.trim(), base);
          u.hash = '';
          if (/^https?:$/.test(u.protocol) && !u.username && !u.password && label.length > 2 && u.href !== base) links.push({ url: u.href, label: label.slice(0, 120) });
        } catch { /* lien illisible */ }
      }
      if (after) put(after);
    } });
    for (let k = n.kids.length - 1; k >= 0; k--) todo.push({ n: n.kids[k], pre: isPre, cell: cell || (n.data === true) });
  }
  return { text: tidy(parts.join('')), links };
}
// \u0001, \u0002, \u0003 : saut de ligne, espace et tabulation d'un bloc de code, à garder tels quels
const trimPipes = (l) => { let e = l.length; while (e > 0 && (l[e - 1] === '|' || l[e - 1] === ' ')) e--; return l.slice(0, e); };
const tidy = (t) => t.split('\n').map((l) => trimPipes(l.replace(/[ \t\u00a0]+/g, ' ').trim()))
  .join('\n').replace(/^(-|#{2,6})\n+(?=[^\s#-])/gm, '$1 ').split('\n').filter((l) => !/^(?:-|#{2,6}|`{1,2}|~~~~)$/.test(l))
  .join('\n').replace(/\n{3,}/g, '\n\n').replace(/^(- .*)\n\n(?=- )/gm, '$1\n').replace(/\u0001+```/g, '\u0001```').replace(/\u0001/g, '\n').replace(/\u0002/g, ' ').replace(/\u0003/g, '\t').trim();

// ---------- date ----------
const MONTHS = { janvier: 1, 'février': 2, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, 'août': 8, aout: 8, septembre: 9, octobre: 10, novembre: 11, 'décembre': 12, decembre: 12, jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12, enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, octubre: 10, noviembre: 11, diciembre: 12, gennaio: 1, febbraio: 2, aprile: 4, maggio: 5, giugno: 6, luglio: 7, settembre: 9, ottobre: 10, dicembre: 12, januar: 1, februar: 2, märz: 3, juni: 6, juli: 7, oktober: 10, dezember: 12, january: 1, february: 2, march: 3, april: 4, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
const day = (y, m, d) => {
  const t = Date.UTC(y, m - 1, d);
  const x = new Date(t);
  return y >= 1990 && x.getUTCMonth() === m - 1 && x.getUTCDate() === d && t < Date.now() + 2 * 86400_000 ? x.toISOString().slice(0, 10) : '';
};
// Une date écrite n'importe comment → « 2026-03-12 » ('' si ce n'en est pas une, ou si elle est dans le futur).
export function toDay(v) {
  const s = String(v || '').slice(0, 200);
  let m = s.match(/\b((?:19|20)\d{2})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return day(+m[1], +m[2], +m[3]);
  m = s.match(/\b((?:19|20)\d{2})(\d{2})(\d{2})\b/);
  if (m) return day(+m[1], +m[2], +m[3]);
  m = s.match(/\b(\d{1,2})(?:er|st|nd|rd|th|\.)?\s+(?:de\s+)?([a-zà-ÿ]{3,10})\.?,?\s+(?:de\s+)?((?:19|20)\d{2})\b/i);
  if (m && MONTHS[m[2].toLowerCase()]) return day(+m[3], MONTHS[m[2].toLowerCase()], +m[1]);
  m = s.match(/\b([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+((?:19|20)\d{2})\b/i);
  if (m && MONTHS[m[1].toLowerCase()]) return day(+m[3], MONTHS[m[1].toLowerCase()], +m[2]);
  return '';
}
// Date dans une adresse d'article : /2026/03/12/ ou /2026-03-12-titre
export const dayFromUrl = (u) => { const m = String(u).match(/[/_-]((?:19|20)\d{2})[/-](\d{2})[/-](\d{2})(?:[/_-]|$)/); return m ? day(+m[1], +m[2], +m[3]) : ''; };

// « Publié le 16 juillet 2026 », « Dernière mise à jour : 02/06/2026 », « Posted on May 20, 2026 » dans le texte.
const WRITTEN = /(publié|publiée|mis en ligne|paru|posté|posted|published|publicado|pubblicato|(?:dernière )?(?:mise? à jour|modification)|modifiée?|last (?:updated|modified)|updated|actualizado|aggiornato)[^\d<>]{0,45}?((?:\d{1,2}(?:er|\.)?\s+(?:de\s+)?[a-zà-ÿ]{3,10}\.?,?\s+(?:de\s+)?|[a-z]{3,9}\.?\s+\d{1,2},?\s+)(?:19|20)\d{2}|\d{1,2}[/.]\d{1,2}[/.](?:19|20)\d{2}|(?:19|20)\d{2}-\d{2}-\d{2})/giu;
function writtenDates(root) {
  const text = textOf(root, 300_000);
  let date = ''; let updated = '';
  // en tête ou en pied de page : au milieu, c'est la date d'autre chose
  for (const part of text.length > 9000 ? [text.slice(0, 5000), text.slice(-3000)] : [text]) {
    for (const m of part.matchAll(WRITTEN)) {
      const num = m[2].match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/);
      // 05/06/2026 : jour d'abord, sauf sur une page en anglais où on ne peut pas savoir
      const english = /^(?:posted|published|last|updated)/i.test(m[1]);
      const d = num ? (english && +num[1] <= 12 && +num[2] <= 12 && num[1] !== num[2] ? '' : +num[2] > 12 ? day(+num[3], +num[1], +num[2]) : day(+num[3], +num[2], +num[1])) : toDay(m[2]);
      if (!d) continue;
      if (/jour|modif|updated|actualizado|aggiornato/i.test(m[1])) updated ||= d; else date ||= d;
    }
  }
  return { date, updated };
}

function datesOf(meta, root) {
  let pub = ''; let mod = '';
  const ld = meta.filter((m) => m.tag === 'script').map((m) => m.body).join('\n');
  pub = toDay(ld.match(/"datePublished"\s*:\s*"([^"]{4,60})"/)?.[1]);
  mod = toDay(ld.match(/"dateModified"\s*:\s*"([^"]{4,60})"/)?.[1]);
  for (const { attrs: a } of meta.filter((m) => m.tag === 'meta')) {
    const k = (a.property || a.name || a.itemprop || a['http-equiv'] || '').toLowerCase();
    if (!pub && /^(?:article:published_time|og:published_time|date|datepublished|dc\.date(?:\.issued)?|dcterms\.(?:date|created|issued)|citation_publication_date|publish[-_]?date|pubdate|parsely-pub-date|sailthru\.date|article:published|article\.published|datecreated|dateposted|citation_date)$/.test(k)) pub = toDay(a.content);
    if (!mod && /^(?:article:modified_time|og:updated_time|datemodified|last-modified|dcterms\.modified)$/.test(k)) mod = toDay(a.content);
  }
  if (!pub || !mod) { const w = writtenDates(root); pub ||= w.date; mod ||= w.updated; }
  if (!pub && !mod) {
    const todo = [root];
    while (todo.length && !pub) {
      const n = todo.pop();
      if (n.tag === 'time' && n.attrs.datetime) pub = toDay(n.attrs.datetime);
      for (let k = n.kids.length - 1; k >= 0; k--) if (typeof n.kids[k] === 'object') todo.push(n.kids[k]);
    }
  }
  return { date: pub || mod, updated: pub && mod > pub ? mod : '' };
}

// Fiche produit des données JSON-LD : sur la page, le prix est souvent en morceaux ou posé par JavaScript.
function productOf(meta) {
  for (const m of meta) {
    if (m.tag !== 'script' || !/"Product"/.test(m.body) || m.body.length > 300_000) continue;
    let ld; try { ld = JSON.parse(m.body); } catch { continue; }
    const all = (Array.isArray(ld) ? ld : [ld]).flatMap((x) => (Array.isArray(x?.['@graph']) ? x['@graph'] : [x]));
    const products = all.filter((x) => [].concat(x?.['@type'] || []).includes('Product'));
    if (products.length !== 1) continue; // une liste de produits : le texte de la page suffit
    const p = products[0];
    const o = [].concat(p.offers || [])[0] || {};
    const price = o.price ?? o.priceSpecification?.price ?? (o.lowPrice != null ? `${o.lowPrice} à ${o.highPrice ?? '?'}` : null);
    const stock = { InStock: 'en stock', OutOfStock: 'épuisé', PreOrder: 'en précommande', LimitedAvailability: 'stock limité', BackOrder: 'sur commande' }[String(o.availability || '').split('/').pop()];
    const r = p.aggregateRating || {};
    const text = (v) => flat(String(typeof v === 'object' ? v?.name ?? '' : v ?? '')).slice(0, 120);
    const bits = [text(p.name), text(p.brand), price != null ? `prix ${text(price)} ${text(o.priceCurrency)}`.trim() : '', stock, r.ratingValue ? `note ${text(r.ratingValue)}/${text(r.bestRating || 5)} (${text(r.reviewCount ?? r.ratingCount ?? '?')} avis)` : ''].filter(Boolean);
    if (price != null) return `Fiche produit (données de la page) : ${bits.join(', ')}`;
  }
  return '';
}

// Page HTML → { title, date, updated, text, links }.
export function extractPage(html, url) {
  const { root, meta } = parseHtml(html);
  const metaOf = (...names) => { for (const n of names) { const m = meta.find((x) => x.tag === 'meta' && (x.attrs.property || x.attrs.name || '').toLowerCase() === n); if (m?.attrs.content) return flat(m.attrs.content); } return ''; };
  let base = url;
  try { const b = meta.find((m) => m.tag === 'base')?.attrs.href; if (b) base = new URL(b, url).href; } catch { /* base illisible */ }
  const title = (metaOf('og:title') || flat(meta.find((m) => m.tag === 'title')?.body || '')).slice(0, 200);
  let { text, links } = render(mainNode(root), base);
  if (text.length < 200) { const again = render(mainNode(root, true), base); if (again.text.length > 2 * text.length) ({ text, links } = again); }
  if (text.length < 200) {
    // page vide sans JavaScript : le texte de l'article est parfois dans les données JSON-LD
    const ld = meta.filter((m) => m.tag === 'script').map((m) => m.body).join('\n').match(/"articleBody"\s*:\s*("(?:[^"\\]|\\.)*")/)?.[1];
    let body = '';
    try { body = ld ? visible(decodeEntities(JSON.parse(ld))) : ''; } catch { /* JSON abîmé */ }
    if (body.length > text.length) text = body.trim();
    else { const d = metaOf('description', 'og:description'); if (d && !text.includes(d)) text = `${d}\n\n${text}`.trim(); }
  }
  const product = productOf(meta);
  if (product) text = `${product}\n\n${text}`;
  const seen = new Set();
  links = links.filter((l) => !seen.has(l.url) && seen.add(l.url));
  return { title: title || flat(text.split('\n').find((l) => l.trim()) || '').replace(/^#+\s*/, '').slice(0, 120), ...datesOf(meta, root), text, links };
}

// ---------- découpage et passages ----------
const fold = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const SMALL = new Set('les des une aux par pour sur dans avec sans que qui quoi quel quelle quels quelles est sont ete etre ont fait comment pourquoi combien the and for with what who how why when are was were does did can you this that from cette ces cet ton mon son'.split(' '));
export const terms = (q) => {
  // un sigle de deux lettres (IA, UE, C#) compte, un mot de deux lettres (le, of) non
  const short = new Set((String(q).match(/(?<![\p{L}\p{N}])[A-Z]{2}(?![\p{L}\p{N}])/gu) || []).map((w) => w.toLowerCase()));
  return [...new Set(fold(q).split(/[^\p{L}\p{N}]+/u).filter((w) => (w.length > 2 || /\d/.test(w) || short.has(w)) && !SMALL.has(w)))].slice(0, 12);
};
// « plafonds » trouve « plafond », « prices » trouve « price »
export const stem = (w) => (w.length > 4 ? w.replace(/(?<![su])[sx]$/, '') : w);
// le mot dans un texte déjà en minuscules sans accents ; un mot court doit être entier (« ia » n'est pas dans « diable »)
const has = (w) => { if (w.length > 3) { const s = stem(w); return (t) => t.includes(s); } const re = new RegExp(`(?<![\\p{L}\\p{N}])${w}(?![\\p{L}\\p{N}])`, 'u'); return (t) => re.test(t); };

// Blocs (paragraphes) d'un texte ; un bloc plus long que max est coupé à la fin d'une phrase ou d'une ligne.
function blocksOf(text, max) {
  const out = [];
  for (let b of text.split(/\n{2,}/)) {
    while (b.length > max) {
      const cut = Math.max(b.lastIndexOf('\n', max), b.lastIndexOf('. ', max) + 1);
      const at = cut > max * 0.4 ? cut : max;
      out.push(b.slice(0, at).trim());
      b = b.slice(at).trim();
    }
    if (b.trim()) out.push(b.trim());
  }
  return out;
}
// Parties d'environ `size` caractères, coupées entre deux paragraphes ; un titre reste avec sa suite.
export function splitParts(text, size) {
  const parts = [];
  let cur = [];
  let len = 0;
  for (const b of blocksOf(text, size)) {
    if (len && len + b.length + 2 > size) {
      const carry = cur.length > 1 && /^#{2,6} /.test(cur.at(-1)) ? [cur.pop()] : [];
      parts.push(cur.join('\n\n'));
      cur = carry;
      len = carry.join('').length;
    }
    cur.push(b);
    len += b.length + 2;
  }
  if (cur.length) parts.push(cur.join('\n\n'));
  return parts;
}
// Les passages d'un texte qui parlent le plus de `query`, dans l'ordre de la page, avec leur titre de section.
export function findPassages(text, query, size) {
  const want = terms(query);
  if (!want.length) return '';
  const blocks = blocksOf(text, Math.max(400, Math.floor(size / 2)));
  const phrase = fold(query).trim();
  const folded = blocks.map(fold);
  const inside = want.map(has);
  const df = inside.map((f) => folded.filter(f).length);
  const head = []; // titre de section de chaque bloc
  let h = -1;
  blocks.forEach((b, i) => { if (/^#{2,6} /.test(b)) h = i; head[i] = h; });
  const scored = folded.map((b, i) => {
    const under = head[i] >= 0 && head[i] !== i ? folded[head[i]] : '';
    let s = 0;
    want.forEach((_w, k) => { const idf = 1 / Math.sqrt(df[k] || 1); if (inside[k](b)) s += 1 + idf; else if (under && inside[k](under)) s += 0.5 * idf; });
    if (phrase.length > 5 && b.includes(phrase)) s += 2;
    if (head[i] === i) s *= 0.6; // un titre seul apprend peu
    return { i, s };
  }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s || a.i - b.i);
  if (!scored.length) return '';
  const keep = new Set();
  let len = 0;
  const add = (i) => { if (i < 0 || i >= blocks.length || keep.has(i) || len + blocks[i].length > size) return false; keep.add(i); len += blocks[i].length + 8; return true; };
  for (const { i, s } of scored) {
    if (s < scored[0].s * 0.35) break;
    if (add(i)) { if (head[i] !== i) add(head[i]); else add(i + 1); }
  }
  const ids = [...keep].sort((a, b) => a - b);
  return ids.map((i, k) => (k && i !== ids[k - 1] + 1 ? `[…]\n\n${blocks[i]}` : blocks[i])).join('\n\n');
}

// ---------- ouverture, avec un cache court ----------
const CACHE = new Map(); // adresse → { at, page }
const TTL = 10 * 60_000;
const MAX_CACHE = 30;
const MAX_TEXT = 400_000;
export const clearPageCache = () => CACHE.clear();

// Ouvre et nettoie une page : { url, title, date, updated, text, links, cut }.
export async function openPage(url, opts = {}) {
  const hit = CACHE.get(url);
  if (hit && Date.now() - hit.at < TTL) return hit.page;
  const got = await fetchPage(url, opts);
  let page;
  if (/html/.test(got.type) || /^\s*(?:<!doctype html|<html)/i.test(got.text)) page = extractPage(got.text, got.url);
  else {
    let text = visible(got.text).replace(/\r\n?/g, '\n').trim();
    if (/xml/.test(got.type)) text = flat(text.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]*>/g, ' ')).trim();
    page = { title: decodeURIComponentSafe(got.url.split('/').filter(Boolean).pop() || ''), date: '', updated: '', text, links: [] };
  }
  page = { ...page, date: page.date || dayFromUrl(got.url), url: got.url, cut: got.cut || page.text.length > MAX_TEXT, text: page.text.slice(0, MAX_TEXT) };
  CACHE.delete(url);
  CACHE.set(url, { at: Date.now(), page });
  while (CACHE.size > MAX_CACHE) CACHE.delete(CACHE.keys().next().value);
  return page;
}
const decodeURIComponentSafe = (s) => { try { return decodeURIComponent(s).slice(0, 200); } catch { return s.slice(0, 200); } };
