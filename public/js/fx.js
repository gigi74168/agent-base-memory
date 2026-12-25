// v0.17.5 : petits composants animés de l'appli, sans bibliothèque. Repris des exemples envoyés
// par Paul (uibrik / BoardUI) et adaptés aux thèmes : info-bulles, touches de clavier vivantes,
// « maintenir pour confirmer », boutons qui s'ouvrent, marque-page, archive avec annulation,
// édition en place, solidité du mot de passe, note de 0 à 10, questionnaire, jauge de contexte,
// courbe d'activité, étincelles en tapant, interrupteur et sélecteur à pastille glissante.
import { T } from './i18n.js';
import { h, ico, LS, toast } from './ui.js';

const EASE = 'cubic-bezier(.23,1,.32,1)';
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'aucune';
const SVGNS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs = {}, inner = '') => {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (inner) e.innerHTML = inner;
  return e;
};

// ---------- texte qui roule (l'ancien monte et s'en va, le nouveau arrive d'en bas) ----------
export function roller() {
  const el = h('span', { class: 'roll' });
  let cur = '';
  el.set = (text, { blur = false } = {}) => {
    if (text === cur) return;
    cur = text;
    const old = el.querySelector('span:not(.old)');
    const n = h('span', { text });
    const f = blur ? ' blur(2px)' : '';
    if (old && !calm()) {
      old.classList.add('old');
      old.animate([{ transform: 'none', opacity: 1 }, { transform: 'translateY(-100%)', opacity: 0, filter: f.trim() || 'none' }], { duration: 260, easing: EASE, fill: 'forwards' }).onfinish = () => old.remove();
      el.append(n);
      n.animate([{ transform: 'translateY(100%)', opacity: 0, filter: f.trim() || 'none' }, { transform: 'none', opacity: 1, filter: 'none' }], { duration: 260, easing: EASE });
    } else { old?.remove(); el.append(n); }
  };
  return el;
}
// la largeur d'un bouton suit son contenu (transition CSS sur width)
const fitWidth = (btn, inner) => requestAnimationFrame(() => { btn.style.width = `${inner.scrollWidth}px`; });

// ---------- info-bulles ----------
// Toute l'appli : un bouton avec title (ou data-tip) montre une bulle soignée au survol de la souris.
// La première attend un peu ; tant qu'une bulle vient de se fermer, la voisine s'ouvre tout de suite.
// data-kbd="mod+k" ajoute le raccourci, dessiné en touches.
const MODS = new Set(['meta', 'control', 'shift', 'alt']);
const mac = /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent);
const normKey = (k) => { k = k.toLowerCase(); return k === 'mod' ? (mac ? 'meta' : 'control') : k === 'ctrl' ? 'control' : k === 'cmd' ? 'meta' : k === 'esc' ? 'escape' : k; };
export const keyGlyph = (k) => {
  const map = mac ? { meta: '⌘', control: '⌃', shift: '⇧', alt: '⌥', enter: '↵', escape: 'esc', backspace: '⌫' } : { meta: 'Win', control: 'Ctrl', shift: T('Maj'), alt: 'Alt', enter: T('Entrée'), escape: T('Échap'), backspace: '⌫' };
  const arrows = { arrowup: '↑', arrowdown: '↓', arrowleft: '←', arrowright: '→', ' ': T('Espace') };
  return map[k] ?? arrows[k] ?? (k.length === 1 ? k.toUpperCase() : k[0].toUpperCase() + k.slice(1));
};
const TIP_SEL = 'button[title], a[title], [data-tip], label[title]';
export function installTooltips() {
  if (installTooltips.done) return;
  installTooltips.done = true;
  let tip = null; let target = null; let timer = 0; let lastClosed = -Infinity;
  const off = () => LS.get('abm-look', {})?.tips === false;
  const place = () => {
    if (!tip || !target?.isConnected) return hide();
    const r = target.getBoundingClientRect();
    const w = tip.offsetWidth; const hh = tip.offsetHeight;
    let side = target.dataset.tipSide || 'top';
    if (side === 'top' && r.top - 8 - hh < 8) side = 'bottom';
    if (side === 'bottom' && r.bottom + 8 + hh > innerHeight - 8) side = 'top';
    let x = side === 'left' ? r.left - 8 - w : side === 'right' ? r.right + 8 : r.left + r.width / 2 - w / 2;
    let y = side === 'top' ? r.top - 8 - hh : side === 'bottom' ? r.bottom + 8 : r.top + r.height / 2 - hh / 2;
    x = Math.min(Math.max(x, 8), innerWidth - w - 8); y = Math.min(Math.max(y, 8), innerHeight - hh - 8);
    tip.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
    return side;
  };
  const show = (el, now = false) => {
    clearTimeout(timer);
    let text = el.getAttribute('title') || el.dataset.tip;
    if (!text || off()) return;
    // « Modifier (Ctrl+E) » → texte « Modifier » + touches dessinées
    const m = /^(.*\S)\s*\(((?:Ctrl|Cmd|Maj|Shift|Alt|Entrée|Enter|Échap|Esc)(?:\s*\+\s*[^()+\s]+)+|Entrée|Échap)\)$/.exec(text);
    if (m && !el.dataset.kbd) { el.dataset.kbd = m[2].replace(/\s+/g, ''); text = m[1]; if (el.hasAttribute('title')) el.setAttribute('title', text); }
    // on garde le texte, mais plus la bulle grise du navigateur
    if (el.hasAttribute('title')) { el.dataset.tip = text; el.removeAttribute('title'); if (!el.hasAttribute('aria-label') && !el.textContent.trim()) el.setAttribute('aria-label', text); }
    const warm = tip || performance.now() - lastClosed < 400;
    const go = () => {
      if (!el.isConnected) return;
      const wasOpen = Boolean(tip);
      tip?.remove();
      target = el;
      const keys = el.dataset.kbd ? el.dataset.kbd.split('+').map(normKey) : [];
      tip = h('div', { class: 'fx-tip', 'data-fx-tip': '' }, h('div', { class: 'fx-tip-in', role: 'tooltip' }, h('span', { text }),
        keys.length ? h('span', { class: 'fx-kbd' }, ...keys.map((k) => h('kbd', { text: keyGlyph(k) }))) : null));
      document.body.append(tip);
      const side = place();
      const from = { top: 'translateY(4px)', bottom: 'translateY(-4px)', left: 'translateX(4px)', right: 'translateX(-4px)' }[side];
      tip.firstChild.style.transformOrigin = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' }[side];
      if (!wasOpen && !warm && !calm()) tip.firstChild.animate([{ opacity: 0, transform: `scale(.96) ${from}` }, { opacity: 1, transform: 'none' }], { duration: 150, easing: EASE });
    };
    if (now || warm) go(); else timer = setTimeout(go, 450);
  };
  const hide = () => {
    clearTimeout(timer);
    if (!tip) return;
    const t = tip; tip = null; target = null;
    lastClosed = performance.now();
    if (calm()) { t.remove(); return; }
    t.firstChild.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 100, fill: 'forwards' }).onfinish = () => t.remove();
  };
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse') return;
    const el = e.target.closest?.(TIP_SEL);
    if (!el || el === target) return;
    if (target && !el.contains(target)) hide();
    show(el);
  });
  document.addEventListener('pointerout', (e) => {
    const el = e.target.closest?.(TIP_SEL);
    if (!el) return;
    if (e.relatedTarget && el.contains(e.relatedTarget)) return;
    if (el === target || !tip) hide(); else clearTimeout(timer);
  });
  document.addEventListener('pointerdown', hide, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
  document.addEventListener('scroll', hide, true);
  document.addEventListener('focusin', (e) => { const el = e.target.closest?.(TIP_SEL); if (el?.matches(':focus-visible')) show(el, true); });
  document.addEventListener('focusout', hide);
}

// ---------- touches de clavier vivantes ----------
// Un bouton « libellé + touches » : les touches s'enfoncent quand on tape le raccourci (ou au clic,
// qui le joue). run() est appelé au raccourci et au clic.
export function liveKbd({ keys = ['mod', 'k'], label = '', run = () => {}, listen = true }) {
  const combo = keys.map(normKey);
  const caps = combo.map((k) => h('span', { class: 'lk-cap', 'data-k': k }, h('kbd', { text: keyGlyph(k) })));
  const b = h('button', { type: 'button', class: 'shortcut-row', 'aria-keyshortcuts': combo.map((k) => (k === 'control' ? 'Control' : k === 'meta' ? 'Meta' : k[0].toUpperCase() + k.slice(1))).join('+') },
    h('span', { text: label }), h('span', { class: 'lk-keys', 'aria-hidden': 'true' }, caps));
  let down = new Set(); let release = 0;
  const paint = () => caps.forEach((c) => c.classList.toggle('down', down.has(c.dataset.k)));
  const fire = () => { if (!calm()) b.animate([{ transform: 'scale(1)' }, { transform: 'scale(.97)' }, { transform: 'scale(1)' }], { duration: 280, easing: EASE }); };
  const held = (e, extra) => { const s = new Set(); if (e.metaKey) s.add('meta'); if (e.ctrlKey) s.add('control'); if (e.shiftKey) s.add('shift'); if (e.altKey) s.add('alt'); if (extra) s.add(extra); return s; };
  if (listen) {
    const kd = (e) => {
      if (!b.isConnected) return window.removeEventListener('keydown', kd);
      const k = e.key.toLowerCase(); const s = held(e, MODS.has(k) ? undefined : k);
      down = new Set([...s].filter((x) => combo.includes(x))); paint();
      clearTimeout(release);
      if (!MODS.has(k)) release = setTimeout(() => { down = new Set([...down].filter((x) => MODS.has(x))); paint(); }, 180);
      if (combo.every((w) => s.has(w))) fire();
    };
    const ku = (e) => { if (!b.isConnected) return window.removeEventListener('keyup', ku); const s = held(e); down = new Set([...down].filter((x) => (MODS.has(x) ? s.has(x) : false))); paint(); };
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
  }
  b.addEventListener('click', () => {
    clearTimeout(release);
    combo.forEach((k, i) => setTimeout(() => { down.add(k); paint(); }, i * 70));
    setTimeout(() => { fire(); run(); }, combo.length * 70);
    release = setTimeout(() => { down = new Set(); paint(); }, combo.length * 70 + 160);
  });
  return b;
}

