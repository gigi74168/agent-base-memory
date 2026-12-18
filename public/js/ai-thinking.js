// « L'IA réfléchit » : une petite icône animée (4 au choix), le libellé qui brille, le temps qui
// défile en chiffres fixes, puis la liste des tâches : ce qui est fait (✓), ce qui est en cours
// et ce qui est prévu (en gris). Une fois la réponse finie, tout se replie en
// « Réfléchi pendant 3,2 s », que l'on peut rouvrir. Composants originaux.
import { T } from './i18n.js';
import { h, ico } from './ui.js';

const fmt = (ms) => (ms / 1000).toLocaleString(document.documentElement.lang || 'fr', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

// ---------- icônes « réfléchit » ----------
export const LOADERS = ['wave', 'spin', 'stars', 'infinity'];
export const loaderNames = () => ({ auto: T('Selon le thème'), wave: T('Vague de points'), spin: T('Points qui tournent'), stars: T('Étoiles'), infinity: T('Infini') });
// « auto » : les étoiles dans les thèmes Studio, la vague de points ailleurs
export function loaderKind() {
  const v = localStorage.getItem('abm-think-icon') || 'auto';
  if (LOADERS.includes(v)) return v;
  return String(document.documentElement.dataset.theme || 'studio').startsWith('studio') ? 'stars' : 'wave';
}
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
export function loader(kind = loaderKind()) {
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
  // vague : 3 × 3 points, du coin haut-gauche au coin bas-droit (délai = ligne + colonne)
  return h('span', { class: 'ai-dots ai-loader ai-loader-wave', 'aria-hidden': 'true', 'data-loader': 'wave' },
    ...Array.from({ length: 9 }, (_, i) => h('i', { style: { '--d': (i % 3) + Math.floor(i / 3) } })));
}

// ---------- liste des tâches ----------
// une étape : { id, text, state: 'todo' | 'now' | 'ok' | 'stop', chips: [{ label, icon, title }], sub: [texte] }
const chipEl = (c) => h('span', { class: 'ai-task-chip', title: c.title || c.label }, ico(c.icon || 'paper', 'ic-s'), h('span', { text: c.label }));
function fillDetail(li, s) {
  const body = li.querySelector('.ai-step-body');
  body.querySelector('.ai-step-detail')?.remove();
  if (!s.chips?.length && !s.sub?.length) return;
  body.append(h('div', { class: 'ai-step-detail' },
    ...(s.sub || []).map((t) => h('div', { class: 'ai-step-sub', text: t })),
    s.chips?.length ? h('div', { class: 'ai-task-chips' }, ...s.chips.slice(0, 6).map(chipEl),
      s.chips.length > 6 ? h('span', { class: 'ai-task-chip more', text: `+${s.chips.length - 6}` }) : null) : null));
}
function stepEl(s) {
  const li = h('li', { class: s.state || 'ok', 'data-step': s.id || null },
    h('span', { class: 'ai-step-dot', 'aria-hidden': 'true' }),
    h('div', { class: 'ai-step-body' },
      h('div', { class: 'ai-step-line' }, h('span', { class: 'ai-step-text', text: s.text }),
        s.state === 'todo' ? h('small', { class: 'ai-step-plan', text: T('prévu') }) : null)));
  fillDetail(li, s);
  return li;
}

// Vue en direct pendant que l'IA travaille.
// t.plan([{ id, text }]) montre ce qui est prévu ; t.step(texte, { id, chips }) démarre une étape
// (la précédente passe en « faite », une étape prévue de même id prend sa place) ;
// t.detail({ chips, sub }) complète l'étape en cours ; t.done() replie le tout.
const MAX_THOUGHT = 20000;

export function thinking({ label = T('Réfléchit') } = {}) {
  const t0 = performance.now();
  const steps = [];
  const time = h('span', { class: 'ai-think-time', text: T('{s} s', { s: fmt(0) }) });
  const lab = h('span', { class: 'ai-think-label shimmer', text: label });
  const list = h('ol', { class: 'ai-think-steps ai-tasks' });
  const head = h('button', { class: 'ai-think-head', type: 'button', 'aria-expanded': 'true' }, loader(), lab, time, ico('chevron-down', 'ic-s ai-think-chev'));
  const el = h('div', { class: 'ai-think running', role: 'status', 'aria-live': 'polite' }, head, list);
  head.addEventListener('click', () => {
    const open = !el.classList.toggle('collapsed');
    head.setAttribute('aria-expanded', String(open));
  });
  const tick = setInterval(() => { time.textContent = T('{s} s', { s: fmt(performance.now() - t0) }); }, 100);
  const rows = new Map(); // étape → <li>
  // réflexion du modèle (mode « think ») : texte en direct, gardé avec la réponse
  let said = '';
  let box = null;
  let boxRaf = 0;
  const current = () => [...steps].reverse().find((s) => s.state === 'now');
  const finishCurrent = (state = 'ok') => {
    const c = current();
    if (!c) return;
    c.state = state;
    rows.get(c).className = state;
  };
  const place = (s, li) => {
    // une étape qui démarre passe avant les étapes encore prévues
    const firstTodo = steps.find((x) => x.state === 'todo' && x !== s);
    const i = steps.indexOf(s);
    if (i !== -1) steps.splice(i, 1);
    if (firstTodo) { steps.splice(steps.indexOf(firstTodo), 0, s); rows.get(firstTodo).before(li); } else { steps.push(s); list.append(li); }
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
    step(text, { id, chips, sub } = {}) {
      if (!text) return;
      const last = current();
      if (last && last.text === text && !id) return;
      finishCurrent();
      let s = id ? steps.find((x) => x.id === id && x.state === 'todo') : null;
      if (s) {
        rows.get(s).remove();
        Object.assign(s, { text, state: 'now', chips, sub });
      } else s = { id, text, state: 'now', chips, sub };
      const li = stepEl(s);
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
    // Morceau de la réflexion du modèle : une étape « Réflexion du modèle » avec le texte qui défile.
    thought(t) {
      if (!t) return;
      if (said.length < MAX_THOUGHT) said += t;
      if (!box) {
        api.step(T('Réflexion du modèle'), { id: 'model-think' });
        const li = [...rows.entries()].find(([s]) => s.id === 'model-think')?.[1];
        box = h('div', { class: 'ai-model-thought', 'data-model-thought': '' });
        li?.querySelector('.ai-step-body')?.append(box);
      }
      if (!boxRaf) boxRaf = requestAnimationFrame(() => { boxRaf = 0; box.textContent = said; box.scrollTop = box.scrollHeight; });
    },
    ms: () => Math.round(performance.now() - t0),
    done({ stopped = false } = {}) {
      clearInterval(tick);
      const ms = api.ms();
      finishCurrent(stopped ? 'stop' : 'ok');
      for (const s of steps.filter((x) => x.state === 'todo')) { rows.get(s).remove(); steps.splice(steps.indexOf(s), 1); }
      el.classList.remove('running');
      el.classList.add('collapsed', 'finished');
      head.setAttribute('aria-expanded', 'false');
      head.querySelector('.ai-loader')?.replaceWith(h('span', { class: 'ai-think-done', 'aria-hidden': 'true' }, ico(stopped ? 'cross' : 'check', 'ic-s')));
      lab.classList.remove('shimmer');
      lab.textContent = stopped ? T('Arrêté après {s} s', { s: fmt(ms) }) : T('Réfléchi pendant {s} s', { s: fmt(ms) });
      time.remove();
      cancelAnimationFrame(boxRaf);
      if (box) box.textContent = said;
      return { ms, ...(said.trim() ? { text: said.trim() } : {}), steps: steps.map(({ text, state, chips, sub }) => ({ text, ...(state === 'stop' ? { state } : {}), ...(chips?.length ? { chips } : {}), ...(sub?.length ? { sub } : {}) })) };
    },
  };
  return api;
}

// Vue repliée d'une réponse déjà finie (gardée dans la discussion).
// Les étapes sont des textes (avant la v0.12) ou des objets { text, chips, sub }.
export function thoughtView(th) {
  if (!th || !th.steps?.length) return '';
  const head = h('button', { class: 'ai-think-head', type: 'button', 'aria-expanded': 'false' },
    h('span', { class: 'ai-think-done', 'aria-hidden': 'true' }, ico('check', 'ic-s')),
    h('span', { class: 'ai-think-label', text: T('Réfléchi pendant {s} s', { s: fmt(th.ms || 0) }) }),
    ico('chevron-down', 'ic-s ai-think-chev'));
  const el = h('div', { class: 'ai-think finished collapsed' }, head,
    h('ol', { class: 'ai-think-steps ai-tasks' }, ...th.steps.map((s) => stepEl(typeof s === 'string' ? { text: s, state: 'ok' } : { ...s, state: s.state || 'ok' }))),
    th.text ? h('details', { class: 'ai-model-thought-saved' }, h('summary', { text: T('Réflexion du modèle') }), h('div', { class: 'ai-model-thought', 'data-model-thought': '', text: th.text })) : null);
  head.addEventListener('click', () => {
    const open = !el.classList.toggle('collapsed');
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
    write() { return mode === 'code' ? T('Écrit le code') : T('Écrit la réponse'); },
  };
}
