// Réglages › Mon profil : son avatar (une tête animée ou sa photo) et ses infos,
// modifiables sur place (Inline Edit), que l'IA du chat peut lire.
import { T } from './i18n.js';
import { api } from './api.js';
import { h, ico, toast } from './ui.js';
import { inlineEdit } from './fx.js';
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
    preview.replaceChildren(avatarEl({ name, avatar: draft, size: 112, cls: 'av-in', label: T('Aperçu de ton avatar') }),
      h('div', { class: 'profile-who' }, h('b', { 'data-profile-name': '', text: me.profile?.displayName || name }), h('small', { text: isPhoto() ? T('Ta photo') : T('Tête « {style} »', { style: AVATAR_STYLES.find((s) => s.id === draft.style).name() }) })));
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
    h('div', { class: 'profile-card profile-hero' }, preview,
      h('div', { class: 'profile-actions' },
        h('button', { class: 'btn', type: 'button', 'data-avatar-shuffle': '', onclick: () => { draft = { ...(isPhoto() ? lastHead : draft), seed: randomSeed() }; lastHead = { ...draft }; draw(); } }, ico('sparkles', 'ic-s'), T('Une autre tête')),
        h('button', { class: 'btn', type: 'button', 'data-avatar-photo': '', onclick: () => fileIn.click() }, ico('camera', 'ic-s'), T('Mettre ma photo')),
        removePhoto, fileIn)),
    h('h3', { text: T('Style') }), styleRow,
    h('h3', { text: T('Couleur') }), colorRow,
    h('div', { class: 'profile-save' }, saveBtn),
    ...infoSection(me, () => draw()),
  ];
}

// Les infos du profil : chaque ligne se modifie sur place (clic, Entrée pour garder, Échap pour annuler).
export const PROFILE_FIELDS = () => [
  { id: 'displayName', label: T('Nom affiché'), hint: T('à la place de ton identifiant'), max: 60, ph: T('Ton prénom ou ton pseudo') },
  { id: 'pronouns', label: T('Pronoms'), max: 30, ph: T('il, elle, iel…') },
  { id: 'job', label: T('Métier'), max: 80, ph: T('Ce que tu fais dans la vie') },
  { id: 'location', label: T('Ville'), max: 80, ph: T('Où tu vis') },
  { id: 'website', label: T('Site web'), max: 200, ph: 'https://…' },
  { id: 'bio', label: T('Bio'), max: 500, multi: true, ph: T('Quelques mots sur toi') },
  { id: 'forAi', label: T('Pour l\'IA'), hint: T('le chat en tient compte'), max: 1000, multi: true, ph: T('Ce que l\'IA doit savoir de toi : ta façon de parler, tes projets, ce que tu aimes…') },
];

function infoSection(me, redraw) {
  me.profile = me.profile || {};
  const rows = PROFILE_FIELDS().map((f) => {
    const lab = h('label', {}, f.label, f.hint ? h('small', { text: f.hint }) : null);
    const ie = inlineEdit({
      value: me.profile[f.id] || '', label: f.label, placeholder: f.ph, multiline: Boolean(f.multi), maxLength: f.max,
      attrs: { 'data-profile-field': f.id },
      save: async (v) => {
        try {
          const r = await api('PUT', '/api/auth/profile', { body: { profile: { [f.id]: v } } });
          me.profile = r.profile || {};
          if (f.id === 'displayName') redraw();
          return r;
        } catch (e) { toast(e.message || T('Erreur'), { err: true }); throw e; }
      },
    });
    return h('div', { class: `pf-row${f.multi ? ' multi' : ''}` }, lab, ie);
  });
  return [
    h('h2', { text: T('Mes infos') }),
    h('p', { class: 'muted', text: T('Clique sur une ligne pour la modifier. Entrée garde, Échap annule. Seuls toi et l\'IA de ton chat les voyez.') }),
    h('div', { class: 'profile-fields', 'data-profile-fields': '' }, rows),
  ];
}
