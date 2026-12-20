// Petits outils d'interface partagés (sans framework).
import { LOCALE, T } from './i18n.js';
export const $ = (sel, root = document) => root.querySelector(sel);
export const ICONS = '/vendor/papicons.svg';
export function ico(name, cls = '') {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('class', `ic ${cls}`.trim());
  s.setAttribute('aria-hidden', 'true');
  const u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  u.setAttribute('href', `${ICONS}#i-${name}`);
  s.append(u);
  return s;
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
  const t = h('div', { class: `toast${err ? ' err' : ''}${action ? ' has-action' : ''}`, role: action ? 'status' : null });
  const out = () => { t.classList.add('out'); setTimeout(() => t.remove(), 260); };
  t.append(h('span', { text }));
  if (action) t.append(h('button', { class: 'toast-act', type: 'button', onclick: () => { out(); action.run(); } }, action.label));
  $('#toasts').append(t);
  setTimeout(out, action ? Math.max(ms, 6000) : ms);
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
