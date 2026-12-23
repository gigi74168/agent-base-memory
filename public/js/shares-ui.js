// Partage par lien (côté propriétaire) : fenêtre « Partager… » et rubrique « Partages » des réglages.
import { T, LOCALE } from './i18n.js';
import { api } from './api.js';
import { h, ico, iconBtn, toast, fmtDate } from './ui.js';

const shareUrl = (id) => `${location.origin}/s/${id}`;
export const randomPin = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 10000).padStart(4, '0');
const nameOf = (p) => (p ? p.split('/').pop().replace(/\.md$/i, '') : T('Toute la mémoire'));

function copy(text, msg = T('Lien copié')) {
  navigator.clipboard?.writeText(text).then(() => toast(msg), () => toast(text));
}

// Deux pastilles : lecture seule / lecture et modification
export function modePicker(value, onChange) {
  const opts = [{ v: 'read', label: T('Lecture seule'), icon: 'eye' }, { v: 'edit', label: T('Lecture et modification'), icon: 'pen' }];
  let cur = value;
  const chips = opts.map((o) => h('button', { type: 'button', role: 'radio', class: 'lang-chip', 'data-mode': o.v, onclick: () => { cur = o.v; sync(); onChange?.(cur); } }, ico(o.icon, 'ic-s'), ' ', o.label));
  const sync = () => chips.forEach((c, i) => { const on = opts[i].v === cur; c.classList.toggle('on', on); c.setAttribute('aria-checked', String(on)); });
  sync();
  return { el: h('div', { class: 'lang-picker', role: 'radiogroup', 'aria-label': T('Ce que la personne peut faire') }, chips), value: () => cur };
}

// Date de fin d'un lien, avec l'année quand elle n'est pas celle en cours
export const fmtExpiry = (iso) => {
  const d = new Date(iso);
  return d.toLocaleString(LOCALE, { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}), hour: '2-digit', minute: '2-digit' });
};
const HOUR = 3600000;
const DURATIONS = [
  { v: '1h', ms: HOUR, label: () => T('1 heure') },
  { v: '1d', ms: 24 * HOUR, label: () => T('1 jour') },
  { v: '7d', ms: 7 * 24 * HOUR, label: () => T('7 jours') },
  { v: '30d', ms: 30 * 24 * HOUR, label: () => T('30 jours') },
  { v: 'never', label: () => T('Sans limite') },
  { v: 'date', label: () => T('Jusqu\'à une date précise…') },
];
const pad = (n) => String(n).padStart(2, '0');
const localInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

// Durée de validité du lien. value() : undefined (inchangée), null (sans limite) ou date ISO.
function expiryPicker({ current = undefined, initial = '7d' } = {}) {
  const keep = current !== undefined;
  const sel = h('select', { class: 'input', id: 'share-expiry', 'aria-label': T('Durée de validité du lien') },
    keep ? h('option', { value: 'keep', text: current ? T('Inchangée (jusqu\'au {date})', { date: fmtExpiry(current) }) : T('Inchangée (sans limite)') }) : null,
    DURATIONS.map((d) => h('option', { value: d.v, text: d.label() })));
  sel.value = keep ? 'keep' : initial;
  const date = h('input', { class: 'input hidden', type: 'datetime-local', id: 'share-expiry-date', 'aria-label': T('Date de fin du lien'), min: localInput(new Date(Date.now() + 5 * 60000)),
    value: localInput(current ? new Date(current) : new Date(Date.now() + 7 * 24 * HOUR)) });
  const sync = () => date.classList.toggle('hidden', sel.value !== 'date');
  sel.addEventListener('change', () => { sync(); if (sel.value === 'date') date.focus(); });
  sync();
  return {
    el: h('div', { class: 'share-expiry' }, sel, date),
    value() {
      if (sel.value === 'keep') return undefined;
      if (sel.value === 'never') return null;
      if (sel.value === 'date') {
        const t = new Date(date.value).getTime();
        if (!Number.isFinite(t) || t <= Date.now()) throw new Error(T('Choisis une date de fin dans le futur.'));
        return new Date(t).toISOString();
      }
      return new Date(Date.now() + DURATIONS.find((d) => d.v === sel.value).ms).toISOString();
    },
  };
}
const expiryField = (picker) => h('div', { class: 'field' }, h('label', { for: 'share-expiry', text: T('Durée de validité') }), picker.el,
  h('small', { class: 'muted', text: T('Après cette date, le lien ne marche plus et les personnes connectées sont déconnectées.') }));

function pinInput(value) {
  const input = h('input', { class: 'input pin-input', inputmode: 'numeric', pattern: '[0-9]{4}', maxlength: '4', autocomplete: 'off', value, 'aria-label': T('Code PIN à 4 chiffres'), id: 'share-pin' });
  input.addEventListener('input', () => { input.value = input.value.replace(/\D/g, '').slice(0, 4); });
  return input;
}

