// « L'IA réfléchit » : une petite icône animée (4 au choix), le libellé qui brille, le temps qui
// défile en chiffres fixes, puis la liste des tâches : ce qui est fait (✓), ce qui est en cours
// et ce qui est prévu (en gris). Une fois la réponse finie, tout se replie en
// « Réfléchi pendant 3,2 s », que l'on peut rouvrir. Composants originaux.
import { T } from './i18n.js';
import { h, ico, swap } from './ui.js';
import { renderMarkdown } from './md.js';
import { revealWords } from './ai-reveal.js';

const fmt = (ms) => (ms / 1000).toLocaleString(document.documentElement.lang || 'fr', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

// ---------- icônes « réfléchit » ----------
export const LOADERS = ['wave', 'spin', 'stars', 'infinity', 'bounce', 'bars', 'pulse', 'orbit'];
export const loaderNames = () => ({ auto: T('Selon le thème'), wave: T('Vague de points'), spin: T('Points qui tournent'), stars: T('Étoiles'), infinity: T('Infini'),
  bounce: T('Points qui sautent'), bars: T('Égaliseur'), pulse: T('Pulsation'), orbit: T('Orbite') });
// « Selon le thème » : chaque thème a la sienne (theme-boot.js)
export const themeLoader = () => window.abmThemes.get(document.documentElement.dataset.theme).loader;
export function loaderKind() {
  const v = localStorage.getItem('abm-think-icon') || 'auto';
  if (LOADERS.includes(v)) return v;
  return themeLoader();
}
const thinkOpenPref = () => document.documentElement.dataset.thinkOpen === 'oui';
const SVG = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...kids);
  return el;
};
// étoile à 4 branches centrée en (x, y), de rayon r (branches fines, centre creusé)
const star = (x, y, r) => {
  const c = r * 0.14;
  return `M${x} ${y - r}C${x + c} ${y - c} ${x + c} ${y - c} ${x + r} ${y}C${x + c} ${y + c} ${x + c} ${y + c} ${x} ${y + r}C${x - c} ${y + c} ${x - c} ${y + c} ${x - r} ${y}C${x - c} ${y - c} ${x - c} ${y - c} ${x} ${y - r}Z`;
};
// v0.21 : dans le thème Mistral, la même animation en pixels chauds (kit de Paul)
const PIXEL_LOADERS = { wave: 'vague', spin: 'rotation', stars: 'etoiles', infinity: 'infini', bounce: 'saut', bars: 'egaliseur', pulse: 'pulsation', orbit: 'orbite' };
export function loader(kind = loaderKind()) {
  return swap(plainLoader(kind), `reflexion-${PIXEL_LOADERS[kind] || 'vague'}`, 'px-loader');
}
function plainLoader(kind) {
  if (kind === 'spin') {
    return h('span', { class: 'ai-loader ai-loader-spin', 'aria-hidden': 'true', 'data-loader': 'spin' },
      ...Array.from({ length: 8 }, (_, i) => h('i', { style: { '--i': i } })));
  }
  if (kind === 'stars') {
    const box = h('span', { class: 'ai-loader ai-loader-stars', 'aria-hidden': 'true', 'data-loader': 'stars' });
    box.append(svg('svg', { viewBox: '0 0 24 24', width: '18', height: '18' },
      svg('path', { d: star(10, 13.5, 8.5), class: 's1' }),
      svg('path', { d: star(19, 5, 4), class: 's2' }),
      svg('path', { d: star(19.5, 19.5, 2.6), class: 's3' })));
    return box;
  }
  if (kind === 'infinity') {
    const d = 'M12 12C9.6 8.2 4 8.2 4 12s5.6 3.8 8 0 8-3.8 8 0-5.6 3.8-8 0Z';
    const box = h('span', { class: 'ai-loader ai-loader-infinity', 'aria-hidden': 'true', 'data-loader': 'infinity' });
    box.append(svg('svg', { viewBox: '0 0 24 24', width: '20', height: '20' },
      svg('path', { d, class: 'track', pathLength: '100' }),
      svg('path', { d, class: 'run', pathLength: '100' })));
    return box;
  }
  // v0.17.6 : trois points qui sautent l'un après l'autre (« ta-ta-ta »), égaliseur, pulsation, orbite
  if (kind === 'bounce') return h('span', { class: 'ai-loader ai-loader-bounce', 'aria-hidden': 'true', 'data-loader': 'bounce' }, ...[0, 1, 2].map((i) => h('i', { style: { '--i': i } })));
  if (kind === 'bars') return h('span', { class: 'ai-loader ai-loader-bars', 'aria-hidden': 'true', 'data-loader': 'bars' }, ...[0, 1, 2, 3].map((i) => h('i', { style: { '--i': i } })));
  if (kind === 'pulse') return h('span', { class: 'ai-loader ai-loader-pulse', 'aria-hidden': 'true', 'data-loader': 'pulse' }, h('i'), h('i'));
  if (kind === 'orbit') return h('span', { class: 'ai-loader ai-loader-orbit', 'aria-hidden': 'true', 'data-loader': 'orbit' }, h('i'), h('b'));
  // vague : 3 × 3 points, du coin haut-gauche au coin bas-droit (délai = ligne + colonne)
  return h('span', { class: 'ai-dots ai-loader ai-loader-wave', 'aria-hidden': 'true', 'data-loader': 'wave' },
    ...Array.from({ length: 9 }, (_, i) => h('i', { style: { '--d': (i % 3) + Math.floor(i / 3) } })));
}

