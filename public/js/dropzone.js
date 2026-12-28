// Zone d'import : on y glisse des fichiers (ou on clique pour les choisir). Chaque fichier devient
// une petite carte avec son type, sa taille et l'état de l'import (en cours, importé, erreur).
import { T } from './i18n.js';
import { h, ico, swap, fmtSize } from './ui.js';

// Pastille de type : lettre et couleur pour Word, Excel, PowerPoint, PDF ; sinon une icône.
const BADGES = {
  docx: ['W', 'word'], doc: ['W', 'word'], odt: ['W', 'word'], rtf: ['W', 'word'],
  xlsx: ['X', 'excel'], xls: ['X', 'excel'], ods: ['X', 'excel'], csv: ['X', 'excel'], tsv: ['X', 'excel'],
  pptx: ['P', 'ppt'], ppt: ['P', 'ppt'], odp: ['P', 'ppt'],
  pdf: ['PDF', 'pdf'],
  md: ['M↓', 'md'],
};
const PIXEL_BADGES = { word: 'fichier-word', excel: 'fichier-excel', ppt: 'fichier-powerpoint', pdf: 'fichier-pdf', md: 'fichier-markdown' };
const CODE = /^(?:js|mjs|cjs|ts|tsx|jsx|py|rb|go|rs|java|kt|c|h|cpp|cs|php|sh|ps1|sql|json|yml|yaml|toml|css|scss|vue|svelte|swift|lua)$/;
const ICONS = { png: 'gallery', jpg: 'gallery', jpeg: 'gallery', gif: 'gallery', webp: 'gallery', avif: 'gallery', svg: 'gallery', zip: 'archive', glb: 'pillar', gltf: 'pillar', stl: 'pillar', obj: 'pillar', '3mf': 'pillar', ply: 'pillar', html: 'globe', htm: 'globe' };

export function fileBadge(name) {
  const ext = (name.includes('.') ? name.split('.').pop() : '').toLowerCase();
  const b = BADGES[ext];
  // v0.21 : thème Mistral : la pastille en pixels du kit
  if (b) return swap(h('span', { class: `dz-badge ${b[1]}`, 'aria-hidden': 'true', text: b[0] }), PIXEL_BADGES[b[1]], 'px-badge');
  const plain = h('span', { class: 'dz-badge plain', 'aria-hidden': 'true' }, ico(ICONS[ext] || (CODE.test(ext) ? 'code' : 'paper'), 'ic-s'));
  // v0.21 : code et tableaux de projet ont aussi leur pastille en pixels (dessins ajoutés au kit)
  if (/\.board\.json$/i.test(name)) return swap(plain, 'fichier-tableau', 'px-badge');
  return CODE.test(ext) ? swap(plain, 'fichier-code', 'px-badge') : plain;
}

// Carte d'un fichier. set('busy' | 'ok' | 'err', message?)
export function fileChip(file) {
  const state = h('span', { class: 'dz-state', 'aria-hidden': 'true' });
  const sub = h('span', { class: 'dz-sub', text: fmtSize(file.size) });
  const el = h('div', { class: 'dz-file', 'data-slot': 'file-chip', role: 'listitem' },
    fileBadge(file.name),
    h('span', { class: 'dz-meta' }, h('span', { class: 'dz-name', text: file.name, title: file.name }), sub),
    state);
  el.set = (s, msg) => {
    el.dataset.state = s;
    state.replaceChildren(s === 'busy' ? h('span', { class: 'spinner' }) : s === 'ok' ? ico('check', 'ic-s') : s === 'err' ? ico('alert-triangle', 'ic-s') : '');
    sub.textContent = msg || fmtSize(file.size);
    el.title = msg || '';
  };
  return el;
}

// onFiles(File[]) ; hint : petite ligne sous le titre.
export function dropzone({ onFiles, hint = '', multiple = true } = {}) {
  const input = h('input', { type: 'file', multiple, class: 'hidden', tabindex: '-1' });
  const zone = h('div', { class: 'dz', 'data-slot': 'dropzone', role: 'button', tabindex: '0', 'aria-label': T('Choisir des fichiers à importer') },
    h('span', { class: 'dz-icon' }, ico('upload')),
    h('b', { class: 'dz-title', text: T('Dépose tes fichiers ici') }),
    h('span', { class: 'dz-hint', text: hint || T('ou clique pour les choisir') }),
    input);
  const take = (list) => { const files = [...(list || [])]; if (files.length) onFiles(files); };
  zone.addEventListener('click', (e) => { if (e.target !== input) input.click(); });
  zone.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  input.addEventListener('change', () => { take(input.files); input.value = ''; });
  let depth = 0;
  zone.addEventListener('dragenter', (e) => { if (![...e.dataTransfer.types].includes('Files')) return; e.preventDefault(); depth++; zone.classList.add('over'); });
  zone.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  zone.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) zone.classList.remove('over'); });
  zone.addEventListener('drop', (e) => { e.preventDefault(); depth = 0; zone.classList.remove('over'); take(e.dataTransfer.files); });
  zone.input = input;
  return zone;
}
