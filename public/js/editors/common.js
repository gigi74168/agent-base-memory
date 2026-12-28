// Outils communs aux éditeurs : types de fichiers, chargement des bibliothèques, enregistrement automatique.
import { T } from '../i18n.js';
import { h, ico, glyph, debounce, toast } from '../ui.js';

export const KINDS = {
  note: { label: T('Note'), icon: 'paper' },
  slides: { label: T('Présentation'), icon: 'multiples-screens' },
  board: { label: T('Tableau de projet'), icon: 'board' },
  document: { label: T('Document'), icon: 'pen' },
  sheet: { label: T('Tableur'), icon: 'grid' },
  code: { label: T('Code'), icon: 'code' },
  text: { label: T('Texte'), icon: 'list' },
  docx: { label: T('Word'), icon: 'books' },
  xlsx: { label: T('Excel'), icon: 'grid' },
  pptx: { label: T('PowerPoint'), icon: 'multiples-screens' },
  pdf: { label: 'PDF', icon: 'books' },
  office: { label: T('Fichier Office'), icon: 'archive' },
  image: { label: T('Image'), icon: 'gallery' },
  model: { label: T('Modèle 3D'), icon: 'pillar' },
  other: { label: T('Fichier'), icon: 'archive' },
};
export const MODEL_EXT = ['glb', 'gltf', 'obj', 'stl', '3mf', 'ply'];
export const CODE_EXT = new Set(['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'json', 'yaml', 'yml', 'toml', 'ini', 'conf', 'cfg', 'env',
  'sh', 'bash', 'zsh', 'ps1', 'bat', 'css', 'scss', 'xml', 'sql', 'go', 'rs', 'java', 'kt', 'c', 'h', 'cpp', 'hpp', 'cs',
  'php', 'rb', 'lua', 'swift', 'dart', 'r', 'vue', 'svelte', 'log', 'properties', 'dockerfile', 'tf', 'nix', 'gitignore',
  'mts', 'cts', 'pyw', 'jsonc', 'json5', 'graphql', 'gql', 'proto', 'scala', 'pl', 'ino', 'asm', 'gradle', 'kts', 'vb', 'htaccess', 'editorconfig', 'npmrc', 'lock']);
export const kindOf = (p) => {
  const name = p.split('/').pop().toLowerCase();
  if (name.endsWith('.slides.md')) return 'slides';
  if (name.endsWith('.board.json')) return 'board';
  if (name.endsWith('.md')) return 'note';
  if (name === 'dockerfile' || name === 'makefile' || name === 'docker-compose.yml') return 'code';
  const ext = name.includes('.') ? name.split('.').pop() : '';
  if (ext === 'txt') return 'text';
  if (ext === 'html' || ext === 'htm') return 'document';
  if (ext === 'csv' || ext === 'tsv') return 'sheet';
  if (['docx', 'xlsx', 'pptx', 'pdf'].includes(ext)) return ext;
  if (['odt', 'ods', 'odp', 'doc', 'xls', 'ppt'].includes(ext)) return 'office';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg'].includes(ext)) return 'image';
  if (MODEL_EXT.includes(ext)) return 'model';
  if (CODE_EXT.has(ext)) return 'code';
  return 'other';
};
export const TEXT_KINDS = new Set(['text', 'document', 'sheet', 'code', 'board']);

// Bibliothèques chargées seulement quand on ouvre un éditeur (le reste de l'appli reste léger).
let vendorP = null;
export const loadVendor = () => (vendorP ||= import('/vendor/editors.js'));
let mammothP = null;
export function loadMammoth() {
  if (window.mammoth) return Promise.resolve(window.mammoth);
  return (mammothP ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/vendor/mammoth.browser.min.js';
    s.onload = () => resolve(window.mammoth);
    s.onerror = () => { mammothP = null; reject(new Error(T('Lecteur Word indisponible'))); };
    document.head.append(s);
  }));
}

export function sanitizeHtml(html, extra = {}) {
  if (!window.DOMPurify) return '';
  return window.DOMPurify.sanitize(html, { FORBID_TAGS: ['style', 'script', 'link', 'meta', 'base', 'form', 'iframe', 'object', 'embed'], FORBID_ATTR: ['id'], ...extra });
}