// ---------- maintenir pour confirmer ----------
// Remplace un « Tu es sûr ? » : on garde le bouton appuyé 1,2 s, la couleur le remplit, puis
// « Supprimé ✓ ». Relâcher avant annule. Clavier : Espace ou Entrée maintenus.
export function holdToConfirm({ label, done = T('Fait'), icon = 'trash', color = 'var(--danger)', fill = 'sweep', ms = 1200, cls = 'btn', run = async () => {} }) {
  const CLIPS = { sweep: (p) => `inset(0 ${(1 - p) * 100}% 0 0)`, rise: (p) => `inset(${(1 - p) * 100}% 0 0 0)`, center: (p) => `inset(0 ${(1 - p) * 50}% 0 ${(1 - p) * 50}%)` };
  const content = () => h('span', { class: 'hc-c', 'aria-hidden': 'true' },
    h('span', { class: 'hc-s hc-a' }, ico(icon, 'ic-s'), label), h('span', { class: 'hc-s hc-b' }, ico('check', 'ic-s'), done));
  const layer = h('span', { class: 'hc-fill', 'aria-hidden': 'true', style: { '--hc-color': color } }, content());
  const btn = h('button', { type: 'button', class: `${cls} hc`, 'data-hold': '', 'aria-label': `${label}. ${T('Maintiens pour confirmer.')}`, title: T('Maintiens appuyé pour confirmer') }, content(), layer);
  let p = 0; let state = 'idle'; let raf = 0;
  const draw = () => { layer.style.clipPath = CLIPS[fill](p); };
  const go = (to, dur, ease, end) => {
    cancelAnimationFrame(raf);
    const from = p; const t0 = performance.now();
    const step = (t) => { const k = dur ? Math.min(1, (t - t0) / dur) : 1; p = from + (to - from) * ease(k); draw(); if (k < 1) raf = requestAnimationFrame(step); else end?.(); };
    raf = requestAnimationFrame(step);
  };
  const set = (s) => { state = s; btn.classList.toggle('holding', s === 'holding'); btn.classList.toggle('done', s === 'done'); };
  const start = () => {
    if (state !== 'idle' || btn.disabled) return;
    set('holding');
    go(1, ms * (1 - p), (k) => k, async () => {
      if (p < 1) return;
      set('done');
      btn.dataset.state = 'done';
      try { await run(); } catch { set('idle'); go(0, 300, (k) => 1 - (1 - k) ** 3); }
      setTimeout(() => { if (!btn.isConnected) return; set('idle'); delete btn.dataset.state; go(0, 400, (k) => 1 - (1 - k) ** 3); }, 1600);
    });
  };
  const cancel = () => { if (state !== 'holding') return; set('idle'); go(0, 350, (k) => 1 - (1 - k) ** 3); };
  btn.addEventListener('pointerdown', (e) => { if (e.button === 0) start(); });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel', 'blur']) btn.addEventListener(ev, cancel);
  btn.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); start(); } });
  btn.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') cancel(); });
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
  draw();
  return btn;
}

// v0.17.6 : le bouton « Supprimer » des fenêtres de confirmation. Avec l'option « Rester appuyé
// pour supprimer » (Réglages › Apparence › Gestes), il faut le garder enfoncé ; sinon un clic suffit.
export const holdDeleteOn = () => document.documentElement.dataset.holdDelete === 'oui';
export function deleteButton({ label = T('Supprimer'), icon = 'trash', run, attrs = {} }) {
  if (holdDeleteOn()) {
    const b = holdToConfirm({ label, done: T('Supprimé'), icon, cls: 'btn primary', ms: 900, run });
    for (const [k, v] of Object.entries(attrs)) b.setAttribute(k, v);
    return b;
  }
  return h('button', { type: 'button', class: 'btn primary', style: { background: 'var(--danger)' }, onclick: run, ...attrs }, ico(icon), label);
}

// ---------- bouton qui s'ouvre (icône seule → icône + texte au survol ou au clavier) ----------
export function expandButton({ icon, label, onclick, open = false, attrs = {} }) {
  const lb = h('span', { class: 'eb-lb', 'aria-hidden': 'true', text: label });
  const b = h('button', { type: 'button', class: 'eb', 'aria-label': label, onclick, ...attrs }, h('span', { class: 'eb-ic' }, ico(icon)), lb);
  let hov = false; let foc = false;
  const set = () => { const o = open || hov || foc; b.classList.toggle('open', o); b.style.width = `${o ? 30 + lb.offsetWidth : 36}px`; };
  // seulement avec une vraie souris (sur téléphone, un toucher ne doit pas ouvrir/fermer le bouton en boucle)
  b.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse' && matchMedia('(hover: hover) and (pointer: fine)').matches) { hov = true; set(); } });
  b.addEventListener('pointerleave', () => { hov = false; set(); });
  b.addEventListener('focus', () => { foc = b.matches(':focus-visible'); set(); });
  b.addEventListener('blur', () => { foc = false; set(); });
  b.setOpen = (v) => { open = v; set(); };
  requestAnimationFrame(set);
  return b;
}

