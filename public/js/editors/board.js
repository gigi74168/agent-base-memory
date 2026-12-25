// Tableau de projet (.board.json) : colonnes, tickets, glisser-déposer (souris et doigt), filtres, tri.
// Le fichier reste un JSON lisible : l'IA et les agents MCP peuvent l'écrire (outils write_board, add_board_card, move_board_card).
import { T, LOCALE } from '../i18n.js';
import { h, ico, isMobile, toast, promptBox } from '../ui.js';
import { popover } from './common.js';

export const PRIORITIES = ['low', 'medium', 'high', 'urgent'];
const PRIO_LABEL = { low: T('Basse'), medium: T('Moyenne'), high: T('Haute'), urgent: T('Urgente') };
const PRIO_RANK = { urgent: 0, high: 1, medium: 2, low: 3 };
const today = () => new Date().toISOString().slice(0, 10);
const slug = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'colonne';

// même règles que le serveur (src/board.js), pour un fichier écrit à la main
export function normalizeBoard(input) {
  const b = input && typeof input === 'object' ? input : {};
  const used = new Set();
  let max = 0;
  const cols = (Array.isArray(b.columns) ? b.columns : []).slice(0, 30).map((c) => {
    let id = slug(c?.id || c?.name); let k = 2;
    while (used.has(id)) id = `${slug(c?.id || c?.name)}-${k++}`;
    used.add(id);
    return { id, name: String(c?.name || c?.id || T('Colonne')).slice(0, 60), cards: Array.isArray(c?.cards) ? c.cards : [] };
  });
  for (const c of cols) for (const t of c.cards) { const m = /^T-(\d+)$/.exec(t?.id || ''); if (m) max = Math.max(max, Number(m[1])); }
  const ids = new Set();
  for (const c of cols) {
    c.cards = c.cards.filter((t) => t && typeof t === 'object' && String(t.title || '').trim()).map((t) => {
      let id = String(t.id || '');
      if (!/^T-\d+$/.test(id) || ids.has(id)) id = `T-${++max}`;
      ids.add(id);
      return {
        id,
        title: String(t.title).trim().slice(0, 200),
        priority: PRIORITIES.includes(t.priority) ? t.priority : 'medium',
        area: String(t.area || '').slice(0, 40),
        project: String(t.project || '').slice(0, 60),
        people: (Array.isArray(t.people) ? t.people : []).map(String).filter(Boolean).slice(0, 6),
        since: /^\d{4}-\d{2}-\d{2}$/.test(t.since || '') ? t.since : today(),
        notes: String(t.notes || '').slice(0, 4000),
      };
    });
  }
  return { title: String(b.title || '').slice(0, 120), columns: cols, nextId: max };
}
const toText = (b) => `${JSON.stringify({ title: b.title, columns: b.columns.map(({ id, name, cards }) => ({ id, name, cards })) }, null, 2)}\n`;
const initials = (n) => String(n).trim().split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase();
const hue = (s) => [...String(s)].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) % 360, 7);

function sinceLabel(d) {
  const days = Math.round((Date.parse(today()) - Date.parse(d)) / 86400000);
  if (!Number.isFinite(days) || days <= 0) return T('aujourd\'hui');
  if (days === 1) return T('hier');
  if (days < 30) return T('depuis {n} j', { n: days });
  return new Date(d).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' });
}

