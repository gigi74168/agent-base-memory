// Tableau de projet (kanban) : un fichier .board.json dans la base.
// { title, columns: [{ id, name, cards: [{ id, title, priority, area, project, people, since, notes }] }] }
// Les agents (outils MCP, chat IA) et l'appli écrivent le même format ; normalize() le remet d'aplomb.
import { badRequest } from './errors.js';

export const PRIORITIES = ['low', 'medium', 'high', 'urgent'];
export const DEFAULT_COLUMNS = [
  ['backlog', 'Backlog'], ['todo', 'À faire'], ['doing', 'En cours'], ['review', 'À vérifier'], ['done', 'Fait'],
];
export const MAX_CARDS = 2000;
export const MAX_COLUMNS = 30;
const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const slug = (s) => str(s, 60).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'col';
const today = () => new Date().toISOString().slice(0, 10);

export function priorityOf(v) {
  const p = String(v || '').toLowerCase().trim();
  const map = { basse: 'low', faible: 'low', moyenne: 'medium', normale: 'medium', normal: 'medium', haute: 'high', elevee: 'high', élevée: 'high', urgente: 'urgent', critique: 'urgent', critical: 'urgent' };
  const x = map[p] || p;
  return PRIORITIES.includes(x) ? x : 'medium';
}

export function emptyBoard(title = 'Tableau de projet') {
  return { title: str(title, 120) || 'Tableau de projet', columns: DEFAULT_COLUMNS.map(([id, name]) => ({ id, name, cards: [] })) };
}

// Prend un objet venu d'une IA ou d'un fichier, renvoie un tableau propre (ids uniques, champs connus).
export function normalizeBoard(input) {
  const src = input && typeof input === 'object' ? input : {};
  const cols = Array.isArray(src.columns) && src.columns.length ? src.columns : emptyBoard().columns;
  const seenCol = new Set();
  const seenCard = new Set();
  let next = 1;
  for (const c of cols) for (const k of (Array.isArray(c?.cards) ? c.cards : [])) {
    const m = /(\d+)$/.exec(String(k?.id || ''));
    if (m) next = Math.max(next, Number(m[1]) + 1);
  }
  let count = 0;
  const columns = cols.slice(0, MAX_COLUMNS).map((c, i) => {
    const name = str(c?.name ?? c?.title, 60) || `Colonne ${i + 1}`;
    let id = slug(c?.id || name);
    while (seenCol.has(id)) id = `${id}-${i}`;
    seenCol.add(id);
    const cards = (Array.isArray(c?.cards) ? c.cards : []).filter((k) => k && (typeof k === 'object' || typeof k === 'string')).map((k) => {
      if (typeof k === 'string') k = { title: k };
      let cid = str(String(k.id ?? ''), 20);
      if (!cid || seenCard.has(cid)) cid = `T-${next++}`;
      seenCard.add(cid);
      const people = (Array.isArray(k.people) ? k.people : typeof k.people === 'string' ? k.people.split(',') : [])
        .map((p) => str(String(p), 40)).filter(Boolean).slice(0, 8);
      return {
        id: cid,
        title: str(k.title ?? k.name, 200) || 'Sans titre',
        priority: priorityOf(k.priority),
        area: str(k.area ?? k.tag, 40),
        project: str(k.project, 60),
        people,
        since: /^\d{4}-\d{2}-\d{2}/.test(String(k.since || '')) ? String(k.since).slice(0, 10) : today(),
        notes: str(k.notes ?? k.description, 4000),
      };
    }).filter(() => ++count <= MAX_CARDS);
    return { id, name, cards };
  });
  return { title: str(src.title, 120) || 'Tableau de projet', columns };
}

export function parseBoard(text) {
  let data;
  try { data = JSON.parse(String(text || '').replace(/^\uFEFF/, '')); } catch {
    throw badRequest('Tableau de projet invalide : le fichier .board.json doit être du JSON.', 'bad_board');
  }
  if (!data || typeof data !== 'object' || !Array.isArray(data.columns)) throw badRequest('Tableau de projet invalide : il faut une liste « columns ».', 'bad_board');
  return data;
}

// v0.20 : une écriture qui dépasse les limites est refusée (avant, le surplus disparaissait sans prévenir).
export function assertBoardSize(data) {
  const cols = Array.isArray(data?.columns) ? data.columns : [];
  if (cols.length > MAX_COLUMNS) throw badRequest(`Trop de colonnes : ${cols.length} (${MAX_COLUMNS} au plus).`, 'board_too_big');
  const n = cols.reduce((a, c) => a + (Array.isArray(c?.cards) ? c.cards.length : 0), 0);
  if (n > MAX_CARDS) throw badRequest(`Trop de tickets : ${n} (${MAX_CARDS} au plus).`, 'board_too_big');
}

export const boardText = (b) => `${JSON.stringify(normalizeBoard(b), null, 2)}\n`;

// Trouve une colonne par id ou par nom (sans accents ni majuscules).
export function findColumn(board, want) {
  const w = slug(want);
  return board.columns.find((c) => c.id === want || c.id === w || slug(c.name) === w) || null;
}

export function addCard(board, { column, ...card }) {
  const b = normalizeBoard(board);
  const col = column ? findColumn(b, column) : b.columns[0];
  if (!col) throw badRequest(`Colonne introuvable : ${column}. Colonnes : ${b.columns.map((c) => c.name).join(', ')}`, 'column_not_found');
  col.cards.push({ ...card, id: undefined });
  const out = normalizeBoard(b);
  const added = findColumn(out, col.id).cards.at(-1);
  return { board: out, card: added };
}

export function moveCard(board, { card, column, position }) {
  const b = normalizeBoard(board);
  const to = findColumn(b, column);
  if (!to) throw badRequest(`Colonne introuvable : ${column}. Colonnes : ${b.columns.map((c) => c.name).join(', ')}`, 'column_not_found');
  let found = null;
  for (const c of b.columns) {
    const i = c.cards.findIndex((k) => k.id === card || k.title.toLowerCase() === String(card).toLowerCase());
    if (i !== -1) { [found] = c.cards.splice(i, 1); break; }
  }
  if (!found) throw badRequest(`Ticket introuvable : ${card}`, 'card_not_found');
  const at = Number.isInteger(position) ? Math.max(0, Math.min(position, to.cards.length)) : to.cards.length;
  to.cards.splice(at, 0, found);
  return { board: b, card: found, column: to.name };
}

const findCard = (b, card) => {
  for (const c of b.columns) {
    const i = c.cards.findIndex((k) => k.id === card || k.title.toLowerCase() === String(card).toLowerCase());
    if (i !== -1) return { col: c, i };
  }
  throw badRequest(`Ticket introuvable : ${card}`, 'card_not_found');
};

// v0.20 : modifie les champs donnés d'un ticket (les autres ne bougent pas).
export function updateCard(board, { card, ...fields }) {
  const b = normalizeBoard(board);
  const { col, i } = findCard(b, card);
  const keep = col.cards[i];
  const patch = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  col.cards[i] = { ...keep, ...patch, id: keep.id };
  const out = normalizeBoard(b);
  return { board: out, card: findColumn(out, col.id).cards.find((k) => k.id === keep.id) };
}

export function deleteCard(board, { card }) {
  const b = normalizeBoard(board);
  const { col, i } = findCard(b, card);
  const [gone] = col.cards.splice(i, 1);
  return { board: b, card: gone, column: col.name };
}
