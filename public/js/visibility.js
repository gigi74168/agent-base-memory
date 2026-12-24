// v0.17.6 : qui voit cette note ? Un bouton « Privé / Équipe / Lien public » dans la barre de la note,
// d'après la maquette « Visibility Toggle » : l'étiquette tourne comme une roue (les voisines
// apparaissent au survol), la couleur et l'icône suivent. Il montre l'état réel :
// - Privé : personne d'autre ;
// - Équipe : partagée avec des comptes de ce serveur (« Partager avec un compte… ») ;
// - Lien public : au moins un lien de partage (/s/…, avec code PIN).
// Au clic, un petit menu : Équipe et Lien ouvrent la fenêtre de partage correspondante,
// Privé retire tous les partages de la note (après confirmation).
import { T } from './i18n.js';
import { api } from './api.js';
import { h, ico, toast } from './ui.js';
import { popover } from './editors/common.js';

const SVG = {
  prive: '<rect x="5" y="11" width="14" height="10" rx="2" fill="currentColor" fill-opacity=".45"/><path d="M8 11V7a4 4 0 0 1 8 0v4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="16" r="1.5" fill="currentColor"/>',
  equipe: '<circle cx="9" cy="7" r="4" fill="currentColor"/><path d="M3 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2z" fill="currentColor"/><circle cx="17" cy="8" r="3" fill="currentColor" fill-opacity=".5"/><path d="M17 14a4 4 0 0 1 4 4v3h-4" fill="currentColor" fill-opacity=".5"/>',
  lien: '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8M3.6 15h16.8M11.5 3a17 17 0 0 0 0 18M12.5 3a17 17 0 0 1 0 18"/></g>',
};
const STATES = () => [
  { id: 'prive', label: T('Privé'), tone: 'var(--warn)', hint: T('Toi seul') },
  { id: 'equipe', label: T('Équipe'), tone: 'var(--info)', hint: T('Des comptes de ce serveur') },
  { id: 'lien', label: T('Lien public'), tone: 'var(--ok)', hint: T('Toute personne qui a le lien et le code') },
];
const svgOf = (id) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', '18'); s.setAttribute('height', '18'); s.setAttribute('aria-hidden', 'true');
  s.innerHTML = SVG[id];
  return s;
};
// quand la fenêtre ouverte par modal() se ferme
const whenModalCloses = (cb) => {
  const mo = new MutationObserver(() => { if (!document.querySelector('.overlay')) { mo.disconnect(); cb(); } });
  setTimeout(() => { if (!document.querySelector('.overlay')) cb(); else mo.observe(document.body, { childList: true }); }, 50);
};

export function visibilityToggle({ path, modal, canShare, canGrant, shareModal, grantModal }) {
  const states = STATES();
  const N = states.length; const REP = 5;
  const icons = states.map((s) => { const v = svgOf(s.id); v.dataset.v = s.id; return v; });
  const rows = Array.from({ length: N * REP }, (_, i) => h('span', { text: states[i % N].label }));
  const list = h('span', { class: 'vt-list' }, ...rows);
  const wheel = h('span', { class: 'vt-wheel' }, list);
  const btn = h('button', { type: 'button', class: 'vt', 'data-visibility': 'prive', 'aria-haspopup': 'menu' },
    h('span', { class: 'vt-in' }, h('span', { class: 'vt-ic' }, ...icons), wheel));
  let state = 0; let pos = N * 2; let info = { shares: [], grants: [] };
  const paint = (animate) => {
    const s = states[state];
    btn.style.setProperty('--tone', s.tone);
    btn.dataset.visibility = s.id;
    icons.forEach((ic, i) => ic.classList.toggle('on', i === state));
    rows.forEach((r, i) => { r.classList.toggle('cur', i === pos); r.classList.toggle('near', Math.abs(i - pos) === 1); });
    if (!animate) list.style.transition = 'none';
    list.style.transform = `translateY(${12 - pos * 16}px)`;
    const w = rows[pos].offsetWidth || s.label.length * 7.5;
    wheel.style.width = `${w}px`;
    if (!animate) { void list.offsetWidth; list.style.transition = ''; }
    btn.title = `${T('Qui voit cette note ?')} ${s.label} · ${s.hint}`;
    btn.setAttribute('aria-label', T('Visibilité : {v}. Appuie pour changer.', { v: s.label }));
  };
  // la roue tourne toujours dans le même sens jusqu'au nouvel état
  const goTo = (id, animate = true) => {
    const k = states.findIndex((s) => s.id === id);
    if (k < 0) return;
    const steps = (k - state + N) % N;
    state = k; pos += steps;
    paint(animate && steps > 0);
    if (pos >= N * 4) setTimeout(() => { pos -= N * 2; paint(false); }, 500);
  };
  const load = async () => {
    const [sh, gr] = await Promise.all([
      canShare() ? api('GET', '/api/v1/shares').then((r) => r.shares.filter((s) => s.path === path && s.type === 'file')).catch(() => []) : [],
      canGrant() ? api('GET', `/api/v1/grants?path=${encodeURIComponent(path)}`).then((r) => r.out || []).catch(() => []) : [],
    ]);
    info = { shares: sh, grants: gr };
    goTo(sh.length ? 'lien' : gr.length ? 'equipe' : 'prive');
  };
  const makePrivate = () => {
    const n = info.shares.length + info.grants.length;
    if (!n) { goTo('prive'); return; }
    modal(T('Rendre la note privée ?'), (close) => [
      h('p', { text: T('Les {n} partages de cette note seront retirés : les liens ne marcheront plus et les comptes ne la verront plus.', { n }) }),
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, T('Annuler')),
        h('button', { class: 'btn primary', type: 'button', style: { background: 'var(--danger)' }, 'data-visibility-private': '', onclick: async () => {
          await Promise.all([...info.shares.map((s) => api('DELETE', `/api/v1/shares/${encodeURIComponent(s.id)}`).catch(() => {})),
            ...info.grants.map((g) => api('DELETE', `/api/v1/grants/${encodeURIComponent(g.id)}`).catch(() => {}))]);
          close(); toast(T('Note privée')); load();
        } }, ico('lock', 'ic-s'), T('Rendre privée'))),
    ]);
  };
  btn.addEventListener('click', () => popover(btn, [
    { label: T('Privé'), icon: 'lock', hint: T('Toi seul'), run: makePrivate },
    canGrant() ? { label: T('Équipe'), icon: 'users', hint: T('Partager avec un compte…'), run: () => { grantModal(path, { modal }); whenModalCloses(load); } } : null,
    canShare() ? { label: T('Lien public'), icon: 'globe', hint: T('Lien avec code PIN…'), run: () => { shareModal(path, 'file', { modal }); whenModalCloses(load); } } : null,
  ].filter(Boolean), { label: T('Qui voit cette note ?') }));
  btn.addEventListener('pointerenter', () => btn.classList.add('peek'));
  btn.addEventListener('pointerleave', () => btn.classList.remove('peek'));
  requestAnimationFrame(() => { paint(false); load(); });
  btn.refresh = load;
  return btn;
}