// ---------- liste des tâches ----------
// une étape : { id, text, state: 'todo' | 'now' | 'ok' | 'stop', chips: [{ label, icon, title }], sub: [texte],
//   kind: 'thought' (réflexion du modèle, en Markdown) | 'tool' (appel d'outil), tool: 'web_search', thought: texte, ms }
// v0.17.5 : présentation « puce de réflexion » : une pastille avec un point par étape (bleu = outil),
// « Réfléchit » qui brille et le chrono ; pendant le travail, seule l'étape en cours se voit (on clique
// pour tout voir) ; chaque réflexion du modèle est une étape à part, rendue en Markdown, entre les
// recherches. Les mots arrivent flous puis se posent.
const chipEl = (c) => h('span', { class: 'ai-task-chip', title: c.title || c.label }, ico(c.icon || 'paper', 'ic-s'), h('span', { text: c.label }));
const secs = (ms) => T('{s} s', { s: fmt(ms) });
function fillDetail(li, s) {
  const body = li.querySelector('.ai-step-body');
  body.querySelector('.ai-step-detail')?.remove();
  if (!s.chips?.length && !s.sub?.length) return;
  body.append(h('div', { class: 'ai-step-detail' },
    ...(s.sub || []).map((t) => h('div', { class: 'ai-step-sub', text: t })),
    s.chips?.length ? h('div', { class: 'ai-task-chips' }, ...s.chips.slice(0, 6).map(chipEl),
      s.chips.length > 6 ? h('span', { class: 'ai-task-chip more', text: `+${s.chips.length - 6}` }) : null) : null));
}
// la réflexion du modèle, en Markdown (les ** et les listes ne s'affichent plus en brut)
function paintThought(box, text, key, live) {
  try {
    const { fragment } = renderMarkdown(text || '', { path: '', resolve: () => null });
    box.replaceChildren(fragment);
  } catch { box.textContent = text || ''; }
  revealWords(box, key, live);
}
function stepEl(s, { live = false } = {}) {
  const li = h('li', { class: `${s.state || 'ok'}${s.kind ? ` k-${s.kind}` : ''}`, 'data-step': s.id || null, 'data-kind': s.kind || null },
    h('span', { class: 'ai-step-dot', 'aria-hidden': 'true' }),
    h('div', { class: 'ai-step-body' },
      h('div', { class: 'ai-step-line' },
        s.tool ? h('span', { class: 'ai-tool-tag', text: s.tool }) : null,
        h('span', { class: 'ai-step-text', text: s.text }),
        s.state === 'todo' ? h('small', { class: 'ai-step-plan', text: T('prévu') }) : null,
        h('small', { class: 'ai-step-dur', text: s.ms >= 100 ? secs(s.ms) : '' }))));
  if (s.kind === 'thought') {
    const box = h('div', { class: 'ai-model-thought md', 'data-model-thought': '' });
    li.querySelector('.ai-step-body').append(box);
    paintThought(box, s.thought || '', s, live);
  }
  fillDetail(li, s);
  return li;
}
const dotEl = (s) => h('i', { class: `${s.kind === 'tool' ? 'tool' : s.kind === 'thought' ? 'think' : ''}${s.state === 'now' ? ' live' : ''}` });

