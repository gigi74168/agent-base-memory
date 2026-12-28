// Petits outils d'interface partagés (sans framework).
import { LOCALE, T } from './i18n.js';
export const $ = (sel, root = document) => root.querySelector(sel);
export const ICONS = '/vendor/papicons.svg';
// v0.21 : les pictogrammes en pixels du thème Mistral. Chaque icône porte les deux dessins ; le thème choisit
// lequel se voit avec ses variables --px-use-plain / --px-use-art (aucun style réservé à un thème).
export const PICTOS = '/vendor/mistral-pictos.svg';
const SVGNS = 'http://www.w3.org/2000/svg';
export function ico(name, cls = '') {
  const s = document.createElementNS(SVGNS, 'svg');
  s.setAttribute('class', `ic ${cls}`.trim());
  s.setAttribute('aria-hidden', 'true');
  const u = document.createElementNS(SVGNS, 'use');
  u.setAttribute('href', `${ICONS}#i-${name}`);
  u.setAttribute('class', 'u-plain');
  const a = document.createElementNS(SVGNS, 'use');
  a.setAttribute('href', `${PICTOS}#i-${name}`);
  a.setAttribute('class', 'u-art');
  s.append(u, a);
  return s;
}
// Un dessin du kit (m-…), à mettre à côté de l'élément habituel avec swap()
export function pict(id, cls = '') {
  const s = document.createElementNS(SVGNS, 'svg');
  s.setAttribute('class', `px-pict ${cls}`.trim());
  s.setAttribute('aria-hidden', 'true');
  const u = document.createElementNS(SVGNS, 'use');
  u.setAttribute('href', `${PICTOS}#m-${id}`);
  s.append(u);
  return s;
}
// L'élément habituel, ou le dessin en pixels quand le thème le demande (--px-plain / --px-art)
export function swap(plain, id, cls = '') {
  if (!id) return plain;
  const wrap = document.createElement('span');
  wrap.className = 'px-swap';
  const a = document.createElement('span'); a.className = 'px-plain';
  a.append(plain);
  const b = document.createElement('span'); b.className = 'px-art'; b.setAttribute('aria-hidden', 'true');
  b.append(pict(id, cls));
  wrap.append(a, b);
  return wrap;
}
// Les symboles des barres d'outils (lettres et signes) → leur dessin dans le kit Mistral
const GLYPHS = { H: 'sym-titre', B: 'sym-gras', G: 'sym-gras', I: 'sym-italique', S: 'sym-souligne', Tx: 'sym-effacer-format',
  '•': 'sym-liste', '1.': 'sym-liste-num', '❝': 'sym-citation', '[[': 'sym-lien-note', '↶': 'sym-annuler', '↷': 'sym-retablir',
  '⇤': 'sym-align-gauche', '⇔': 'sym-centrer-doc', '≡': 'sym-centrer-word', '⇥': 'sym-align-droite', '☰': 'sym-justifier-word',
  '⇠': 'sym-retrait-moins', '⇢': 'sym-retrait-plus', '—': 'sym-separateur', 'Σ': 'sym-somme', 'A→Z': 'sym-trier', '||': 'sym-deux-colonnes',
  '↑': 'sym-monter', '⌖': 'sym-pdf-selection', '✎': 'sym-pdf-dessin', '▮': 'sym-pdf-surligner', '▭': 'sym-pdf-rectangle', '◯': 'sym-pdf-rond',
  '➜': 'sym-pdf-fleche', T: 'sym-pdf-texte', '↻': 'sym-pdf-tourner' };
