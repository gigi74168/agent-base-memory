// Recherche web en direct dans le chat : une ligne par recherche (avec son nombre de résultats),
// les petits logos des sites qui arrivent les uns après les autres, puis « 2 recherches faites »
// et la liste des sources, qu'on déplie. Composant original. En thème Studio : vue en arbre.
// v0.18.5 : les pages que l'IA a ouvertes et lues ont leur ligne, à leur place parmi les recherches.
import { T, LOCALE } from './i18n.js';
import { h, ico } from './ui.js';
import { loader } from './ai-thinking.js';

// Les résultats web sont cités [1], [2]… : on en fait des liens vers les pages. Comprend aussi [[1]],
// [1, 2] et 【1】 ; un vrai lien [1](…) et le code (« a[1] ») restent tels quels.
const CODE = /(^ {0,3}(?:`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}(?:`{3,}|~{3,})[ \t]*$|$(?![\s\S]))|`[^`\n]+`)/m;
export function webLinks(text, web) {
  const byN = new Map((web || []).filter((w) => w.n).map((w) => [w.n, String(w.url).replace(/[()\s<>]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`)]));
  if (!byN.size) return text;
  const link = (all, list) => {
    const ns = list.split(/[,;]/).map(Number);
    return ns.some((n) => byN.has(n)) ? `[${ns.map((n) => (byN.has(n) ? `[${n}](${byN.get(n)})` : n)).join(', ')}]` : all;
  };
  return String(text).split(CODE).map((t, i) => (i % 2 ? t : t.replace(/\[\[(\d{1,3})\]\]|[[【](\d{1,3}(?:\s*[,;]\s*\d{1,3}){0,9})[\]】](?!\()/g, (all, a, b) => link(all, a || b)))).join('');
}

export const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return String(u || ''); } };
const okHost = (host) => /^[a-z0-9.-]{3,253}$/i.test(host) && host.includes('.');
const hue = (s) => { let n = 0; for (const c of s) n = (n * 31 + c.codePointAt(0)) % 360; return n; };
const ok = new Set(); // logos déjà chargés (pas de clignotement d'une réponse à l'autre)
const bad = new Set(); // sites sans logo : la lettre suffit

// Le logo d'un site : sa première lettre sur une couleur tirée de son nom, remplacée par le vrai
// logo (pris par le serveur) dès qu'il arrive.
export function favicon(url, { size = 16 } = {}) {
  const host = hostOf(url);
  const el = h('span', { class: 'fav', style: { '--h': hue(host), '--s': `${size}px` }, 'aria-hidden': 'true' }, h('b', { text: (host.replace(/^(m|en|fr)\./, '')[0] || '?').toUpperCase() }));
  if (okHost(host) && !bad.has(host)) {
    const img = h('img', { alt: '', width: size, height: size, decoding: 'async', src: `/api/v1/ai/favicon?host=${encodeURIComponent(host)}` });
    img.onload = () => { if (img.naturalWidth > 1) { ok.add(host); el.classList.add('img'); } else img.onerror(); };
    img.onerror = () => { bad.add(host); img.remove(); };
    if (ok.has(host)) el.classList.add('img');
    el.append(img);
  }
  return el;
}

function sourcesList(results) {
  return h('ol', { class: 'ai-web-sources' }, ...results.map((r) => h('li', {},
    h('a', { href: r.url, target: '_blank', rel: 'noopener noreferrer', 'data-web-source': r.url, title: r.title || r.url },
      favicon(r.url), h('span', { class: 'ai-web-src-title', text: r.title || hostOf(r.url) }), h('small', { text: hostOf(r.url) })))));
}
function stack(results, max = 5) {
  const hosts = [];
  for (const r of results) { const x = hostOf(r.url); if (!hosts.some((y) => y.host === x)) hosts.push({ host: x, url: r.url }); }
  return h('span', { class: 'ai-web-stack', 'aria-hidden': 'true' }, ...hosts.slice(0, max).map((x, i) => {
    const f = favicon(x.url, { size: 16 });
    f.style.setProperty('--i', i);
    return f;
  }), hosts.length > max ? h('span', { class: 'fav more', text: `+${hosts.length - max}` }) : null);
}
const ranLabel = (n) => (n === 1 ? T('1 recherche faite') : T('{n} recherches faites', { n }));
const readLabel = (n) => (n === 1 ? T('1 page lue') : T('{n} pages lues', { n }));
const doneLabel = (q, p) => [q || !p ? ranLabel(q) : '', p ? readLabel(p) : ''].filter(Boolean).join(' · ');
const countLabel = (n) => (n === 1 ? T('1 résultat') : T('{n} résultats', { n }));