// Vue en direct pendant que l'IA travaille.
// t.plan([{ id, text }]) montre ce qui est prévu ; t.step(texte, { id, chips, tool }) démarre une étape
// (la précédente passe en « faite », une étape prévue de même id prend sa place) ;
// t.detail({ chips, sub }) complète l'étape en cours ; t.thought(morceau) ajoute à la réflexion
// en cours (ou en commence une nouvelle après une recherche) ; t.retract(id) retire l'étape en
// cours si c'est elle ; t.done() replie le tout.
const MAX_THOUGHT = 20000;

export function thinking({ label = T('Réfléchit') } = {}) {
  const t0 = performance.now();
  const steps = [];
  const time = h('span', { class: 'ai-think-time', text: secs(0) });
  const lab = h('span', { class: 'ai-think-label shimmer', text: label });
  const dots = h('span', { class: 'ai-think-dots', 'aria-hidden': 'true' });
  const list = h('ol', { class: 'ai-think-steps ai-tasks peek' });
  const head = h('button', { class: 'ai-think-head', type: 'button', 'aria-expanded': 'false', title: T('Voir toutes les étapes') }, loader(), lab, dots, time, ico('chevron-down', 'ic-s ai-think-chev'));
  const el = h('div', { class: 'ai-think running', role: 'status', 'aria-live': 'polite' }, head, h('div', { class: 'ai-think-body' }, list));
  // v0.17.6 : Réglages › Apparence › « Réflexion dépliée »
  let open = thinkOpenPref();
  if (open) { el.classList.add('open'); list.classList.remove('peek'); head.setAttribute('aria-expanded', 'true'); }
  head.addEventListener('click', () => {
    open = !open;
    el.classList.toggle('open', open);
    list.classList.toggle('peek', !open && el.classList.contains('running'));
    if (el.classList.contains('finished')) el.classList.toggle('collapsed', !open);
    head.setAttribute('aria-expanded', String(open));
  });
  // v0.20 : le compteur s'arrête aussi si le bloc quitte la page (chat changé en cours de réponse)
  const tick = setInterval(() => { if (!el.isConnected && performance.now() - t0 > 2000) { clearInterval(tick); return; } time.textContent = secs(performance.now() - t0); }, 100);
  const rows = new Map(); // étape → <li>
  let said = ''; // toute la réflexion (gardée avec la réponse)
  let raf = 0;
  const current = () => [...steps].reverse().find((s) => s.state === 'now');
  const drawDots = () => dots.replaceChildren(...steps.filter((s) => s.state !== 'todo').slice(-14).map(dotEl));
  const finishCurrent = (state = 'ok') => {
    const c = current();
    if (!c) return;
    c.state = state;
    c.ms = Math.round(performance.now() - c.t0);
    const li = rows.get(c);
    li.classList.remove('now'); li.classList.add(state);
    li.querySelector('.ai-step-dur').textContent = c.ms >= 100 ? secs(c.ms) : '';
    if (c.kind === 'thought') paintThought(li.querySelector('.ai-model-thought'), c.thought, c, false);
  };
  const place = (s, li) => {
    // une étape qui démarre passe avant les étapes encore prévues
    const firstTodo = steps.find((x) => x.state === 'todo' && x !== s);
    const i = steps.indexOf(s);
    if (i !== -1) steps.splice(i, 1);
    if (firstTodo) { steps.splice(steps.indexOf(firstTodo), 0, s); rows.get(firstTodo).before(li); } else { steps.push(s); list.append(li); }
    list.querySelectorAll('li.last').forEach((x) => x.classList.remove('last'));
    li.classList.add('last');
    drawDots();
  };
  const api = {
    el,
    steps,
    plan(items) {
      for (const it of items || []) {
        if (!it?.text || steps.some((s) => s.id && s.id === it.id)) continue;
        const s = { id: it.id, text: it.text, state: 'todo' };
        steps.push(s);
        const li = stepEl(s);
        rows.set(s, li);
        list.append(li);
      }
    },
    step(text, { id, chips, sub, tool, kind } = {}) {
      if (!text) return;
      const last = current();
      if (last && last.text === text && !id) return;
      finishCurrent();
      let s = id ? steps.find((x) => x.id === id && x.state === 'todo') : null;
      const k = kind || (tool ? 'tool' : undefined);
      if (s) {
        rows.get(s).remove();
        Object.assign(s, { text, state: 'now', chips, sub, tool, kind: k, t0: performance.now() });
      } else s = { id, text, state: 'now', chips, sub, tool, kind: k, t0: performance.now() };
      const li = stepEl(s, { live: true });
      rows.set(s, li);
      place(s, li);
    },
    detail({ chips, sub } = {}) {
      const c = current() || steps.filter((s) => s.state !== 'todo').at(-1);
      if (!c) return;
      if (chips) c.chips = chips;
      if (sub) c.sub = [...(c.sub || []), ...sub];
      fillDetail(rows.get(c), c);
    },
    // Morceau de la réflexion du modèle : il va dans la réflexion en cours, ou en démarre une nouvelle
    // (« Réfléchit encore ») si une autre étape (une recherche…) est passée entre-temps.
    thought(t) {
      if (!t) return;
      let c = current();
      if (c?.kind !== 'thought') {
        const n = steps.filter((s) => s.kind === 'thought').length;
        api.step(n ? T('Réfléchit encore') : T('Réflexion du modèle'), { id: n ? undefined : 'model-think', kind: 'thought' });
        c = current();
        if (said) said += '\n\n';
      }
      if (said.length < MAX_THOUGHT) said += t;
      c.thought = (c.thought || '') + t;
      if (!raf) {
        raf = requestAnimationFrame(() => {
          raf = 0;
          const x = steps.filter((s) => s.kind === 'thought').at(-1);
          const li = x && rows.get(x);
          const box = li?.querySelector('.ai-model-thought');
          if (box) { paintThought(box, x.thought, x, x.state === 'now'); box.scrollTop = box.scrollHeight; }
        });
      }
    },
    // retire l'étape en cours si c'est « id » (ex. « Écrit la réponse » quand le modèle relance une recherche)
    retract(id) {
      const c = current();
      if (!c || c.id !== id) return;
      rows.get(c).remove(); rows.delete(c);
      steps.splice(steps.indexOf(c), 1);
      const prev = steps.filter((s) => s.state !== 'todo').at(-1);
      if (prev) { prev.state = 'now'; const li = rows.get(prev); li.classList.remove('ok'); li.classList.add('now', 'last'); }
      drawDots();
    },
    ms: () => Math.round(performance.now() - t0),
    done({ stopped = false } = {}) {
      clearInterval(tick);
      cancelAnimationFrame(raf);
      const ms = api.ms();
      finishCurrent(stopped ? 'stop' : 'ok');
      for (const s of steps.filter((x) => x.state === 'todo')) { rows.get(s).remove(); steps.splice(steps.indexOf(s), 1); }
      el.classList.remove('running');
      el.classList.add('finished');
      el.classList.toggle('collapsed', !open);
      list.classList.remove('peek');
      head.setAttribute('aria-expanded', String(open));
      head.querySelector('.ai-loader')?.replaceWith(h('span', { class: 'ai-think-done', 'aria-hidden': 'true' }, ico(stopped ? 'cross' : 'check', 'ic-s')));
      lab.classList.remove('shimmer');
      lab.textContent = stopped ? T('Arrêté après {s} s', { s: fmt(ms) }) : T('Réfléchi pendant {s} s', { s: fmt(ms) });
      time.remove();
      drawDots();
      return {
        ms, ...(said.trim() ? { text: said.trim() } : {}),
        steps: steps.map(({ text, state, chips, sub, kind, tool, thought, ms: d }) => ({
          text, ...(state === 'stop' ? { state } : {}), ...(chips?.length ? { chips } : {}), ...(sub?.length ? { sub } : {}),
          ...(kind ? { kind } : {}), ...(tool ? { tool } : {}), ...(thought?.trim() ? { thought: thought.trim().slice(0, MAX_THOUGHT) } : {}), ...(d != null ? { ms: d } : {}),
        })),
      };
    },
  };
  return api;
}

