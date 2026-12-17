// Sélecteur de dossier : l'arborescence de la mémoire, dépliable, avec recherche et « Nouveau dossier ».
// Utilisé quand on crée une note, un document, un tableur… (le dossier choisi est créé au besoin à l'enregistrement).
import { T } from './i18n.js';
import { h, ico } from './ui.js';

const parentOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const nameOf = (p) => p.split('/').pop();

export function folderPicker({ folders = [], value = '', label = '' } = {}) {
  const all = new Set(folders.filter(Boolean));
  const add = (p) => { for (let q = p; q; q = parentOf(q)) all.add(q); };
  [...all].forEach(add);
  let selected = all.has(value) ? value : '';
  if (value && !all.has(value)) { add(value); selected = value; }
  const open = new Set();
  for (let q = parentOf(selected); q; q = parentOf(q)) open.add(q);
  if (selected) open.add(selected);
  let filter = '';

  const crumb = h('div', { class: 'fp-path', 'aria-live': 'polite' });
  const search = h('input', { class: 'input fp-search', type: 'search', placeholder: T('Chercher un dossier…'), 'aria-label': T('Chercher un dossier'), autocomplete: 'off' });
  const tree = h('div', { class: 'fp-tree', role: 'tree', 'aria-label': label || T('Dossier') });
  const newBtn = h('button', { class: 'btn ghost small fp-new', type: 'button', onclick: () => startNew() }, ico('plus', 'ic-s'), h('span', { text: T('Nouveau dossier') }));
  const el = h('div', { class: 'folder-picker' }, crumb, h('div', { class: 'fp-tools' }, search, newBtn), tree);

  const children = (p) => [...all].filter((f) => parentOf(f) === p).sort((a, b) => nameOf(a).localeCompare(nameOf(b), undefined, { sensitivity: 'base', numeric: true }));

  function drawCrumb() {
    const parts = selected ? selected.split('/') : [];
    crumb.replaceChildren(ico('folder', 'ic-s'), h('span', { class: 'fp-root', text: T('Mémoire') }),
      ...parts.flatMap((p) => [h('span', { class: 'fp-sep', text: '/' }), h('b', { text: p })]));
    crumb.title = selected || T('Racine de la mémoire');
  }

  function row(p, depth, { match = null } = {}) {
    const kids = children(p);
    const isOpen = open.has(p) || !!filter;
    const btn = h('button', {
      class: `fp-row${p === selected ? ' on' : ''}`, type: 'button', role: 'treeitem', 'data-folder': p,
      'aria-selected': String(p === selected), 'aria-expanded': kids.length && !filter ? String(isOpen) : null,
      style: { '--d': String(depth) },
      onclick: () => { select(p); if (kids.length && !filter) { if (open.has(p) && p === selected) open.delete(p); else open.add(p); draw(); } },
      ondblclick: () => el.dispatchEvent(new CustomEvent('pick', { bubbles: true })),
    },
    h('span', { class: `fp-chev${kids.length && !filter ? '' : ' none'}${isOpen ? ' open' : ''}`, onclick: (e) => { if (!kids.length || filter) return; e.stopPropagation(); if (open.has(p)) open.delete(p); else open.add(p); draw(); } }, ico('chevron-right', 'ic-s')),
    ico('folder', 'ic-s fp-ico'),
    h('span', { class: 'fp-name', text: nameOf(p) }),
    match ? h('small', { class: 'fp-where', text: parentOf(p) || T('racine') }) : null);
    return btn;
  }

  function draw() {
    const rows = [];
    if (filter) {
      const q = filter.toLowerCase();
      const hits = [...all].filter((f) => nameOf(f).toLowerCase().includes(q)).sort();
      hits.slice(0, 80).forEach((p) => rows.push(row(p, 0, { match: true })));
      if (!hits.length) rows.push(h('p', { class: 'fp-empty', text: T('Aucun dossier ne correspond.') }));
    } else {
      const root = h('button', { class: `fp-row root${selected === '' ? ' on' : ''}`, type: 'button', role: 'treeitem', 'data-folder': '', 'aria-selected': String(selected === ''), style: { '--d': '0' }, onclick: () => select('') },
        h('span', { class: 'fp-chev none' }), ico('home', 'ic-s fp-ico'), h('span', { class: 'fp-name', text: T('Mémoire (racine)') }));
      rows.push(root);
      const walk = (p, depth) => {
        for (const c of children(p)) {
          rows.push(row(c, depth));
          if (open.has(c)) {
            const before = rows.length;
            walk(c, depth + 1);
            for (let i = before; i < rows.length; i++) rows[i].classList.add('fp-in');
          }
        }
      };
      walk('', 1);
    }
    tree.replaceChildren(...rows);
    drawCrumb();
  }

  function select(p) {
    selected = p;
    tree.querySelectorAll('.fp-row').forEach((r) => { const on = r.dataset.folder === p; r.classList.toggle('on', on); r.setAttribute('aria-selected', String(on)); });
    drawCrumb();
    el.dispatchEvent(new CustomEvent('change', { bubbles: false, detail: p }));
  }

  function startNew() {
    const input = h('input', { class: 'input fp-new-input', placeholder: T('Nom du nouveau dossier'), 'aria-label': T('Nom du nouveau dossier'), autocomplete: 'off', autocapitalize: 'off' });
    const err = h('small', { class: 'fp-err' });
    const ok = h('button', { class: 'btn primary small', type: 'button' }, T('Ajouter'));
    const cancel = h('button', { class: 'btn ghost small', type: 'button' }, T('Annuler'));
    const line = h('div', { class: 'fp-new-line' }, h('span', { class: 'fp-new-in', text: T('Dans « {folder} » :', { folder: selected || T('Mémoire') }) }), input, ok, cancel, err);
    const done = () => { line.remove(); newBtn.hidden = false; };
    const commit = () => {
      const name = input.value.trim().replace(/^\/+|\/+$/g, '');
      if (!name) { err.textContent = T('Donne un nom au dossier.'); return; }
      if (name.split('/').some((x) => !x || x.startsWith('.') || x === '..')) { err.textContent = T('Nom de dossier invalide.'); return; }
      const p = selected ? `${selected}/${name}` : name;
      add(p);
      for (let q = parentOf(p); q; q = parentOf(q)) open.add(q);
      filter = ''; search.value = '';
      done(); draw(); select(p);
      tree.querySelector(`[data-folder="${CSS.escape(p)}"]`)?.classList.add('fp-born');
      tree.querySelector(`[data-folder="${CSS.escape(p)}"]`)?.scrollIntoView({ block: 'nearest' });
    };
    ok.addEventListener('click', commit);
    cancel.addEventListener('click', done);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); commit(); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(); } });
    newBtn.hidden = true;
    el.insertBefore(line, tree);
    input.focus();
  }

  // flèches haut/bas pour passer d'un dossier à l'autre, droite/gauche pour déplier/replier
  tree.addEventListener('keydown', (e) => {
    const rows = [...tree.querySelectorAll('.fp-row')];
    const i = rows.indexOf(document.activeElement);
    if (i < 0) return;
    const p = rows[i].dataset.folder;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = rows[Math.min(rows.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))]; n.focus(); select(n.dataset.folder); }
    else if (e.key === 'ArrowRight' && children(p).length && !open.has(p)) { e.preventDefault(); open.add(p); draw(); tree.querySelector(`[data-folder="${CSS.escape(p)}"]`)?.focus(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); if (open.has(p)) { open.delete(p); draw(); } else if (p) select(parentOf(p)); tree.querySelector(`[data-folder="${CSS.escape(open.has(p) ? p : selected)}"]`)?.focus(); }
  });
  search.addEventListener('input', () => { filter = search.value.trim(); draw(); });
  search.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); const first = tree.querySelector('.fp-row'); if (first) { select(first.dataset.folder); first.focus(); } } });

  draw();
  queueMicrotask(() => tree.querySelector('.fp-row.on')?.scrollIntoView?.({ block: 'nearest' }));
  return { el, value: () => selected, set: (p) => { add(p); select(p); draw(); } };
}
