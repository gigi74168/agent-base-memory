// v0.17.5 : personnalisation de l'apparence (Réglages › Apparence), gardée sur l'appareil.
// Le thème donne les couleurs ; on peut ensuite changer la couleur d'accent, la taille du texte,
// la densité, l'arrondi des coins, la police, la vitesse des animations, les info-bulles et les
// étincelles en tapant. theme-boot.js applique tout avant l'affichage (pas de flash).
import { T } from './i18n.js';
import { h, ico, LS, toast } from './ui.js';
import { segmented, toggleRow, calm } from './fx.js';

export const LOOK_DEFAULTS = { accent: null, scale: 1, density: 'normal', radius: null, font: 'theme', motion: 'normal', tips: true, sparks: false };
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

  const sec = (title, desc, ...body) => h('section', { class: 'ap-section' }, h('h2', { text: title }), desc ? h('p', { class: 'muted', text: desc }) : null, ...body);
  return [
    preview,
    sec(T('Thème'), T('Les couleurs de toute l\'appli. « Auto » suit le clair ou le sombre de ton appareil.'), themeGrid({ setTheme })),
    sec(T('Couleur d\'accent'), T('Boutons, liens et sélection. Par défaut, celle du thème.'), swatches),
    sec(T('Texte'), null,
      h('div', { class: 'field' }, h('label', { text: T('Taille du texte des notes et du chat') }), h('div', { class: 'ap-range' }, scale, scaleOut)),
      h('div', { class: 'field' }, h('label', { text: T('Police') }), segmented({ label: T('Police'), value: look.font, attrs: { 'data-look-font': '' }, opts: [{ value: 'theme', label: T('Thème') }, { value: 'system', label: T('Système') }, { value: 'arrondie', label: T('Arrondie') }, { value: 'serif', label: T('Serif') }, { value: 'mono', label: T('Mono') }], onchange: (v) => apply({ font: v }) }))),
    sec(T('Mise en page'), null,
      h('div', { class: 'field' }, h('label', { text: T('Densité') }), segmented({ label: T('Densité'), value: look.density, attrs: { 'data-look-density': '' }, opts: [{ value: 'compact', label: T('Compacte') }, { value: 'normal', label: T('Normale') }, { value: 'aere', label: T('Aérée') }], onchange: (v) => apply({ density: v }) })),
      h('div', { class: 'field' }, h('label', { text: T('Arrondi des coins') }), h('div', { class: 'ap-range' }, radius, radiusOut))),
    sec(T('Animations'), T('« Calmes » ralentit tout, « Aucune » coupe les mouvements (comme le réglage d\'accessibilité de ton appareil).'),
      segmented({ label: T('Animations'), value: look.motion, attrs: { 'data-look-motion': '' }, opts: [{ value: 'vif', label: T('Vives') }, { value: 'normal', label: T('Normales') }, { value: 'calme', label: T('Calmes') }, { value: 'aucune', label: T('Aucune') }], onchange: (v) => apply({ motion: v }) }),
      h('div', { class: 'ap-toggles', style: { marginTop: '12px' } },
        toggleRow({ label: T('Info-bulles'), hint: T('Le nom d\'un bouton et son raccourci quand la souris passe dessus.'), checked: look.tips !== false, attrs: { 'data-look-tips': '' }, onchange: (v) => apply({ tips: v }) }),
        toggleRow({ label: T('Étincelles en tapant'), hint: T('Chaque touche fait jaillir quelques étincelles de la couleur d\'accent.'), checked: look.sparks === true, attrs: { 'data-look-sparks': '' }, onchange: (v) => apply({ sparks: v }) }))),
    sec(T('Icône de réflexion de l\'IA'), T('Ce qui tourne pendant que l\'IA réfléchit.'), thinkIconPicker()),
    sec(T('Langue'), null, langPicker()),
    h('div', {}, reset),
  ];
}
export { calm };