// Bloc « lien + code » montré juste après la création (le code n'est plus affiché ensuite)
function linkBox(share, pin) {
  const url = shareUrl(share.id);
  const msg = T('Voici le lien : {url}\nCode PIN : {pin}', { url, pin });
  return h('div', { class: 'secret-box share-ready' },
    h('b', { text: T('Lien prêt. Envoie-le avec le code PIN à la personne.') }),
    h('div', { class: 'cmd-box' }, h('code', { class: 'share-url', text: url }), iconBtn('copy', T('Copier le lien'), () => copy(url))),
    h('p', {}, T('Code PIN : '), h('b', { class: 'share-pin', text: pin }), h('small', { class: 'muted', text: ` · ${T('il ne sera plus affiché')}` })),
    h('p', { class: 'muted share-until', text: share.expiresAt ? T('Valable jusqu\'au {date}', { date: fmtExpiry(share.expiresAt) }) : T('Valable sans limite de durée') }),
    h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
      h('button', { class: 'btn primary', type: 'button', onclick: () => copy(msg, T('Lien et code copiés')) }, ico('copy'), T('Copier le lien et le code')),
      navigator.share ? h('button', { class: 'btn', type: 'button', onclick: () => navigator.share({ title: nameOf(share.path), text: msg }).catch(() => {}) }, ico('users'), T('Envoyer…')) : null));
}

// Fenêtre « Partager… » sur une note, un fichier ou un dossier
export function shareModal(path, type, { modal }) {
  modal(T('Partager « {name} »', { name: nameOf(path) }), (close) => {
    const err = h('div', { class: 'msg err hidden', role: 'alert' });
    const mode = modePicker('read');
    const pin = pinInput(randomPin());
    const expiry = expiryPicker();
    const existing = h('div', { class: 'share-existing' });
    const out = h('div', {});
    const btn = h('button', { class: 'btn primary', type: 'submit' }, ico('link'), T('Créer le lien'));
    api('GET', '/api/v1/shares').then(({ shares }) => {
      const mine = shares.filter((s) => s.path === path && s.type === type);
      if (mine.length) existing.replaceChildren(h('small', { class: 'muted', text: T('Déjà {n} lien(s) pour cet élément, à gérer dans Réglages › Partages.', { n: mine.length }) }));
    }).catch(() => {});
    const form = h('form', { class: 'share-form' },
      err,
      h('p', { class: 'muted', text: type === 'folder'
        ? T('La personne verra tout ce qui est dans ce dossier (sous-dossiers compris), et rien d\'autre.')
        : T('La personne verra seulement ce fichier.') }),
      h('div', { class: 'field' }, h('label', { text: T('Ce que la personne peut faire') }), mode.el),
      h('div', { class: 'field' }, h('label', { for: 'share-pin', text: T('Code PIN à 4 chiffres') }),
        h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, pin, iconBtn('bolt', T('Autre code au hasard'), () => { pin.value = randomPin(); })),
        h('small', { class: 'muted', text: T('La personne donne son nom et ce code pour ouvrir le lien. Après 5 codes faux, le lien se bloque.') })),
      expiryField(expiry),
      existing,
      out,
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, T('Fermer')), btn));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!/^\d{4}$/.test(pin.value)) { err.textContent = T('Le code PIN doit faire 4 chiffres.'); err.classList.remove('hidden'); return; }
      let expiresAt;
      try { expiresAt = expiry.value(); } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); return; }
      btn.disabled = true; err.classList.add('hidden');
      try {
        const s = await api('POST', '/api/v1/shares', { body: { path, type, mode: mode.value(), pin: pin.value, expiresAt } });
        out.replaceChildren(linkBox(s, pin.value));
        btn.remove();
      } catch (ex) { err.textContent = T(ex.message); err.classList.remove('hidden'); btn.disabled = false; }
    });
    return form;
  });
}