export const stem = (p) => p.split('/').pop().replace(/\.slides\.md$/i, '').replace(/\.board\.json$/i, '').replace(/\.[^.]+$/, '');
export const folderOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
export const join = (folder, name) => (folder ? `${folder.replace(/\/+$/, '')}/${name}` : name);

// Document texte enregistré automatiquement, avec détection des conflits (un agent peut écrire en même temps).
// store : { save(content, version) -> { version }, load() -> { content, version } }
export class AutoSaver {
  constructor({ path, content, version, store, onState, onConflict }) {
    Object.assign(this, { path, content, version, store, onState, onConflict });
    this.dirty = false;
    this.saving = false;
    this.schedule = debounce(() => this.save(), 900);
  }
  change(content) {
    if (content === this.content) return;
    this.content = content;
    this.dirty = true;
    this.onState?.(T('Modifié…'), '');
    this.schedule();
  }
  async save({ force = false } = {}) {
    if ((!this.dirty && !force) || this.saving) return;
    this.saving = true;
    this.onState?.(T('Enregistrement…'), 'saving');
    const content = this.content;
    try {
      const r = await this.store.save(content, force ? undefined : this.version);
      this.version = r.version;
      this.dirty = this.content !== content;
      this.onState?.(this.dirty ? T('Modifié…') : T('Enregistré'), '');
      if (this.dirty) this.schedule();
    } catch (e) {
      if (e.status === 409) {
        const fresh = await this.store.load().catch(() => null);
        this.onState?.(T('Conflit'), 'err');
        if (fresh) this.onConflict?.(fresh);
      } else {
        this.onState?.(T('Erreur'), 'err');
        toast(T('Pas enregistré : {msg}', { msg: T(e.message) }), { err: true });
      }
    } finally { this.saving = false; }
  }
  async flush() { this.schedule.cancel(); if (this.dirty) await this.save(); }
}

export function conflictBanner(text, { onTheirs, onMine }) {
  const box = h('div', { class: 'conflict', role: 'alert' }, ico('alert-triangle'), h('span', { style: { flex: '1 1 200px' }, text }),
    h('button', { class: 'btn', type: 'button', onclick: () => { box.remove(); onTheirs(); } }, T('Prendre leur version')),
    h('button', { class: 'btn primary', type: 'button', onclick: () => { box.remove(); onMine(); } }, T('Garder la mienne')));
  return box;
}

// Bouton de barre d'outils qui ne vole pas le focus de l'éditeur
export function tool(label, title, onclick, extra = {}) {
  return h('button', { class: 'icon-btn tb', type: 'button', title, 'aria-label': title, onmousedown: (e) => e.preventDefault(), onclick, ...extra },
    typeof label === 'string' && label.startsWith('i:') ? ico(label.slice(2), 'ic-s') : glyph(label));
}
export const sep = () => h('span', { class: 'sep' });

