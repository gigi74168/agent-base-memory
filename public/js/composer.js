// v0.17.8 : la nouvelle zone de message (d'après le design « Composer Panel » envoyé par Paul).
// Partagée par l'écran de chat et l'assistant de code :
//   - un onglet au-dessus de la carte (contexte : notes, web, fichier… et la jauge à droite) ;
//   - la carte : le texte, puis une rangée « + » (menu), le mode (effort ou façon de travailler),
//     et à droite le modèle (les vrais modèles du fournisseur), la dictée et l'envoi.
// Les menus s'ouvrent au-dessus, avec un léger flou ; Échap ou un clic ailleurs les ferme.
import { T } from './i18n.js';
import { h, ico } from './ui.js';
import { modelState } from './llama-ui.js';
import { api } from './api.js';

const SVG = {
  chevron: '<svg class="cv" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 9 6 6 6-6"/></svg>',
  plus: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  mic: '<svg class="m" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  model: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M12 3a4.5 4.5 0 0 1 4.4 3.5 4.5 4.5 0 0 1 3.3 6.6 4.5 4.5 0 0 1-4.7 6.4A4.5 4.5 0 0 1 7.6 18a4.5 4.5 0 0 1-3.3-6.6A4.5 4.5 0 0 1 9 5 4.5 4.5 0 0 1 12 3z"/><path d="M9 5v8l6 3.5M16.4 6.5 9.5 10.5v7M19.7 13.1l-7-4"/></svg>',
};
const svg = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };

// Nom court d'un modèle : « qwen2.5-coder:7b » → « qwen2.5-coder 7b », « openai/gpt-4o » → « gpt-4o »
export const modelLabel = (m) => String(m || '').split('/').pop().replace(/:latest$/, '').replace(':', ' ');
// famille d'un modèle (colonne de gauche du menu) : « qwen2.5-coder:7b » → « qwen »
export const modelFamily = (m) => (String(m || '').split('/').pop().match(/^[a-z]+/i)?.[0] || '?').toLowerCase();

let openMenu = null;
function closeMenus() {
  if (!openMenu) return;
  openMenu.menu.classList.add('hide');
  openMenu.btn.classList.remove('open');
  openMenu.btn.setAttribute('aria-expanded', 'false');
  openMenu = null;
}
document.addEventListener('pointerdown', (e) => { if (openMenu && !openMenu.menu.contains(e.target) && !openMenu.btn.contains(e.target)) closeMenus(); }, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && openMenu) { e.stopPropagation(); const b = openMenu.btn; closeMenus(); b.focus(); } }, true);

// Un bouton et son menu : fill(menu) remplit le menu à chaque ouverture.
function withMenu(btn, menu, fill) {
  btn.setAttribute('aria-haspopup', 'menu');
  btn.setAttribute('aria-expanded', 'false');
  btn.addEventListener('click', async (e) => {
    e.preventDefault();
    const was = openMenu?.menu === menu;
    closeMenus();
    if (was) return;
    await fill?.(menu);
    menu.classList.remove('hide');
    btn.classList.add('open');
    btn.setAttribute('aria-expanded', 'true');
    openMenu = { menu, btn };
    menu.querySelector('.it.on, .it')?.focus({ preventScroll: true });
  });
  // flèches haut/bas dans le menu
  menu.addEventListener('keydown', (e) => {
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
    const items = [...menu.querySelectorAll('.it:not([hidden])')];
    const i = items.indexOf(document.activeElement);
    items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    e.preventDefault();
  });
}
// une ligne de menu : { icon, color, label, desc, run, on, attrs }
function item(o) {
  const { class: extra = '', ...attrs } = o.attrs || {};
  const b = h('button', { type: 'button', role: o.radio ? 'menuitemradio' : 'menuitem', class: `it${o.mode ? ' mode' : ''}${o.on ? ' on' : ''}${o.radio ? ' pick' : ''} ${extra}`.trim(), 'aria-checked': o.radio ? String(Boolean(o.on)) : null, ...attrs });
  if (o.color) b.append(h('b', { style: { background: o.color } }, ico(o.icon || 'plus', 'ic-xs')));
  else if (o.icon) b.append(ico(o.icon, 'ic-s'));
  if (o.mode) b.append(h('span', {}, o.label, h('em', { text: o.desc || '' })));
  else b.append(h('span', { class: 'it-l', text: o.label }), o.desc ? h('em', { text: o.desc }) : '');
  if (o.radio) b.append(h('i', { class: 'radio', 'aria-hidden': 'true' }));
  b.addEventListener('click', () => { closeMenus(); o.run?.(); });
  return b;
}

