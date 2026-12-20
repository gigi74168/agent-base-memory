// Réglages › Mon profil : son avatar (une tête animée ou sa photo) et ses infos,
// modifiables sur place (Inline Edit), que l'IA du chat peut lire.
import { T } from './i18n.js';
import { api } from './api.js';
import { h, ico, toast } from './ui.js';
import { inlineEdit, segmented } from './fx.js';
import { AVATAR_STYLES, AVATAR_COLORS, avatarEl, avatarSpec, photoToDataUrl, randomSeed } from './avatar.js';

export function profileSection({ me = {}, onSaved = () => {} } = {}) {
  const name = me.user || '';
  let saved = me.avatar || null;
  // brouillon : ce que montre l'aperçu tant qu'on n'a pas enregistré
  let draft = saved?.photo ? { photo: saved.photo } : { ...avatarSpec(name, saved) };
  let lastHead = saved?.photo ? avatarSpec(name, null) : { ...draft };

  const preview = h('div', { class: 'profile-preview', 'data-avatar-preview': '' });
  const hero = h('div', { class: 'profile-card profile-hero', 'data-profile-hero': '' });
  const styleRow = h('div', { class: 'avatar-styles', role: 'radiogroup', 'aria-label': T('Style') });
  const colorRow = h('div', { class: 'avatar-colors', role: 'radiogroup', 'aria-label': T('Couleur') });
  const fileIn = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, 'data-avatar-file': '' });
  const removePhoto = h('button', { class: 'btn ghost', type: 'button', 'data-avatar-unphoto': '' }, ico('cross', 'ic-s'), T('Retirer la photo'));
  const saveBtn = h('button', { class: 'btn primary', type: 'button', 'data-avatar-save': '' }, ico('check', 'ic-s'), T('Enregistrer'));

  const isPhoto = () => Boolean(draft.photo);
  const same = () => JSON.stringify(draft) === JSON.stringify(saved?.photo ? { photo: saved.photo } : avatarSpec(name, saved));

  function draw() {
    preview.replaceChildren(avatarEl({ name, avatar: draft, size: 112, cls: 'av-in', label: T('Aperçu de ton avatar') }),
      h('div', { class: 'profile-who' }, h('b', { 'data-profile-name': '', text: me.profile?.displayName || name }),
        me.profile?.status || me.profile?.statusEmoji ? h('span', { class: 'profile-status', 'data-profile-status': '' }, [me.profile.statusEmoji, me.profile.status].filter(Boolean).join(' ')) : null,
        h('small', { text: isPhoto() ? T('Ta photo') : T('Tête « {style} »', { style: AVATAR_STYLES.find((s) => s.id === draft.style).name() }) })));
    hero.style.setProperty('--banner', me.profile?.banner || 'var(--accent)');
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

  hero.append(preview,
    h('div', { class: 'profile-actions' },
      h('button', { class: 'btn', type: 'button', 'data-avatar-shuffle': '', onclick: () => { draft = { ...(isPhoto() ? lastHead : draft), seed: randomSeed() }; lastHead = { ...draft }; draw(); } }, ico('sparkles', 'ic-s'), T('Une autre tête')),
      h('button', { class: 'btn', type: 'button', 'data-avatar-photo': '', onclick: () => fileIn.click() }, ico('camera', 'ic-s'), T('Mettre ma photo')),
      removePhoto, fileIn));
  draw();
  return [
    h('h2', { text: T('Mon avatar') }),
    h('p', { class: 'muted', text: T('Il s\'affiche dans la barre de gauche et dans la liste des comptes. Il cligne des yeux de temps en temps.') }),
    hero,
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
  { id: 'status', label: T('Statut'), hint: T('ce que tu fais en ce moment'), max: 80, ph: T('En vacances, concentré, en réunion…') },
  { id: 'languages', label: T('Langues'), max: 80, ph: T('français, anglais…') },
  { id: 'interests', label: T('Centres d\'intérêt'), max: 200, ph: T('vélo, jazz, cuisine…') },
  { id: 'bio', label: T('Bio'), max: 500, multi: true, ph: T('Quelques mots sur toi') },
  { id: 'forAi', label: T('Pour l\'IA'), hint: T('le chat en tient compte'), max: 1000, multi: true, ph: T('Ce que l\'IA doit savoir de toi : ta façon de parler, tes projets, ce que tu aimes…') },
];

function fieldRow(me, f, redraw = () => {}) {
  const lab = h('label', {}, f.label, f.hint ? h('small', { text: f.hint }) : null);
  const ie = inlineEdit({
    value: me.profile[f.id] || '', label: f.label, placeholder: f.ph, multiline: Boolean(f.multi), maxLength: f.max,
    attrs: { 'data-profile-field': f.id },
    save: async (v) => {
      try {
        const r = await api('PUT', '/api/auth/profile', { body: { profile: { [f.id]: v } } });
        me.profile = r.profile || {};
        if (f.id === 'displayName' || f.id === 'status') redraw();
        return r;
      } catch (e) { toast(e.message || T('Erreur'), { err: true }); throw e; }
    },
  });
  return h('div', { class: `pf-row${f.multi ? ' multi' : ''}` }, lab, ie);
}

// v0.17.8 : ce que l'IA sait de toi et comment elle te répond : déplacé dans Réglages › IA et chatbot
export function aiProfileSection(me = {}) {
  me.profile = me.profile || {};
  const put = async (patch) => {
    try { const r = await api('PUT', '/api/auth/profile', { body: { profile: patch } }); me.profile = r.profile || {}; toast(T('Profil enregistré')); } catch (e) { toast(e.message || T('Erreur'), { err: true }); }
  };
  const p0 = me.profile;
  const choice = (key, label, opts) => h('div', { class: 'field' }, h('label', { text: label }),
    segmented({ label, value: p0[key] || '', attrs: { [`data-profile-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`]: '' }, opts: [{ value: '', label: T('Peu importe') }, ...opts], onchange: (v) => put({ [key]: v }) }));
  const forAi = PROFILE_FIELDS().find((f) => f.id === 'forAi');
  return [
    h('p', { class: 'muted', text: T('Le chat lit aussi ton profil (métier, ville, centres d\'intérêt…) et suit ces choix dans toutes ses réponses.') }),
    h('div', { class: 'profile-fields', 'data-profile-fields-ai': '' }, fieldRow(me, forAi)),
    h('div', { class: 'pf-ai', 'data-profile-ai': '' },
      choice('aiTone', T('Ton'), [{ value: 'familier', label: T('Familier') }, { value: 'neutre', label: T('Neutre') }, { value: 'pro', label: T('Pro') }]),
      choice('aiLength', T('Longueur'), [{ value: 'court', label: T('Court') }, { value: 'normal', label: T('Normal') }, { value: 'detaille', label: T('Détaillé') }]),
      choice('aiAddress', T('Tutoiement'), [{ value: 'tu', label: T('Tu') }, { value: 'vous', label: T('Vous') }]),
      choice('aiEmoji', T('Emojis'), [{ value: 'oui', label: T('Oui') }, { value: 'non', label: T('Non') }])),
  ];
}

function infoSection(me, redraw) {
  me.profile = me.profile || {};
  const rows = PROFILE_FIELDS().filter((f) => f.id !== 'forAi').map((f) => fieldRow(me, f, redraw));
  const put = async (patch) => {
    try {
      const r = await api('PUT', '/api/auth/profile', { body: { profile: patch } });
      me.profile = r.profile || {};
      redraw();
      toast(T('Profil enregistré'));
    } catch (e) { toast(e.message || T('Erreur'), { err: true }); }
  };
  // statut : un emoji au choix devant le texte
  const emojiRow = h('div', { class: 'pf-emojis', role: 'radiogroup', 'aria-label': T('Emoji du statut'), 'data-profile-emojis': '' });
  const drawEmojis = () => emojiRow.replaceChildren(...STATUS_EMOJIS.map((e) => h('button', {
    type: 'button', class: `pf-emoji${(me.profile.statusEmoji || '') === e ? ' on' : ''}`, role: 'radio', 'aria-checked': String((me.profile.statusEmoji || '') === e),
    'data-status-emoji': e || 'none', title: e || T('Aucun'), onclick: async () => { await put({ statusEmoji: e }); drawEmojis(); },
  }, e || ico('cross', 'ic-s'))));
  drawEmojis();
  // couleur du bandeau derrière l'avatar
  const bannerRow = h('div', { class: 'pf-banners', role: 'radiogroup', 'aria-label': T('Couleur du bandeau'), 'data-profile-banners': '' });
  const drawBanners = () => bannerRow.replaceChildren(...BANNERS.map((c) => h('button', {
    type: 'button', class: `accent-swatch${(me.profile.banner || '') === c ? ' on' : ''}${c ? '' : ' auto'}`, role: 'radio', 'aria-checked': String((me.profile.banner || '') === c),
    'data-banner': c || 'theme', title: c || T('Celle du thème'), style: c ? { '--sw': c } : {}, onclick: async () => { await put({ banner: c }); drawBanners(); },
  })));
  drawBanners();
  return [
    h('h2', { text: T('Mes infos') }),
    h('p', { class: 'muted', text: T('Clique sur une ligne pour la modifier. Entrée garde, Échap annule. Seuls toi et l\'IA de ton chat les voyez.') }),
    h('div', { class: 'profile-fields', 'data-profile-fields': '' }, rows),
    h('h3', { text: T('Emoji du statut') }), emojiRow,
    h('h3', { text: T('Couleur du bandeau') }), bannerRow,
    h('p', { class: 'muted', 'data-profile-ai-moved': '' }, T('Ce que l\'IA sait de toi et sa façon de te répondre sont dans Réglages › IA et chatbot.')),
  ];
}
const STATUS_EMOJIS = ['', '😊', '🎧', '💻', '🏖️', '🤒', '🚀', '📚', '🍿', '🎮', '🔕', '🌙'];
const BANNERS = ['', '#6d5dfc', '#3b6ef5', '#0ea5e9', '#14b8a6', '#22c55e', '#eab308', '#f97316', '#ef4444', '#ec4899'];