// ---------- marque-page (épingler) : il se remplit, trois étincelles, le texte roule ----------
const BOOKMARK = 'M18 7v14l-6 -4l-6 4v-14a4 4 0 0 1 4 -4h4a4 4 0 0 1 4 4z';
const STAR = 'M12 0C12.6 6.6 17.4 11.4 24 12C17.4 12.6 12.6 17.4 12 24C11.4 17.4 6.6 12.6 0 12C6.6 11.4 11.4 6.6 12 0Z';
let uid = 0;
export function bookmarkButton({ saved = false, labels = [T('Épingler'), T('Épinglée')], onchange = () => {} }) {
  const id = `bm${++uid}`;
  const ic = h('span', { class: 'bm-ic' });
  ic.innerHTML = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><clipPath id="${id}"><rect class="fill" x="0" y="0" width="24" height="24"/></clipPath><path d="${BOOKMARK}"/><path d="${BOOKMARK}" fill="currentColor" clip-path="url(#${id})"/></svg>`;
  const rl = roller();
  const inner = h('span', { class: 'bm-in' }, ic, rl);
  const btn = h('button', { type: 'button', class: `bm${saved ? ' saved' : ''}`, 'aria-pressed': String(saved), 'data-bookmark': '' }, inner);
  const sparkle = () => {
    if (calm()) return;
    for (const p of [{ x: 19, y: -2, size: 10, dx: 3, dy: -2, delay: 120 }, { x: -3, y: 0, size: 7, dx: -2, dy: -2, delay: 180 }, { x: -2, y: 16, size: 5, dx: -2, dy: 2, delay: 240 }]) {
      const s = svgEl('svg', { class: 'bm-spark', viewBox: '0 0 24 24', fill: 'currentColor', width: p.size, height: p.size }, `<path d="${STAR}"/>`);
      s.style.left = `${p.x - p.size / 2}px`; s.style.top = `${p.y - p.size / 2}px`;
      ic.append(s);
      s.animate([
        { transform: 'translate(0,0) rotate(-30deg) scale(0)', opacity: 1, easing: 'ease-out' },
        { transform: `translate(${p.dx * 0.3}px,${p.dy * 0.3}px) rotate(-3deg) scale(1.2)`, opacity: 1, offset: 0.3, easing: 'ease-in-out' },
        { transform: `translate(${p.dx * 0.55}px,${p.dy * 0.55}px) rotate(19deg) scale(1)`, opacity: 1, offset: 0.55, easing: 'ease-in' },
        { transform: `translate(${p.dx * 0.9}px,${p.dy * 0.9}px) rotate(51deg) scale(.2)`, opacity: 1, offset: 0.9 },
        { transform: `translate(${p.dx}px,${p.dy}px) rotate(60deg) scale(0)`, opacity: 0 },
      ], { duration: 600, delay: p.delay, fill: 'both' }).onfinish = () => s.remove();
    }
  };
  const paint = (anim) => { btn.classList.toggle('saved', saved); btn.setAttribute('aria-pressed', String(saved)); rl.set(saved ? labels[1] : labels[0], { blur: true }); fitWidth(btn, inner); if (anim && saved) sparkle(); };
  btn.addEventListener('click', () => { saved = !saved; paint(true); onchange(saved); });
  btn.set = (v) => { saved = v; paint(false); };
  paint(false);
  return btn;
}

// ---------- archive avec 5 s pour annuler ----------
// Clic : les feuilles tombent dans la boîte, le couvercle claque, un anneau se vide pendant 5 s
// (« Archivé · Annuler ») ; un 2e clic annule ; à la fin, commit(). Le survol met le compte à rebours en pause.
export function archiveButton({ label = T('Supprimer'), pending = T('Supprimé'), undo = T('Annuler'), window: WIN = 5, tone = 'var(--warn)', onArchive = () => {}, onUndo = () => {}, commit = () => {} }) {
  const id = `ab${++uid}`;
  const TILT = [-18, 14, -6]; const DRIFT = [-1.6, 1.4, 0]; const SKY = -26; const FLOOR = 14;
  const g = h('span', { class: 'ab-g' });
  g.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><defs><clipPath id="${id}c"><rect x="-6" y="-60" width="36" height="70.2"/></clipPath>
    <mask id="${id}m" maskUnits="objectBoundingBox" x="0" y="0" width="1" height="1"><rect x="-10" y="-10" width="20" height="20" fill="white"/><path d="M-2 -1.8 h4 M-2 1.2 h2.6" stroke="black" stroke-width="1.4" stroke-linecap="round"/></mask></defs>
    <g clip-path="url(#${id}c)">${TILT.map((_, i) => `<g transform="translate(12 5)"><g data-file="${i}" style="opacity:0;transform:translateY(${SKY}px)"><rect x="-4.4" y="-5" width="8.8" height="10.4" rx="1.3" fill="currentColor" mask="url(#${id}m)"/></g></g>`).join('')}</g>
    <g data-box><path d="M4 10.2 h16 v7.6 a2.2 2.2 0 0 1 -2.2 2.2 h-11.6 a2.2 2.2 0 0 1 -2.2 -2.2 Z" fill="currentColor" fill-opacity=".32"/><rect data-handle x="9" y="13.2" width="6" height="2" rx="1" fill="currentColor"/>
    <path data-check d="M9.2 14.6 l1.9 1.9 l3.7 -3.9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" pathLength="1" stroke-dasharray="1" stroke-dashoffset="1" style="opacity:0"/></g>
    <rect data-lid x="2.6" y="3.6" width="18.8" height="5.4" rx="1.3" fill="currentColor"/></svg>
    <svg class="ab-ring" data-ring viewBox="0 0 24 24" width="28" height="28" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="11" stroke="currentColor" stroke-opacity=".14" stroke-width="1.4"/>
    <circle class="left" cx="12" cy="12" r="11" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" pathLength="1" stroke-dasharray="1" stroke-dashoffset="0" transform="rotate(-90 12 12) matrix(1 0 0 -1 0 24)"/></svg>`;
  const rl = roller();
  const inner = h('span', { class: 'ab-in' }, g, rl);
  const btn = h('button', { type: 'button', class: 'ab', 'data-archive': '', style: { '--tone': tone } }, inner);
  const q = (s) => g.querySelector(s);
  const lid = q('[data-lid]'); const box = q('[data-box]'); const handle = q('[data-handle]'); const check = q('[data-check]'); const ring = q('[data-ring]'); const left = q('.left');
  const files = TILT.map((_, i) => q(`[data-file="${i}"]`));
  const bz = (a) => `cubic-bezier(${a.join(',')})`;
  const GRAVITY = bz([0.32, 0.04, 0.72, 0.36]); const SLAM = bz([0.5, 0, 0.9, 0.4]); const TOSS = bz([0.15, 0.55, 0.4, 1]); const WHIP = bz([0.12, 0.8, 0.2, 1]); const BACK = bz([0.34, 1.56, 0.64, 1]); const SNAP = bz([0.2, 0.9, 0.1, 1]);
  const running = [];
  const beat = (el, kf, dur, at, easing = 'linear', offsets) => {
    const keys = Object.keys(kf);
    const frames = kf[keys[0]].map((_, i) => { const f = {}; for (const k of keys) f[k] = kf[k][i]; if (offsets) f.offset = offsets[i]; return f; });
    running.push(el.animate(frames, { duration: calm() ? 0 : dur * 1000, delay: calm() ? 0 : at * 1000, easing, fill: 'both' }));
  };
  const lidOpen = (at) => beat(lid, { transform: ['rotate(0deg) translateY(0)', 'rotate(-114deg) translateY(-.6px)', 'rotate(-105deg) translateY(-.4px)'] }, 0.34, at, WHIP, [0, 0.55, 1]);
  const lidShut = (at) => beat(lid, { transform: ['rotate(-105deg)', 'rotate(0deg)', 'rotate(-9deg)', 'rotate(0deg)', 'rotate(-2.5deg)', 'rotate(0deg)'] }, 0.5, at, SLAM, [0, 0.42, 0.6, 0.76, 0.88, 1]);
  const thud = (at, d = 0.88) => beat(box, { transform: ['scale(1,1)', `scale(${2 - d - 0.07},${d})`, 'scale(.99,1.03)', 'scale(1,1)'] }, 0.3, at, 'ease-out', [0, 0.28, 0.64, 1]);
  function story(from, to) {
    running.splice(0).forEach((a) => a.finish());
    if (from === 'idle' && to === 'pending') {
      lidOpen(0);
      files.forEach((f, i) => {
        const at = 0.08 + i * 0.12; const t = TILT[i];
        beat(f, { transform: [`translate(${DRIFT[i]}px,${SKY}px) rotate(${t * 2.2}deg)`, `translate(${DRIFT[i]}px,${SKY + (FLOOR - SKY) * 0.3}px) rotate(${t * 0.4}deg)`, `translate(${DRIFT[i]}px,${SKY + (FLOOR - SKY) * 0.72}px) rotate(${t * 1.3}deg)`, `translate(${DRIFT[i]}px,${FLOOR}px) rotate(${t}deg)`], opacity: [1, 1, 1, 1] }, 0.32, at, GRAVITY, [0, 0.4, 0.75, 1]);
        thud(at + 0.3, 0.9 - i * 0.02);
      });
      lidShut(0.62); thud(0.83, 0.95);
      beat(ring, { opacity: [0, 1], transform: ['scale(.6)', 'scale(1)'] }, 0.42, 0.92, BACK);
    } else if (from === 'pending' && to === 'idle') {
      beat(ring, { opacity: [1, 0], transform: ['scale(1)', 'scale(.75)'] }, 0.16, 0, 'ease-in');
      lidOpen(0.02);
      [...files].reverse().forEach((f, k) => {
        const i = files.length - 1 - k; const at = 0.16 + k * 0.09;
        beat(f, { transform: [`translate(${DRIFT[i]}px,${FLOOR}px) rotate(${TILT[i]}deg)`, `translate(${DRIFT[i]}px,${SKY}px) rotate(${TILT[i] * 3}deg)`], opacity: [1, 1] }, 0.32, at, TOSS);
      });
      lidShut(0.48); thud(0.69, 0.95);
    } else if (to === 'done') {
      beat(ring, { opacity: [1, 0], transform: ['scale(1)', 'scale(1.18)'] }, 0.24, 0, 'ease-out');
      beat(handle, { transform: ['scaleX(1)', 'scaleX(0)'], opacity: [1, 0] }, 0.12, 0.04, 'ease-in');
      beat(box, { transform: ['scale(1)', 'scale(1.1)', 'scale(.98)', 'scale(1)'] }, 0.42, 0.12, BACK, [0, 0.35, 0.7, 1]);
      beat(check, { strokeDashoffset: [1, 0], opacity: [1, 1] }, 0.3, 0.16, SNAP);
    }
  }
  let phase = 'idle'; let remaining = 0; let lastT = 0; let hover = false; let timer = 0; let labelT = 0;
  const text = (p) => (p === 'pending' ? `${pending} · ${undo}` : p === 'done' ? pending : label);
  function go(p) {
    const from = phase; phase = p;
    btn.dataset.phase = p;
    story(from, p);
    clearTimeout(labelT);
    labelT = setTimeout(() => { btn.className = `ab${p === 'idle' ? '' : ` tone ${p}`}`; rl.set(text(p)); fitWidth(btn, inner); }, calm() ? 0 : { pending: 840, idle: 620, done: 200 }[p]);
    btn.setAttribute('aria-label', p === 'pending' ? `${pending}. ${undo}` : text(p));
    btn.toggleAttribute('aria-disabled', p === 'done');
  }
  function tick(t) {
    if (phase !== 'pending') return;
    if (!hover) remaining -= (t - lastT) / 1000;
    lastT = t;
    left.setAttribute('stroke-dashoffset', String(1 - Math.max(0, remaining / WIN)));
    if (remaining <= 0) { go('done'); commit(); return; }
    timer = requestAnimationFrame(tick);
  }
  btn.addEventListener('click', () => {
    if (phase === 'idle') { remaining = WIN; lastT = performance.now(); left.setAttribute('stroke-dashoffset', '0'); go('pending'); onArchive(); timer = requestAnimationFrame(tick); } else if (phase === 'pending') { cancelAnimationFrame(timer); go('idle'); onUndo(); }
  });
  btn.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') hover = true; });
  btn.addEventListener('pointerleave', () => { hover = false; });
  rl.set(label); fitWidth(btn, inner);
  btn.setAttribute('aria-label', label);
  // finir tout de suite (on quitte la page) : le compte à rebours ne doit pas perdre la suppression
  btn.flush = () => { if (phase === 'pending') { cancelAnimationFrame(timer); phase = 'done'; commit(); } };
  return btn;
}