// Thème Studio : vue « arbre » (v0.17). Chaque recherche est une branche avec son ampoule, son
// nombre de résultats et ses propres sources (logos empilés qui s'écartent au survol, liste qui
// se déplie) ; en bas, « Travail en cours » avec les étoiles et un chrono tant que l'IA cherche.
const isTree = () => String(document.documentElement.dataset.theme || 'studio').startsWith('studio');
const SVGNS = 'http://www.w3.org/2000/svg';
function bulb() {
  const s = document.createElementNS(SVGNS, 'svg');
  s.setAttribute('class', 'ic ic-s ai-web-bulb');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVGNS, 'path');
  p.setAttribute('d', 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z');
  s.append(p);
  return s;
}
const fmtSec = (ms) => `${(ms / 1000).toLocaleString(LOCALE, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;

function frame({ live }) {
  const tree = isTree();
  const label = h('span', { class: `ai-web-label${live ? ' shimmer' : ''}`, text: T('Recherche sur le web') });
  const icons = h('span', { class: 'ai-web-icons' });
  const lead = live && !tree ? loader() : h('span', { class: 'ai-web-globe', 'aria-hidden': 'true' }, ico(tree ? 'search' : 'globe', 'ic-s'));
  const head = h('button', { class: 'ai-web-head', type: 'button', 'aria-expanded': String(live) }, lead, label, icons, ico('chevron-down', 'ic-s ai-web-chev'));
  const queries = h('ul', { class: 'ai-web-queries' });
  const srcBtn = h('button', { class: 'ai-web-src-btn', type: 'button', hidden: true, 'aria-expanded': 'false', 'data-web-sources': '' });
  const srcBox = h('div', { class: 'ai-web-src-box', hidden: true });
  const timer = h('span', { class: 'ai-web-time', text: fmtSec(0) });
  const work = tree && live ? h('div', { class: 'ai-web-work', 'aria-hidden': 'true' }, loader('stars'), h('span', { class: 'ai-web-work-label shimmer', text: T('Travail en cours') }), timer) : null;
  const el = h('div', { class: `ai-web${tree ? ' ai-web-tree' : ''}${live ? ' running' : ' finished collapsed'}`, 'data-ai-web': '' },
    head, h('div', { class: 'ai-web-body' }, queries, tree ? null : srcBtn, tree ? null : srcBox, work));
  head.addEventListener('click', () => { const open = !el.classList.toggle('collapsed'); head.setAttribute('aria-expanded', String(open)); });
  srcBtn.addEventListener('click', () => {
    const open = srcBox.hidden;
    srcBox.hidden = !open;
    srcBtn.setAttribute('aria-expanded', String(open));
  });
  return { el, head, label, icons, lead, queries, srcBtn, srcBox, tree, work, timer };
}
function fillSources(f, results) {
  f.icons.replaceChildren(results.length ? stack(results) : '');
  if (f.tree) return; // en arbre, chaque recherche a ses sources
  f.srcBtn.hidden = !results.length;
  f.srcBtn.replaceChildren(ico('chevron-right', 'ic-s'), h('span', { text: T('Sources') }), h('small', { text: String(results.length) }));
  f.srcBox.replaceChildren(sourcesList(results));
}
const queryRow = (q, n, state) => h('li', { class: state, 'data-web-query': q },
  state === 'now' ? h('span', { class: 'spinner small', 'aria-hidden': 'true' }) : ico('search', 'ic-s'),
  h('span', { class: 'ai-web-q', text: q }),
  h('small', { class: 'ai-web-n', text: state === 'now' ? T('cherche…') : countLabel(n) }));
// Une branche de l'arbre : l'ampoule, la recherche (qui brille tant qu'elle tourne), le nombre
// de résultats, puis « Sources » avec ses logos, qui déplie la liste des pages trouvées.
function treeNode(q, n, state, results = []) {
  const row = h('div', { class: 'ai-web-row' }, bulb(),
    h('span', { class: `ai-web-q${state === 'now' ? ' shimmer' : ''}`, text: q }),
    h('small', { class: 'ai-web-n', text: state === 'now' ? '' : state === 'err' ? T('échec') : countLabel(n) }));
  const li = h('li', { class: `ai-web-node ${state}`, 'data-web-query': q }, row);
  if (results.length) {
    const list = h('div', { class: 'ai-web-src-list' }, h('div', {}, h('ol', { class: 'ai-web-sources' }, ...results.map((r, i) => h('li', { style: { '--i': i } },
      h('a', { href: r.url, target: '_blank', rel: 'noopener noreferrer', 'data-web-source': r.url, title: r.title || r.url },
        favicon(r.url, { size: 18 }), h('span', { class: 'ai-web-src-title', text: r.title || hostOf(r.url) }), h('small', { text: hostOf(r.url) })))))));
    const btn = h('button', { class: 'ai-web-src', type: 'button', 'aria-expanded': 'false', 'data-web-sources': '' },
      h('span', { text: T('Sources') }), stack(results), ico('chevron-down', 'ic-s ai-web-src-chev'));
    btn.addEventListener('click', () => { const open = sub.classList.toggle('open'); btn.setAttribute('aria-expanded', String(open)); });
    const sub = h('div', { class: 'ai-web-sub' }, btn, list);
    li.append(sub);
  }
  return li;
}

// Une page ouverte par l'IA : son logo, son titre (un lien) et « lue », ou « illisible » avec la raison.
function pageRow(x, tree) {
  const now = x.state === 'now';
  const lead = now && !tree ? h('span', { class: 'spinner small', 'aria-hidden': 'true' }) : favicon(x.url);
  const row = [lead,
    h('a', { class: `ai-web-q ai-web-page-link${now && tree ? ' shimmer' : ''}`, href: x.url, target: '_blank', rel: 'noopener noreferrer', title: x.title || x.url, text: x.title || hostOf(x.url) }),
    h('small', { class: 'ai-web-n', title: x.error ? T(x.error) : null, text: now ? (tree ? '' : T('lit…')) : x.state === 'err' ? T('illisible') : T('lue') })];
  return h('li', { class: `ai-web-page ${tree ? 'ai-web-node ' : ''}${x.state}`, 'data-web-page': x.url }, ...(tree ? [h('div', { class: 'ai-web-row' }, ...row)] : row));
}

// Vue en direct. run.start(requêtes) ; run.results({ queries, results, error }) ;
// run.open({ url, title, state, error }) : une page s'ouvre, puis est lue ; run.done() → ce qu'on garde.
export function webRun() {
  const f = frame({ live: true });
  const qs = []; // { q, n, state }
  const pages = []; // { url, title, state, error, at } ; at : nombre de recherches faites avant
  let results = [];
  const rows = new Map();
  const of = (q) => results.filter((r) => r.q === q);
  const draw = (x) => {
    const li = f.tree ? treeNode(x.q, x.n, x.state, x.state === 'now' ? [] : of(x.q)) : queryRow(x.q, x.n, x.state);
    const was = rows.get(x);
    // la liste des sources reste ouverte si on l'avait dépliée
    if (was?.querySelector('.ai-web-sub.open')) { li.querySelector('.ai-web-sub')?.classList.add('open'); li.querySelector('.ai-web-src')?.setAttribute('aria-expanded', 'true'); }
    if (was) { li.style.animation = 'none'; was.replaceWith(li); }
    rows.set(x, li);
    return li;
  };
  const t0 = performance.now();
  const tick = f.timer ? setInterval(() => { f.timer.textContent = fmtSec(performance.now() - t0); }, 100) : 0;
  return {
    el: f.el,
    start(queries) {
      for (const q of (queries || []).filter(Boolean)) {
        const x = { q, n: 0, state: 'now' };
        qs.push(x);
        f.queries.append(draw(x));
      }
    },
    results(o) {
      const got = (o?.results || []).filter((r) => r?.url);
      // plusieurs tours de recherche : on garde les pages déjà trouvées
      const seen = new Set(results.map((r) => r.url));
      results = [...results, ...got.filter((r) => !seen.has(r.url))];
      for (const x of qs.filter((y) => y.state === 'now')) {
        x.n = got.filter((r) => r.q === x.q).length;
        x.state = o?.error ? 'err' : 'ok';
        draw(x);
      }
      fillSources(f, results);
    },
    // la même page relue plus loin (autre partie, autre passage) garde sa ligne
    open(o) {
      if (!/^https?:\/\//i.test(o?.url || '')) return;
      let x = pages.find((y) => y.url === o.url);
      if (!x) { x = { url: o.url, at: qs.length }; pages.push(x); }
      if (!(o.state === 'err' && x.read)) { x.state = o.state; x.error = o.error || ''; }
      if (o.state === 'ok') x.read = true;
      if (o.title) x.title = o.title;
      const li = pageRow(x, f.tree);
      const was = rows.get(x);
      if (was) { li.style.animation = 'none'; was.replaceWith(li); } else f.queries.append(li);
      rows.set(x, li);
    },
    done({ stopped = false } = {}) {
      clearInterval(tick);
      f.work?.remove();
      f.el.classList.remove('running');
      f.el.classList.add('finished', 'collapsed');
      f.head.setAttribute('aria-expanded', 'false');
      f.label.classList.remove('shimmer');
      for (const x of pages.filter((y) => y.state === 'now')) { x.state = 'err'; const li = pageRow(x, f.tree); rows.get(x).replaceWith(li); rows.set(x, li); }
      f.label.textContent = doneLabel(qs.length, pages.filter((x) => x.state === 'ok').length);
      if (!f.tree) f.lead.replaceWith(h('span', { class: 'ai-web-globe', 'aria-hidden': 'true' }, ico('globe', 'ic-s')));
      for (const x of qs.filter((y) => y.state === 'now')) { x.state = stopped ? 'err' : 'ok'; draw(x); }
      return { queries: qs.map(({ q, n }) => ({ q, n })), sources: results.slice(0, 120).map(({ title, url, q }) => ({ title, url, q })),
        ...(pages.length ? { pages: pages.map(({ url, title, state, error, at }) => ({ url, title, at, ...(state === 'err' ? { error: error || '-' } : {}) })) } : {}) };
    },
  };
}

// Vue repliée gardée dans la discussion.
export function webView(saved) {
  const pages = saved?.pages || [];
  if (!saved?.queries?.length && !pages.length) return '';
  const f = frame({ live: false });
  f.label.textContent = doneLabel(saved.queries.length, pages.filter((p) => !p.error).length);
  // discussions d'avant la v0.17 : sources sans leur recherche, rangées sous la dernière
  const last = saved.queries.at(-1)?.q;
  const src = (saved.sources || []).map((r) => (r.q ? r : { ...r, q: last }));
  const addPages = (test) => f.queries.append(...pages.filter(test).map((p) => pageRow({ ...p, state: p.error ? 'err' : 'ok', error: p.error === '-' ? '' : p.error }, f.tree)));
  addPages((p) => !p.at);
  saved.queries.forEach((x, i) => {
    f.queries.append(f.tree ? treeNode(x.q, x.n, 'ok', src.filter((r) => r.q === x.q)) : queryRow(x.q, x.n, 'ok'));
    addPages((p) => p.at === i + 1);
  });
  fillSources(f, saved.sources || []);
  return f.el;
}