// Petit menu déroulant attaché à un bouton, ou ouvert à un point précis ({ x, y }) pour le clic droit.
// Une entrée : { label, icon, hint, run, danger, disabled } ; '-' pour un trait de séparation.
export function popover(anchor, items, { label = null } = {}) {
  closePopover();
  const list = items.filter(Boolean);
  const pop = h('div', { class: 'pop', role: 'menu', 'aria-label': label }, list.map((it) => (it === '-' ? h('div', { class: 'pop-sep', role: 'separator' })
    : h('button', { class: `pop-item${it.danger ? ' danger' : ''}`, type: 'button', role: 'menuitem', disabled: it.disabled || null, onmousedown: (e) => e.preventDefault(), onclick: () => { closePopover(); it.run(); } },
      it.icon ? ico(it.icon, 'ic-s') : null, h('span', { text: it.label }), it.hint ? h('small', { text: it.hint }) : null))));
  document.body.append(pop);
  const isPoint = anchor && !(anchor instanceof Element);
  const r = isPoint ? { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y } : anchor.getBoundingClientRect();
  const gap = isPoint ? 2 : 6;
  const w = pop.offsetWidth, hh = pop.offsetHeight;
  pop.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
  pop.style.top = `${r.bottom + gap + hh > innerHeight ? Math.max(8, r.top - hh - gap) : r.bottom + gap}px`;
  const off = (e) => { if (!pop.contains(e.target) && e.target !== anchor) closePopover(); };
  const onKey = (e) => {
    const btns = [...pop.querySelectorAll('.pop-item:not([disabled])')];
    const i = btns.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePopover(); if (!isPoint) anchor.focus?.(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); btns[(i + 1) % btns.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); btns[(i - 1 + btns.length) % btns.length]?.focus(); }
  };
  const onScroll = (e) => { if (!pop.contains(e.target)) closePopover(); };
  setTimeout(() => {
    if (!pop.isConnected) return;
    document.addEventListener('pointerdown', off, true);
    // seul un défilement fait par l'utilisateur ferme le menu (pas celui de la page qui se met en place)
    window.addEventListener('wheel', onScroll, { capture: true, passive: true });
    window.addEventListener('touchmove', onScroll, { capture: true, passive: true });
    window.addEventListener('resize', closePopover);
  }, 0);
  pop.addEventListener('keydown', onKey);
  pop._cleanup = () => { document.removeEventListener('pointerdown', off, true); window.removeEventListener('wheel', onScroll, { capture: true }); window.removeEventListener('touchmove', onScroll, { capture: true }); window.removeEventListener('resize', closePopover); };
  pop.querySelector('.pop-item:not([disabled])')?.focus({ preventScroll: true });
  return pop;
}
export function closePopover() {
  const old = document.querySelector('.pop');
  if (old) { old._cleanup?.(); old.remove(); }
}

// Clic droit (ordinateur) et appui long (téléphone, tablette) ouvrent le même menu.
// getItems(event, target) renvoie la liste des entrées, ou rien pour laisser le menu du navigateur.
const LONG_PRESS_MS = 480;
export function contextMenu(el, getItems, { selector = null, label = null } = {}) {
  const pick = (e) => (selector ? e.target.closest(selector) : el);
  const open = (e, target, x, y) => {
    const items = getItems(e, target);
    if (!items?.length) return false;
    popover({ x, y }, items, { label });
    return true;
  };
  el.addEventListener('contextmenu', (e) => {
    const target = pick(e);
    if (!target || !el.contains(target)) return;
    if (press?.fired) { e.preventDefault(); return; } // l'appui long a déjà ouvert le menu
    if (press) cancelPress();
    if (open(e, target, e.clientX, e.clientY)) { e.preventDefault(); e.stopPropagation(); }
  });
  let press = null;
  const cancelPress = () => { if (press) clearTimeout(press.timer); press = null; };
  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || !e.isPrimary) return;
    const target = pick(e);
    if (!target || !el.contains(target)) return;
    cancelPress();
    const p = { x: e.clientX, y: e.clientY, target, fired: false };
    p.timer = setTimeout(() => {
      if (press !== p) return;
      p.fired = true;
      if (open(e, target, p.x, p.y)) {
        navigator.vibrate?.(12);
        target.classList.add('pressed');
        setTimeout(() => target.classList.remove('pressed'), 250);
        // le doigt qu'on relève ne doit pas aussi « cliquer » sur l'élément
        const swallow = (ev) => { ev.preventDefault(); ev.stopPropagation(); };
        el.addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => el.removeEventListener('click', swallow, { capture: true }), 800);
      }
    }, LONG_PRESS_MS);
    press = p;
  });
  el.addEventListener('pointermove', (e) => { if (press && !press.fired && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) cancelPress(); });
  el.addEventListener('pointerup', () => {
    if (press && !press.fired) cancelPress();
    // seulement cet appui : un deuxième appui long juste après ne doit pas être coupé par le premier
    else if (press) { const p = press; setTimeout(() => { if (press === p) cancelPress(); }, 50); }
  });
  el.addEventListener('pointercancel', () => { if (press && !press.fired) cancelPress(); });
  if (!selector) el.classList.add('has-ctx');
  else if (el !== document.body) el.classList.add('has-ctx-items');
  return el;
}