// ---------- édition en place (port du composant « Inline Edit ») ----------
// Un libellé qui s'ouvre en champ, avec Enregistrer / Annuler qui glissent depuis son bord, puis se
// replie sur la nouvelle valeur (✓ vert un instant). save(value) peut renvoyer une promesse :
// pendant ce temps le champ attend ; si elle échoue, il tremble et reste ouvert.
export function inlineEdit({ value = '', label, placeholder = T('Vide'), multiline = false, maxLength = null, required = false, blur = 'save', save = async () => {}, attrs = {} }) {
  let cur = value || ''; let editing = false; let pending = false; let savedT = 0;
  const root = h('div', { class: `ie${multiline ? ' multi' : ''}`, 'data-inline-edit': '', ...attrs });
  const field = h('div', { class: 'ie-field' });
  const actions = h('div', { class: 'ie-actions' });
  const okBtn = h('button', { type: 'button', class: 'ie-btn save', 'aria-label': T('Enregistrer'), 'data-ie-save': '' }, ico('check', 'ic-s'));
  const noBtn = h('button', { type: 'button', class: 'ie-btn cancel', 'aria-label': T('Annuler'), 'data-ie-cancel': '' }, ico('cross', 'ic-s'));
  actions.append(okBtn, noBtn);
  root.append(field, actions);
  let input = null;
  const keep = (e) => e.preventDefault(); // le champ garde le focus quand on appuie sur les boutons
  okBtn.addEventListener('pointerdown', keep); noBtn.addEventListener('pointerdown', keep);
  const view = (justSaved = false) => {
    const text = h('span', { class: `ie-text${cur ? '' : ' empty'}`, 'aria-hidden': 'true', text: cur || placeholder });
    const trigger = h('button', { type: 'button', class: 'ie-trigger', 'aria-label': `${label} : ${cur || placeholder}. ${T('Modifier')}`, 'data-ie-open': '', onclick: open });
    const icon = h('span', { class: 'ie-ic', 'aria-hidden': 'true' }, justSaved ? h('span', { class: 'ie-saved' }, ico('check-circle', 'ic-s')) : h('span', { class: 'ie-pen' }, ico('pen', 'ic-s')));
    field.replaceChildren(text, trigger, icon);
    return trigger;
  };
  const morph = (fn) => {
    // la largeur du champ glisse d'un état à l'autre (FLIP)
    const w0 = field.getBoundingClientRect().width;
    fn();
    if (calm() || multiline) return;
    const w1 = field.getBoundingClientRect().width;
    if (Math.abs(w1 - w0) > 1) field.animate([{ width: `${w0}px` }, { width: `${w1}px` }], { duration: 420, easing: 'cubic-bezier(.2,.9,.3,1)' });
  };
  function open() {
    if (editing) return;
    editing = true;
    morph(() => {
      root.classList.add('editing'); root.classList.remove('invalid');
      input = multiline ? h('textarea', { class: 'ie-input', rows: 3, 'aria-label': label, placeholder, ...(maxLength ? { maxlength: String(maxLength) } : {}) })
        : h('input', { class: 'ie-input', type: 'text', 'aria-label': label, placeholder, ...(maxLength ? { maxlength: String(maxLength) } : {}) });
      input.value = cur;
      input.addEventListener('input', () => root.classList.remove('invalid'));
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (!multiline || e.metaKey || e.ctrlKey)) { e.preventDefault(); commit(true); } else if (e.key === 'Escape') { e.preventDefault(); cancel(true); }
      });
      input.addEventListener('blur', (e) => { if (pending || root.contains(e.relatedTarget)) return; if (blur === 'save') commit(false); else cancel(false); });
      field.replaceChildren(input);
    });
    input.focus({ preventScroll: true });
    input.select();
  }
  const close = (refocus, justSaved) => {
    editing = false; pending = false;
    okBtn.classList.remove('pending'); okBtn.replaceChildren(ico('check', 'ic-s'));
    morph(() => { root.classList.remove('editing'); const t = view(justSaved); if (refocus) t.focus({ preventScroll: true }); });
    if (justSaved) { clearTimeout(savedT); savedT = setTimeout(() => { if (!editing && root.isConnected) view(false); }, 1400); }
  };
  const reject = () => {
    root.classList.add('invalid');
    input?.focus({ preventScroll: true });
    if (!calm()) { root.classList.remove('shake'); void root.offsetWidth; root.classList.add('shake'); }
  };
  async function commit(refocus) {
    if (pending || !editing) return;
    const next = input.value.trim();
    if (next === cur) return close(refocus, false);
    if (required && !next) return reject();
    pending = true;
    okBtn.classList.add('pending'); okBtn.replaceChildren(ico('refresh', 'ic-s'));
    try { await save(next); } catch { pending = false; okBtn.classList.remove('pending'); okBtn.replaceChildren(ico('check', 'ic-s')); return reject(); }
    cur = next;
    root.dataset.value = cur;
    close(refocus, true);
  }
  function cancel(refocus) { if (editing) close(refocus, false); }
  okBtn.addEventListener('click', () => commit(true));
  noBtn.addEventListener('click', () => cancel(true));
  okBtn.addEventListener('blur', (e) => { if (!root.contains(e.relatedTarget) && editing && !pending) { if (blur === 'save') commit(false); else cancel(false); } });
  root.dataset.value = cur;
  view(false);
  root.open = open;
  return root;
}

