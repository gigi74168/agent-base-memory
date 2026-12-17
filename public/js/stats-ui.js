// Statistiques : diagramme de flux (« qui a fait quoi », « quel dossier va avec quel tag »…)
// et carte des tokens (total, pics, grille de chaleur semaine / mois / année).
import { T, LOCALE } from './i18n.js';
import { h, ico } from './ui.js';
import { api } from './api.js';

const SVG = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  for (const k of kids) if (k != null) el.append(k);
  return el;
};
const fmtN = (n) => new Intl.NumberFormat(LOCALE).format(Math.round(n || 0));
const compact = (n) => new Intl.NumberFormat(LOCALE, { notation: 'compact', maximumFractionDigits: 1 }).format(n || 0);

// ---------- diagramme de flux (2 colonnes) ----------
// links : [{ from, to, n }]. Les plus gros nœuds sont gardés, le reste passe dans « Autres ».
export function sankeySvg(links, { max = 8, leftLabel = '', rightLabel = '' } = {}) {
  const tot = (key) => {
    const m = new Map();
    for (const l of links) m.set(l[key], (m.get(l[key]) || 0) + l.n);
    return [...m].sort((a, b) => b[1] - a[1]);
  };
  const other = T('Autres');
  const keep = (list) => new Set(list.slice(0, list.length > max ? max - 1 : max).map(([k]) => k));
  const L = keep(tot('from')); const R = keep(tot('to'));
  const merged = new Map();
  for (const l of links) {
    const a = L.has(l.from) ? l.from : other; const b = R.has(l.to) ? l.to : other;
    const k = `${a}\u0000${b}`;
    merged.set(k, (merged.get(k) || 0) + l.n);
  }
  const flows = [...merged].map(([k, n]) => { const [from, to] = k.split('\u0000'); return { from, to, n }; }).filter((f) => f.n > 0);
  const total = flows.reduce((a, f) => a + f.n, 0);
  const side = (key) => {
    const m = new Map();
    for (const f of flows) m.set(f[key], (m.get(f[key]) || 0) + f.n);
    // « Autres » toujours en bas
    return [...m].sort((a, b) => (a[0] === other) - (b[0] === other) || b[1] - a[1]);
  };
  const left = side('from'); const right = side('to');
  const W = 640; const gap = 10; const nodeW = 10; const padX = 150;
  const count = Math.max(left.length, right.length);
  const H = Math.max(180, Math.min(520, 40 + count * 38));
  const usable = (n) => H - gap * Math.max(0, n - 1);
  const place = (list) => {
    const k = usable(list.length) / total;
    let y = 0;
    return new Map(list.map(([name, n], i) => { const r = { name, n, y, h: Math.max(2, n * k), i, out: 0 }; y += r.h + gap; return [name, r]; }));
  };
  const lp = place(left); const rp = place(right);
  const x0 = padX; const x1 = W - padX;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'sankey', role: 'img', 'aria-label': T('{a} vers {b}', { a: leftLabel, b: rightLabel }) });
  const defs = s('defs');
  svg.append(defs);
  const linkG = s('g', { class: 'sankey-links' });
  const nodeG = s('g', { class: 'sankey-nodes' });
  svg.append(linkG, nodeG);
  const ordered = flows.slice().sort((a, b) => lp.get(a.from).i - lp.get(b.from).i || rp.get(a.to).i - rp.get(b.to).i);
  const kL = usable(left.length) / total; const kR = usable(right.length) / total;
  ordered.forEach((f, i) => {
    const a = lp.get(f.from); const b = rp.get(f.to);
    const ha = f.n * kL; const hb = f.n * kR;
    const ya = a.y + a.out; a.out += ha;
    const yb = b.y + (b.inn || 0); b.inn = (b.inn || 0) + hb;
    const mx = (x0 + nodeW + x1) / 2;
    const d = `M${x0 + nodeW},${ya} C${mx},${ya} ${mx},${yb} ${x1},${yb} L${x1},${yb + hb} C${mx},${yb + hb} ${mx},${ya + ha} ${x0 + nodeW},${ya + ha} Z`;
    const gid = `sk-${Math.random().toString(36).slice(2, 8)}-${i}`;
    defs.append(s('linearGradient', { id: gid, x1: '0', x2: '1' }, s('stop', { offset: '0', class: `sk-c${a.i % 6}` }), s('stop', { offset: '1', class: `sk-c${b.i % 6}` })));
    const p = s('path', { d, fill: `url(#${gid})`, class: 'sankey-link', 'data-from': f.from, 'data-to': f.to },
      s('title', {}, `${f.from} → ${f.to} : ${fmtN(f.n)}`));
    linkG.append(p);
  });
  const node = (r, x, anchor, tx, side2) => {
    const g = s('g', { class: `sankey-node sk-n${r.i % 6}`, 'data-node': r.name, 'data-side': side2, tabindex: '0' },
      s('rect', { x, y: r.y, width: nodeW, height: r.h, rx: 3 }),
      s('text', { x: tx, y: r.y + r.h / 2, 'text-anchor': anchor, 'dominant-baseline': 'middle' },
        s('tspan', { class: 'sk-name' }, r.name.length > 22 ? `${r.name.slice(0, 21)}…` : r.name),
        s('tspan', { class: 'sk-val', dx: '6' }, compact(r.n))),
      s('title', {}, `${r.name} : ${fmtN(r.n)}`));
    // survol : on éclaire les flux de ce nœud
    const on = (v) => linkG.querySelectorAll(`.sankey-link[data-${side2 === 'l' ? 'from' : 'to'}="${CSS.escape(r.name)}"]`).forEach((p) => p.classList.toggle('hl', v));
    g.addEventListener('pointerenter', () => { svg.classList.add('hovering'); on(true); });
    g.addEventListener('pointerleave', () => { svg.classList.remove('hovering'); on(false); });
    g.addEventListener('focus', () => { svg.classList.add('hovering'); on(true); });
    g.addEventListener('blur', () => { svg.classList.remove('hovering'); on(false); });
    return g;
  };
  for (const r of lp.values()) nodeG.append(node(r, x0, 'end', x0 - 8, 'l'));
  for (const r of rp.values()) nodeG.append(node(r, x1, 'start', x1 + nodeW + 8, 'r'));
  return svg;
}