export function glyph(label) {
  const el = typeof label === 'string' ? null : label;
  if (el && !(el instanceof Element)) return label;
  const text = (el ? el.textContent : String(label)).trim();
  let id = GLYPHS[text];
  if (el?.classList.contains('dx-swatch')) id = el.classList.contains('mark') ? 'sym-surligner-word' : 'sym-couleur-texte';
  else if (text === 'ab' && el?.tagName === 'S') id = 'sym-barre';
  if (!id) return label;
  return swap(el || document.createTextNode(text), id, 'px-glyph');
}
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') {
      // les variables CSS (--h, --i…) ne passent que par setProperty
      for (const [p, val] of Object.entries(v)) {
        if (val == null) continue;
        if (p.startsWith('--')) el.style.setProperty(p, String(val)); else el.style[p] = val;
      }
    }
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of kids.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}
export const iconBtn = (name, title, onclick, extra = {}) => h('button', { class: 'icon-btn', title, 'aria-label': title, type: 'button', onclick, ...extra }, ico(name));
export const debounce = (fn, ms) => {
  let t;
  const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  d.cancel = () => clearTimeout(t);
  return d;
};
export const isMobile = () => matchMedia('(max-width: 760px)').matches;
export const fmtDate = (iso) => new Date(iso).toLocaleString(LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const fmtSize = (n) => (n < 1024 ? `${n} o` : n < 1048576 ? `${(n / 1024).toFixed(0)} Ko` : `${(n / 1048576).toFixed(1).replace('.', ',')} Mo`);
export const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* rien */ } },
};
// action : { label, run } ajoute un bouton dans le message (ex. « Annuler » après une suppression).
export function toast(text, { err = false, ms = 2600, action = null } = {}) {
  // v0.17.8 : un petit son d'erreur (voir sound.js ; chargé à part pour ne pas alourdir ui.js)
  if (err) import('./sound.js').then((m) => m.playSound('error')).catch(() => {});
  // v0.20 : une erreur est annoncée tout de suite aux lecteurs d'écran (alert), le reste poliment (status)
  const t = h('div', { class: `toast${err ? ' err' : ''}${action ? ' has-action' : ''}`, role: err ? 'alert' : 'status' });
  let gone = false;
  const out = () => { if (gone) return; gone = true; t.classList.add('out'); setTimeout(() => t.remove(), 260); };
  t.append(h('span', { text }));
  if (action) t.append(h('button', { class: 'toast-act', type: 'button', onclick: () => { out(); action.run(); } }, action.label));
  $('#toasts').append(t);
  setTimeout(out, action ? Math.max(ms, 6000) : ms);
  return { remove: out };
}
export function downloadBlob(name, blob) {
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// Champ mot de passe avec le petit œil pour l'afficher ou le cacher.
export function passwordField(input) {
  const btn = h('button', { class: 'pw-eye', type: 'button', 'aria-pressed': 'false' });
  const sync = () => {
    const shown = input.type === 'text';
    const label = shown ? T('Cacher le mot de passe') : T('Afficher le mot de passe');
    btn.replaceChildren(ico(shown ? 'eye-off' : 'eye'));
    btn.title = label; btn.setAttribute('aria-label', label); btn.setAttribute('aria-pressed', String(shown));
  };
  // pointerdown sans perdre le focus : le clavier reste ouvert sur mobile.
  btn.addEventListener('pointerdown', (e) => e.preventDefault());
  btn.addEventListener('click', () => { input.type = input.type === 'password' ? 'text' : 'password'; sync(); input.focus({ preventScroll: true }); });
  // Toujours recaché à l'envoi du formulaire, pour que le navigateur l'enregistre comme mot de passe.
  // (le champ n'est dans son formulaire qu'après l'affichage, d'où le délai)
  queueMicrotask(() => input.form?.addEventListener('submit', () => { input.type = 'password'; sync(); }));
  sync();
  return h('div', { class: 'pw-wrap' }, input, btn);
}

// ---------- v0.20 : fenêtres accessibles ----------
// Le focus reste dans la fenêtre (Tab et Maj+Tab tournent), le reste de la page devient inerte
// (ni cliquable ni lu par les lecteurs d'écran) jusqu'à la fermeture.
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';
export function trapFocus(box, keep = []) {
  const others = [...document.body.children].filter((el) => el !== box && !keep.includes(el) && !el.contains(box) && el.id !== 'toasts' && !el.inert);
  for (const el of others) el.inert = true;
  const onKey = (e) => {
    if (e.key !== 'Tab') return;
    const list = [...box.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
    if (!list.length) { e.preventDefault(); return; }
    const first = list[0], last = list[list.length - 1];
    if (e.shiftKey && (document.activeElement === first || !box.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (document.activeElement === last || !box.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
  };
  document.addEventListener('keydown', onKey, true);
  return () => { document.removeEventListener('keydown', onKey, true); for (const el of others) el.inert = false; };
}

// Remplace confirm() et prompt() : même look que l'appli, au clavier, et traduit.
export function askDialog({ title, message = '', ok = T('OK'), cancel = T('Annuler'), danger = false, input = null }) {
  return new Promise((resolve) => {
    const overlay = h('div', { class: 'overlay' });
    const field = input ? h('input', { class: 'input', value: input.value || '', placeholder: input.placeholder || '', 'aria-label': input.label || title }) : null;
    const okBtn = h('button', { class: `btn ${danger ? 'danger' : 'primary'}`, type: 'submit' }, ok);
    const form = h('form', { class: 'modal ask-modal', role: danger ? 'alertdialog' : 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('h3', { text: title }), message ? h('p', { class: 'muted', text: message }) : null, field,
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => done(null) }, cancel), okBtn));
    const prev = document.activeElement;
    let release = () => {};
    const done = (v) => { release(); document.removeEventListener('keydown', onEsc, true); overlay.remove(); form.remove(); prev?.focus?.({ preventScroll: true }); resolve(v); };
    const onEsc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } };
    form.addEventListener('submit', (e) => { e.preventDefault(); done(field ? field.value : true); });
    overlay.addEventListener('click', () => done(null));
    document.addEventListener('keydown', onEsc, true);
    document.body.append(overlay, form);
    release = trapFocus(form, [overlay]);
    setTimeout(() => (field || (danger ? form.querySelector('.btn.ghost') : okBtn)).focus(), 30);
  });
}
export const confirmBox = (message, opts = {}) => askDialog({ title: opts.title || message, message: opts.title ? message : '', ok: opts.ok || T('Confirmer'), danger: opts.danger !== false }).then(Boolean);
export const promptBox = (title, value = '', opts = {}) => askDialog({ title, ok: opts.ok || T('OK'), danger: false, input: { value, placeholder: opts.placeholder || '' } });
