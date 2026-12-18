// Réglages › Mon profil : choisir son avatar (une tête animée ou sa photo).
import { T } from './i18n.js';
import { api } from './api.js';
import { h, ico, toast } from './ui.js';
import { AVATAR_STYLES, AVATAR_COLORS, avatarEl, avatarSpec, photoToDataUrl, randomSeed } from './avatar.js';

export function profileSection({ me = {}, onSaved = () => {} } = {}) {
  const name = me.user || '';
  let saved = me.avatar || null;
  // brouillon : ce que montre l'aperçu tant qu'on n'a pas enregistré
  let draft = saved?.photo ? { photo: saved.photo } : { ...avatarSpec(name, saved) };
  let lastHead = saved?.photo ? avatarSpec(name, null) : { ...draft };

  const preview = h('div', { class: 'profile-preview', 'data-avatar-preview': '' });
  const styleRow = h('div', { class: 'avatar-styles', role: 'radiogroup', 'aria-label': T('Style') });
  const colorRow = h('div', { class: 'avatar-colors', role: 'radiogroup', 'aria-label': T('Couleur') });
  const fileIn = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, 'data-avatar-file': '' });
  const removePhoto = h('button', { class: 'btn ghost', type: 'button', 'data-avatar-unphoto': '' }, ico('cross', 'ic-s'), T('Retirer la photo'));
  const saveBtn = h('button', { class: 'btn primary', type: 'button', 'data-avatar-save': '' }, ico('check', 'ic-s'), T('Enregistrer'));

  const isPhoto = () => Boolean(draft.photo);
  const same = () => JSON.stringify(draft) === JSON.stringify(saved?.photo ? { photo: saved.photo } : avatarSpec(name, saved));

  function draw() {
    preview.replaceChildren(avatarEl({ name, avatar: draft, size: 112, cls: 'pop', label: T('Aperçu de ton avatar') }),
      h('div', { class: 'profile-who' }, h('b', { text: name }), h('small', { text: isPhoto() ? T('Ta photo') : T('Tête « {style} »', { style: AVATAR_STYLES.find((s) => s.id === draft.style).name() }) })));
    const head = isPhoto() ? lastHead : draft;
    styleRow.replaceChildren(...AVATAR_STYLES.map((s) => h('button', {
      class: `avatar-pick${!isPhoto() && draft.style === s.id ? ' on' : ''}`, type: 'button', role: 'radio',
      'aria-checked': String(!isPhoto() && draft.style === s.id), 'data-avatar-style': s.id, title: s.name(),
      onclick: () => { draft = { ...head, style: s.id }; lastHead = { ...draft }; draw(); },
    }, avatarEl({ name, avatar: { ...head, style: s.id }, size: 44 }), h('span', { text: s.name() }))));
    colorRow.replaceChildren(...AVATAR_COLORS.map((c, i) => h('button', {
      class: `avatar-swatch${!isPhoto() && draft.color === i ? ' on' : ''}`, type: 'button', role: 'radio',
      'aria-checked': String(!isPhoto() && draft.color === i), 'aria-label': T('Couleur {n}', { n: i + 1 }), 'data-avatar-color': String(i),
      style: { background: `linear-gradient(135deg, ${c[0]} 50%, ${c[1]} 50%)` },
      onclick: () => { draft = { ...head, color: i }; lastHead = { ...draft }; draw(); },
    })));
    removePhoto.hidden = !isPhoto();
    saveBtn.disabled = same();
  }

  fileIn.addEventListener('change', async () => {
    const f = fileIn.files?.[0];
    fileIn.value = '';
    if (!f) return;
    try { draft = { photo: await photoToDataUrl(f) }; draw(); } catch (e) { toast(e.message, { err: true }); }
  });
  removePhoto.addEventListener('click', () => { draft = { ...lastHead }; draw(); });
  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    try {
      const r = await api('PUT', '/api/auth/avatar', { body: { avatar: draft } });
      onSaved(r.avatar);
      toast(T('Avatar enregistré'));
      Object.assign(me, { avatar: r.avatar });
      saved = r.avatar || null; // le bouton Enregistrer se grise tant qu'on ne change rien
    } catch (e) { toast(e.message || T('Erreur'), { err: true }); }
    draw();
  });

  draw();
  return [
    h('h2', { text: T('Mon avatar') }),
    h('p', { class: 'muted', text: T('Il s\'affiche dans la barre de gauche et dans la liste des comptes. Il cligne des yeux de temps en temps.') }),
    h('div', { class: 'profile-card' }, preview,
      h('div', { class: 'profile-actions' },
        h('button', { class: 'btn', type: 'button', 'data-avatar-shuffle': '', onclick: () => { draft = { ...(isPhoto() ? lastHead : draft), seed: randomSeed() }; lastHead = { ...draft }; draw(); } }, ico('sparkles', 'ic-s'), T('Une autre tête')),
        h('button', { class: 'btn', type: 'button', 'data-avatar-photo': '', onclick: () => fileIn.click() }, ico('camera', 'ic-s'), T('Mettre ma photo')),
        removePhoto, fileIn)),
    h('h3', { text: T('Style') }), styleRow,
    h('h3', { text: T('Couleur') }), colorRow,
    h('div', { class: 'profile-save' }, saveBtn),
  ];
}