// ---------- solidité du mot de passe (sous un champ existant) ----------
// Une pastille par règle respectée ; les cinq fondent en une barre verte qui brille ; les règles
// manquantes sont des puces qui partent une fois respectées.
export function passwordStrength(input, { min = 8 } = {}) {
  const RULES = [['len', T('{n}+ caractères', { n: min }), (v) => v.length >= min], ['lower', T('Minuscule'), (v) => /[a-zà-ÿ]/.test(v)], ['upper', T('Majuscule'), (v) => /[A-ZÀ-Ý]/.test(v)], ['num', T('Chiffre'), (v) => /\d/.test(v)], ['sym', T('Symbole'), (v) => /[^\p{L}\d]/u.test(v)]];
  const track = h('div', { class: 'ps-track' });
  const dots = RULES.map(() => { const d = h('span', { class: 'ps-dot', style: { opacity: '0' } }); track.append(d); return d; });
  const shine = h('span', { class: 'ps-shine' }); track.append(shine);
  const count = h('div', { class: 'ps-count', 'aria-live': 'polite', 'data-pw-count': '' });
  const chips = h('div', { class: 'ps-chips' });
  const more = h('div', { class: 'ps-more', 'data-pw-strength': '' }, h('div', { class: 'ps-meter' }, track, count), chips);
  const ok = h('span', { class: 'ps-ok', 'aria-hidden': 'true' }, ico('check', 'ic-s'));
  const chipEls = {}; let wasFull = false; let open = false; let last = '';
  const roll = (html, strong) => {
    if (html === last) return; last = html;
    const old = count.querySelector('span:not(.old)');
    const n = h('span', { class: strong ? 'strong' : '', text: html });
    if (old && !calm()) {
      old.classList.add('old');
      old.animate([{ transform: 'none', opacity: 1 }, { transform: 'translateY(-100%)', opacity: 0 }], { duration: 250, easing: EASE, fill: 'forwards' }).onfinish = () => old.remove();
      count.append(n);
      n.animate([{ transform: 'translateY(100%)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 250, easing: EASE });
    } else { old?.remove(); count.append(n); }
  };
  const reflow = (change) => {
    const before = new Map([...chips.children].map((c) => [c, c.getBoundingClientRect()]));
    change();
    if (calm()) return;
    [...chips.children].forEach((c) => { const b = before.get(c); if (!b) return; const a = c.getBoundingClientRect(); const dx = b.left - a.left; const dy = b.top - a.top; if (dx || dy) c.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], { duration: 350, easing: EASE }); });
  };
  const fit = () => { more.style.height = open ? `${more.scrollHeight}px` : '0px'; };
  const update = (first) => {
    const v = input.value; const now = new Set(RULES.filter((r) => r[2](v)).map((r) => r[0]));
    const full = now.size === RULES.length;
    const w = track.clientWidth || 200;
    dots.forEach((d, i) => { d.style.opacity = i < now.size ? '1' : '0'; d.style.left = full ? '0px' : `${i * 10}px`; d.style.width = full ? `${w}px` : '6px'; });
    track.classList.toggle('full', full);
    if (full && !wasFull && !calm()) shine.animate([{ left: '-60px', opacity: 1 }, { left: `${w}px`, opacity: 1 }], { duration: 900, delay: 250, easing: 'ease-in-out' });
    wasFull = full;
    ok.classList.toggle('on', full);
    more.dataset.score = String(now.size);
    roll(full ? T('Solide') : T('{n} sur 5', { n: now.size }), full);
    RULES.forEach(([id, label]) => {
      const met = now.has(id); const el = chipEls[id];
      if (!met && !el) {
        reflow(() => {
          const c = h('span', { class: 'ps-chip', 'data-rule': id }, h('i'), label);
          const after = RULES.slice(RULES.findIndex((r) => r[0] === id) + 1).map((r) => chipEls[r[0]]).find((x) => x && !x.leaving);
          chips.insertBefore(c, after || null); chipEls[id] = c;
          if (!first && !calm()) c.animate([{ opacity: 0, filter: 'blur(4px)', transform: 'scale(.9)' }, { opacity: 1, filter: 'blur(0)', transform: 'none' }], { duration: 300, easing: EASE });
        });
      } else if (met && el && !el.leaving) {
        el.leaving = true; el.classList.add('met'); delete chipEls[id];
        setTimeout(() => {
          const gone = () => { reflow(() => el.remove()); fit(); };
          if (calm()) return gone();
          el.animate([{ opacity: 1, filter: 'blur(0)', transform: 'none' }, { opacity: 0, filter: 'blur(4px)', transform: 'scale(.9)' }], { duration: 220, easing: EASE, fill: 'forwards' }).onfinish = gone;
        }, 450);
      }
    });
    requestAnimationFrame(fit);
  };
  input.addEventListener('input', () => update(false));
  input.addEventListener('focus', () => { open = true; more.classList.add('on'); fit(); });
  const wrap = input.closest('.pw-wrap');
  wrap?.append(ok);
  update(true);
  return more;
}

// ---------- note de 0 à 10 (« Tu recommanderais l'appli ? ») ----------
export function npsStrip({ question = T('Tu recommanderais Agent Base Memory à un ami ?'), send = async () => {} } = {}) {
  const colors = ['var(--danger)', 'var(--warn)', 'var(--ok)'];
  const labels = [T('Pas convaincu'), T('Mitigé'), T('Fan')];
  const followUps = [T('Qu\'est-ce qui aurait été mieux ?'), T('Qu\'est-ce qui en ferait un 10 ?'), T('Qu\'est-ce que tu préfères ?')];
  const SEGS = [[0, 6], [7, 8], [9, 10]];
  const segOf = (s) => (s <= 6 ? 0 : s <= 8 ? 1 : 2);
  const hovP = h('span', { class: 'np-pill np-hov' }); const pickP = h('span', { class: 'np-pill np-pick' });
  const btns = Array.from({ length: 11 }, (_, s) => h('button', { type: 'button', class: 'np-s', role: 'radio', 'aria-checked': 'false', 'aria-label': `${s}, ${labels[segOf(s)]}`, tabindex: s ? '-1' : '0', 'data-nps': String(s) }, h('span', { text: String(s) })));
  const track = h('div', { class: 'np-track still', role: 'radiogroup', 'aria-label': question }, hovP, pickP, ...btns);
  const bands = SEGS.map(([a, b], i) => h('div', { class: 'np-seg', style: { flex: String(b - a + 1) } }, h('i', { style: { background: colors[i] } }), h('b', { style: { background: colors[i] } })));
  const inner = h('div', { class: 'np-inner' });
  const body = h('div', { class: 'np-body' }, inner);
  const root = h('div', { class: 'np', 'data-nps-card': '' },
    h('div', { class: 'np-top' }, h('p', { class: 'np-q', text: question }), track, h('div', { class: 'np-band', 'aria-hidden': 'true' }, bands),
      h('div', { class: 'np-ends', 'aria-hidden': 'true' }, h('span', { text: T('Pas du tout') }), h('span', { text: T('Carrément') }))), body);
  let score = null; let hover = null; let done = false; let comment = ''; let lastSeg = -1;
  const slot = () => (track.clientWidth - 8) / 11; const x = (s) => 4 + s * slot();
  const paint = () => {
    const w = slot();
    for (const p of [hovP, pickP]) p.style.width = `${w}px`;
    hovP.style.transform = `translateX(${x(hover ?? score ?? 5)}px)`;
    hovP.style.opacity = hover !== null && hover !== score ? '.14' : '0';
    hovP.style.backgroundColor = colors[segOf(hover ?? score ?? 5)];
    pickP.style.transform = `translateX(${x(score ?? 5)}px) scale(${score === null ? 0.6 : 1})`;
    pickP.style.opacity = score === null ? '0' : '1';
    pickP.style.backgroundColor = score === null ? colors[1] : colors[segOf(score)];
    btns.forEach((b, s) => { b.classList.toggle('on', s === score); b.classList.toggle('hov', s === hover && s !== score); b.setAttribute('aria-checked', String(s === score)); b.tabIndex = (score ?? 0) === s ? 0 : -1; });
    const shown = hover ?? score; const seg = shown === null ? -1 : segOf(shown);
    bands.forEach((b, i) => { const [a, z] = SEGS[i]; const bar = b.querySelector('b'); bar.style.transform = `scaleX(${seg === i ? (shown - a + 1) / (z - a + 1) : 0})`; bar.style.opacity = hover !== null && hover !== score ? '.55' : '1'; });
  };
  const fit = () => { body.style.height = `${score === null ? 18 : inner.offsetHeight}px`; };
  const stagger = (els) => { if (!calm()) els.forEach((e, i) => e.animate([{ opacity: 0, transform: 'translateY(8px)', filter: 'blur(4px)' }, { opacity: 1, transform: 'none', filter: 'blur(0)' }], { duration: 360, delay: 80 + i * 50, easing: EASE, fill: 'backwards' })); };
  const line = (seg) => {
    const box = inner.querySelector('.np-line'); const tone = colors[seg];
    const n = h('div', {}, h('span', { class: 'np-chip', style: { background: `color-mix(in srgb, ${tone} 14%, transparent)`, color: tone }, text: labels[seg] }), h('span', { class: 'np-fq', text: followUps[seg] }));
    const old = box.firstElementChild;
    if (old && !calm()) old.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-12px)', filter: 'blur(3px)' }], { duration: 260, easing: EASE, fill: 'forwards' }).onfinish = () => old.remove();
    else old?.remove();
    box.append(n);
    if (old && !calm()) n.animate([{ opacity: 0, transform: 'translateY(12px)', filter: 'blur(3px)' }, { opacity: 1, transform: 'none', filter: 'blur(0)' }], { duration: 260, easing: EASE });
    inner.querySelector('textarea')?.setAttribute('aria-label', followUps[seg]);
  };
  const renderBody = () => {
    if (done) {
      const tone = colors[segOf(score)];
      const ok = h('div', { class: 'np-done', 'data-nps-done': '' });
      ok.innerHTML = `<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="10" fill="${tone}" style="transform-origin:center"/><path d="M6 10.4l2.7 2.7L14.2 7.6" fill="none" stroke="var(--on-tone)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" pathLength="1" stroke-dasharray="1"/></svg>`;
      ok.append(h('span', { text: T('Merci pour ton avis !') }));
      inner.replaceChildren(ok);
      if (!calm()) {
        ok.animate([{ opacity: 0, filter: 'blur(4px)', transform: 'translateY(6px)' }, { opacity: 1, filter: 'blur(0)', transform: 'none' }], { duration: 320, delay: 100, easing: EASE, fill: 'backwards' });
        ok.querySelector('circle').animate([{ transform: 'scale(0)' }, { transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: 400, delay: 120, easing: 'ease-out', fill: 'backwards' });
        ok.querySelector('path').animate([{ strokeDashoffset: 1, opacity: 0 }, { strokeDashoffset: 0, opacity: 1 }], { duration: 300, delay: 280, easing: EASE, fill: 'backwards' });
      }
      return fit();
    }
    const ta = h('textarea', { rows: 2, placeholder: T('Dis-m\'en un peu plus (facultatif)'), 'data-nps-comment': '' });
    ta.value = comment; ta.oninput = () => { comment = ta.value; };
    const sendBtn = h('button', { type: 'button', class: 'btn primary', 'data-nps-send': '', onclick: async () => {
      sendBtn.disabled = true; sendBtn.replaceChildren(h('span', { class: 'spinner small' }));
      try { await send({ score, comment: comment.trim() }); done = true; renderBody(); } catch { sendBtn.disabled = false; sendBtn.replaceChildren(T('Envoyer')); }
    } }, T('Envoyer'));
    const ask = h('div', { class: 'np-ask' }, h('div', { class: 'np-line' }), ta, sendBtn);
    inner.replaceChildren(ask);
    lastSeg = segOf(score); line(lastSeg);
    stagger([...ask.children]);
    fit();
  };
  const pick = (s) => {
    const first = score === null || done;
    score = s; done = false; paint();
    if (first) renderBody(); else if (segOf(s) !== lastSeg) { lastSeg = segOf(s); line(lastSeg); }
  };
  btns.forEach((b, s) => {
    b.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') { hover = s; paint(); } });
    b.addEventListener('click', () => pick(s));
  });
  track.addEventListener('pointerleave', () => { hover = null; paint(); });
  track.addEventListener('keydown', (e) => {
    const d = ['ArrowRight', 'ArrowUp'].includes(e.key) ? 1 : ['ArrowLeft', 'ArrowDown'].includes(e.key) ? -1 : 0;
    let n = null;
    if (d) n = Math.min(10, Math.max(0, (score ?? (d > 0 ? -1 : 11)) + d)); else if (e.key === 'Home') n = 0; else if (e.key === 'End') n = 10;
    if (n === null) return; e.preventDefault(); pick(n); btns[n].focus();
  });
  requestAnimationFrame(() => { paint(); requestAnimationFrame(() => track.classList.remove('still')); });
  // v0.20 : l'observateur se débranche quand le composant quitte la page
  const ro = new ResizeObserver(() => { if (!track.isConnected) { ro.disconnect(); return; } paint(); });
  ro.observe(track);
  return root;
}

// ---------- questionnaire en étapes ----------
// steps : [{ id, q, multi, options: [{ value, label, hint, icon }], other: true|false }]
// finish(answers) : { id: [valeurs] , id_other: texte } ; la dernière étape affiche « Merci ».
export function questionnaire({ title = '', steps, finish = async () => {}, close = null, doneTitle = T('Merci !'), doneText = '', submitLabel = T('Valider'), initial = {} }) {
  const ans = steps.map((s) => new Set(initial[s.id] || []));
  const other = steps.map((s) => initial[`${s.id}_other`] || '');
  let i = 0; let dir = 1; let finished = false;
  const head = h('span', { 'data-qn-title': '' });
  const body = h('div', { class: 'qn-body' });
  const prev = h('button', { type: 'button', class: 'btn ghost small grow', 'data-qn-prev': '' }, T('Précédent'));
  const next = h('button', { type: 'button', class: 'btn primary small', 'data-qn-next': '' });
  const stepBtns = steps.length > 1 ? steps.map((_, k) => h('button', { type: 'button', class: 's', text: T('Étape {n}', { n: k + 1 }), onclick: () => go(k) })) : [];
  const foot = h('div', { class: 'qn-f' }, ...stepBtns, prev, next);
  if (!stepBtns.length) prev.hidden = true;
  const root = h('div', { class: 'qn', role: 'dialog', 'aria-label': title || steps[0]?.q, 'data-questionnaire': '' },
    h('div', { class: 'qn-h' }, head, close ? h('button', { type: 'button', class: 'qn-x', 'aria-label': T('Fermer'), onclick: () => close() }, ico('cross', 'ic-s')) : null), body, foot);
  const answers = () => {
    const out = {};
    steps.forEach((s, k) => { out[s.id] = [...ans[k]]; if (s.other && ans[k].has('__other')) out[`${s.id}_other`] = other[k].trim(); });
    return out;
  };
  function go(k) { dir = k >= i ? 1 : -1; i = k; render(); }
  function render() {
    stepBtns.forEach((s, k) => { s.classList.toggle('on', k === i); s.classList.toggle('done', k !== i && ans[k].size > 0); });
    prev.disabled = i === 0;
    if (finished) {
      head.textContent = doneTitle;
      const d = h('div', { class: 'qn-done qn-step', 'data-qn-done': '' });
      d.innerHTML = '<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="var(--ok)" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="m8 12 3 3 5-6" pathLength="1" stroke-dasharray="1"/></svg>';
      d.append(h('b', { text: doneTitle }), doneText ? h('span', { text: doneText }) : '');
      body.replaceChildren(d);
      if (!calm()) d.querySelector('path').animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 400, delay: 150, easing: EASE, fill: 'backwards' });
      foot.hidden = true;
      return;
    }
    const S = steps[i];
    next.textContent = i === steps.length - 1 ? submitLabel : T('Suivant');
    head.textContent = S.q;
    const opt = (o, k) => {
      const on = ans[i].has(o.value);
      const el = h('button', { type: 'button', class: `qn-o${on ? ' on' : ''}${S.multi ? '' : ' radio'}`, role: S.multi ? 'checkbox' : 'radio', 'aria-checked': String(on), 'data-qn-option': String(o.value) },
        o.icon ? h('span', { class: 'qn-ico' }, ico(o.icon, 'ic-s')) : null,
        h('div', { style: { flex: '1' } }, h('b', { text: o.label }), o.hint ? h('span', { text: o.hint }) : null), h('i', { class: 'qn-cb' }));
      el.addEventListener('click', () => {
        if (S.multi) { if (ans[i].has(o.value)) ans[i].delete(o.value); else ans[i].add(o.value); } else { ans[i].clear(); ans[i].add(o.value); }
        render.paint();
        S.onPick?.(o.value, answers());
        if (!S.multi && S.auto && i < steps.length - 1) setTimeout(() => go(i + 1), 260);
      });
      el.style.animationDelay = `${k * 30}ms`;
      return el;
    };
    const opts = S.options.map(opt);
    if (S.other) {
      const inp = h('input', { class: 't', placeholder: T('Écris ta réponse ici'), 'aria-label': T('Autre'), 'data-qn-other': '' });
      inp.value = other[i];
      inp.addEventListener('input', () => { other[i] = inp.value; ans[i].add('__other'); render.paint(); });
      const o = h('div', { class: `qn-o${ans[i].has('__other') ? ' on' : ''}`, role: 'checkbox', 'aria-checked': String(ans[i].has('__other')), 'data-qn-option': '__other', tabindex: '0' },
        h('div', { style: { flex: '1' } }, h('b', { text: T('Autre') }), inp), h('i', { class: 'qn-cb' }));
      o.addEventListener('click', (e) => { if (e.target === inp) return; if (ans[i].has('__other')) ans[i].delete('__other'); else { ans[i].add('__other'); inp.focus(); } render.paint(); });
      opts.push(o);
    }
    body.replaceChildren(h('div', { class: 'qn-step', style: { '--dx': `${dir * 14}px` } }, ...opts));
  }
  render.paint = () => {
    body.querySelectorAll('.qn-o').forEach((o) => { const on = ans[i].has(o.dataset.qnOption === '__other' ? '__other' : steps[i].options.find((x) => String(x.value) === o.dataset.qnOption)?.value); o.classList.toggle('on', on); o.setAttribute('aria-checked', String(on)); });
    stepBtns.forEach((s, k) => s.classList.toggle('done', k !== i && ans[k].size > 0));
  };
  next.addEventListener('click', async () => {
    if (i < steps.length - 1) return go(i + 1);
    next.disabled = true;
    try { await finish(answers()); finished = true; render(); } catch { next.disabled = false; }
  });
  prev.addEventListener('click', () => { if (i > 0) go(i - 1); });
  render();
  root.answers = answers;
  return root;
}

