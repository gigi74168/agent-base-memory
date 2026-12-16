// Outils communs aux éditeurs : types de fichiers, chargement des bibliothèques, enregistrement automatique.
import { T } from '../i18n.js';
import { h, ico, debounce, toast } from '../ui.js';

export const KINDS = {
  note: { label: T('Note'), icon: 'paper' },
  slides: { label: T('Présentation'), icon: 'multiples-screens' },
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
  other: { label: T('Fichier'), icon: 'archive' },
};
export const kindOf = (p) => {
  const name = p.split('/').pop().toLowerCase();
  if (name.endsWith('.slides.md')) return 'slides';
  if (name.endsWith('.md')) return 'note';
  if (name === 'dockerfile' || name === 'makefile') return 'code';
  const ext = name.includes('.') ? name.split('.').pop() : '';
  if (ext === 'txt') return 'text';
  if (ext === 'html' || ext === 'htm') return 'document';
  if (ext === 'csv' || ext === 'tsv') return 'sheet';
  if (['docx', 'xlsx', 'pptx', 'pdf'].includes(ext)) return ext;
  if (['odt', 'ods', 'odp', 'doc', 'xls', 'ppt'].includes(ext)) return 'office';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg'].includes(ext)) return 'image';
  return 'code';
};
export const TEXT_KINDS = new Set(['text', 'document', 'sheet', 'code']);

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

export const stem = (p) => p.split('/').pop().replace(/\.slides\.md$/i, '').replace(/\.[^.]+$/, '');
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
    typeof label === 'string' && label.startsWith('i:') ? ico(label.slice(2), 'ic-s') : label);
}
export const sep = () => h('span', { class: 'sep' });

// Petit menu déroulant attaché à un bouton
export function popover(anchor, items) {
  document.querySelector('.pop')?.remove();
  const pop = h('div', { class: 'pop', role: 'menu' }, items.map((it) => (it === '-' ? h('div', { class: 'pop-sep' })
    : h('button', { class: 'pop-item', type: 'button', role: 'menuitem', onmousedown: (e) => e.preventDefault(), onclick: () => { pop.remove(); it.run(); } },
      it.icon ? ico(it.icon, 'ic-s') : null, h('span', { text: it.label }), it.hint ? h('small', { text: it.hint }) : null))));
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  const w = pop.offsetWidth, hh = pop.offsetHeight;
  pop.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
  pop.style.top = `${r.bottom + 6 + hh > innerHeight ? Math.max(8, r.top - hh - 6) : r.bottom + 6}px`;
  const off = (e) => { if (!pop.contains(e.target) && e.target !== anchor) { pop.remove(); document.removeEventListener('pointerdown', off, true); } };
  setTimeout(() => document.addEventListener('pointerdown', off, true), 0);
  pop.addEventListener('keydown', (e) => { if (e.key === 'Escape') pop.remove(); });
  pop.querySelector('button')?.focus({ preventScroll: true });
  return pop;
}
