// « L'IA réfléchit » : une petite grille de points animée, le libellé qui brille, le temps qui
// défile, puis la liste des étapes (cherche, lit, écrit). Une fois la réponse finie, tout se
// replie en « Réfléchi pendant 3,2 s », que l'on peut rouvrir. Composant original.
import { T } from './i18n.js';
import { h, ico } from './ui.js';

const fmt = (ms) => (ms / 1000).toLocaleString(document.documentElement.lang || 'fr', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function dots() {
  // 3 × 3 points ; la vague va du coin haut-gauche au coin bas-droit (délai = ligne + colonne)
  return h('span', { class: 'ai-dots', 'aria-hidden': 'true' },
    ...Array.from({ length: 9 }, (_, i) => h('i', { style: { '--d': (i % 3) + Math.floor(i / 3) } })));
}

// Vue en direct pendant que l'IA travaille.
// t.step(texte) ajoute une étape (la précédente passe en « faite »), t.done() replie le tout.
export function thinking({ label = T('Réfléchit') } = {}) {
  const t0 = performance.now();
  const steps = [];
  const time = h('span', { class: 'ai-think-time', text: '0,0 s' });
  const lab = h('span', { class: 'ai-think-label shimmer', text: label });
  const list = h('ol', { class: 'ai-think-steps' });
  const head = h('button', { class: 'ai-think-head', type: 'button', 'aria-expanded': 'true' }, dots(), lab, time, ico('chevron-down', 'ic-s ai-think-chev'));
  const el = h('div', { class: 'ai-think running', role: 'status', 'aria-live': 'polite' }, head, list);
  head.addEventListener('click', () => {
    const open = !el.classList.toggle('collapsed');
    head.setAttribute('aria-expanded', String(open));
  });
  const tick = setInterval(() => { time.textContent = T('{s} s', { s: fmt(performance.now() - t0) }); }, 100);
  const api = {
    el,
    steps,
    step(text) {
      if (!text || steps[steps.length - 1] === text) return;
      list.lastElementChild?.classList.replace('now', 'ok');
      steps.push(text);
      list.append(h('li', { class: 'now' }, h('span', { class: 'ai-step-dot', 'aria-hidden': 'true' }), h('span', { text })));
    },
    ms: () => Math.round(performance.now() - t0),
    done({ stopped = false } = {}) {
      clearInterval(tick);
      const ms = api.ms();
      list.lastElementChild?.classList.replace('now', stopped ? 'stop' : 'ok');
      el.classList.remove('running');
      el.classList.add('collapsed', 'finished');
      head.setAttribute('aria-expanded', 'false');
      lab.classList.remove('shimmer');
      lab.textContent = stopped ? T('Arrêté après {s} s', { s: fmt(ms) }) : T('Réfléchi pendant {s} s', { s: fmt(ms) });
      time.remove();
      return { ms, steps: steps.slice() };
    },
  };
  return api;
}

// Vue repliée d'une réponse déjà finie (gardée dans la discussion).
export function thoughtView(th) {
  if (!th || !th.steps?.length) return '';
  const head = h('button', { class: 'ai-think-head', type: 'button', 'aria-expanded': 'false' },
    h('span', { class: 'ai-think-done', 'aria-hidden': 'true' }, ico('check', 'ic-s')),
    h('span', { class: 'ai-think-label', text: T('Réfléchi pendant {s} s', { s: fmt(th.ms || 0) }) }),
    ico('chevron-down', 'ic-s ai-think-chev'));
  const el = h('div', { class: 'ai-think finished collapsed' }, head,
    h('ol', { class: 'ai-think-steps' }, ...th.steps.map((s) => h('li', { class: 'ok' }, h('span', { class: 'ai-step-dot', 'aria-hidden': 'true' }), h('span', { text: s })))));
  head.addEventListener('click', () => {
    const open = !el.classList.toggle('collapsed');
    head.setAttribute('aria-expanded', String(open));
  });
  return el;
}

// Étapes lisibles à partir des évènements du flux (meta, read, premier morceau de texte).
export function stepsFor(mode, { context, target } = {}) {
  const name = (p) => String(p || '').split('/').pop();
  return {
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
      const n = o?.results?.length || 0;
      return n === 0 ? T('Rien trouvé sur le web') : n === 1 ? T('Trouve 1 page web') : T('Trouve {n} pages web', { n });
    },
    write() { return mode === 'code' ? T('Écrit le code') : T('Écrit la réponse'); },
  };
}
