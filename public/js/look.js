// v0.17.5 : personnalisation de l'apparence (Réglages › Apparence), gardée sur l'appareil.
// Le thème donne les couleurs et les formes ; on peut ensuite changer la couleur d'accent, la taille du texte,
// la densité, l'arrondi des coins, la police, la vitesse des animations, les info-bulles et les
// étincelles en tapant. theme-boot.js applique tout avant l'affichage (pas de flash).
import { T } from './i18n.js';
import { h, ico, LS, toast } from './ui.js';
import { segmented, toggleRow, calm } from './fx.js';

export const LOOK_DEFAULTS = { accent: null, scale: 1, density: 'normal', radius: null, font: 'theme', motion: 'normal', tips: true, sparks: false,
  // v0.17.6
  contrast: 'normal', leading: 'normal', width: 'normal', shadow: 'normal', scroll: 'normal', sparkColor: 'accent', sparkPower: 'normal', thinkOpen: false, speed: true, meter: true, holdDelete: false };
export const ACCENTS = ['#6d5dfc', '#3b6ef5', '#0ea5e9', '#14b8a6', '#22c55e', '#eab308', '#f97316', '#ef4444', '#ec4899', '#a855f7'];
export const getLook = () => ({ ...LOOK_DEFAULTS, ...(LS.get('abm-look', {}) || {}) });
export function setLook(patch) {
  const next = { ...getLook(), ...patch };
  // on ne garde que ce qui diffère du réglage par défaut
  const keep = Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== LOOK_DEFAULTS[k]));
  LS.set('abm-look', keep);
  window.abmApplyLook?.(keep);
  return next;
}