export function boardEditor(mount, { path, content, onChange }) {
  let board;
  let bad = null;
  const parse = (text) => {
    try { board = normalizeBoard(JSON.parse(text || '{}')); bad = null; } catch (e) { board = normalizeBoard({}); bad = e.message; }
    if (!bad && !board.columns.length) board = normalizeBoard({ title: board.title, columns: [{ name: T('À faire') }, { name: T('En cours') }, { name: T('Fait') }] });
  };
  parse(content);
  const save = () => onChange(toText(board));
  const view = { q: '', prio: '', project: '', sort: localStorage.getItem('abm-board-sort') || 'manual', compact: localStorage.getItem('abm-board-compact') === '1' };

  const search = h('input', { class: 'input board-search', type: 'search', placeholder: T('Chercher un ticket'), 'aria-label': T('Chercher un ticket') });
  search.addEventListener('input', () => { view.q = search.value.trim().toLowerCase(); draw(); });
  const prioBtn = h('button', { class: 'btn ghost small', type: 'button', 'data-board-prio': '' });
  const projBtn = h('button', { class: 'btn ghost small', type: 'button', 'data-board-project': '' });
  const sortBtn = h('button', { class: 'btn ghost small', type: 'button', 'data-board-sort': '' });
  const compactBtn = h('button', { class: 'btn ghost small', type: 'button', 'data-board-compact': '', title: T('Vue compacte'), 'aria-label': T('Vue compacte') }, ico('dot-list', 'ic-s'));
  const addBtn = h('button', { class: 'btn primary small', type: 'button', 'data-board-add': '' }, ico('plus', 'ic-s'), h('span', { text: T('Nouveau ticket') }));
  const titleEl = h('input', { class: 'board-title', 'aria-label': T('Nom du tableau'), placeholder: T('Tableau sans nom') });
  titleEl.addEventListener('change', () => { board.title = titleEl.value.trim(); save(); });
  const colsEl = h('div', { class: 'board-cols', role: 'list' });
  const root = h('div', { class: 'board' },
    h('div', { class: 'board-bar' }, titleEl, h('span', { class: 'board-space' }), search, prioBtn, projBtn, sortBtn, compactBtn, addBtn),
    colsEl);
  mount.replaceChildren(root);

  prioBtn.addEventListener('click', () => popover(prioBtn, [{ label: T('Toutes les priorités'), run: () => { view.prio = ''; draw(); } }, '-',
    ...PRIORITIES.slice().reverse().map((p) => ({ label: PRIO_LABEL[p], icon: 'dot', run: () => { view.prio = p; draw(); } }))], { label: T('Priorité') }));
  projBtn.addEventListener('click', () => {
    const list = [...new Set(board.columns.flatMap((c) => c.cards.map((t) => t.project)).filter(Boolean))].sort();
    popover(projBtn, [{ label: T('Tous les projets'), run: () => { view.project = ''; draw(); } }, ...(list.length ? ['-'] : []),
      ...list.map((p) => ({ label: p, icon: 'folder', run: () => { view.project = p; draw(); } }))], { label: T('Projet') });
  });
  sortBtn.addEventListener('click', () => popover(sortBtn, [['manual', T('Ordre manuel')], ['priority', T('Par priorité')], ['date', T('Les plus anciens d\'abord')]]
    .map(([v, label]) => ({ label, icon: view.sort === v ? 'check' : undefined, run: () => { view.sort = v; localStorage.setItem('abm-board-sort', v); draw(); } })), { label: T('Trier') }));
  compactBtn.addEventListener('click', () => { view.compact = !view.compact; localStorage.setItem('abm-board-compact', view.compact ? '1' : '0'); draw(); });
  addBtn.addEventListener('click', () => editCard(null, board.columns[0]?.id));

  const visible = (t) => (!view.prio || t.priority === view.prio) && (!view.project || t.project === view.project)
    && (!view.q || `${t.id} ${t.title} ${t.area} ${t.project} ${t.people.join(' ')} ${t.notes}`.toLowerCase().includes(view.q));
  const sorted = (cards) => {
    if (view.sort === 'priority') return cards.slice().sort((a, b) => PRIO_RANK[a.priority] - PRIO_RANK[b.priority]);
    if (view.sort === 'date') return cards.slice().sort((a, b) => a.since.localeCompare(b.since));
    return cards;
  };

  function cardEl(t, col) {
    const el = h('article', { class: `board-card prio-${t.priority}`, role: 'listitem', tabindex: '0', 'data-card': t.id, 'aria-label': `${t.id} ${t.title}` },
      h('div', { class: 'board-card-top' }, h('span', { class: 'board-card-id', text: t.id }), t.area ? h('span', { class: 'board-chip', text: t.area }) : '',
        h('button', { class: 'board-card-more', type: 'button', 'aria-label': T('Actions du ticket'), onclick: (e) => { e.stopPropagation(); cardMenu(e.currentTarget, t, col); } }, ico('dots-horizontal', 'ic-s'))),
      h('div', { class: 'board-card-title', text: t.title }),
      view.compact ? '' : h('div', { class: 'board-card-foot' },
        h('span', { class: `board-prio prio-${t.priority}`, text: PRIO_LABEL[t.priority] }),
        t.project ? h('span', { class: 'board-card-project' }, ico('folder', 'ic-s'), h('span', { text: t.project })) : '',
        h('span', { class: 'board-space' }),
        h('span', { class: 'board-people' }, ...t.people.slice(0, 3).map((p) => h('span', { class: 'board-avatar', title: p, style: { '--h': hue(p) }, text: initials(p) }))),
        h('small', { class: 'board-since', text: sinceLabel(t.since) })));
    el.addEventListener('click', () => { if (!el.dataset.dragged) editCard(t, col.id); });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); editCard(t, col.id); }
      // flèches gauche/droite : change de colonne au clavier
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const i = board.columns.indexOf(col) + (e.key === 'ArrowLeft' ? -1 : 1);
        if (board.columns[i]) { e.preventDefault(); move(t.id, board.columns[i].id); colsEl.querySelector(`[data-card="${t.id}"]`)?.focus(); }
      }
    });
    el.addEventListener('pointerdown', (e) => startDrag(e, el, t));
    return el;
  }

  function draw() {
    titleEl.value = board.title;
    prioBtn.replaceChildren(ico('filter', 'ic-s'), h('span', { text: view.prio ? PRIO_LABEL[view.prio] : T('Priorité') }));
    prioBtn.classList.toggle('on', Boolean(view.prio));
    projBtn.replaceChildren(ico('folder', 'ic-s'), h('span', { text: view.project || T('Projet') }));
    projBtn.classList.toggle('on', Boolean(view.project));
    sortBtn.replaceChildren(ico('list', 'ic-s'), h('span', { text: { manual: T('Manuel'), priority: T('Priorité'), date: T('Date') }[view.sort] }));
    compactBtn.classList.toggle('on', view.compact);
    compactBtn.setAttribute('aria-pressed', String(view.compact));
    root.classList.toggle('compact', view.compact);
    if (bad) {
      colsEl.replaceChildren(h('div', { class: 'board-bad' }, ico('alert-triangle', 'ic-l'), h('b', { text: T('Ce tableau n\'est pas un JSON valide') }), h('small', { class: 'muted', text: bad })));
      return;
    }
    colsEl.replaceChildren(...board.columns.map((col) => {
      const cards = sorted(col.cards.filter(visible));
      return h('section', { class: 'board-col', 'data-col': col.id, role: 'group', 'aria-label': col.name },
        h('header', { class: 'board-col-head' },
          h('b', { class: 'board-col-name', text: col.name }), h('span', { class: 'board-count', text: String(cards.length) }),
          h('span', { class: 'board-space' }),
          h('button', { class: 'icon-btn small', type: 'button', title: T('Ajouter un ticket'), 'aria-label': T('Ajouter un ticket dans {col}', { col: col.name }), onclick: () => editCard(null, col.id) }, ico('plus', 'ic-s')),
          h('button', { class: 'icon-btn small', type: 'button', title: T('Colonne'), 'aria-label': T('Actions de la colonne {col}', { col: col.name }), onclick: (e) => colMenu(e.currentTarget, col) }, ico('dots-horizontal', 'ic-s'))),
        h('div', { class: 'board-col-body', 'data-drop': col.id }, ...cards.map((t) => cardEl(t, col)),
          cards.length ? '' : h('p', { class: 'board-empty', text: col.cards.length ? T('Rien avec ces filtres') : T('Aucun ticket') })));
    }), h('button', { class: 'board-col-add', type: 'button', 'data-board-add-col': '', onclick: addColumn }, ico('plus', 'ic-s'), T('Colonne')));
  }

  const find = (id) => { for (const c of board.columns) { const i = c.cards.findIndex((t) => t.id === id); if (i >= 0) return { col: c, i, card: c.cards[i] }; } return null; };
  function move(id, colId, position = null) {
    const f = find(id); const to = board.columns.find((c) => c.id === colId);
    if (!f || !to) return;
    f.col.cards.splice(f.i, 1);
    const at = position == null ? to.cards.length : Math.max(0, Math.min(position, to.cards.length));
    to.cards.splice(at, 0, f.card);
    save(); draw();
  }
  function cardMenu(at, t, col) {
    popover(at, [
      { label: T('Modifier'), icon: 'pen', run: () => editCard(t, col.id) },
      ...board.columns.filter((c) => c !== col).map((c) => ({ label: T('Déplacer vers {col}', { col: c.name }), icon: 'arrow-right', run: () => move(t.id, c.id) })),
      '-',
      { label: T('Supprimer'), icon: 'trash', danger: true, run: () => removeCard(t.id) },
    ], { label: t.title });
  }
  function removeCard(id) {
    const f = find(id); if (!f) return;
    f.col.cards.splice(f.i, 1); save(); draw();
    toast(T('Ticket supprimé'), { action: { label: T('Annuler'), run: () => { f.col.cards.splice(f.i, 0, f.card); save(); draw(); } } });
  }
  function colMenu(at, col) {
    const i = board.columns.indexOf(col);
    popover(at, [
      { label: T('Renommer'), icon: 'pen', run: async () => { const n = await promptBox(T('Nom de la colonne'), col.name); if (n?.trim()) { col.name = n.trim().slice(0, 60); save(); draw(); } } },
      { label: T('Vers la gauche'), icon: 'chevron-left', disabled: i === 0, run: () => { board.columns.splice(i, 1); board.columns.splice(i - 1, 0, col); save(); draw(); } },
      { label: T('Vers la droite'), icon: 'chevron-right', disabled: i === board.columns.length - 1, run: () => { board.columns.splice(i, 1); board.columns.splice(i + 1, 0, col); save(); draw(); } },
      '-',
      { label: T('Supprimer la colonne'), icon: 'trash', danger: true, disabled: col.cards.length > 0 || board.columns.length < 2, hint: col.cards.length ? T('vide-la d\'abord') : '', run: () => { board.columns.splice(i, 1); save(); draw(); } },
    ], { label: col.name });
  }
  async function addColumn() {
    if (board.columns.length >= 30) return toast(T('30 colonnes au plus'), { err: true });
    const n = await promptBox(T('Nom de la colonne'), '');
    if (!n?.trim()) return;
    board = normalizeBoard({ title: board.title, columns: [...board.columns, { name: n.trim() }] });
    save(); draw();
  }

  // ---------- fiche d'un ticket ----------
  function editCard(t, colId) {
    const isNew = !t;
    const data = t ? { ...t, people: t.people.join(', ') } : { title: '', priority: 'medium', area: '', project: '', people: '', notes: '', since: today() };
    const f = {
      title: h('input', { class: 'input', id: 'board-card-title', required: true, maxlength: 200, value: data.title }),
      col: h('select', { class: 'input', id: 'board-card-col' }, ...board.columns.map((c) => h('option', { value: c.id, selected: c.id === colId, text: c.name }))),
      prio: h('select', { class: 'input', id: 'board-card-prio' }, ...PRIORITIES.map((p) => h('option', { value: p, selected: p === data.priority, text: PRIO_LABEL[p] }))),
      area: h('input', { class: 'input', id: 'board-card-area', maxlength: 40, value: data.area, placeholder: T('ex. Design') }),
      project: h('input', { class: 'input', id: 'board-card-project', maxlength: 60, value: data.project }),
      people: h('input', { class: 'input', id: 'board-card-people', value: data.people, placeholder: T('Noms séparés par des virgules') }),
      since: h('input', { class: 'input', id: 'board-card-since', type: 'date', value: data.since }),
      notes: h('textarea', { class: 'input', id: 'board-card-notes', rows: 4, maxlength: 4000 }, data.notes),
    };
    const field = (label, el) => h('label', { class: 'field' }, h('span', { text: label }), el);
    const dlg = h('dialog', { class: 'modal board-modal', 'aria-label': isNew ? T('Nouveau ticket') : T('Modifier {id}', { id: t.id }) });
    const close = () => { dlg.close(); dlg.remove(); };
    const form = h('form', { method: 'dialog', class: 'board-form' },
      h('h2', { text: isNew ? T('Nouveau ticket') : `${t.id} · ${T('Modifier')}` }),
      field(T('Titre'), f.title),
      h('div', { class: 'board-form-row' }, field(T('Colonne'), f.col), field(T('Priorité'), f.prio)),
      h('div', { class: 'board-form-row' }, field(T('Domaine'), f.area), field(T('Projet'), f.project)),
      h('div', { class: 'board-form-row' }, field(T('Personnes'), f.people), field(T('Depuis'), f.since)),
      field(T('Notes'), f.notes),
      h('div', { class: 'modal-actions' },
        isNew ? '' : h('button', { class: 'btn ghost danger', type: 'button', 'data-board-delete': '', onclick: () => { close(); removeCard(t.id); } }, ico('trash', 'ic-s'), T('Supprimer')),
        h('span', { class: 'board-space' }),
        h('button', { class: 'btn ghost', type: 'button', onclick: close }, T('Annuler')),
        h('button', { class: 'btn primary', type: 'submit', 'data-board-save': '' }, isNew ? T('Ajouter') : T('Enregistrer'))));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const title = f.title.value.trim();
      if (!title) { f.title.focus(); return; }
      const card = {
        id: t?.id || `T-${++board.nextId}`, title, priority: f.prio.value, area: f.area.value.trim(), project: f.project.value.trim(),
        people: f.people.value.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 6), since: f.since.value || today(), notes: f.notes.value,
      };
      if (t) {
        const at = find(t.id);
        if (at) { at.col.cards[at.i] = card; if (at.col.id !== f.col.value) { save(); move(card.id, f.col.value); close(); return; } }
      } else board.columns.find((c) => c.id === f.col.value)?.cards.push(card);
      save(); draw(); close();
    });
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    dlg.append(form);
    document.body.append(dlg);
    dlg.showModal();
    if (!isMobile()) f.title.focus();
  }

  // ---------- glisser-déposer (souris, stylet et doigt) ----------
  function startDrag(e, el, t) {
    if (e.button !== 0 || e.target.closest('button')) return;
    const x0 = e.clientX; const y0 = e.clientY;
    let ghost = null; let mark = null; let target = null; let timer = 0;
    const touch = e.pointerType === 'touch';
    let ready = !touch; // au doigt : appui long pour ne pas gêner le défilement
    if (touch) timer = setTimeout(() => { ready = true; el.classList.add('lift'); navigator.vibrate?.(10); }, 260);
    const begin = () => {
      const r = el.getBoundingClientRect();
      ghost = el.cloneNode(true);
      ghost.classList.add('board-ghost');
      Object.assign(ghost.style, { width: `${r.width}px`, left: `${r.left}px`, top: `${r.top}px` });
      ghost.dataset.dx = x0 - r.left; ghost.dataset.dy = y0 - r.top;
      document.body.append(ghost);
      el.classList.add('dragging');
      mark = h('div', { class: 'board-drop-mark' });
      el.setPointerCapture?.(e.pointerId);
    };
    const moveTo = (ev) => {
      if (!ghost) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
        if (!ready) { cleanup(); return; } // le doigt fait défiler la page
        begin();
      }
      ev.preventDefault();
      ghost.style.left = `${ev.clientX - ghost.dataset.dx}px`;
      ghost.style.top = `${ev.clientY - ghost.dataset.dy}px`;
      const under = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.board-col');
      const body = under?.querySelector('.board-col-body');
      if (!body) { mark.remove(); target = null; return; }
      const others = [...body.querySelectorAll('.board-card:not(.dragging)')];
      const after = others.find((c) => { const r = c.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; });
      body.insertBefore(mark, after || null);
      // position dans la colonne complète (les filtres peuvent cacher des tickets)
      const colId = under.dataset.col;
      const col = board.columns.find((c) => c.id === colId);
      const pos = after ? col.cards.findIndex((c) => c.id === after.dataset.card) : col.cards.length;
      target = { colId, pos };
    };
    const end = () => {
      if (ghost) {
        el.dataset.dragged = '1'; setTimeout(() => delete el.dataset.dragged, 50);
        if (target) {
          const f = find(t.id);
          // en restant dans la même colonne, l'index bouge une fois le ticket retiré
          const pos = f && f.col.id === target.colId && f.i < target.pos ? target.pos - 1 : target.pos;
          if (view.sort !== 'manual' && f?.col.id === target.colId) toast(T('Passe en « Ordre manuel » pour ranger les tickets'));
          move(t.id, target.colId, pos);
        }
      }
      cleanup();
    };
    const cleanup = () => {
      clearTimeout(timer);
      ghost?.remove(); mark?.remove();
      el.classList.remove('dragging', 'lift');
      removeEventListener('pointermove', moveTo); removeEventListener('pointerup', end); removeEventListener('pointercancel', cleanup);
    };
    addEventListener('pointermove', moveTo, { passive: false });
    addEventListener('pointerup', end);
    addEventListener('pointercancel', cleanup);
  }

  draw();
  return {
    get content() { return toText(board); },
    setContent(text) { parse(text); draw(); },
    focus() { colsEl.querySelector('.board-card')?.focus({ preventScroll: true }); },
    destroy() { document.querySelector('.board-ghost')?.remove(); document.querySelector('.board-modal')?.remove(); },
  };
}

export function newBoardText(title) {
  return toText(normalizeBoard({
    title,
    columns: [{ name: T('Backlog') }, { name: T('À faire') }, { name: T('En cours') }, { name: T('À vérifier') }, { name: T('Fait') }],
  }));
}
