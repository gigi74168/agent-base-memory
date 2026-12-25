// Tableur (.csv / .tsv) : grille, formules, sélection, copier-coller, annuler, tri, somme automatique.
import { T, LANG } from '../i18n.js';
import { h, isMobile, toast } from '../ui.js';
import { Sheet, parseCSV, toCSV, colName, cellName, shiftFormula, formatNumber, FUNCTION_NAMES, literal } from '../sheet-engine.js';
import { tool, sep, popover } from './common.js';

const MAX_ROWS = 3000;

// grille en lecture seule (aperçu d'un .xlsx)
export function readOnlyGrid(rows) {
  const sheet = new Sheet(rows);
  const width = Math.max(1, sheet.width), height = Math.min(sheet.height, MAX_ROWS);
  const head = h('tr', {}, h('th', { class: 'corner' }), Array.from({ length: width }, (_, c) => h('th', { class: 'col-h', text: colName(c) })));
  const body = Array.from({ length: height }, (_, r) => h('tr', {}, h('th', { class: 'row-h', text: r + 1 }),
    Array.from({ length: width }, (_, c) => { const d = sheet.display(r, c); return h('td', { class: `${d.num ? 'num' : ''}${d.err ? ' err' : ''}`, text: d.text }); })));
  return h('div', { class: 'grid-scroll' }, h('table', { class: 'grid' }, h('thead', {}, head), h('tbody', {}, body)));
}