// ---------- jauge du contexte de l'IA ----------
// parts : [{ label, chars, color }] ; limit : taille du contexte (tokens). Un anneau + « 12 % » ;
// au clic, le détail par partie.
export function contextMeter({ onCompact = null } = {}) {
  const R = 7; const C = 2 * Math.PI * R;
  const ring = svgEl('svg', { class: 'cm-ring', width: 18, height: 18, viewBox: '0 0 18 18', 'aria-hidden': 'true' }, `<circle class="tr" cx="9" cy="9" r="${R}"/><circle class="val" cx="9" cy="9" r="${R}" stroke-dasharray="${C}" stroke-dashoffset="${C}"/>`);
  const pct = h('span', { text: '0 %' });
  const btn = h('button', { type: 'button', class: 'cm-btn', 'aria-expanded': 'false', 'data-context-meter': '', title: T('Contexte de l\'IA') }, ring, pct);
  const pop = h('div', { class: 'cm-pop', hidden: true, role: 'dialog', 'aria-label': T('Contexte de l\'IA') });
  const root = h('div', { class: 'cm' }, btn, pop);
  let data = { parts: [], limit: 32000, model: '' };
  let compacting = false;
  const WARN = 0.8;
  const tok = (chars) => Math.round(chars / 4);
  const size = (p) => (p.tokens == null ? tok(p.chars) : p.tokens); // tokens donnés par le serveur, sinon estimés
  const lang = () => document.documentElement.lang || 'fr';
  const fmtK = (n) => (n >= 1000 ? `${(n / 1000).toLocaleString(lang(), { maximumFractionDigits: 1 })}k` : String(n));
  const pc = (n) => `${Math.round(n * 100)} %`;
  // v0.17.6 : comme la maquette « Context Meter » : grand anneau, % qui roule, modèle, barre par partie
  // (orange près de la limite), une ligne par partie avec sa part en %, et « Compacter ».
  const big = svgEl('svg', { class: 'cm-big', width: 40, height: 40, viewBox: '0 0 40 40', 'aria-hidden': 'true' }, '<circle cx="20" cy="20" r="16" class="tr"/><circle class="fg" cx="20" cy="20" r="16" transform="rotate(-90 20 20)" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100"/>');
  const bigPct = h('b', { class: 'cm-pct', 'data-cm-pct': '' });
  const sub = h('small', { class: 'cm-sub' });
  const chip = h('span', { class: 'cm-chip', 'data-cm-model': '' });
  const bar = h('div', { class: 'cm-bar' });
  const rows = h('ul', { class: 'cm-rows' });
  const left = h('span', { class: 'cm-left' });
  const measured = h('small', { class: 'cm-note', 'data-cm-note': '', hidden: true }); // ce que le serveur a mesuré
  const compact = h('button', { type: 'button', class: 'cm-compact', 'data-cm-compact': '' }, ico('sparkles', 'ic-s'), h('span', { text: T('Compacter') }), h('small'));
  compact.addEventListener('click', async () => {
    if (compacting || !onCompact) return;
    compacting = true; root.classList.add('compacting'); draw();
    try { await onCompact(); } catch (e) { toast(T(e.message || 'Erreur'), { err: true }); } finally { compacting = false; root.classList.remove('compacting'); draw(); }
  });
  pop.append(h('div', { class: 'cm-head' }, big, h('div', { class: 'cm-hd' }, bigPct, sub), chip), h('div', { class: 'cm-panel' }, bar, rows, measured), h('div', { class: 'cm-foot' }, left, compact));
  const focus = (i) => { pop.classList.toggle('focus', i !== null); [...rows.children].forEach((r, j) => r.classList.toggle('hl', j === i)); [...bar.children].forEach((b, j) => b.classList.toggle('hl', j === i)); };
  const draw = () => {
    const used = data.parts.reduce((a, p) => a + size(p), 0);
    const r = Math.min(1, used / data.limit);
    const hot = r >= WARN;
    const color = r > 0.92 ? 'var(--danger)' : hot ? 'var(--warn)' : 'var(--accent-ink)';
    root.classList.toggle('hot', hot);
    ring.style.setProperty('--cm-c', color);
    ring.querySelector('.val').setAttribute('stroke-dashoffset', String(C * (1 - r)));
    pct.textContent = pc(r);
    root.dataset.used = String(used);
    root.dataset.pct = String(Math.round(r * 100));
    root.dataset.limit = String(data.limit);
    root.dataset.real = data.real ? 'oui' : data.realMax ? 'max' : 'non';
    if (pop.hidden) return;
    pop.style.setProperty('--cm-c', color);
    big.querySelector('.fg').setAttribute('stroke-dashoffset', String(100 - r * 100));
    bigPct.textContent = pc(r);
    sub.textContent = T('Contexte · {used} sur {max} tokens', { used: fmtK(used), max: fmtK(data.limit) });
    sub.title = data.real ? T('Valeurs données par ton serveur d\'IA') : data.realMax ? T('Maximum donné par ton serveur d\'IA, tokens utilisés estimés') : T('Estimation : ton fournisseur ne donne pas la taille du contexte');
    chip.textContent = String(data.model || '').split('/').pop() || T('Modèle inconnu');
    chip.title = data.model || '';
    const shown = data.parts.map((p, i) => ({ ...p, i, t: size(p) }));
    const last = shown.reduce((k, p) => (p.t ? p.i : k), -1);
    bar.replaceChildren(...shown.map((p) => h('i', { class: `${hot && p.i === last ? 'over' : ''}${compacting && p.compactable ? ' hatch' : ''}`, 'data-i': String(p.i), style: { flexGrow: String(p.t), minWidth: p.t ? '4px' : '0', background: hot && p.i === last ? 'var(--warn)' : p.color } })),
      h('i', { class: 'rest', style: { flexGrow: String(Math.max(0, data.limit - used)) } }));
    rows.replaceChildren(...shown.map((p) => h('li', { class: `cm-row${hot && p.i === last ? ' over' : ''}`, 'data-i': String(p.i), 'data-cm-row': p.label },
      h('i', { class: 'cm-dot', style: { background: p.color } }), h('span', { class: 'cm-name', text: p.label }),
      h('span', { class: 'cm-mini' }, h('i', { style: { width: `${Math.min(100, (p.t / data.limit) * 100)}%`, background: p.color } })),
      h('b', { class: 'cm-val' }, fmtK(p.t), h('small', { text: ` · ${pc(used ? p.t / used : 0)}` })))));
    [...rows.children, ...bar.children].forEach((el) => { if (el.dataset.i == null) return; el.onpointerenter = () => focus(Number(el.dataset.i)); el.onpointerleave = () => focus(null); });
    measured.hidden = !data.note;
    measured.textContent = data.note || '';
    const free = Math.max(0, data.limit - used);
    left.textContent = used >= data.limit ? T('Plein : les plus vieux messages seront oubliés.') : hot ? T('Bientôt plein · il reste ≈ {left} tokens', { left: fmtK(free) }) : T('Il reste ≈ {left} tokens', { left: fmtK(free) });
    const conv = data.parts.filter((p) => p.compactable).reduce((a, p) => a + size(p), 0);
    compact.hidden = !onCompact;
    compact.disabled = compacting || conv < 200;
    compact.classList.toggle('on', hot || compacting);
    compact.querySelector('small').textContent = conv >= 200 ? `−${fmtK(Math.round(conv * 0.8))}` : '';
    compact.querySelector('span').textContent = compacting ? T('Compactage…') : T('Compacter');
  };
  btn.addEventListener('click', () => { pop.hidden = !pop.hidden; root.classList.toggle('open', !pop.hidden); btn.setAttribute('aria-expanded', String(!pop.hidden)); draw(); });
  // v0.20 : écouteurs retirés dès que le composant a quitté la page
  const off = new AbortController();
  const alive = () => { if (root.isConnected) return true; off.abort(); return false; };
  document.addEventListener('pointerdown', (e) => { if (alive() && !pop.hidden && !root.contains(e.target)) { pop.hidden = true; root.classList.remove('open'); btn.setAttribute('aria-expanded', 'false'); } }, { signal: off.signal });
  document.addEventListener('keydown', (e) => { if (alive() && e.key === 'Escape' && !pop.hidden) { pop.hidden = true; root.classList.remove('open'); btn.setAttribute('aria-expanded', 'false'); } }, { signal: off.signal });
  root.update = (d) => { data = { ...data, ...d }; draw(); };
  return root;
}

