// Recherche web en direct dans le chat : une ligne par recherche (avec son nombre de résultats),
// les petits logos des sites qui arrivent les uns après les autres, puis « 2 recherches faites »
// et la liste des sources, qu'on déplie. Composant original.
import { T } from './i18n.js';
import { h, ico } from './ui.js';
import { loader } from './ai-thinking.js';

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
const countLabel = (n) => (n === 1 ? T('1 résultat') : T('{n} résultats', { n }));

function frame({ live }) {
  const label = h('span', { class: `ai-web-label${live ? ' shimmer' : ''}`, text: T('Recherche sur le web') });
  const icons = h('span', { class: 'ai-web-icons' });
  const lead = live ? loader() : h('span', { class: 'ai-web-globe', 'aria-hidden': 'true' }, ico('globe', 'ic-s'));
  const head = h('button', { class: 'ai-web-head', type: 'button', 'aria-expanded': String(live) }, lead, label, icons, ico('chevron-down', 'ic-s ai-web-chev'));
  const queries = h('ul', { class: 'ai-web-queries' });
  const srcBtn = h('button', { class: 'ai-web-src-btn', type: 'button', hidden: true, 'aria-expanded': 'false', 'data-web-sources': '' });
  const srcBox = h('div', { class: 'ai-web-src-box', hidden: true });
  const el = h('div', { class: `ai-web${live ? ' running' : ' finished collapsed'}`, 'data-ai-web': '' }, head, h('div', { class: 'ai-web-body' }, queries, srcBtn, srcBox));
  head.addEventListener('click', () => { const open = !el.classList.toggle('collapsed'); head.setAttribute('aria-expanded', String(open)); });
  srcBtn.addEventListener('click', () => {
    const open = srcBox.hidden;
    srcBox.hidden = !open;
    srcBtn.setAttribute('aria-expanded', String(open));
  });
  return { el, head, label, icons, lead, queries, srcBtn, srcBox };
}
function fillSources(f, results) {
  f.icons.replaceChildren(results.length ? stack(results) : '');
  f.srcBtn.hidden = !results.length;
  f.srcBtn.replaceChildren(ico('chevron-right', 'ic-s'), h('span', { text: T('Sources') }), h('small', { text: String(results.length) }));
  f.srcBox.replaceChildren(sourcesList(results));
}
const queryRow = (q, n, state) => h('li', { class: state, 'data-web-query': q },
  state === 'now' ? h('span', { class: 'spinner small', 'aria-hidden': 'true' }) : ico('search', 'ic-s'),
  h('span', { class: 'ai-web-q', text: q }),
  h('small', { class: 'ai-web-n', text: state === 'now' ? T('cherche…') : countLabel(n) }));

// Vue en direct. run.start(requêtes) ; run.results({ queries, results, error }) ; run.done() → ce qu'on garde.
export function webRun() {
  const f = frame({ live: true });
  const qs = []; // { q, n, state }
  let results = [];
  const rows = new Map();
  const draw = (x) => { const li = queryRow(x.q, x.n, x.state); rows.get(x)?.replaceWith(li); rows.set(x, li); return li; };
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
    done({ stopped = false } = {}) {
      f.el.classList.remove('running');
      f.el.classList.add('finished', 'collapsed');
      f.head.setAttribute('aria-expanded', 'false');
      f.label.classList.remove('shimmer');
      f.label.textContent = ranLabel(qs.length);
      f.lead.replaceWith(h('span', { class: 'ai-web-globe', 'aria-hidden': 'true' }, ico('globe', 'ic-s')));
      for (const x of qs.filter((y) => y.state === 'now')) { x.state = stopped ? 'err' : 'ok'; draw(x); }
      return { queries: qs.map(({ q, n }) => ({ q, n })), sources: results.slice(0, 24).map(({ title, url }) => ({ title, url })) };
    },
  };
}

// Vue repliée gardée dans la discussion.
export function webView(saved) {
  if (!saved?.queries?.length) return '';
  const f = frame({ live: false });
  f.label.textContent = ranLabel(saved.queries.length);
  for (const x of saved.queries) f.queries.append(queryRow(x.q, x.n, 'ok'));
  fillSources(f, saved.sources || []);
  return f.el;
}