// opts :
//  input, send, stop : le champ de texte et les boutons (gardés tels quels, avec leurs classes)
//  pending : les pastilles en attente (fichiers, images…), au-dessus du texte
//  tab : éléments de l'onglet du haut (à gauche) ; meter : à droite de l'onglet
//  plus : () => [{ section } | '-' | { icon, color, label, desc, run }]
//  mode : { label, value, options: [{ value, icon, label, desc, attrs }], onChange(v) }
//  model : true pour le menu des modèles (localStorage key : storeKey) ; onModel(m) quand on en choisit un
//  mic : true pour la dictée (si le navigateur sait faire)
export function composerPanel({ input, send, stop, pending = null, tab = [], meter = null, plus = null, mode = null, model = false, onModel = null, storeKey = 'abm-chat-model', mic = true, cls = '' }) {
  input.classList.add('cp-field');
  send.classList.add('cp-round', 'cp-send');
  stop?.classList.add('cp-round', 'cp-stop');
  const row = h('div', { class: 'pn-row' });
  // « + »
  if (plus) {
    const btn = h('button', { type: 'button', class: 'cp-round cp-plus', 'aria-label': T('Ajouter'), title: T('Ajouter'), 'data-composer-plus': '', 'data-sound': 'open' }, svg(SVG.plus));
    const menu = h('div', { class: 'cp-menu hide cp-menu-plus', role: 'menu', 'aria-label': T('Ajouter') });
    withMenu(btn, menu, (m) => {
      m.replaceChildren(...plus().map((o) => (o === '-' ? h('hr') : o.section ? h('h6', { text: o.section }) : item(o))));
    });
    row.append(h('div', { class: 'cp-anchor' }, btn, menu));
  }
  // mode (effort ou façon de travailler)
  let modeBtn = null;
  let modeValue = mode?.value;
  const modeOpt = () => mode.options.find((o) => o.value === modeValue) || mode.options[0];
  function syncMode() {
    if (!modeBtn) return;
    const o = modeOpt();
    modeBtn.replaceChildren(ico(o.icon, 'ic-s'), h('span', { class: 'lbl', text: o.label }));
    modeBtn.dataset.mode = o.value;
  }
  if (mode) {
    modeBtn = h('button', { type: 'button', class: 'cp-chip mode', 'aria-label': mode.label, title: mode.label, 'data-composer-mode': '' });
    const menu = h('div', { class: 'cp-menu hide cp-menu-mode', role: 'menu', 'aria-label': mode.label });
    withMenu(modeBtn, menu, (m) => {
      m.replaceChildren(...mode.options.map((o) => item({ ...o, mode: true, radio: true, on: o.value === modeValue, run: () => setMode(o.value, true) })));
    });
    syncMode();
    row.append(h('div', { class: 'cp-anchor' }, modeBtn, menu));
  }
  function setMode(v, user = false) {
    modeValue = v;
    syncMode();
    if (user) mode?.onChange?.(v);
  }
  const right = h('div', { class: 'pn-right' });
  // modèle
  let modelValue = '';
  try { modelValue = localStorage.getItem(storeKey) || ''; } catch { /* */ }
  let modelBtn = null;
  if (model) {
    modelBtn = h('button', { type: 'button', class: 'cp-chip cp-model', title: T('Modèle de l\'IA'), 'aria-label': T('Modèle de l\'IA'), 'data-composer-model': '' }, h('span', { class: 'lbl', text: modelValue ? modelLabel(modelValue) : T('Modèle') }), svg(SVG.chevron));
    const menu = h('div', { class: 'cp-menu hide cp-models', role: 'menu', 'aria-label': T('Modèle de l\'IA') });
    let fam = '';
    let info = null;
    const pick = (m) => {
      modelValue = m === info?.current ? '' : m;
      try { if (modelValue) localStorage.setItem(storeKey, modelValue); else localStorage.removeItem(storeKey); } catch { /* */ }
      modelBtn.querySelector('.lbl').textContent = modelLabel(m);
      onModel?.(modelValue);
    };
    async function fillModels(m) {
      if (!info) {
        m.replaceChildren(h('p', { class: 'cp-menu-empty', text: T('Chargement…') }));
        try { info = await api('GET', '/api/v1/ai/models'); } catch { info = { models: [], current: '' }; }
      }
      const list = info.models || [];
      const current = modelValue || info.current;
      const fams = [...new Set(list.map(modelFamily))];
      if (!fams.includes(fam)) fam = '';
      const shown = list.filter((x) => !fam || modelFamily(x) === fam);
      const setFam = (f) => (e) => { e.stopPropagation(); fam = f; fillModels(m); };
      const logos = fams.length > 1 ? h('div', { class: 'logos', role: 'group', 'aria-label': T('Familles') },
        h('button', { type: 'button', class: `logo${fam ? '' : ' on'}`, title: T('Tous'), onclick: setFam('') }, svg(SVG.model)),
        ...fams.map((f) => h('button', { type: 'button', class: `logo${fam === f ? ' on' : ''}`, title: f, 'data-family': f, onclick: setFam(f) }, h('span', { text: f.slice(0, 2) })))) : null;
      const lst = h('div', { class: 'lst' }, h('h6', { text: info.provider ? T('Modèles · {provider}', { provider: info.provider }) : T('Modèles') }),
        ...(shown.length ? shown.map((x) => item({ label: modelLabel(x), desc: info.states?.[x] ? modelState(info.states[x]) : '', radio: true, on: x === current, attrs: { 'data-model': x, title: x }, run: () => pick(x) }))
          : [h('p', { class: 'cp-menu-empty', text: T('Aucun modèle trouvé chez ton fournisseur.') })]));
      lst.querySelectorAll('.it').forEach((b) => b.prepend(svg(SVG.model)));
      m.replaceChildren(...[logos, lst].filter(Boolean));
    }
    withMenu(modelBtn, menu, fillModels);
    // le modèle par défaut s'affiche dès qu'on le connaît
    if (!modelValue) api('GET', '/api/v1/ai/models').then((r) => { if (!modelValue && r.current) modelBtn.querySelector('.lbl').textContent = modelLabel(r.current); }).catch(() => {});
    right.append(h('div', { class: 'cp-anchor' }, modelBtn, menu));
  }
  // dictée
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (mic && SR) {
    const micBtn = h('button', { type: 'button', class: 'cp-round cp-mic', 'aria-label': T('Dicter'), title: T('Dicter'), 'aria-pressed': 'false', 'data-composer-mic': '' },
      svg(SVG.mic), h('span', { class: 'wave', 'aria-hidden': 'true' }, ...[0, 1, 2, 3].map((i) => h('i', { style: { animationDelay: `${-i * 0.2}s` } }))));
    let rec = null;
    micBtn.addEventListener('click', () => {
      if (rec) { rec.stop(); return; }
      rec = new SR();
      rec.lang = document.documentElement.lang || 'fr-FR';
      rec.interimResults = true;
      rec.continuous = true;
      const start = input.value ? `${input.value.replace(/\s*$/, '')} ` : '';
      rec.onresult = (e) => {
        let txt = '';
        for (let i = 0; i < e.results.length; i++) txt += e.results[i][0].transcript;
        input.value = start + txt;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      };
      const end = () => { rec = null; micBtn.classList.remove('rec'); micBtn.setAttribute('aria-pressed', 'false'); input.focus(); };
      rec.onend = end; rec.onerror = end;
      try { rec.start(); micBtn.classList.add('rec'); micBtn.setAttribute('aria-pressed', 'true'); } catch { end(); }
    });
    right.append(micBtn);
  }
  right.append(send);
  if (stop) right.append(stop);
  row.append(right);

  const card = h('div', { class: 'pn-card composer' }, ...(pending ? [pending] : []), input, row);
  const tabEl = h('div', { class: 'pn-tab' }, ...tab, meter ? h('span', { class: 'pn-tab-right' }, meter) : '');
  const el = h('div', { class: `cp pn ${cls}`.trim(), 'data-composer': '' }, tabEl, card);
  // un clic dans la carte (hors boutons) met le curseur dans le texte
  card.addEventListener('mousedown', (e) => { if (e.target === card || e.target === row) { e.preventDefault(); input.focus(); } });
  return { el, card, tab: tabEl, setMode, get model() { return modelValue; } };
}