// ---------- courbe d'activité (aires empilées qui se dessinent) ----------
// series : [{ label, color, values: [n…] }] ; labels : noms des points (jours).
export function areaChart({ title, total = null, delta = null, labels = [], series = [], unit = '' }) {
  const W = 600; const H = 150; const P = { l: 34, r: 6, t: 8, b: 20 };
  const n = labels.length;
  const stacked = [];
  series.forEach((s, k) => { stacked.push(s.values.map((v, i) => v + (k ? stacked[k - 1][i] : 0))); });
  const max = Math.max(1, ...(stacked.at(-1) || [1]));
  const nice = (() => { const p = 10 ** Math.floor(Math.log10(max)); return Math.ceil(max / p) * p; })();
  const X = (i) => P.l + (n <= 1 ? 0 : (i / (n - 1)) * (W - P.l - P.r));
  const Y = (v) => H - P.b - (v / nice) * (H - P.t - P.b);
  const path = (vals) => vals.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join(' ');
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': title });
  let inner = '';
  for (let g = 0; g <= 3; g++) { const v = (nice / 3) * g; inner += `<line class="ac-grid" x1="${P.l}" x2="${W - P.r}" y1="${Y(v)}" y2="${Y(v)}"/><text class="ac-axis" x="${P.l - 6}" y="${Y(v) + 3}" text-anchor="end">${v >= 1000 ? `${Math.round(v / 100) / 10}k` : Math.round(v)}</text>`; }
  const step = Math.max(1, Math.ceil(n / 7));
  labels.forEach((l, i) => { if (i % step === 0 || i === n - 1) inner += `<text class="ac-axis" x="${X(i)}" y="${H - 4}" text-anchor="middle">${l}</text>`; });
  for (let k = series.length - 1; k >= 0; k--) {
    const top = stacked[k]; const bottom = k ? stacked[k - 1] : top.map(() => 0);
    const area = `${path(top)} ${bottom.map((v, i) => `L${X(n - 1 - i).toFixed(1)} ${Y(bottom[n - 1 - i]).toFixed(1)}`).join(' ')} Z`;
    inner += `<path class="ac-area" d="${area}" fill="${series[k].color}"/><path class="ac-line" d="${path(top)}" stroke="${series[k].color}" pathLength="1" stroke-dasharray="1" stroke-dashoffset="0"/>`;
  }
  inner += '<line class="ac-cursor" y1="8" y2="130" stroke="currentColor" stroke-opacity=".25" style="opacity:0"/>';
  svg.innerHTML = inner;
  const tipEl = h('div', { class: 'ac-tip', hidden: true });
  const wrap = h('div', { style: { position: 'relative' } }, svg, tipEl);
  const root = h('div', { class: 'ac', 'data-area-chart': '' },
    h('div', { class: 'ac-head' }, h('div', {}, h('small', { text: title }), h('div', { class: 'ac-big' }, h('span', { text: total != null ? String(total) : '' }),
      delta != null ? h('span', { class: `ac-delta${delta < 0 ? ' down' : ''}`, text: `${delta > 0 ? '+' : ''}${delta} %` }) : null))),
    wrap,
    h('div', { class: 'ac-legend' }, ...series.map((s) => h('div', {}, h('span', {}, h('i', { style: { background: s.color } }), s.label), h('b', { text: `${s.values.reduce((a, b) => a + b, 0)}${unit}` })))));
  if (!calm()) {
    requestAnimationFrame(() => {
      svg.querySelectorAll('.ac-line').forEach((p, k) => p.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 900, delay: k * 120, easing: EASE, fill: 'backwards' }));
      svg.querySelectorAll('.ac-area').forEach((p, k) => p.animate([{ opacity: 0 }, { opacity: 0.22 }], { duration: 700, delay: 300 + k * 120, easing: EASE, fill: 'backwards' }));
    });
  }
  const cursor = svg.querySelector('.ac-cursor');
  svg.addEventListener('pointermove', (e) => {
    const r = svg.getBoundingClientRect();
    const fx = ((e.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(n - 1, Math.round(((fx - P.l) / (W - P.l - P.r)) * (n - 1))));
    cursor.setAttribute('x1', X(i)); cursor.setAttribute('x2', X(i)); cursor.style.opacity = '1';
    tipEl.hidden = false;
    tipEl.textContent = `${labels[i]} · ${series.map((s) => `${s.label} ${s.values[i]}`).join(' · ')}`;
    tipEl.style.left = `${(X(i) / W) * r.width}px`; tipEl.style.top = `${(Y(stacked.at(-1)[i]) / H) * r.height}px`;
  });
  svg.addEventListener('pointerleave', () => { cursor.style.opacity = '0'; tipEl.hidden = true; });
  return root;
}

