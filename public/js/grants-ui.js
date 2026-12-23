// Partage d'un document précis avec un autre compte du serveur (0.16) :
// fenêtre « Partager avec un compte… », liste « Avec moi » et rubrique des réglages.
import { T } from './i18n.js';
import { api } from './api.js';
import { h, ico, iconBtn, toast, fmtDate } from './ui.js';
import { modePicker } from './shares-ui.js';
import { avatarEl } from './avatar.js';

const nameOf = (p) => p.split('/').pop().replace(/\.slides\.md$/i, '').replace(/\.md$/i, '');
const KIND_ICON = { note: 'paper', slides: 'multiples-screens', image: 'gallery', board: 'board' };
const openGrant = (g) => { location.href = `/g/${encodeURIComponent(g.id)}`; };
const modeBadge = (g) => h('span', { class: 'badge', 'data-grant-mode': g.mode, text: g.mode === 'edit' ? T('modification') : T('lecture') });

// Fenêtre « Partager avec un compte… » sur une note ou un fichier de sa base
export function grantModal(path, { modal }) {
  modal(T('Partager « {name} » avec un compte', { name: nameOf(path) }), (close) => {
    const err = h('div', { class: 'msg err hidden', role: 'alert' });
    const who = h('select', { class: 'input', id: 'grant-to', 'aria-label': T('Avec qui') });
    const mode = modePicker('read');
    const btn = h('button', { class: 'btn primary', type: 'submit', disabled: true }, ico('users'), T('Partager'));
    const list = h('div', { class: 'grant-list' });
    const draw = async () => {
      let out = [];
      try { ({ out } = await api('GET', `/api/v1/grants?path=${encodeURIComponent(path)}`)); } catch { /* rien */ }
      list.replaceChildren(...(out.length ? [h('label', { text: T('Déjà partagé avec') }), ...out.map((g) => row(g))] : []));
    };
    const row = (g) => h('div', { class: 'token-row grant-row', 'data-grant': g.id },
      avatarEl({ name: g.to, size: 26 }),
      h('div', { class: 'meta' }, h('b', { text: g.to }), h('small', { text: g.lastOpened ? T('ouvert le {date}', { date: fmtDate(g.lastOpened) }) : T('Pas encore ouvert') })),
      h('select', { class: 'input', 'aria-label': T('Ce que la personne peut faire'), style: { maxWidth: '200px', width: 'auto' }, onchange: async (e) => {
        try { await api('PATCH', `/api/v1/grants/${encodeURIComponent(g.id)}`, { body: { mode: e.target.value } }); g.mode = e.target.value; toast(T('Partage modifié')); } catch (ex) { toast(T(ex.message), { err: true }); }
      } }, h('option', { value: 'read', text: T('Lecture seule'), selected: g.mode === 'read' }), h('option', { value: 'edit', text: T('Lecture et modification'), selected: g.mode === 'edit' })),
      iconBtn('trash', T('Ne plus partager'), async () => { await api('DELETE', `/api/v1/grants/${encodeURIComponent(g.id)}`).catch(() => {}); toast(T('Partage retiré')); draw(); }));
    api('GET', '/api/v1/grants/people').then(({ people }) => {
      if (!people.length) { who.replaceChildren(h('option', { value: '', text: T('Personne d\'autre sur ce serveur') })); return; }
      who.replaceChildren(...people.map((p) => h('option', { value: p.username, text: p.username })));
      btn.disabled = false;
    }).catch(() => {});
    draw();
    const form = h('form', { class: 'share-form' },
      err,
      h('p', { class: 'muted', text: T('La personne verra ce document dans « Avec moi », et rien d\'autre de ta base. Ses agents IA aussi. Il reste dans ta base.') }),
      h('div', { class: 'field' }, h('label', { for: 'grant-to', text: T('Avec qui') }), who),
      h('div', { class: 'field' }, h('label', { text: T('Ce que la personne peut faire') }), mode.el),
      list,
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, T('Fermer')), btn));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!who.value) return;
      btn.disabled = true; err.classList.add('hidden');
      try {
        await api('POST', '/api/v1/grants', { body: { path, to: who.value, mode: mode.value() } });
        toast(T('Partagé avec {name}', { name: who.value }));
        await draw();
      } catch (ex) { err.textContent = T(ex.message); err.classList.remove('hidden'); } finally { btn.disabled = false; }
    });
    return form;
  });
}