// Rubrique « Partages » des réglages
export function sharesSection({ modal, handleAuthError, openPath }) {
  const list = h('div', { class: 'share-list' });
  const note = (text) => h('p', { class: 'empty', style: { padding: 0 }, text });
  const load = async () => {
    let shares = [];
    try { ({ shares } = await api('GET', '/api/v1/shares')); } catch (e) { return handleAuthError(e); }
    if (!shares.length) { list.replaceChildren(note(T('Aucun lien pour l\'instant. Clic droit (ou appui long) sur une note, un fichier ou un dossier, puis « Partager… ».'))); return; }
    list.replaceChildren(...shares.map((s) => row(s)));
  };
  const patch = async (s, body, msg) => {
    try { const r = await api('PATCH', `/api/v1/shares/${encodeURIComponent(s.id)}`, { body }); toast(msg); load(); return r; } catch (ex) { toast(T(ex.message), { err: true }); return null; }
  };
  const editModal = (s) => modal(T('Modifier le lien'), (close) => {
    const mode = modePicker(s.mode);
    const pin = pinInput('');
    pin.placeholder = T('inchangé');
    const expiry = expiryPicker({ current: s.expiresAt || null });
    const out = h('div', {});
    const btn = h('button', { class: 'btn primary', type: 'submit' }, T('Enregistrer'));
    const form = h('form', {},
      h('div', { class: 'field' }, h('label', { text: T('Ce que la personne peut faire') }), mode.el),
      h('div', { class: 'field' }, h('label', { for: 'share-pin', text: T('Nouveau code PIN (facultatif)') }),
        h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, pin, iconBtn('bolt', T('Autre code au hasard'), () => { pin.value = randomPin(); })),
        h('small', { class: 'muted', text: T('Un nouveau code déconnecte les personnes qui avaient déjà ouvert le lien.') })),
      expiryField(expiry),
      out,
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, T('Fermer')), btn));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = { mode: mode.value() };
      try { const x = expiry.value(); if (x !== undefined) body.expiresAt = x; } catch (ex) { toast(ex.message, { err: true }); return; }
      if (pin.value) { if (!/^\d{4}$/.test(pin.value)) { toast(T('Le code PIN doit faire 4 chiffres.'), { err: true }); return; } body.pin = pin.value; }
      const r = await patch(s, body, T('Lien modifié'));
      if (!r) return;
      if (body.pin) { out.replaceChildren(linkBox(r, body.pin)); btn.remove(); } else close();
    });
    return form;
  });
  const removeModal = (s) => modal(T('Supprimer ce lien ?'), (close) => [
    h('p', { text: T('Le lien vers « {name} » ne marchera plus, pour tout le monde. Tes fichiers ne bougent pas.', { name: nameOf(s.path) }) }),
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, T('Annuler')),
      h('button', { class: 'btn danger', type: 'button', onclick: async () => { await api('DELETE', `/api/v1/shares/${encodeURIComponent(s.id)}`).catch(() => {}); close(); load(); toast(T('Lien supprimé')); } }, T('Supprimer'))),
  ]);
  const row = (s) => {
    const who = s.visitors?.length
      ? T('Ouvert par {names}', { names: [...new Set(s.visitors.map((v) => v.name))].slice(-5).join(', ') })
      : T('Pas encore ouvert');
    return h('div', { class: 'token-row share-row', 'data-share': s.id },
      ico(s.type === 'folder' ? 'folder' : 'paper'),
      h('div', { class: 'meta' },
        h('b', { text: s.path || T('Toute la mémoire'), title: s.path, style: { cursor: 'pointer' }, onclick: () => s.type === 'file' && openPath(s.path) }),
        h('small', { text: `${T('créé le {date}', { date: fmtDate(s.createdAt) })} · ${who}${s.lastUsed ? ` · ${T('utilisé le {date}', { date: fmtDate(s.lastUsed) })}` : ''}` }),
        h('small', { class: 'share-until', text: s.expiresAt ? (s.expired ? T('a expiré le {date}', { date: fmtExpiry(s.expiresAt) }) : T('valable jusqu\'au {date}', { date: fmtExpiry(s.expiresAt) })) : T('sans limite de durée') })),
      s.expired ? h('span', { class: 'badge err', text: T('expiré') }) : null,
      s.locked ? h('span', { class: 'badge err', text: T('bloqué'), title: T('5 codes PIN faux : le lien est bloqué') }) : null,
      h('span', { class: 'badge', text: s.mode === 'edit' ? T('modification') : T('lecture') }),
      s.locked ? h('button', { class: 'btn small', type: 'button', onclick: () => patch(s, { unlock: true }, T('Lien débloqué')) }, ico('unlock', 'ic-s'), T('Débloquer')) : null,
      iconBtn('copy', T('Copier le lien'), () => copy(shareUrl(s.id))),
      iconBtn('pen', T('Modifier le lien'), () => editModal(s)),
      iconBtn('image', T('Actualiser les images'), () => patch(s, { refreshAttachments: true }, T('Images du partage actualisées'))),
      iconBtn('trash', T('Supprimer le lien'), () => removeModal(s)));
  };
  load();
  return [
    note(T('Chaque lien ouvre un seul fichier ou un seul dossier. La personne donne son nom et le code PIN ; ses modifications apparaissent dans l\'historique avec son nom.')),
    list,
  ];
}