// ---------- étincelles en tapant (option « Type Fighter » d'Apparence) ----------
export function installSparks() {
  if (installSparks.done) return;
  installSparks.done = true;
  let cv = null; let ctx = null; let sparks = []; let raf = 0; let last = 0;
  const on = () => LS.get('abm-look', {})?.sparks === true && !calm();
  const ensure = () => {
    if (cv?.isConnected) return;
    cv = h('canvas', { class: 'tf-fx', 'aria-hidden': 'true' });
    document.body.append(cv);
    ctx = cv.getContext('2d');
  };
  const size = () => { const d = devicePixelRatio || 1; const w = Math.round(innerWidth * d); const hh = Math.round(innerHeight * d); if (cv.width !== w || cv.height !== hh) { cv.width = w; cv.height = hh; } };
  // v0.17.6 : couleur (accent, or, arc-en-ciel, couleur du texte) et force choisies dans Apparence
  const SPARK_FORCE = { leger: 0.6, normal: 1, fort: 1.6 };
  let hue = 0;
  const color = () => {
    const c = LS.get('abm-look', {})?.sparkColor;
    if (c === 'or') return '#f5b301';
    if (c === 'arcenciel') { hue = (hue + 37) % 360; return `hsl(${hue} 95% 58%)`; }
    return getComputedStyle(document.documentElement).getPropertyValue(c === 'texte' ? '--text' : '--accent').trim();
  };
  function burst(x, y, power) {
    power *= SPARK_FORCE[LS.get('abm-look', {})?.sparkPower] || 1;
    const col = color();
    const n = 9 + Math.round(Math.random() * 6 * power);
    for (let i = 0; i < n; i++) { const a = Math.random() * Math.PI * 2; const sp = (70 + Math.random() * 210) * power; sparks.push({ x, y, col, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40, life: 0.22 + Math.random() * 0.28, age: 0, len: 2.5 + Math.random() * 4.5, w: Math.random() < 0.3 ? 1.6 : 1 }); }
    if (Math.random() < 0.35) { const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.6; sparks.push({ x, y, col, vx: Math.cos(a) * 520, vy: Math.sin(a) * 520, life: 0.5, age: 0, len: 3, w: 1.4 }); }
    if (!raf) { last = performance.now(); raf = requestAnimationFrame(step); }
    return { n, color: col, power };
  }
  function step(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const d = devicePixelRatio || 1;
    ctx.setTransform(d, 0, 0, d, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.lineCap = 'round';
    for (const s of sparks) {
      s.age += dt; s.vy += 520 * dt; s.vx *= 0.985; s.x += s.vx * dt; s.y += s.vy * dt;
      const k = s.age / s.life; if (k >= 1) continue;
      const v = Math.hypot(s.vx, s.vy) || 1;
      ctx.globalAlpha = (1 - k) ** 1.3; ctx.lineWidth = s.w; ctx.strokeStyle = s.col;
      ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x - (s.vx / v) * s.len, s.y - (s.vy / v) * s.len); ctx.stroke();
    }
    sparks = sparks.filter((s) => s.age < s.life);
    raf = sparks.length ? requestAnimationFrame(step) : (ctx.clearRect(0, 0, cv.width, cv.height), 0);
  }
  // Où est le curseur, en pixels de l'écran ?
  // - champ ou zone de texte : un miroir invisible qui recopie la boîte (largeur, marges, police,
  //   retours à la ligne) et le texte jusqu'au curseur, avec un repère au bout ;
  // - éditeur riche (contenteditable : éditeur visuel, Markdown, code, docs) : la sélection du navigateur.
  const COPY = ['boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderStyle',
    'fontStyle', 'fontVariant', 'fontWeight', 'fontStretch', 'fontSize', 'lineHeight', 'fontFamily', 'fontFeatureSettings', 'textAlign', 'textTransform', 'textIndent', 'letterSpacing', 'wordSpacing', 'tabSize', 'direction'];
  let mirror = null;
  function fieldCaret(el) {
    const cs = getComputedStyle(el);
    const area = el instanceof HTMLTextAreaElement;
    if (!mirror) { mirror = h('div', { 'aria-hidden': 'true' }); document.body.append(mirror); }
    const m = mirror.style;
    m.position = 'absolute'; m.visibility = 'hidden'; m.top = '0'; m.left = '-9999px'; m.overflow = 'hidden';
    for (const k of COPY) m[k] = cs[k];
    m.whiteSpace = area ? 'pre-wrap' : 'pre'; m.overflowWrap = area ? 'break-word' : 'normal';
    m.height = 'auto';
    const caret = el.selectionEnd ?? el.value.length;
    mirror.textContent = el.value.slice(0, caret);
    const mark = h('span', { text: el.value.slice(caret, caret + 1) || '.' });
    mirror.append(mark);
    const r = el.getBoundingClientRect();
    const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.25;
    let x = r.left + mark.offsetLeft - el.scrollLeft;
    let y = r.top + mark.offsetTop - el.scrollTop + Math.min(lh, mark.offsetHeight || lh) / 2;
    // un champ d'une ligne : le texte est centré verticalement dans la boîte
    if (!area) y = r.top + r.height / 2;
    x = Math.max(r.left + 2, Math.min(r.right - 2, x));
    y = Math.max(r.top + 2, Math.min(r.bottom - 2, y));
    return { x, y };
  }
  function richCaret() {
    const sel = getSelection();
    if (!sel?.rangeCount) return null;
    const rg = sel.getRangeAt(0).cloneRange();
    rg.collapse(false);
    let rect = [...rg.getClientRects()].pop();
    if (!rect || (!rect.width && !rect.height)) {
      // ligne vide ou début de bloc : pas de rectangle ; on prend le début de la ligne qui contient le curseur
      // (sans rien insérer dans l'éditeur, qui surveille ses changements)
      let n = rg.startContainer;
      if (n.nodeType !== 1) n = n.parentElement;
      else if (n.childNodes[rg.startOffset]?.nodeType === 1) n = n.childNodes[rg.startOffset];
      if (!n?.getBoundingClientRect) return null;
      const b = n.getBoundingClientRect(); const cs = getComputedStyle(n);
      const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.3;
      return { x: b.left + (parseFloat(cs.paddingLeft) || 0) + 1, y: b.top + (parseFloat(cs.paddingTop) || 0) + Math.min(lh, b.height || lh) / 2 };
    }
    if (!rect || (!rect.height && !rect.top)) return null;
    return { x: rect.right, y: rect.top + rect.height / 2 };
  }
  const typable = (el) => el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && /^(text|search|email|url|tel|)$/.test(el.type));
  // Les éditeurs riches (CodeMirror sur Android, par ex.) gèrent la frappe eux-mêmes et annulent l'événement :
  // aucun « input » n'arrive. On écoute donc « beforeinput » pour eux (toujours envoyé), « input » pour les champs.
  const onType = (e) => {
    if (!on()) return;
    if (e.inputType && !/^insert/.test(e.inputType)) return;
    const el = e.target;
    const rich = !typable(el) && (el.isContentEditable || el.closest?.('[contenteditable="true"], [contenteditable=""]'));
    if (!typable(el) && !rich) return;
    if (rich !== (e.type === 'beforeinput')) return;
    const ch = e.data ? e.data.slice(-1) : (typable(el) ? el.value[(el.selectionEnd ?? 1) - 1] : '') || '';
    // l'éditeur met parfois sa page à jour juste après l'événement : on mesure à l'image suivante
    requestAnimationFrame(() => {
      const p = rich ? richCaret() : fieldCaret(el);
      if (!p) return;
      ensure(); size();
      const b = burst(p.x, p.y, /[A-ZÀ-Ý!?.]/.test(ch) ? 1.35 : ch === ' ' ? 0.6 : 1);
      dispatchEvent(new CustomEvent('abm:spark', { detail: { ...p, ...b } })); // pour les tests : où, combien, quelle couleur
    });
  };
  document.addEventListener('beforeinput', onType, true);
  document.addEventListener('input', onType, true);
}

// ---------- sélecteur à pastille glissante ----------
// opts : [{ value, label, icon }] ; la pastille glisse sous le choix.
export function segmented({ label, value, opts, onchange = () => {}, attrs = {} }) {
  const pill = h('span', { class: 'seg-pill', 'aria-hidden': 'true' });
  const btns = opts.map((o) => h('button', { type: 'button', role: 'radio', 'data-value': String(o.value), 'aria-checked': String(o.value === value) }, o.icon ? ico(o.icon, 'ic-s') : null, o.label));
  const root = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': label, ...attrs }, pill, ...btns);
  const move = (anim) => {
    const b = btns[opts.findIndex((o) => o.value === value)];
    btns.forEach((x) => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-checked', String(on)); });
    if (!b) { pill.style.opacity = '0'; return; }
    pill.style.opacity = '1';
    if (!anim) pill.style.transition = 'none';
    pill.style.width = `${b.offsetWidth}px`;
    pill.style.transform = `translate(${b.offsetLeft}px, ${b.offsetTop - 3}px)`;
    if (!anim) { void pill.offsetWidth; pill.style.transition = ''; }
  };
  btns.forEach((b, i) => b.addEventListener('click', () => { value = opts[i].value; move(true); onchange(value); }));
  requestAnimationFrame(() => move(false));
  const ro = new ResizeObserver(() => { if (!root.isConnected) { ro.disconnect(); return; } move(false); });
  ro.observe(root);
  root.set = (v) => { value = v; move(true); };
  return root;
}

// ---------- interrupteur (ligne de réglage) ----------
export function toggleRow({ label, hint = '', checked = false, onchange = () => {}, attrs = {} }) {
  const b = h('button', { type: 'button', class: 'ap-toggle', role: 'switch', 'aria-checked': String(checked), ...attrs },
    h('span', {}, h('span', { text: label }), hint ? h('small', { text: hint }) : null), h('span', { class: 'sw', 'aria-hidden': 'true' }));
  b.addEventListener('click', () => { checked = !checked; b.setAttribute('aria-checked', String(checked)); onchange(checked); });
  return b;
}

// Maintenir Ctrl (⌘ sur Mac) seul un instant, n'importe où : une feuille montre tous les raccourcis.
// Elle se ferme quand on lâche la touche ; taper un raccourci pendant qu'elle est ouverte le lance
// comme d'habitude (et ses touches s'enfoncent dans la feuille).
export function installShortcutSheet(list = () => []) {
  if (installShortcutSheet.done) return;
  installShortcutSheet.done = true;
  const HOLD = 550;
  let timer = 0; let sheet = null; let combo = false;
  const modKey = (k) => (mac ? k === 'Meta' : k === 'Control');
  const close = () => {
    clearTimeout(timer); timer = 0;
    if (!sheet) return;
    const s = sheet; sheet = null;
    if (calm()) { s.remove(); return; }
    s.classList.add('out');
    setTimeout(() => s.remove(), 160);
  };
  const open = () => {
    timer = 0;
    const items = list().filter((x) => !x.when || x.when());
    if (!items.length || sheet) return;
    sheet = h('div', { class: 'kbd-sheet', role: 'dialog', 'aria-label': T('Raccourcis clavier'), 'data-shortcut-sheet': '' },
      h('div', { class: 'kbd-sheet-in' },
        h('div', { class: 'kbd-sheet-h' }, h('b', { text: T('Raccourcis clavier') }), h('small', { text: T('Lâche {key} pour fermer', { key: keyGlyph(mac ? 'meta' : 'control') }) })),
        h('div', { class: 'kbd-sheet-list' }, ...items.map((x, i) => { const r = liveKbd(x); r.style.animationDelay = `${i * 22}ms`; r.addEventListener('click', close); return r; }))));
    document.body.append(sheet);
  };
  document.addEventListener('keydown', (e) => {
    if (modKey(e.key) && !e.repeat && !e.shiftKey && !e.altKey) {
      combo = false;
      clearTimeout(timer);
      timer = setTimeout(() => { if (!combo) open(); }, HOLD);
    } else if (!modKey(e.key)) {
      combo = true;
      if (timer) { clearTimeout(timer); timer = 0; }
      if (e.key === 'Escape') close();
    }
  }, true);
  document.addEventListener('keyup', (e) => { if (modKey(e.key)) close(); }, true);
  addEventListener('blur', close);
  document.addEventListener('pointerdown', (e) => { if (timer) { clearTimeout(timer); timer = 0; } if (sheet && !sheet.contains(e.target)) close(); }, true);
}