// Une ligne « document partagé avec moi »
function incomingRow(g, onRemove) {
  return h('div', { class: 'token-row grant-row', 'data-grant': g.id },
    ico(KIND_ICON[g.kind] || 'paper'),
    h('div', { class: 'meta' },
      h('b', { text: g.name, style: { cursor: g.missing ? 'default' : 'pointer' }, onclick: () => !g.missing && openGrant(g) }),
      h('small', { text: g.missing ? T('Supprimé par {name}', { name: g.from }) : T('Partagé par {name}', { name: g.from }) })),
    modeBadge(g),
    g.missing ? null : iconBtn('external-link', T('Ouvrir'), () => openGrant(g)),
    iconBtn('cross', T('Enlever de ma liste'), async () => { await api('DELETE', `/api/v1/grants/${encodeURIComponent(g.id)}`).catch(() => {}); onRemove(); }));
}

// Liste « Avec moi » (bouton à côté de Ma base / Partagé)
export function withMeModal({ modal }) {
  modal(T('Partagés avec moi'), (close) => {
    const list = h('div', { class: 'grant-list', id: 'with-me' }, h('p', { class: 'muted', text: T('Chargement…') }));
    const load = async () => {
      let inc = [];
      try { inc = (await api('GET', '/api/v1/grants')).in; } catch { /* rien */ }
      list.replaceChildren(...(inc.length ? inc.map((g) => incomingRow(g, load))
        : [h('p', { class: 'empty', style: { padding: 0 }, text: T('Personne ne t\'a encore partagé de document.') })]));
    };
    load();
    return [list, h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, T('Fermer')))];
  });
}

// Rubrique « Entre comptes » des réglages : ce que je partage, et ce qu'on me partage
export function grantsSection({ handleAuthError, openPath }) {
  const out = h('div', { class: 'grant-list', id: 'grants-out' });
  const inc = h('div', { class: 'grant-list', id: 'grants-in' });
  const empty = (text) => h('p', { class: 'empty', style: { padding: 0 }, text });
  const load = async () => {
    let data;
    try { data = await api('GET', '/api/v1/grants'); } catch (e) { return handleAuthError(e); }
    out.replaceChildren(...(data.out.length ? data.out.map((g) => h('div', { class: 'token-row grant-row', 'data-grant': g.id },
      ico(KIND_ICON[g.kind] || 'paper'),
      h('div', { class: 'meta' },
        h('b', { text: g.path, title: g.path, style: { cursor: 'pointer' }, onclick: () => !g.missing && openPath(g.path) }),
        h('small', { text: `${T('avec {name}', { name: g.to })} · ${T('créé le {date}', { date: fmtDate(g.createdAt) })}${g.lastOpened ? ` · ${T('ouvert le {date}', { date: fmtDate(g.lastOpened) })}` : ''}` })),
      g.missing ? h('span', { class: 'badge err', text: T('supprimé') }) : null,
      h('select', { class: 'input', 'aria-label': T('Ce que la personne peut faire'), style: { maxWidth: '200px', width: 'auto' }, onchange: async (e) => {
        try { await api('PATCH', `/api/v1/grants/${encodeURIComponent(g.id)}`, { body: { mode: e.target.value } }); g.mode = e.target.value; toast(T('Partage modifié')); } catch (ex) { toast(T(ex.message), { err: true }); }
      } }, h('option', { value: 'read', text: T('Lecture seule'), selected: g.mode === 'read' }), h('option', { value: 'edit', text: T('Lecture et modification'), selected: g.mode === 'edit' })),
      g.missing ? null : iconBtn('image', T('Actualiser les images'), async () => {
        try { await api('PATCH', `/api/v1/grants/${encodeURIComponent(g.id)}`, { body: { mode: g.mode, refreshAttachments: true } }); toast(T('Images du partage actualisées')); } catch (ex) { toast(T(ex.message), { err: true }); }
      }),
      iconBtn('trash', T('Ne plus partager'), async () => { await api('DELETE', `/api/v1/grants/${encodeURIComponent(g.id)}`).catch(() => {}); toast(T('Partage retiré')); load(); })))
      : [empty(T('Tu ne partages aucun document avec un autre compte. Menu d\'une note ou d\'un fichier, puis « Partager avec un compte… ».'))]));
    inc.replaceChildren(...(data.in.length ? data.in.map((g) => incomingRow(g, load)) : [empty(T('Personne ne t\'a encore partagé de document.'))]));
  };
  load();
  return [
    h('h3', { text: T('Ce que tu partages') }), out,
    h('h3', { text: T('Partagés avec moi') }), inc,
  ];
}