export function sheetEditor(mount, { path, content, onChange }) {
  let parsed = parseCSV(content || '', null, path);
  const delimiter = parsed.delimiter;
  const bom = parsed.bom;
  const sheet = new Sheet(parsed.rows, { decimalComma: delimiter === ';' });
  let sel = { r: 0, c: 0 }, anchor = { r: 0, c: 0 }, editing = null;
  const undo = [], redo = [];
  const widths = [];

  const nameBox = h('div', { class: 'name-box', 'aria-live': 'polite' });
  const fx = h('input', { class: 'fx-input', 'aria-label': T('Contenu de la cellule (formule)'), autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'done' });
  const status = h('div', { class: 'sheet-status' });
  const table = h('table', { class: 'grid editable', role: 'grid', 'aria-label': T('Tableur') });
  const scroll = h('div', { class: 'grid-scroll', tabindex: '0' }, table);
  const cellInput = h('input', { class: 'cell-input hidden', 'aria-label': T('Modifier la cellule'), autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'done' });
  // cadre de sélection qui glisse d'une cellule à l'autre
  const selBox = h('div', { class: 'sel-box', 'aria-hidden': 'true' });
  scroll.append(cellInput, selBox);
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'aucune';
  let flash = null; // cellules à faire « clignoter » au prochain rendu : { cells: [[r,c]], rows: [r], cols: [c] }

  const dims = () => ({ rows: Math.min(MAX_ROWS, Math.max(sheet.height + 20, isMobile() ? 30 : 50)), cols: Math.max(sheet.width + 4, isMobile() ? 6 : 12) });
  const rangeBox = () => ({ r1: Math.min(sel.r, anchor.r), r2: Math.max(sel.r, anchor.r), c1: Math.min(sel.c, anchor.c), c2: Math.max(sel.c, anchor.c) });
  const snapshot = () => { undo.push(JSON.stringify(sheet.rows)); if (undo.length > 100) undo.shift(); redo.length = 0; };
  const commitChange = (fx = null) => { flash = fx; sheet.invalidate(); render(); onChange(toCSV(sheet.rows, delimiter, { bom })); };
  const setCell = (r, c, v) => sheet.setRaw(r, c, v);

  function render() {
    const { rows, cols } = dims();
    const head = h('tr', {}, h('th', { class: 'corner', title: T('Tout sélectionner'), onclick: () => { anchor = { r: 0, c: 0 }; sel = { r: rows - 1, c: cols - 1 }; paintSel(); } }),
      Array.from({ length: cols }, (_, c) => {
        const th = h('th', { class: 'col-h', 'data-c': c, style: widths[c] ? { width: `${widths[c]}px`, minWidth: `${widths[c]}px` } : null }, colName(c));
        const grip = h('span', { class: 'col-grip', title: T('Largeur de la colonne') });
        grip.addEventListener('pointerdown', (e) => startResize(e, c, th));
        th.append(grip);
        th.addEventListener('click', (e) => { if (e.target === grip) return; anchor = { r: 0, c }; sel = { r: rows - 1, c }; paintSel(); });
        return th;
      }));
    const body = Array.from({ length: rows }, (_, r) => h('tr', {}, h('th', { class: 'row-h', 'data-r': r, onclick: () => { anchor = { r, c: 0 }; sel = { r, c: cols - 1 }; paintSel(); } }, r + 1),
      Array.from({ length: cols }, (_, c) => {
        const d = sheet.display(r, c);
        const raw = sheet.raw(r, c);
        return h('td', { 'data-r': r, 'data-c': c, class: `${d.num ? 'num' : ''}${d.err ? ' err' : ''}${typeof raw === 'string' && raw.startsWith('=') ? ' formula' : ''}`, text: d.text, title: d.err ? errorHelp(d.text) : null });
      })));
    table.replaceChildren(h('thead', {}, head), h('tbody', {}, body));
    if (sheet.height > MAX_ROWS) table.append(h('caption', { text: T('Seules les {n} premières lignes sont affichées ({total} au total). Le fichier reste complet.', { n: MAX_ROWS, total: sheet.height }) }));
    paintSel({ instant: true });
    if (flash) { playFlash(flash); flash = null; }
  }
  // petites animations après un changement : cellule modifiée, ligne ou colonne ajoutée
  function playFlash({ cells = [], rows = [], cols = [] }) {
    if (calm()) return;
    for (const [r, c] of cells) { const el = cellEl(r, c); if (el) { el.classList.remove('just-set'); void el.offsetWidth; el.classList.add('just-set'); } }
    for (const r of rows) table.querySelectorAll(`[data-r="${r}"]`).forEach((el) => el.classList.add('born-row'));
    for (const c of cols) table.querySelectorAll(`[data-c="${c}"]`).forEach((el) => el.classList.add('born-col'));
    setTimeout(() => table.querySelectorAll('.just-set, .born-row, .born-col').forEach((el) => el.classList.remove('just-set', 'born-row', 'born-col')), 700);
  }
  const cellEl = (r, c) => table.querySelector(`td[data-r="${r}"][data-c="${c}"]`);

  function placeSelBox(instant) {
    const { r1, r2, c1, c2 } = rangeBox();
    const a = cellEl(r1, c1), b = cellEl(r2, c2) || a;
    if (!a) { selBox.hidden = true; return; }
    selBox.hidden = false;
    const t = table.getBoundingClientRect(), ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
    const x = ra.left - t.left, y = ra.top - t.top, w = rb.right - ra.left, hgt = rb.bottom - ra.top;
    selBox.classList.toggle('multi', a !== b);
    if (instant || calm()) selBox.classList.add('no-anim');
    Object.assign(selBox.style, { transform: `translate(${x - 1}px, ${y - 1}px)`, width: `${w + 1}px`, height: `${hgt + 1}px` });
    if (instant || calm()) { void selBox.offsetWidth; selBox.classList.remove('no-anim'); }
  }

  function paintSel({ instant = false } = {}) {
    table.querySelectorAll('.sel, .cur, .in-range, .hl').forEach((el) => el.classList.remove('sel', 'cur', 'in-range', 'hl'));
    const { r1, r2, c1, c2 } = rangeBox();
    const multi = r1 !== r2 || c1 !== c2;
    if (multi) for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) cellEl(r, c)?.classList.add('in-range');
    // la cellule de départ d'une plage garde son petit cadre (comme dans un tableur classique)
    if (multi) cellEl(anchor.r, anchor.c)?.classList.add('cur');
    for (let c = c1; c <= c2; c++) table.querySelector(`th[data-c="${c}"]`)?.classList.add('hl');
    for (let r = r1; r <= r2; r++) table.querySelector(`th[data-r="${r}"]`)?.classList.add('hl');
    const el = cellEl(sel.r, sel.c);
    el?.classList.add('sel');
    placeSelBox(instant);
    nameBox.textContent = multi ? `${cellName(r1, c1)}:${cellName(r2, c2)}` : cellName(sel.r, sel.c);
    if (document.activeElement !== fx) fx.value = sheet.raw(sel.r, sel.c);
    updateStatus();
  }
  function updateStatus() {
    const { r1, r2, c1, c2 } = rangeBox();
    const nums = [];
    let filled = 0;
    for (let r = r1; r <= Math.min(r2, sheet.height - 1); r++) for (let c = c1; c <= c2; c++) {
      const v = sheet.value(r, c);
      if (v != null && v !== '') filled++;
      if (typeof v === 'number') nums.push(v);
    }
    const parts = [];
    if (nums.length) {
      const sum = nums.reduce((a, b) => a + b, 0);
      parts.push(`Somme : ${formatNumber(sum)}`, `Moyenne : ${formatNumber(sum / nums.length)}`);
    }
    if (filled > 1) parts.push(`Nombre : ${filled}`);
    status.replaceChildren(h('span', { text: parts.join('   ·   ') || (delimiter === ';' ? T('CSV séparé par des points-virgules') : delimiter === '\t' ? T('Fichier TSV (tabulations)') : T('CSV séparé par des virgules')) }));
  }
  function scrollIntoView(r, c) {
    const el = cellEl(r, c); if (!el) return;
    const sr = scroll.getBoundingClientRect(), er = el.getBoundingClientRect();
    const headH = table.tHead.offsetHeight, rowW = table.querySelector('.row-h')?.offsetWidth || 44;
    if (er.top < sr.top + headH) scroll.scrollTop -= sr.top + headH - er.top;
    else if (er.bottom > sr.bottom) scroll.scrollTop += er.bottom - sr.bottom + 2;
    if (er.left < sr.left + rowW) scroll.scrollLeft -= sr.left + rowW - er.left;
    else if (er.right > sr.right) scroll.scrollLeft += er.right - sr.right + 2;
  }
  function move(dr, dc, extend = false) {
    const { rows, cols } = dims();
    sel = { r: Math.max(0, Math.min(rows - 1, sel.r + dr)), c: Math.max(0, Math.min(cols - 1, sel.c + dc)) };
    if (!extend) anchor = { ...sel };
    paintSel(); scrollIntoView(sel.r, sel.c);
  }

  // ---------- saisie ----------
  function startEdit(initial = null) {
    const el = cellEl(sel.r, sel.c); if (!el) return;
    editing = { r: sel.r, c: sel.c };
    cellInput.value = initial ?? sheet.raw(sel.r, sel.c);
    const er = el.getBoundingClientRect(), sr = scroll.getBoundingClientRect();
    Object.assign(cellInput.style, { left: `${er.left - sr.left + scroll.scrollLeft}px`, top: `${er.top - sr.top + scroll.scrollTop}px`, width: `${Math.max(er.width, 140)}px`, height: `${er.height}px` });
    cellInput.classList.remove('hidden');
    cellInput.focus({ preventScroll: true });
    const n = cellInput.value.length; cellInput.setSelectionRange(n, n);
  }
  function commitEdit(value, { dr = 0, dc = 0 } = {}) {
    if (!editing) return;
    const { r, c } = editing;
    editing = null;
    cellInput.classList.add('hidden');
    if (value !== sheet.raw(r, c)) { snapshot(); setCell(r, c, normalizeInput(value)); commitChange({ cells: [[r, c]] }); }
    sel = { r, c }; anchor = { ...sel };
    move(dr, dc);
    scroll.focus({ preventScroll: true });
  }
  function cancelEdit() { editing = null; cellInput.classList.add('hidden'); paintSel(); scroll.focus({ preventScroll: true }); }
  const normalizeInput = (v) => (typeof v === 'string' && /^=/.test(v) ? v.replace(/^=\s*/, '=').replace(/^=([a-zà-ÿ_.]+)\(/i, (m, n) => `=${n.toUpperCase()}(`) : v);

  cellInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commitEdit(cellInput.value, { dr: e.shiftKey ? -1 : 1 }); }
    else if (e.key === 'Tab') { e.preventDefault(); commitEdit(cellInput.value, { dc: e.shiftKey ? -1 : 1 }); }
    else if (e.key === 'Escape') { e.preventDefault(); cancelEdit(); }
    e.stopPropagation();
  });
  cellInput.addEventListener('input', () => { fx.value = cellInput.value; suggestFunctions(cellInput); });
  cellInput.addEventListener('blur', () => { setTimeout(() => { if (editing && document.activeElement !== cellInput && !document.querySelector('.pop')) commitEdit(cellInput.value); }, 120); });

  fx.addEventListener('focus', () => { editing = null; cellInput.classList.add('hidden'); });
  fx.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (fx.value !== sheet.raw(sel.r, sel.c)) { snapshot(); setCell(sel.r, sel.c, normalizeInput(fx.value)); commitChange({ cells: [[sel.r, sel.c]] }); }
      move(1, 0); scroll.focus({ preventScroll: true });
    } else if (e.key === 'Escape') { fx.value = sheet.raw(sel.r, sel.c); scroll.focus({ preventScroll: true }); }
    e.stopPropagation();
  });
  fx.addEventListener('input', () => suggestFunctions(fx));

  // aide à la saisie des fonctions : =SO… propose SOMME
  function suggestFunctions(input) {
    const m = /=(?:.*[^A-Za-z.])?([A-Za-z.]{2,})$/.exec(input.value.slice(0, input.selectionStart));
    document.querySelector('.pop.fn-pop')?.remove();
    if (!m) return;
    const q = m[1].toUpperCase();
    const list = FUNCTION_NAMES.filter((n) => n.startsWith(q) && n !== q).slice(0, 6);
    if (!list.length) return;
    const pop = popover(input, list.map((n) => ({ label: n, run: () => {
      const pos = input.selectionStart;
      input.setRangeText(`${n}(`, pos - m[1].length, pos, 'end');
      input.focus(); input.dispatchEvent(new Event('input'));
    } })));
    pop.classList.add('fn-pop');
    input.focus();
  }

  // ---------- souris / doigt ----------
  let dragging = false;
  table.addEventListener('pointerdown', (e) => {
    const td = e.target.closest('td'); if (!td) return;
    if (editing) commitEdit(cellInput.value);
    const r = Number(td.dataset.r), c = Number(td.dataset.c);
    const again = r === sel.r && c === sel.c && anchor.r === r && anchor.c === c;
    sel = { r, c };
    if (!e.shiftKey) anchor = { r, c };
    paintSel();
    if (e.pointerType === 'mouse') { dragging = true; scroll.focus({ preventScroll: true }); }
    else if (again) startEdit();
    else scroll.focus({ preventScroll: true });
  });
  table.addEventListener('pointerover', (e) => {
    if (!dragging) return;
    const td = e.target.closest('td'); if (!td) return;
    sel = { r: Number(td.dataset.r), c: Number(td.dataset.c) }; paintSel();
  });
  document.addEventListener('pointerup', () => { dragging = false; });
  table.addEventListener('dblclick', (e) => { if (e.target.closest('td')) startEdit(); });

  function startResize(e, c, th) {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX, w0 = th.offsetWidth;
    const onMove = (ev) => { const w = Math.max(48, w0 + ev.clientX - x0); widths[c] = w; th.style.width = th.style.minWidth = `${w}px`; };
    const onUp = () => { removeEventListener('pointermove', onMove); removeEventListener('pointerup', onUp); };
    addEventListener('pointermove', onMove); addEventListener('pointerup', onUp);
  }

  // ---------- clavier ----------
  scroll.addEventListener('keydown', (e) => {
    if (editing) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key;
    if (k === 'ArrowDown') { e.preventDefault(); move(1, 0, e.shiftKey); }
    else if (k === 'ArrowUp') { e.preventDefault(); move(-1, 0, e.shiftKey); }
    else if (k === 'ArrowLeft') { e.preventDefault(); move(0, -1, e.shiftKey); }
    else if (k === 'ArrowRight') { e.preventDefault(); move(0, 1, e.shiftKey); }
    else if (k === 'Tab') { e.preventDefault(); move(0, e.shiftKey ? -1 : 1); }
    else if (k === 'Enter') { e.preventDefault(); if (e.shiftKey) move(-1, 0); else startEdit(); }
    else if (k === 'F2') { e.preventDefault(); startEdit(); }
    else if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); clearRange(); }
    else if (mod && k.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); }
    else if (mod && k.toLowerCase() === 'y') { e.preventDefault(); doRedo(); }
    else if (mod && k.toLowerCase() === 'd') { e.preventDefault(); fillDown(); }
    else if (mod && k.toLowerCase() === 'a') { e.preventDefault(); const { rows, cols } = dims(); anchor = { r: 0, c: 0 }; sel = { r: rows - 1, c: cols - 1 }; paintSel(); }
    else if (mod && k.toLowerCase() === 's') { e.preventDefault(); }
    else if (!mod && !e.altKey && k.length === 1) { e.preventDefault(); startEdit(k); }
  });

  function clearRange() {
    const { r1, r2, c1, c2 } = rangeBox();
    snapshot();
    const cells = [];
    for (let r = r1; r <= Math.min(r2, sheet.height - 1); r++) for (let c = c1; c <= c2; c++) if (sheet.raw(r, c) !== '') { setCell(r, c, ''); if (cells.length < 400) cells.push([r, c]); }
    commitChange({ cells });
  }
  function rangeTSV() {
    const { r1, r2, c1, c2 } = rangeBox();
    const out = [];
    for (let r = r1; r <= Math.min(r2, Math.max(r1, sheet.height - 1)); r++) {
      const line = [];
      for (let c = c1; c <= Math.min(c2, Math.max(c1, sheet.width - 1)); c++) line.push(sheet.raw(r, c));
      out.push(line);
    }
    return { text: toCSV(out, '\t').replace(/\n$/, ''), r1, c1 };
  }
  let clip = null;
  scroll.addEventListener('copy', (e) => { if (editing) return; const t = rangeTSV(); clip = t; e.clipboardData.setData('text/plain', t.text); e.preventDefault(); toast(T('Copié'), { ms: 1000 }); });
  scroll.addEventListener('cut', (e) => { if (editing) return; const t = rangeTSV(); clip = t; e.clipboardData.setData('text/plain', t.text); e.preventDefault(); clearRange(); });
  scroll.addEventListener('paste', (e) => {
    if (editing) return;
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;
    const { rows } = parseCSV(text, text.includes('\t') ? '\t' : ';');
    const fromUs = clip && clip.text === text.replace(/\r/g, '').replace(/\n$/, '');
    snapshot();
    rows.forEach((line, i) => line.forEach((v, j) => {
      const val = fromUs ? shiftFormula(v, sel.r - clip.r1, sel.c - clip.c1) : v;
      setCell(sel.r + i, sel.c + j, val);
    }));
    const cells = [];
    rows.forEach((line, i) => line.forEach((_, j) => { if (cells.length < 400) cells.push([sel.r + i, sel.c + j]); }));
    anchor = { ...sel }; sel = { r: sel.r + rows.length - 1, c: sel.c + Math.max(0, ...rows.map((l) => l.length)) - 1 };
    commitChange({ cells });
  });

  // ---------- actions ----------
  function doUndo() { if (!undo.length) return; redo.push(JSON.stringify(sheet.rows)); sheet.rows = JSON.parse(undo.pop()); commitChange(); }
  function doRedo() { if (!redo.length) return; undo.push(JSON.stringify(sheet.rows)); sheet.rows = JSON.parse(redo.pop()); commitChange(); }
  function fillDown() {
    const { r1, r2, c1, c2 } = rangeBox();
    if (r1 === r2) return;
    snapshot();
    const cells = [];
    for (let c = c1; c <= c2; c++) { const src = sheet.raw(r1, c); for (let r = r1 + 1; r <= r2; r++) { setCell(r, c, shiftFormula(src, r - r1, 0)); if (cells.length < 400) cells.push([r, c]); } }
    commitChange({ cells });
  }
  function insertRow(after = true) {
    snapshot();
    const at = after ? rangeBox().r2 + 1 : rangeBox().r1;
    while (sheet.rows.length < at) sheet.rows.push([]);
    sheet.rows.splice(at, 0, []);
    sheet.rows = sheet.rows.map((row) => row.map((v) => adjustRefs(v, 'row', at, 1)));
    sel = { r: at, c: sel.c }; anchor = { ...sel };
    commitChange({ rows: [at] });
  }
  function insertCol(after = true) {
    snapshot();
    const at = after ? rangeBox().c2 + 1 : rangeBox().c1;
    sheet.rows = sheet.rows.map((row) => { const r = [...row]; if (r.length > at) r.splice(at, 0, ''); return r.map((v) => adjustRefs(v, 'col', at, 1)); });
    sel = { r: sel.r, c: at }; anchor = { ...sel };
    commitChange({ cols: [at] });
  }
  // les cellules s'effacent d'abord, puis la grille se referme
  function leave(selector, cls, then) {
    const els = calm() ? [] : [...table.querySelectorAll(selector)];
    if (!els.length) { then(); return; }
    els.forEach((el) => el.classList.add(cls));
    selBox.hidden = true;
    setTimeout(then, 200);
  }
  function deleteRows() {
    const { r1, r2 } = rangeBox();
    const sels = []; for (let r = r1; r <= Math.min(r2, r1 + 200); r++) sels.push(`[data-r="${r}"]`);
    leave(sels.join(','), 'dying-row', () => deleteRowsNow(r1, r2));
  }
  function deleteRowsNow(r1, r2) {
    snapshot();
    sheet.rows.splice(r1, r2 - r1 + 1);
    sheet.rows = sheet.rows.map((row) => row.map((v) => adjustRefs(v, 'row', r1, -(r2 - r1 + 1))));
    sel = { r: r1, c: sel.c }; anchor = { ...sel };
    commitChange();
  }
  function deleteCols() {
    const { c1, c2 } = rangeBox();
    const sels = []; for (let c = c1; c <= Math.min(c2, c1 + 50); c++) sels.push(`[data-c="${c}"]`);
    leave(sels.join(','), 'dying-col', () => deleteColsNow(c1, c2));
  }
  function deleteColsNow(c1, c2) {
    snapshot();
    sheet.rows = sheet.rows.map((row) => { const r = [...row]; r.splice(c1, c2 - c1 + 1); return r.map((v) => adjustRefs(v, 'col', c1, -(c2 - c1 + 1))); });
    sel = { r: sel.r, c: c1 }; anchor = { ...sel };
    commitChange();
  }
  function autoSum() {
    const { c1, r1 } = rangeBox();
    let top = r1 - 1;
    while (top >= 0 && typeof sheet.value(top, c1) === 'number') top--;
    if (top === r1 - 1) { toast(T('Place-toi sous une colonne de nombres.')); return; }
    snapshot();
    setCell(r1, c1, `=SOMME(${cellName(top + 1, c1)}:${cellName(r1 - 1, c1)})`);
    commitChange({ cells: [[r1, c1]] });
  }
  function sortBy(desc = false) {
    const c = sel.c;
    // la 1re ligne est un titre si elle ne contient que du texte
    const header = sheet.height > 1 && sheet.rows[0].some((v) => v !== '') && sheet.rows[0].every((v) => v === '' || typeof literal(v) === 'string') ? 1 : 0;
    const hasFormula = sheet.rows.some((row) => row.some((v) => typeof v === 'string' && v.startsWith('=')));
    if (hasFormula) { toast(T('Le tri déplacerait des formules : trie une copie sans formules.'), { err: true }); return; }
    snapshot();
    const head = sheet.rows.slice(0, header);
    const rest = sheet.rows.slice(header).map((row, i) => ({ row, from: i + header })).filter(({ row }) => row.some((v) => v !== ''));
    const key = ({ row }) => literal(row[c] ?? '');
    rest.sort((a, b) => {
      const x = key(a), y = key(b);
      if (x == null) return 1; if (y == null) return -1;
      const res = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), LANG, { numeric: true, sensitivity: 'base' });
      return desc ? -res : res;
    });
    sheet.rows = [...head, ...rest.map((x) => x.row)];
    // où était chaque ligne avant le tri, pour la faire glisser à sa nouvelle place
    const before = rest.map((x, i) => ({ from: x.from, to: i + header })).filter((m) => m.from !== m.to && m.to < 400);
    const rowH = cellEl(header, c)?.getBoundingClientRect().height || 30;
    commitChange();
    // trajet limité à quelques lignes (sinon des trous et des cellules décalées de leur numéro de ligne)
    // et fondu : chaque ligne glisse un peu vers sa place en apparaissant
    if (!calm()) for (const { from, to } of before) {
      const dy = Math.sign(from - to) * Math.min(Math.abs(from - to), 1) * rowH * 0.45;
      table.querySelectorAll(`td[data-r="${to}"]`).forEach((td) => td.animate(
        [{ transform: `translateY(${dy}px)`, opacity: 0.15, background: 'color-mix(in srgb, var(--accent) 10%, var(--bg))' }, { transform: 'none', opacity: 1 }],
        { duration: 380, delay: Math.min(to - header, 20) * 12, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' }));
    }
    toast(header ? T('Trié (la 1re ligne reste en titre)') : T('Trié'));
  }

  const more = tool('i:dots-horizontal', T('Plus d\'actions'), (e) => popover(e.currentTarget, [
    { label: T('Insérer une ligne au-dessus'), icon: 'plus', run: () => insertRow(false) },
    { label: T('Insérer une colonne à gauche'), icon: 'plus', run: () => insertCol(false) },
    { label: T('Recopier vers le bas'), hint: 'Ctrl+D', icon: 'arrow-left', run: fillDown },
    '-',
    { label: T('Supprimer la ligne'), icon: 'trash', run: deleteRows },
    { label: T('Supprimer la colonne'), icon: 'trash', run: deleteCols },
    '-',
    { label: T('Fonctions disponibles'), icon: 'info', run: () => toast(T('SOMME, MOYENNE, MIN, MAX, NB, NBVAL, SI, SIERREUR, ARRONDI, CONCAT, ET, OU… (noms anglais aussi)'), { ms: 6000 }) },
  ]));
  const toolbar = h('div', { class: 'toolbar sheet-toolbar', role: 'toolbar', 'aria-label': T('Tableur') },
    tool(h('span', { class: 'tb-txt', text: '↶' }), T('Annuler (Ctrl+Z)'), doUndo),
    tool(h('span', { class: 'tb-txt', text: '↷' }), T('Rétablir (Ctrl+Y)'), doRedo),
    sep(),
    tool(h('span', { class: 'tb-txt', text: '+ ligne' }), T('Insérer une ligne en dessous'), () => insertRow(true), { class: 'icon-btn tb wide' }),
    tool(h('span', { class: 'tb-txt', text: '+ colonne' }), T('Insérer une colonne à droite'), () => insertCol(true), { class: 'icon-btn tb wide' }),
    sep(),
    tool(h('span', { class: 'tb-txt', text: 'Σ' }), T('Somme automatique'), autoSum),
    tool(h('span', { class: 'tb-txt', text: 'A→Z' }), T('Trier la colonne (croissant)'), () => sortBy(false), { class: 'icon-btn tb wide' }),
    tool(h('span', { class: 'tb-txt', text: 'Z→A' }), T('Trier la colonne (décroissant)'), () => sortBy(true), { class: 'icon-btn tb wide' }),
    sep(), more);

  mount.replaceChildren(h('div', { class: 'sheet-editor' }, toolbar,
    h('div', { class: 'fx-bar' }, nameBox, h('span', { class: 'fx-label', text: 'fx' }), fx), scroll, status));
  render();
  if (!isMobile()) scroll.focus({ preventScroll: true });

  return {
    get content() { return toCSV(sheet.rows, delimiter, { bom }); },
    setContent(text) { parsed = parseCSV(text || '', delimiter); sheet.rows = parsed.rows; sheet.invalidate(); render(); },
    focus() { scroll.focus(); },
    destroy() { document.querySelector('.pop')?.remove(); },
  };
}

const ERROR_HELP = {
  '#DIV/0!': T('Division par zéro'), '#NOM?': T('Fonction inconnue'), '#REF!': T('Référence de cellule invalide'), '#VALEUR!': T('Texte là où un nombre est attendu'),
  '#CYCLE!': T('La formule dépend d\'elle-même'), '#ERREUR!': T('Formule mal écrite'), '#NOMBRE!': T('Résultat impossible'),
};
const errorHelp = (code) => ERROR_HELP[code] || T('Erreur');

// Décale les références quand on insère ou supprime des lignes/colonnes.
function adjustRefs(raw, kind, at, delta) {
  if (typeof raw !== 'string' || !raw.startsWith('=')) return raw;
  return raw.replace(/(^|[^A-Za-z0-9_."])(\$?)([A-Za-z]{1,3})(\$?)(\d{1,6})(?![A-Za-z0-9_(])/g, (m, pre, d1, col, d2, row) => {
    let c = col.toUpperCase().split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    let r = Number(row) - 1;
    if (kind === 'row' && r >= at) { r += delta; if (r < at && delta < 0) return `${pre}#REF!`; }
    if (kind === 'col' && c >= at) { c += delta; if (c < at && delta < 0) return `${pre}#REF!`; }
    return `${pre}${d1}${colName(c)}${d2}${r + 1}`;
  });
}