// Réglages › Apparence : aperçu en direct, puis chaque groupe d'options.
export function appearanceSection({ themeGrid, thinkIconPicker, langPicker, setTheme }) {
  let look = getLook();
  const apply = (patch) => { look = setLook(patch); toast(T('Réglage enregistré')); };
  const preview = h('div', { class: 'ap-preview', 'aria-hidden': 'true', 'data-look-preview': '' },
    h('div', { class: 'apv-rail' }, h('i'), h('i'), h('i')),
    h('div', { class: 'apv-main' }, h('div', { class: 'apv-title', text: T('Aperçu') }), h('div', { class: 'apv-line', style: { width: '80%' } }), h('div', { class: 'apv-line', style: { width: '55%' } }),
      h('div', { class: 'apv-row' }, h('span', { class: 'apv-btn', text: T('Bouton') }), h('span', { class: 'apv-chip', text: '#tag' }))));

  // couleur d'accent : celle du thème, une des pastilles, ou n'importe laquelle
  const swatches = h('div', { class: 'accent-swatches', role: 'radiogroup', 'aria-label': T('Couleur d\'accent'), 'data-accent-picker': '' });
  const drawSwatches = () => {
    const custom = h('input', { type: 'color', value: look.accent || '#6d5dfc', 'aria-label': T('Autre couleur'), 'data-accent-custom': '' });
    custom.addEventListener('input', () => { look = setLook({ accent: custom.value }); drawSwatches(); });
    custom.addEventListener('change', () => toast(T('Réglage enregistré')));
    swatches.replaceChildren(
      h('button', { type: 'button', class: `accent-swatch auto${!look.accent ? ' on' : ''}`, role: 'radio', 'aria-checked': String(!look.accent), title: T('Celle du thème'), 'data-accent': 'theme', onclick: () => { apply({ accent: null }); drawSwatches(); } }),
      ...ACCENTS.map((c) => h('button', { type: 'button', class: `accent-swatch${look.accent === c ? ' on' : ''}`, role: 'radio', 'aria-checked': String(look.accent === c), title: c, 'data-accent': c, style: { '--sw': c }, onclick: () => { apply({ accent: c }); drawSwatches(); } })),
      h('label', { class: 'accent-custom', title: T('Autre couleur') }, ico('plus', 'ic-s'), custom));
  };
  drawSwatches();

  const scale = h('input', { type: 'range', min: '0.85', max: '1.3', step: '0.05', value: String(look.scale), 'aria-label': T('Taille du texte'), 'data-look-scale': '' });
  const scaleOut = h('output', { text: `${Math.round(look.scale * 100)} %` });
  scale.addEventListener('input', () => { look = setLook({ scale: Number(scale.value) }); scaleOut.textContent = `${Math.round(look.scale * 100)} %`; });
  const radius = h('input', { type: 'range', min: '0', max: '22', step: '1', value: String(look.radius ?? 10), 'aria-label': T('Arrondi des coins'), 'data-look-radius': '' });
  const radiusOut = h('output', { text: look.radius == null ? T('Thème') : `${look.radius} px` });
  radius.addEventListener('input', () => { look = setLook({ radius: Number(radius.value) }); radiusOut.textContent = `${look.radius} px`; });

  const reset = h('button', { type: 'button', class: 'btn ghost small', 'data-look-reset': '', onclick: () => {
    LS.set('abm-look', {}); window.abmApplyLook?.({}); toast(T('Apparence remise par défaut'));
    location.reload();
  } }, ico('refresh', 'ic-s'), T('Tout remettre par défaut'));

  // v0.17.6 : les options rangées par catégorie, avec un menu collant qui suit la lecture
  const field = (label, el, hint) => h('div', { class: 'field' }, h('label', { text: label }), el, hint ? h('small', { class: 'ap-hint', text: hint }) : null);
  const seg = (key, label, opts) => segmented({ label, value: look[key], attrs: { [`data-look-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`]: '' }, opts, onchange: (v) => apply({ [key]: v }) });
  const tog = (key, label, hint, inverse = false) => toggleRow({ label, hint, checked: inverse ? look[key] !== false : look[key] === true, attrs: { [`data-look-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`]: '' }, onchange: (v) => apply({ [key]: v }) });
  const sub = (title, desc, ...body) => h('div', { class: 'ap-sub' }, h('h3', { text: title }), desc ? h('p', { class: 'muted', text: desc }) : null, ...body);
  const CATS = [
    { id: 'couleurs', icon: 'palette', title: T('Couleurs'), body: () => [
      sub(T('Thème'), T('Couleurs, formes, titres et icône de réflexion : le thème habille toute l\'appli.'), themeGrid({ setTheme })),
      sub(T('Couleur d\'accent'), T('Boutons, liens et sélection. Par défaut, celle du thème.'), swatches),
      sub(T('Contraste'), null, seg('contrast', T('Contraste'), [{ value: 'normal', label: T('Normal') }, { value: 'fort', label: T('Renforcé') }])),
    ] },
    { id: 'texte', icon: 'paper', title: T('Texte'), body: () => [
      field(T('Taille du texte des notes et du chat'), h('div', { class: 'ap-range' }, scale, scaleOut)),
      field(T('Police'), seg('font', T('Police'), [{ value: 'theme', label: T('Thème') }, { value: 'system', label: T('Système') }, { value: 'arrondie', label: T('Arrondie') }, { value: 'serif', label: T('Serif') }, { value: 'mono', label: T('Mono') }])),
      field(T('Interligne'), seg('leading', T('Interligne'), [{ value: 'serre', label: T('Serré') }, { value: 'normal', label: T('Normal') }, { value: 'aere', label: T('Aéré') }])),
      field(T('Largeur de lecture des notes'), seg('width', T('Largeur de lecture des notes'), [{ value: 'etroite', label: T('Étroite') }, { value: 'normal', label: T('Normale') }, { value: 'large', label: T('Large') }, { value: 'pleine', label: T('Pleine') }])),
    ] },
    { id: 'mise-en-page', icon: 'grid', title: T('Mise en page'), body: () => [
      field(T('Densité'), seg('density', T('Densité'), [{ value: 'compact', label: T('Compacte') }, { value: 'normal', label: T('Normale') }, { value: 'aere', label: T('Aérée') }])),
      field(T('Arrondi des coins'), h('div', { class: 'ap-range' }, radius, radiusOut)),
      field(T('Ombres'), seg('shadow', T('Ombres'), [{ value: 'aucune', label: T('Aucune') }, { value: 'normal', label: T('Douces') }, { value: 'fortes', label: T('Marquées') }])),
      h('div', { class: 'ap-toggles' }, tog('scroll', T('Barres de défilement fines'), T('Plus discrètes sur ordinateur.'))),
    ] },
    { id: 'animations', icon: 'sparkles', title: T('Animations et effets'), body: () => [
      field(T('Animations'), seg('motion', T('Animations'), [{ value: 'vif', label: T('Vives') }, { value: 'normal', label: T('Normales') }, { value: 'calme', label: T('Calmes') }, { value: 'aucune', label: T('Aucune') }]),
        T('« Calmes » ralentit tout, « Aucune » coupe les mouvements (comme le réglage d\'accessibilité de ton appareil).')),
      h('div', { class: 'ap-toggles' },
        tog('tips', T('Info-bulles'), T('Le nom d\'un bouton et son raccourci quand la souris passe dessus.'), true),
        tog('sparks', T('Étincelles en tapant'), T('Chaque touche fait jaillir quelques étincelles au bout du texte, partout où tu écris.'))),
      field(T('Couleur des étincelles'), seg('sparkColor', T('Couleur des étincelles'), [{ value: 'accent', label: T('Accent') }, { value: 'or', label: T('Or') }, { value: 'arcenciel', label: T('Arc-en-ciel') }, { value: 'texte', label: T('Texte') }])),
      field(T('Force des étincelles'), seg('sparkPower', T('Force des étincelles'), [{ value: 'leger', label: T('Légères') }, { value: 'normal', label: T('Normales') }, { value: 'fort', label: T('Fortes') }])),
      h('div', { class: 'ap-try' }, h('input', { class: 'input', type: 'text', placeholder: T('Essaie ici : tape quelque chose…'), 'aria-label': T('Essayer les étincelles'), 'data-look-try': '' })),
    ] },
    { id: 'ia', icon: 'bolt', title: T('IA et chat'), body: () => [
      sub(T('Icône de réflexion de l\'IA'), T('Ce qui tourne pendant que l\'IA réfléchit.'), thinkIconPicker()),
      h('div', { class: 'ap-toggles' },
        tog('thinkOpen', T('Réflexion dépliée'), T('Voir toutes les étapes de l\'IA sans cliquer.')),
        tog('speed', T('Vitesse sous les réponses'), T('« 33 tok/s · 75 tokens · 2,3 s »'), true),
        tog('meter', T('Jauge du contexte'), T('Le petit cercle à côté du bouton Envoyer.'), true)),
    ] },
    { id: 'gestes', icon: 'stop', title: T('Gestes'), body: () => [
      h('div', { class: 'ap-toggles' },
        tog('holdDelete', T('Rester appuyé pour supprimer'), T('Supprimer une note, un fichier, un dossier ou une discussion demande de garder le bouton enfoncé un instant. « Annuler » reste possible ensuite.'))),
    ] },
    { id: 'langue', icon: 'globe', title: T('Langue'), body: () => [langPicker()] },
  ];
  const cards = CATS.map((c) => h('section', { class: 'ap-cat', id: `ap-${c.id}`, 'data-look-cat': c.id },
    h('h2', { class: 'ap-cat-h' }, h('span', { class: 'ap-cat-ic' }, ico(c.icon, 'ic-s')), c.title), ...c.body()));
  const nav = segmented({ label: T('Catégories'), value: 'couleurs', attrs: { 'data-look-nav': '', class: 'seg ap-nav' },
    opts: CATS.map((c) => ({ value: c.id, label: c.title, icon: c.icon })),
    onchange: (v) => { const el = cards.find((x) => x.dataset.lookCat === v); el?.scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block: 'start' }); flash(el); } });
  const flash = (el) => { if (!el || calm()) return; el.classList.remove('ap-flash'); void el.offsetWidth; el.classList.add('ap-flash'); };
  // le menu suit la catégorie qu'on est en train de lire
  const spy = new IntersectionObserver((ents) => {
    const vis = ents.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
    if (vis) nav.set?.(vis.target.dataset.lookCat);
  }, { rootMargin: '-30% 0px -60% 0px' });
  requestAnimationFrame(() => cards.forEach((c) => spy.observe(c)));
  return [
    preview,
    h('div', { class: 'ap-nav-wrap' }, nav),
    ...cards,
    h('div', {}, reset),
  ];
}
export { calm };