// Vue repliée d'une réponse déjà finie (gardée dans la discussion).
// Les étapes sont des textes (avant la v0.12) ou des objets { text, chips, sub, kind, thought }.
export function thoughtView(th) {
  if (!th || !th.steps?.length) return '';
  const steps = th.steps.map((s) => (typeof s === 'string' ? { text: s, state: 'ok' } : { ...s, state: s.state || 'ok' }));
  // avant la v0.17.5 : une seule réflexion, gardée à part
  const inline = steps.some((s) => s.kind === 'thought' && s.thought);
  const head = h('button', { class: 'ai-think-head', type: 'button', 'aria-expanded': 'false', title: T('Voir toutes les étapes') },
    h('span', { class: 'ai-think-done', 'aria-hidden': 'true' }, ico('check', 'ic-s')),
    h('span', { class: 'ai-think-label', text: T('Réfléchi pendant {s} s', { s: fmt(th.ms || 0) }) }),
    h('span', { class: 'ai-think-dots', 'aria-hidden': 'true' }, ...steps.slice(-14).map(dotEl)),
    ico('chevron-down', 'ic-s ai-think-chev'));
  const startOpen = thinkOpenPref();
  if (startOpen) head.setAttribute('aria-expanded', 'true');
  const el = h('div', { class: `ai-think finished ${startOpen ? 'open' : 'collapsed'}` }, head,
    h('div', { class: 'ai-think-body' }, h('ol', { class: 'ai-think-steps ai-tasks' }, ...steps.map((s) => stepEl(s)))),
    th.text && !inline ? h('details', { class: 'ai-model-thought-saved' }, h('summary', { text: T('Réflexion du modèle') }), h('div', { class: 'ai-model-thought md', 'data-model-thought': '' })) : null);
  const saved = el.querySelector('.ai-model-thought-saved .ai-model-thought');
  if (saved) paintThought(saved, th.text, th, false);
  head.addEventListener('click', () => {
    const open = !el.classList.toggle('collapsed');
    el.classList.toggle('open', open);
    head.setAttribute('aria-expanded', String(open));
  });
  return el;
}

