// Éditeur de notes « visuel » : on écrit du Markdown, mais on voit les titres, le gras, les listes,
// les cases à cocher, les liens et les images comme dans la lecture. Les signes (#, **, [[ ]]…)
// réapparaissent seulement sur la ligne où se trouve le curseur. Le fichier reste du Markdown pur.
import { T } from '../i18n.js';
import { loadVendor } from './common.js';
import { parseTable, serializeTable, cellToMd, mdToCell } from './mdtable.js';

const IMG_EXT = /\.(png|jpe?g|gif|webp|avif|svg)$/i;
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');

export async function liveMarkdownEditor(mount, { content, path, resolve, notes = () => [], onChange, onImageFiles, onOpenLink, onSave, placeholder: ph }) {
  const V = await loadVendor();
  const { EditorView, EditorState, Decoration, WidgetType, ViewPlugin, syntaxTree, keymap, history, historyKeymap, defaultKeymap, markdown, markdownLanguage, markdownKeymap, autocompletion, completionKeymap, searchKeymap, highlightSelectionMatches, drawSelection, placeholder, StateField, StateEffect, ensureSyntaxTree } = V;

  class Bullet extends WidgetType {
    eq() { return true; }
    toDOM() { const s = document.createElement('span'); s.className = 'cm-lv-bullet'; s.textContent = '•'; return s; }
  }
  class Check extends WidgetType {
    constructor(on, pos) { super(); this.on = on; this.pos = pos; }
    eq(o) { return o.on === this.on && o.pos === this.pos; }
    toDOM(view) {
      const b = document.createElement('input');
      b.type = 'checkbox'; b.checked = this.on; b.className = 'cm-lv-check';
      b.setAttribute('aria-label', T('Case à cocher'));
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', (e) => {
        e.preventDefault();
        view.dispatch({ changes: { from: this.pos + 1, to: this.pos + 2, insert: this.on ? ' ' : 'x' } });
      });
      return b;
    }
    ignoreEvent() { return false; }
  }
  class Img extends WidgetType {
    constructor(src, alt) { super(); this.src = src; this.alt = alt; }
    eq(o) { return o.src === this.src; }
    toDOM() {
      const w = document.createElement('span'); w.className = 'cm-lv-img';
      const i = document.createElement('img'); i.src = this.src; i.alt = this.alt || ''; i.loading = 'lazy';
      w.append(i); return w;
    }
  }
  class Rule extends WidgetType {
    eq() { return true; }
    toDOM() { const s = document.createElement('span'); s.className = 'cm-lv-hr'; return s; }
  }

  const hide = Decoration.replace({});
  const mk = (cls) => Decoration.mark({ class: cls });
  const line = (cls) => Decoration.line({ class: cls });
  const imgSrc = (target) => {
    if (/^(https?:|data:)/i.test(target)) return /^https:|^data:image\//i.test(target) ? target : null;
    const p = resolve?.(decodeURI(target.replace(/^\.\//, '')), path) || resolve?.(target, path);
    return p ? `/files/${enc(p)}` : null;
  };

  // ---- Tableaux : modifiés comme dans un tableur, le fichier garde un tableau Markdown ----
  const rawTable = StateEffect.define(); // début du tableau à montrer en Markdown brut (ou null)
  let pendingFocus = null; // { from, r, c, caret } : cellule à reprendre après une réécriture
  const tableRanges = (state) => {
    const tree = ensureSyntaxTree?.(state, state.doc.length, 80) || syntaxTree(state);
    const out = [];
    tree.iterate({
      enter: (n) => {
        if (n.name !== 'Table') return n.name === 'Document' ? undefined : n.name !== 'FencedCode' && n.name !== 'CodeBlock' && n.name !== 'HTMLBlock' ? undefined : false;
        if (n.node.parent?.name === 'Document') out.push([state.doc.lineAt(n.from).from, state.doc.lineAt(n.to).to]);
        return false;
      },
    });
    return out;
  };
  const caretIn = (el) => (document.activeElement === el ? el.selectionStart : null);
  const placeCaret = (el, at) => {
    el.focus({ preventScroll: false });
    // 'all' : toute la cellule est sélectionnée, comme dans un tableur (on tape, ça remplace)
    if (at === 'all') { try { el.select(); } catch { /* rien */ } return; }
    const n = at == null ? el.value.length : Math.min(at, el.value.length);
    try { el.setSelectionRange(n, n); } catch { /* rien */ }
  };
  const grow = (el) => { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; };

  class TableWidget extends WidgetType {
    constructor(src) { super(); this.src = src; }
    eq(o) { return o.src === this.src; }
    ignoreEvent() { return true; }
    toDOM(view) {
      const model = parseTable(this.src) || { rows: [['']], aligns: ['none'] };
      const box = document.createElement('div');
      box.className = 'cm-lv-tablebox';
      const scroll = document.createElement('div'); scroll.className = 'cm-lv-tablescroll';
      const table = document.createElement('table'); table.className = 'cm-lv-tbl';
      let last = { r: 1 < model.rows.length ? 1 : 0, c: 0 };
      let timer = null;
      const cells = [];
      const colChars = model.rows[0].map((_, c) => Math.max(6, Math.min(40, Math.max(...model.rows.map((row) => Math.max(0, ...mdToCell(row[c]).split('\n').map((l) => [...l].length)))))));
      const colWords = model.rows[0].map((_, c) => Math.min(16, Math.max(4, ...model.rows.map((row) => Math.max(0, ...mdToCell(row[c]).split(/\s+/).map((w) => [...w].length))))));
      model.rows.forEach((row, r) => {
        const tr = document.createElement('tr');
        cells[r] = [];
        row.forEach((md, c) => {
          const td = document.createElement(r === 0 ? 'th' : 'td');
          const ed = document.createElement('textarea');
          ed.className = 'cm-lv-cell';
          ed.rows = 1;
          ed.cols = colChars[c];
          ed.style.minWidth = `calc(${colWords[c]}ch + 22px)`; // un mot ne se coupe pas en deux
          ed.spellcheck = true;
          ed.value = mdToCell(md);
          ed._md = md; ed._shown = ed.value;
          ed.dataset.r = r; ed.dataset.c = c;
          ed.setAttribute('aria-label', r === 0 ? T('En-tête, colonne {n}', { n: c + 1 }) : T('Ligne {r}, colonne {c}', { r, c: c + 1 }));
          if (model.aligns[c] !== 'none') ed.style.textAlign = model.aligns[c];
          td.append(ed); tr.append(td); cells[r][c] = ed;
        });
        table.append(tr);
      });
      // une cellule qu'on n'a pas touchée garde son Markdown exact (échappements compris)
      const read = () => ({ rows: cells.map((row) => row.map((ed) => (ed.value === ed._shown ? ed._md : cellToMd(ed.value)))), aligns: [...model.aligns] });
      const range = () => {
        let pos;
        try { pos = view.posAtDOM(box); } catch { return null; }
        return tableRanges(view.state).find(([a, b]) => pos >= a && pos <= b) || null;
      };
      const commit = (m, focus = null) => {
        clearTimeout(timer);
        const rg = range(); if (!rg) return;
        const text = serializeTable(m);
        if (text === view.state.doc.sliceString(rg[0], rg[1])) { if (focus) placeCaret(cells[focus.r]?.[focus.c] || cells[0][0], focus.caret); return; }
        pendingFocus = focus ? { from: rg[0], ...focus } : null;
        view.dispatch({ changes: { from: rg[0], to: rg[1], insert: text }, userEvent: 'input.table' });
      };
      const here = (ed) => ({ r: Number(ed.dataset.r), c: Number(ed.dataset.c), caret: caretIn(ed) });
      const move = (r, c, at = 'all') => { const ed = cells[r]?.[c]; if (ed) { placeCaret(ed, at); return true; } return false; };
      table.addEventListener('focusin', (e) => { const ed = e.target.closest('.cm-lv-cell'); if (ed) { last = here(ed); box.classList.add('on'); } });
      box.addEventListener('focusout', (e) => {
        if (box.contains(e.relatedTarget)) return;
        box.classList.remove('on');
        commit(read());
      });
      table.addEventListener('input', (e) => {
        const ed = e.target.closest('.cm-lv-cell'); if (!ed) return;
        grow(ed);
        clearTimeout(timer);
        timer = setTimeout(() => { if (document.activeElement === ed) commit(read(), here(ed)); }, 900);
      });
      table.addEventListener('keydown', (e) => {
        const ed = e.target.closest('.cm-lv-cell'); if (!ed) return;
        const { r, c } = here(ed);
        const cols = model.rows[0].length, rows = model.rows.length;
        if (e.key === 'Tab') {
          e.preventDefault();
          if (e.shiftKey) { if (!move(r, c - 1)) move(r - 1, cols - 1); return; }
          if (move(r, c + 1) || move(r + 1, 0)) return;
          const m = read(); m.rows.push(Array(cols).fill('')); commit(m, { r: rows, c: 0 });
          return;
        }
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          if (move(r + 1, c)) return;
          const m = read(); m.rows.push(Array(cols).fill('')); commit(m, { r: rows, c });
          return;
        }
        if (e.key === 'Escape') { e.preventDefault(); ed.blur(); view.focus(); }
        if (e.key === 'ArrowUp' && ed.selectionEnd === 0) { e.preventDefault(); move(r - 1, c, null); }
        if (e.key === 'ArrowDown' && ed.selectionStart === ed.value.length) { e.preventDefault(); move(r + 1, c, null); }
      });

      const bar = document.createElement('div');
      bar.className = 'cm-lv-tablebar';
      bar.setAttribute('role', 'toolbar');
      bar.setAttribute('aria-label', T('Tableau'));
      const btn = (label, title, fn) => {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = label; b.title = title; b.setAttribute('aria-label', title);
        b.addEventListener('mousedown', (e) => e.preventDefault());
        b.addEventListener('click', (e) => { e.preventDefault(); fn(); });
        bar.append(b); return b;
      };
      const ALIGNS = ['none', 'left', 'center', 'right'];
      btn(T('+ Ligne'), T('Ajouter une ligne dessous'), () => {
        const m = read(); const at = Math.max(1, last.r + 1);
        m.rows.splice(at, 0, Array(m.rows[0].length).fill('')); commit(m, { r: at, c: last.c });
      });
      btn(T('+ Colonne'), T('Ajouter une colonne à droite'), () => {
        const m = read(); const at = last.c + 1;
        m.rows.forEach((row, i) => row.splice(at, 0, i === 0 ? T('Colonne') : '')); m.aligns.splice(at, 0, 'none');
        commit(m, { r: last.r, c: at });
      });
      btn(T('− Ligne'), T('Supprimer la ligne'), () => {
        const m = read(); if (last.r === 0 || m.rows.length < 2) return;
        m.rows.splice(last.r, 1); commit(m, { r: Math.min(last.r, m.rows.length - 1), c: last.c });
      });
      btn(T('− Colonne'), T('Supprimer la colonne'), () => {
        const m = read(); if (m.rows[0].length < 2) return;
        m.rows.forEach((row) => row.splice(last.c, 1)); m.aligns.splice(last.c, 1);
        commit(m, { r: last.r, c: Math.min(last.c, m.rows[0].length - 1) });
      });
      btn('⇆', T('Aligner la colonne (gauche, centre, droite)'), () => {
        const m = read(); m.aligns[last.c] = ALIGNS[(ALIGNS.indexOf(m.aligns[last.c]) + 1) % ALIGNS.length];
        commit(m, { r: last.r, c: last.c });
      });
      const del = btn('🗑', T('Supprimer le tableau'), () => {
        const rg = range(); if (!rg) return;
        const doc = view.state.doc;
        // le tableau et la ligne vide qui le suit (pas de trou dans la note)
        let to = rg[1];
        if (to < doc.length && doc.sliceString(to, to + 1) === '\n') to++;
        if (to < doc.length && doc.lineAt(to).text.trim() === '' && doc.lineAt(to).to < doc.length) to = doc.lineAt(to).to + 1;
        view.dispatch({ changes: { from: rg[0], to, insert: '' }, selection: { anchor: rg[0] }, userEvent: 'delete.table' });
        view.focus();
      });
      del.classList.add('cm-lv-tabledel');
      del.dataset.tableDelete = '';
      btn('MD', T('Modifier le tableau en Markdown'), () => {
        const rg = range(); if (!rg) return;
        view.dispatch({ effects: rawTable.of(rg[0]), selection: { anchor: rg[0] } });
        view.focus();
      });
      scroll.append(table);
      box.append(bar, scroll);
      requestAnimationFrame(() => cells.flat().forEach(grow));

      if (pendingFocus) {
        const want = pendingFocus;
        requestAnimationFrame(() => {
          let pos; try { pos = view.posAtDOM(box); } catch { return; }
          if (pendingFocus !== want || pos !== want.from) return;
          pendingFocus = null;
          const ed = cells[want.r]?.[want.c] || cells[0][0];
          placeCaret(ed, want.caret);
        });
      }
      return box;
    }
  }

  const tables = StateField.define({
    create(state) { return { raw: null, decos: tableDecos(state, null) }; },
    update(v, tr) {
      let raw = v.raw == null ? null : tr.changes.mapPos(v.raw);
      for (const e of tr.effects) if (e.is(rawTable)) raw = e.value;
      if (raw != null) {
        const head = tr.state.selection.main.head;
        const rg = tableRanges(tr.state).find(([a]) => a === raw);
        if (!rg || head < rg[0] || head > rg[1]) raw = null;
      }
      if (!tr.docChanged && raw === v.raw && !tr.effects.length) return v;
      return { raw, decos: tableDecos(tr.state, raw) };
    },
    // v0.17.6 : un tableau compte comme un seul bloc : Retour arrière juste après (ou Suppr juste avant,
    // ou une sélection qui le touche) l'efface d'un coup, au lieu de grignoter ses | et - un par un.
    provide: (f) => [EditorView.decorations.from(f, (v) => v.decos), EditorView.atomicRanges.of((view) => view.state.field(f).decos)],
  });
  function tableDecos(state, raw) {
    const out = [];
    for (const [a, b] of tableRanges(state)) {
      if (a === raw) continue;
      out.push(Decoration.replace({ widget: new TableWidget(state.doc.sliceString(a, b)), block: true }).range(a, b));
    }
    return Decoration.set(out, true);
  }

  function build(view) {
    const { state } = view;
    const doc = state.doc;
    const sel = state.selection;
    const activeLines = new Set();
    for (const r of sel.ranges) {
      const a = doc.lineAt(r.from).number, b = doc.lineAt(r.to).number;
      for (let n = a; n <= b; n++) activeLines.add(n);
    }
    const onActive = (pos) => activeLines.has(doc.lineAt(pos).number);
    const decos = []; // [from, to, deco]
    const add = (from, to, d) => { if (from <= to) decos.push([from, to, d]); };
    // en-tête YAML (frontmatter) : discret
    let fmEnd = -1;
    if (doc.lines > 1 && doc.line(1).text === '---') {
      for (let n = 2; n <= Math.min(doc.lines, 200); n++) if (/^(---|\.\.\.)\s*$/.test(doc.line(n).text)) { fmEnd = n; break; }
      if (fmEnd > 0) for (let n = 1; n <= fmEnd; n++) add(doc.line(n).from, doc.line(n).from, line('cm-lv-fm'));
    }
    const fmLimit = fmEnd > 0 ? doc.line(fmEnd).to : -1;
    const codeRanges = [];
    for (const { from, to } of view.visibleRanges) {
      syntaxTree(state).iterate({
        from, to,
        enter: (node) => {
          if (node.from <= fmLimit) return;
          const name = node.name;
          const m = /^(ATX|Setext)Heading(\d)$/.exec(name);
          if (m) { add(doc.lineAt(node.from).from, doc.lineAt(node.from).from, line(`cm-lv-h cm-lv-h${m[2]}`)); return; }
          switch (name) {
            case 'HeaderMark': {
              if (onActive(node.from)) break;
              const next = doc.sliceString(node.to, node.to + 1);
              add(node.from, node.to + (next === ' ' ? 1 : 0), hide);
              break;
            }
            case 'StrongEmphasis': add(node.from, node.to, mk('cm-lv-strong')); break;
            case 'Emphasis': add(node.from, node.to, mk('cm-lv-em')); break;
            case 'Strikethrough': add(node.from, node.to, mk('cm-lv-strike')); break;
            case 'InlineCode': add(node.from, node.to, mk('cm-lv-code')); break;
            case 'EmphasisMark': case 'StrikethroughMark':
              if (!onActive(node.from)) add(node.from, node.to, hide); break;
            case 'CodeMark': {
              const parent = node.node.parent?.name;
              if (parent === 'InlineCode' && !onActive(node.from)) add(node.from, node.to, hide);
              break;
            }
            case 'Link': {
              // [[note]] : le [note] du milieu n'est pas un lien Markdown, on le laisse au code des liens internes
              if (doc.sliceString(node.from - 1, node.from) === '[' || doc.sliceString(node.from, node.from + 2) === '[[') return false;
              add(node.from, node.to, mk('cm-lv-link'));
              if (!onActive(node.from)) {
                const n = node.node;
                const marks = n.getChildren('LinkMark');
                const url = n.getChild('URL');
                if (marks.length >= 2) { add(marks[0].from, marks[0].to, hide); add(marks[1].from, n.to, hide); }
                else if (url) add(url.from, url.to, hide);
              }
              return false;
            }
            case 'Image': {
              if (onActive(node.from)) { add(node.from, node.to, mk('cm-lv-raw')); return false; }
              const url = node.node.getChild('URL');
              const alt = doc.sliceString(node.from, node.to).replace(/^!\[|\]\(.*$/gs, '');
              const src = url ? imgSrc(doc.sliceString(url.from, url.to).replace(/^<|>$/g, '').split(/\s+/)[0]) : null;
              if (src) add(node.from, node.to, Decoration.replace({ widget: new Img(src, alt) }));
              return false;
            }
            case 'ListMark': {
              const t = doc.sliceString(node.from, node.to);
              const item = node.node.parent;
              const task = item?.getChild('Task')?.getChild('TaskMarker');
              if (task && !onActive(node.from)) {
                const on = /x/i.test(doc.sliceString(task.from, task.to));
                add(node.from, task.to + (doc.sliceString(task.to, task.to + 1) === ' ' ? 1 : 0), Decoration.replace({ widget: new Check(on, task.from) }));
                if (on) { const l = doc.lineAt(node.from); add(task.to, l.to, mk('cm-lv-done')); }
              } else if (/^[-*+]$/.test(t) && !onActive(node.from)) add(node.from, node.to, Decoration.replace({ widget: new Bullet() }));
              else add(node.from, node.to, mk('cm-lv-listmark'));
              break;
            }
            case 'Blockquote': {
              for (let p = node.from; p <= node.to;) { const l = doc.lineAt(p); add(l.from, l.from, line('cm-lv-quote')); p = l.to + 1; }
              break;
            }
            case 'QuoteMark': if (!onActive(node.from)) add(node.from, node.to + (doc.sliceString(node.to, node.to + 1) === ' ' ? 1 : 0), hide); break;
            case 'HTMLBlock': {
              for (let p = node.from; p <= node.to;) { const l = doc.lineAt(p); add(l.from, l.from, line('cm-lv-html')); p = l.to + 1; }
              return false;
            }
            case 'Escape': if (!onActive(node.from)) add(node.from, node.from + 1, hide); break;
            case 'HorizontalRule': if (!onActive(node.from)) add(node.from, node.to, Decoration.replace({ widget: new Rule() })); break;
            case 'FencedCode': case 'CodeBlock': {
              codeRanges.push([node.from, node.to]);
              for (let p = node.from; p <= node.to;) { const l = doc.lineAt(p); add(l.from, l.from, line('cm-lv-pre')); p = l.to + 1; }
              return false;
            }
            case 'Table': {
              for (let p = node.from; p <= node.to;) { const l = doc.lineAt(p); add(l.from, l.from, line('cm-lv-table')); p = l.to + 1; }
              return false;
            }
            default:
          }
          return undefined;
        },
      });
      // liens [[note]] et ![[image]] (pas dans le Markdown standard)
      const text = doc.sliceString(from, to);
      const re = /(!?)\[\[([^\]\n]+?)\]\]/g;
      let m2;
      while ((m2 = re.exec(text))) {
        const a = from + m2.index, b = a + m2[0].length;
        if (a <= fmLimit || codeRanges.some(([x, y]) => a >= x && a < y)) continue;
        const [target, alias] = m2[2].split('|');
        if (m2[1] && IMG_EXT.test(target.trim()) && !onActive(a)) {
          const src = imgSrc(target.trim());
          if (src) { add(a, b, Decoration.replace({ widget: new Img(src, alias || '') })); continue; }
        }
        add(a, b, Decoration.mark({ class: 'cm-lv-wiki', attributes: { 'data-target': target.trim() } }));
        if (!onActive(a)) {
          add(a, a + m2[1].length + 2, hide);
          if (alias != null) add(a + m2[1].length + 2, a + m2[1].length + 2 + target.length + 1, hide);
          add(b - 2, b, hide);
        }
      }
      // #tags
      const tagRe = /(^|[\s(])#([\p{L}\p{N}_\-/]+)/gu;
      while ((m2 = tagRe.exec(text))) {
        const a = from + m2.index + m2[1].length;
        if (a <= fmLimit || codeRanges.some(([x, y]) => a >= x && a < y) || /^[0-9a-f]{3,8}$/i.test(m2[2]) || /^\d+$/.test(m2[2])) continue;
        if (doc.lineAt(a).from === a && /^#{1,6}(\s|$)/.test(doc.lineAt(a).text)) continue; // un titre, pas un tag
        add(a, a + m2[2].length + 1, mk('cm-lv-tag'));
      }
    }
    // pas deux remplacements qui se chevauchent ; Decoration.set trie le reste
    decos.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    const out = [];
    let lastReplaceEnd = -1;
    for (const [from, to, d] of decos) {
      const isReplace = !!d.spec?.widget || d === hide;
      if (isReplace) { if (from < lastReplaceEnd) continue; lastReplaceEnd = to; }
      out.push(from === to && !isReplace ? d.range(from) : d.range(from, to));
    }
    return Decoration.set(out, true);
  }

  const live = ViewPlugin.fromClass(class {
    constructor(view) { this.decorations = build(view); }
    update(u) { if (u.docChanged || u.viewportChanged || u.selectionSet || u.focusChanged) this.decorations = build(u.view); }
  }, { decorations: (v) => v.decorations });

  // [[ : propose les notes
  const wikiComplete = (ctx) => {
    const m = ctx.matchBefore(/\[\[[^\]\n|]*$/);
    if (!m) return null;
    const q = m.text.slice(2).toLowerCase();
    const options = notes().filter((n) => !q || n.toLowerCase().includes(q)).slice(0, 40).map((n) => {
      const label = n.replace(/\.md$/i, '');
      return { label: label.split('/').pop(), detail: label.includes('/') ? label.slice(0, label.lastIndexOf('/')) : '', apply: `${label.split('/').pop()}]]` };
    });
    return { from: m.from + 2, options, validFor: /^[^\]\n|]*$/ };
  };

  const wrapWith = (view, before, after = before, fallback = '') => {
    const r = view.state.selection.main;
    const sel = view.state.sliceDoc(r.from, r.to) || fallback;
    view.dispatch({ changes: { from: r.from, to: r.to, insert: before + sel + after }, selection: { anchor: r.from + before.length, head: r.from + before.length + sel.length } });
    view.focus();
    return true;
  };
  const linePrefix = (view, prefix) => {
    const l = view.state.doc.lineAt(view.state.selection.main.head);
    const cur = /^(#{1,6} |[-*+] \[[ xX]\] |[-*+] |\d+\. |> )/.exec(l.text)?.[0] || '';
    const insert = cur === prefix ? '' : prefix;
    view.dispatch({ changes: { from: l.from, to: l.from + cur.length, insert }, selection: { anchor: l.from + insert.length + (l.text.length - cur.length) } });
    view.focus();
    return true;
  };

  const theme = EditorView.theme({
    '&': { height: '100%', fontSize: '16px', background: 'transparent', color: 'var(--text)' },
    '.cm-scroller': { fontFamily: 'var(--font)', lineHeight: 'var(--leading, 1.65)', overflow: 'auto' },
    '.cm-content': { maxWidth: 'var(--doc-width, 780px)', margin: '0 auto', padding: '28px 28px 160px', caretColor: 'var(--accent-ink)' },
    '&.cm-focused': { outline: 'none' },
    '.cm-cursor': { borderLeftColor: 'var(--accent-ink)', borderLeftWidth: '2px' },
    '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': { background: 'var(--selection) !important' },
    '.cm-placeholder': { color: 'var(--text-3)' },
  });

  let silent = false;
  const view = new EditorView({
    parent: mount,
    state: EditorState.create({
      doc: content,
      extensions: [
        history(), drawSelection(), EditorView.lineWrapping, highlightSelectionMatches(),
        markdown({ base: markdownLanguage }),
        live, tables, theme,
        ph ? placeholder(ph) : [],
        autocompletion({ override: [wikiComplete], icons: false }),
        keymap.of([
          { key: 'Mod-b', run: (v) => wrapWith(v, '**', '**', T('gras')) },
          { key: 'Mod-i', run: (v) => wrapWith(v, '*', '*', T('italique')) },
          { key: 'Mod-s', preventDefault: true, run: () => { onSave?.(); return true; } },
          ...completionKeymap, ...markdownKeymap, ...historyKeymap, ...searchKeymap, ...defaultKeymap,
        ]),
        EditorView.contentAttributes.of({ 'aria-label': T('Contenu de la note'), spellcheck: 'true', autocapitalize: 'sentences', class: 'live-content' }),
        EditorView.updateListener.of((u) => { if (u.docChanged && !silent) onChange?.(u.state.doc.toString()); }),
        EditorView.domEventHandlers({
          paste(e) {
            const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
            if (!files.length) return false;
            e.preventDefault(); onImageFiles?.(files); return true;
          },
          drop(e) {
            const files = [...(e.dataTransfer?.files || [])].filter((f) => f.type.startsWith('image/'));
            if (!files.length) return false;
            e.preventDefault(); onImageFiles?.(files); return true;
          },
          click(e) {
            // Ctrl+clic (ou clic sur un lien hors de la ligne en cours) ouvre la note liée
            const a = e.target.closest('.cm-lv-wiki, .cm-lv-link');
            if (!a || !(e.ctrlKey || e.metaKey)) return false;
            e.preventDefault();
            onOpenLink?.(a.dataset.target || null, a.textContent);
            return true;
          },
        }),
      ],
    }),
  });

  // petit objet qui imite un <textarea>, pour réutiliser l'envoi d'images de l'appli
  const shim = {
    get value() { return view.state.doc.toString(); },
    get selectionStart() { return view.state.selection.main.from; },
    get selectionEnd() { return view.state.selection.main.to; },
    setRangeText(text, s, e) { view.dispatch({ changes: { from: s, to: e, insert: text }, selection: { anchor: s + text.length } }); },
    dispatchEvent() { return true; },
    focus() { view.focus(); },
  };

  return {
    view, shim,
    bold: () => wrapWith(view, '**', '**', T('gras')),
    italic: () => wrapWith(view, '*', '*', T('italique')),
    code: () => wrapWith(view, '`', '`', 'code'),
    wiki: () => wrapWith(view, '[[', ']]', 'note'),
    prefix: (p) => linePrefix(view, p),
    table: () => {
      const doc = view.state.doc;
      const l = doc.lineAt(view.state.selection.main.head);
      const blank = (n) => n < 1 || n > doc.lines || !doc.line(n).text.trim();
      const at = l.text.trim() ? l.to : l.from;
      const before = l.text.trim() ? '\n\n' : (blank(l.number - 1) ? '' : '\n');
      const after = blank(l.number + 1) ? '\n' : '\n\n';
      const t = serializeTable({ rows: [[T('Colonne 1'), T('Colonne 2'), T('Colonne 3')], ['', '', ''], ['', '', '']], aligns: ['none', 'none', 'none'] });
      const insert = before + t + after;
      pendingFocus = { from: at + before.length, r: 0, c: 0, caret: 'all' };
      view.dispatch({ changes: { from: at, to: l.to, insert }, selection: { anchor: at + insert.length } });
      return true;
    },
    focus: () => view.focus(),
    getContent: () => view.state.doc.toString(),
    // Texte modifié sur un autre appareil : on ne remplace que la partie qui change, le curseur reste en place.
    applyRemote(text) {
      const cur = view.state.doc.toString();
      if (cur === text) return;
      let a = 0; const max = Math.min(cur.length, text.length);
      while (a < max && cur[a] === text[a]) a++;
      let b = 0;
      while (b < max - a && cur[cur.length - 1 - b] === text[text.length - 1 - b]) b++;
      silent = true;
      view.dispatch({ changes: { from: a, to: cur.length - b, insert: text.slice(a, text.length - b) }, addToHistory: false });
      silent = false;
    },
    setContent(text) { silent = true; view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } }); silent = false; },
    destroy: () => view.destroy(),
  };
}
