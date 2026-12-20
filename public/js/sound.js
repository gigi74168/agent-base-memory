// v0.17.8 : bruitages. De petits sons fabriqués à la volée (Web Audio, aucun fichier à charger) sur les
// boutons, les interrupteurs, les menus, l'envoi d'un message, les messages de réussite et d'erreur.
// Réglages › Son : allumé ou non, volume, et trois ambiances (Doux, Rétro, Machine à écrire).
// Un bouton choisit son son avec data-sound="tick|open|close|toggle|send|success|error|delete" ;
// sans repère, un bouton fait « tick ». data-sound="none" le rend muet.
const KEY = 'abm-sound';
export const PACKS = ['doux', 'retro', 'machine'];
export const SOUNDS = ['tick', 'open', 'close', 'toggle', 'send', 'success', 'error', 'delete'];

export function soundPrefs() {
  let p = {};
  try { p = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { p = {}; }
  return { on: p.on !== false, vol: Number.isFinite(p.vol) ? Math.min(1, Math.max(0, p.vol)) : 0.5, pack: PACKS.includes(p.pack) ? p.pack : 'doux' };
}
export function setSoundPrefs(patch) {
  const next = { ...soundPrefs(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* */ }
  document.documentElement.dataset.sound = next.on ? next.pack : 'off';
  return next;
}

let ctx = null;
let master = null;
const audio = () => {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
};

// une note : forme d'onde, fréquence de départ → d'arrivée, durée, volume, retard
function tone(a, { type = 'sine', f = 600, to = null, d = 0.06, v = 0.3, at = 0, attack = 0.004 }) {
  const t = a.currentTime + at;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + d);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(v, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  o.connect(g); g.connect(master);
  o.start(t); o.stop(t + d + 0.02);
}
// un petit bruit (frappe de machine à écrire)
function noise(a, { d = 0.03, v = 0.25, at = 0, hp = 1800 }) {
  const t = a.currentTime + at;
  const n = Math.floor(a.sampleRate * d);
  const buf = a.createBuffer(1, n, a.sampleRate);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < n; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 3;
  const src = a.createBufferSource();
  src.buffer = buf;
  const f = a.createBiquadFilter();
  f.type = 'highpass'; f.frequency.value = hp;
  const g = a.createGain();
  g.gain.value = v;
  src.connect(f); f.connect(g); g.connect(master);
  src.start(t);
}

const BANK = {
  doux: {
    tick: (a) => tone(a, { f: 1400, to: 900, d: 0.035, v: 0.12 }),
    open: (a) => { tone(a, { f: 520, to: 780, d: 0.09, v: 0.14 }); },
    close: (a) => tone(a, { f: 760, to: 480, d: 0.08, v: 0.12 }),
    toggle: (a) => { tone(a, { f: 880, d: 0.04, v: 0.12 }); tone(a, { f: 1320, d: 0.05, v: 0.1, at: 0.045 }); },
    send: (a) => tone(a, { f: 420, to: 1100, d: 0.14, v: 0.16 }),
    success: (a) => { tone(a, { f: 660, d: 0.1, v: 0.14 }); tone(a, { f: 990, d: 0.16, v: 0.12, at: 0.08 }); },
    error: (a) => { tone(a, { type: 'triangle', f: 320, to: 220, d: 0.18, v: 0.2 }); },
    delete: (a) => tone(a, { type: 'triangle', f: 500, to: 160, d: 0.16, v: 0.18 }),
  },
  retro: {
    tick: (a) => tone(a, { type: 'square', f: 1200, d: 0.03, v: 0.06 }),
    open: (a) => { tone(a, { type: 'square', f: 440, d: 0.05, v: 0.07 }); tone(a, { type: 'square', f: 660, d: 0.06, v: 0.07, at: 0.05 }); },
    close: (a) => { tone(a, { type: 'square', f: 660, d: 0.05, v: 0.07 }); tone(a, { type: 'square', f: 440, d: 0.06, v: 0.07, at: 0.05 }); },
    toggle: (a) => tone(a, { type: 'square', f: 988, d: 0.05, v: 0.07 }),
    send: (a) => [523, 659, 784].forEach((f, i) => tone(a, { type: 'square', f, d: 0.05, v: 0.07, at: i * 0.045 })),
    success: (a) => [523, 659, 784, 1047].forEach((f, i) => tone(a, { type: 'square', f, d: 0.07, v: 0.07, at: i * 0.06 })),
    error: (a) => { tone(a, { type: 'square', f: 196, d: 0.12, v: 0.09 }); tone(a, { type: 'square', f: 147, d: 0.18, v: 0.09, at: 0.12 }); },
    delete: (a) => tone(a, { type: 'sawtooth', f: 600, to: 80, d: 0.22, v: 0.06 }),
  },
  machine: {
    tick: (a) => noise(a, { d: 0.025, v: 0.35 }),
    open: (a) => { noise(a, { d: 0.03, v: 0.3 }); noise(a, { d: 0.03, v: 0.25, at: 0.05 }); },
    close: (a) => noise(a, { d: 0.04, v: 0.3, hp: 900 }),
    toggle: (a) => { noise(a, { d: 0.02, v: 0.35, hp: 2500 }); },
    send: (a) => { noise(a, { d: 0.05, v: 0.3, hp: 700 }); tone(a, { f: 2400, d: 0.25, v: 0.08, at: 0.06 }); },
    success: (a) => tone(a, { f: 2200, d: 0.35, v: 0.08 }),
    error: (a) => { noise(a, { d: 0.06, v: 0.4, hp: 400 }); noise(a, { d: 0.06, v: 0.4, hp: 400, at: 0.09 }); },
    delete: (a) => noise(a, { d: 0.12, v: 0.35, hp: 600 }),
  },
};

let last = 0;
export function playSound(name = 'tick', { force = false, pack = null } = {}) {
  const p = soundPrefs();
  if ((!p.on && !force) || name === 'none') return;
  const now = performance.now();
  if (!force && now - last < 40) return; // pas de crépitement quand plusieurs sons partent en même temps
  last = now;
  const a = audio();
  if (!a) return;
  master.gain.value = p.vol * 0.9;
  try { (BANK[pack || p.pack][name] || BANK[pack || p.pack].tick)(a); } catch { /* */ }
}

// Un seul écouteur pour toute l'appli.
export function installSounds() {
  setSoundPrefs({});
  document.addEventListener('click', (e) => {
    const el = e.target.closest?.('button, [role="button"], [role="menuitem"], [role="menuitemradio"], [role="radio"], [role="switch"], [role="tab"], a.chip, input[type="checkbox"], summary, [data-sound]');
    if (!el || el.disabled || el.closest('[data-sound="none"]')) return;
    let name = el.dataset.sound || el.closest('[data-sound]')?.dataset.sound;
    if (!name) {
      if (el.matches('input[type="checkbox"], [role="switch"]') || el.hasAttribute('aria-pressed')) name = 'toggle';
      else if (el.matches('.chat-send, .cp-send, .ai-send')) name = 'send';
      else if (el.matches('[aria-haspopup]') || el.matches('summary')) name = el.getAttribute('aria-expanded') === 'true' || el.parentElement?.open ? 'close' : 'open';
      else if (el.matches('.danger, [data-confirm-delete]')) name = 'delete';
      else name = 'tick';
    }
    playSound(name);
  }, true);
  // Entrée dans une zone de message = envoi
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target.matches?.('.chat-input, .ai-input') && e.target.value.trim()) playSound('send');
  }, true);
}