const iconFor = (p) => (/\.board\.json$/i.test(p) ? 'board' : /\.csv$/i.test(p) ? 'grid' : /\.html?$/i.test(p) ? 'globe' : /\.slides\.md$/i.test(p) ? 'multiples-screens' : /\.md$/i.test(p) ? 'paper' : 'code');

// Étapes lisibles à partir des évènements du flux (meta, read, web, premier morceau de texte).
export function stepsFor(mode, { context, target, web = false } = {}) {
  const name = (p) => String(p || '').split('/').pop();
  return {
    // ce que l'IA prévoit de faire, montré en gris dès le départ
    plan() {
      if (mode === 'code') return [{ id: 'write', text: T('Écrit le code') }];
      return [...(web ? [{ id: 'web', text: T('Cherche sur le web') }] : []), { id: 'write', text: T('Écrit la réponse') }];
    },
    start() {
      if (mode === 'code') return target ? T('Regarde {name}', { name: name(target) }) : T('Regarde ton code');
      const f = context?.folders?.length || 0; const n = context?.notes?.length || 0;
      if (f === 1 && !n) return T('Ouvre le dossier {name}', { name: context.folders[0] || T('racine') });
      if (f || n) return T('Ouvre ce que tu as choisi ({n})', { n: f + n });
      return T('Cherche dans ta base');
    },
    meta(o) {
      const n = o?.sources?.length || 0;
      if (mode === 'code') return n ? T('Parcourt {n} fichiers du dossier', { n }) : '';
      return n === 0 ? T('Rien de proche dans tes notes') : n === 1 ? T('Trouve 1 note utile') : T('Trouve {n} notes utiles', { n });
    },
    // les notes ou fichiers trouvés, en petites puces sous l'étape
    chips(list) {
      return (list || []).map((s) => (typeof s === 'string' ? { path: s } : s)).filter((s) => s?.path)
        .map((s) => ({ label: s.title || name(s.path).replace(/\.md$/i, ''), title: s.path, icon: iconFor(s.path) }));
    },
    read(o) {
      const paths = (o?.read?.length ? o.read : o?.paths) || [];
      if (!paths.length) return T('Cherche un fichier de plus');
      return T('Lit {files}', { files: paths.slice(0, 3).map(name).join(', ') + (paths.length > 3 ? '…' : '') });
    },
    web(o) {
      if (o?.query != null && !o.results) {
        const qs = (o.queries || []).filter(Boolean).slice(0, 3);
        return qs.length ? T('Cherche sur le web : {q}', { q: qs.map((q) => `« ${q} »`).join(', ') }) : T('Cherche sur le web');
      }
      if (o?.error) return T('Recherche web indisponible');
      const n = o?.found ?? o?.results?.length ?? 0;
      return n === 0 ? T('Rien trouvé sur le web') : n === 1 ? T('Trouve 1 page web') : T('Trouve {n} pages web', { n });
    },
    open(o) {
      const site = (() => { try { return new URL(o.url).hostname.replace(/^www\./, ''); } catch { return ''; } })();
      if (o.state === 'now') return T('Ouvre {site}', { site });
      if (o.state === 'err') return T('Page illisible : {site}', { site });
      return T('A lu « {title} »', { title: o.title || site });
    },
    write() { return mode === 'code' ? T('Écrit le code') : T('Écrit la réponse'); },
  };
}