const folderName = (f) => f || T('racine');
export function sankeyCard({ statsFlows }) {
  const tabs = [
    ['agents', T('Agents → actions'), T('Qui a fait quoi sur la période')],
    ['tags', T('Dossiers → tags'), T('Quels tags vont avec quels dossiers')],
    ['links', T('Liens entre dossiers'), T('Quels dossiers se citent entre eux (liens [[…]])')],
  ];
  let tab = localStorage.getItem('abm-sankey-tab') || 'agents';
  if (!tabs.some(([k]) => k === tab)) tab = 'agents';
  let graph = null;
  const body = h('div', { class: 'sankey-body' });
  const sub = h('small', { class: 'muted' });
  const btns = tabs.map(([k, label]) => h('button', { type: 'button', role: 'tab', class: 'seg-opt', 'data-sankey-tab': k, onclick: () => { tab = k; localStorage.setItem('abm-sankey-tab', k); draw(); } }, label));
  const card = h('section', { class: 'card sankey-card', 'data-sankey': '' },
    h('header', { class: 'card-head' }, h('div', {}, h('h3', { text: T('Qui est relié à quoi') }), sub),
      h('div', { class: 'seg', role: 'tablist', 'aria-label': T('Type de diagramme') }, ...btns)),
    body);
  async function draw() {
    btns.forEach((b) => { const on = b.dataset.sankeyTab === tab; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
    sub.textContent = tabs.find(([k]) => k === tab)[2];
    let links = [];
    let ends = ['', ''];
    if (tab === 'agents') {
      links = (statsFlows() || []).map((f) => ({ from: f.web ? T('Toi (appli)') : f.from, to: f.to, n: f.n }));
      ends = [T('Agents'), T('Actions')];
    } else {
      if (!graph) {
        body.replaceChildren(h('p', { class: 'empty', text: T('Chargement…') }));
        try { graph = await api('GET', '/api/v1/graph?unresolved=false'); } catch (e) { body.replaceChildren(h('p', { class: 'empty', text: T(e.message) })); return; }
      }
      const m = new Map();
      const add = (a, b) => { const k = `${a}\u0000${b}`; m.set(k, (m.get(k) || 0) + 1); };
      if (tab === 'tags') {
        for (const n of graph.nodes) if (n.type === 'note') for (const t of n.tags || []) add(folderName(n.folder), `#${t}`);
        ends = [T('Dossiers'), T('Tags')];
      } else {
        const fo = new Map(graph.nodes.map((n) => [n.id, n.folder]));
        for (const l of graph.links) if (fo.has(l.source) && fo.has(l.target)) add(folderName(fo.get(l.source)), folderName(fo.get(l.target)));
        ends = [T('Dossier qui cite'), T('Dossier cité')];
      }
      links = [...m].map(([k, n]) => { const [from, to] = k.split('\u0000'); return { from, to, n }; });
    }
    if (!links.length) {
      body.replaceChildren(h('p', { class: 'empty', text: tab === 'agents' ? T('Aucune requête sur cette période.') : tab === 'tags' ? T('Aucune note avec des tags pour l\'instant.') : T('Aucun lien entre tes notes pour l\'instant.') }));
      return;
    }
    body.replaceChildren(h('div', { class: 'sankey-ends' }, h('small', { text: ends[0] }), h('small', { text: ends[1] })), sankeySvg(links, { leftLabel: ends[0], rightLabel: ends[1] }));
  }
  return { el: card, draw, refreshGraph() { graph = null; } };
}

// ---------- carte des tokens ----------
const LEVELS = 5;
const level = (n, max) => (n <= 0 ? 0 : Math.min(LEVELS - 1, 1 + Math.floor((n / max) * (LEVELS - 1.0001))));
export function tokensCard() {
  let view = localStorage.getItem('abm-tokens-view') || 'year';
  let data = null;
  const big = h('b', { class: 'tok-total', 'data-tokens-total': '' }, '–');
  const delta = h('span', { class: 'tok-delta', hidden: true });
  const tiles = h('div', { class: 'tok-tiles' });
  const grid = h('div', { class: 'tok-grid' });
  const legend = h('div', { class: 'tok-legend', 'aria-hidden': 'true' }, h('small', { text: T('Moins') }), ...Array.from({ length: LEVELS }, (_, i) => h('i', { class: `tok-l${i}` })), h('small', { text: T('Plus') }));
  const btns = [['week', T('Semaine')], ['month', T('Mois')], ['year', T('Année')]].map(([k, label]) => h('button', { type: 'button', role: 'tab', class: 'seg-opt', 'data-tokens-view': k, onclick: () => { view = k; localStorage.setItem('abm-tokens-view', k); draw(); } }, label));
  const card = h('section', { class: 'card tokens-card', 'data-tokens': '' },
    h('header', { class: 'card-head' },
      h('div', {}, h('h3', { text: T('Tokens utilisés') }), h('small', { class: 'muted', text: T('Estimés à partir des requêtes MCP : chaque mot compte pour un token tous les 3 caractères.') })),
      h('div', { class: 'seg', role: 'tablist', 'aria-label': T('Période') }, ...btns)),
    h('div', { class: 'tok-head' }, big, h('small', { class: 'muted', text: T('tokens au total') }), delta),
    tiles, grid, legend);

  function draw() {
    btns.forEach((b) => { const on = b.dataset.tokensView === view; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
    if (!data) return;
    big.textContent = fmtN(data.total);
    const d = data.days;
    const sum = (a) => a.reduce((x, y) => x + y.n, 0);
    const last7 = sum(d.slice(-7)); const prev7 = sum(d.slice(-14, -7));
    if (prev7 > 0 || last7 > 0) {
      const pct = prev7 ? Math.round(((last7 - prev7) / prev7) * 100) : 100;
      delta.hidden = false;
      delta.className = `tok-delta ${pct >= 0 ? 'up' : 'down'}`;
      delta.replaceChildren(ico(pct >= 0 ? 'arrow-up' : 'chevron-down', 'ic-s'), h('span', { text: `${pct >= 0 ? '+' : ''}${pct} %` }), h('small', { text: T('vs 7 j avant') }));
    } else delta.hidden = true;
    const year = d.slice(-365);
    const peak = year.reduce((a, b) => (b.n > a.n ? b : a), { n: 0, day: '' });
    let streak = 0; let best = 0;
    for (const x of year) { streak = x.n > 0 ? streak + 1 : 0; best = Math.max(best, streak); }
    let cur = 0; for (let i = year.length - 1; i >= 0 && year[i].n > 0; i--) cur++;
    const active = year.filter((x) => x.n > 0);
    const fmtDay = (k) => new Date(`${k}T12:00:00`).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' });
    tiles.replaceChildren(...[
      [T('Sur un an'), compact(sum(year)), T('{n} en entrée, {m} en sortie', { n: compact(data.input), m: compact(data.output) })],
      [T('Pic sur un jour'), compact(peak.n), peak.day ? fmtDay(peak.day) : '–'],
      [T('Série de jours'), String(cur), T('record : {n} j', { n: best })],
      [T('Moyenne par jour'), compact(active.length ? sum(active) / active.length : 0), T('{n} jours actifs', { n: active.length })],
    ].map(([label, val, sub]) => h('div', { class: 'tok-tile' }, h('small', { text: label }), h('b', { text: val }), h('small', { class: 'muted', text: sub }))));
    let cells; let cols; let rows = 7; let colLabels = [];
    if (view === 'week') {
      // 7 lignes (jours) × 24 colonnes (heures)
      cols = 24;
      const byDay = [];
      for (let i = 0; i < 7; i++) byDay.push(data.hours.slice(i * 24, i * 24 + 24));
      cells = byDay.flatMap((row) => row.map((x) => ({ n: x.n, label: `${new Date(`${x.hour.slice(0, 10)}T12:00:00`).toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric' })} ${x.hour.slice(11)} h` })));
      colLabels = [0, 6, 12, 18].map((k) => [k, `${k} h`]);
    } else {
      const span = view === 'month' ? 35 : 371;
      const list = d.slice(-span);
      // colonnes = semaines, lignes = jours ; on commence un lundi
      const firstDow = (new Date(`${list[0].day}T12:00:00`).getDay() + 6) % 7;
      const padded = [...Array.from({ length: firstDow }, () => null), ...list];
      cols = Math.ceil(padded.length / 7);
      cells = [];
      for (let r = 0; r < 7; r++) for (let c = 0; c < cols; c++) {
        const x = padded[c * 7 + r];
        cells.push(x ? { n: x.n, label: fmtDay(x.day) } : null);
      }
      let lastM = -1;
      for (let c = 0; c < cols; c++) {
        const x = padded[c * 7] || padded[c * 7 + 6];
        if (!x) continue;
        const m = new Date(`${x.day}T12:00:00`).getMonth();
        if (m !== lastM && (view === 'year' || c === 0)) { colLabels.push([c, new Date(`${x.day}T12:00:00`).toLocaleDateString(LOCALE, { month: 'short' })]); lastM = m; }
      }
    }
    const max = Math.max(1, ...cells.filter(Boolean).map((x) => x.n));
    grid.className = `tok-grid view-${view}`;
    grid.style.setProperty('--cols', cols);
    grid.setAttribute('role', 'img');
    grid.setAttribute('aria-label', T('Tokens par {unit}', { unit: view === 'week' ? T('heure') : T('jour') }));
    grid.replaceChildren(
      h('div', { class: 'tok-months' }, ...colLabels.map(([c, l]) => h('small', { style: { gridColumn: `${c + 1}` }, text: l }))),
      h('div', { class: 'tok-cells' }, ...cells.map((x) => (x ? h('i', { class: `tok-l${level(x.n, max)}`, title: `${x.label} : ${fmtN(x.n)}` }) : h('i', { class: 'tok-none' })))));
    void rows;
  }
  async function load() {
    try { data = await api('GET', '/api/v1/stats/tokens'); } catch (e) { tiles.replaceChildren(h('p', { class: 'empty', text: T(e.message) })); return; }
    draw();
  }
  draw();
  return { el: card, load };
}
