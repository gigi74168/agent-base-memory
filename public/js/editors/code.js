// Éditeur de code et de texte (CodeMirror 6) : coloration, numéros de ligne, recherche, complétion simple.
import { T } from '../i18n.js';
import { h } from '../ui.js';
import { loadVendor } from './common.js';
import { predictionExtensions, codeEngine } from './predict.js';

function languageFor(path, V) {
  const name = path.split('/').pop().toLowerCase();
  const ext = name.includes('.') ? name.split('.').pop() : name;
  const legacy = (mode) => V.StreamLanguage.define(mode);
  switch (ext) {
    case 'js': case 'mjs': case 'cjs': return V.javascript();
    case 'jsx': return V.javascript({ jsx: true });
    case 'ts': return V.javascript({ typescript: true });
    case 'tsx': return V.javascript({ typescript: true, jsx: true });
    case 'py': return V.python();
    case 'html': case 'htm': case 'vue': case 'svelte': return V.html();
    case 'css': case 'scss': case 'less': return V.css();
    case 'json': return V.json();
    case 'md': return V.markdown();
    case 'sql': return V.sql();
    case 'xml': case 'svg': return V.xml();
    case 'yml': case 'yaml': return V.yaml();
    case 'sh': case 'bash': case 'zsh': case 'env': return legacy(V.shell);
    case 'dockerfile': return legacy(V.dockerFile);
    case 'toml': return legacy(V.toml);
    case 'ini': case 'conf': case 'cfg': case 'properties': case 'gitignore': return legacy(V.properties);
    default: return [];
  }
}

// lignes ajoutées et enlevées (approximatif : compare les lignes sans tenir compte de l'ordre)
export function lineDiff(a, b) {
  const count = (t) => { const m = new Map(); for (const l of t.split('\n')) m.set(l, (m.get(l) || 0) + 1); return m; };
  const ma = count(a), mb = count(b);
  let plus = 0, minus = 0;
  for (const [l, n] of mb) plus += Math.max(0, n - (ma.get(l) || 0));
  for (const [l, n] of ma) minus += Math.max(0, n - (mb.get(l) || 0));
  return { plus, minus };
}

const v = (name, fallback) => `var(${name}, ${fallback})`;

// ai : texte grisé de l'IA (code et HTML) ; les suggestions locales sont toujours là.
export async function codeEditor(mount, { path, content, onChange, onSave, wrap = false, readOnly = false, ai = true }) {
  const V = await loadVendor();
  const t = V.tags;
  const highlight = V.HighlightStyle.define([
    { tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.moduleKeyword], color: v('--syn-keyword', 'var(--accent)') },
    { tag: [t.string, t.special(t.string), t.regexp], color: v('--syn-string', 'var(--ok)') },
    { tag: [t.number, t.bool, t.null, t.atom], color: v('--syn-number', 'var(--warn)') },
    { tag: [t.comment, t.lineComment, t.blockComment], color: v('--syn-comment', 'var(--text-3)'), fontStyle: 'italic' },
    { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName))], color: v('--syn-function', 'var(--link)') },
    { tag: [t.typeName, t.className, t.namespace], color: v('--syn-type', 'var(--accent-2)') },
    { tag: [t.propertyName, t.attributeName], color: v('--syn-property', 'var(--text-2)') },
    { tag: [t.tagName, t.heading], color: v('--syn-tag', 'var(--accent)'), fontWeight: '600' },
    { tag: [t.operator, t.punctuation, t.bracket], color: v('--syn-punct', 'var(--text-2)') },
    { tag: t.invalid, color: 'var(--danger)' },
    { tag: t.link, color: 'var(--link)', textDecoration: 'underline' },
    { tag: t.emphasis, fontStyle: 'italic' },
    { tag: t.strong, fontWeight: '700' },
  ]);
  const theme = V.EditorView.theme({
    '&': { height: '100%', backgroundColor: 'var(--bg)', color: 'var(--text)', fontSize: '13.5px' },
    '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.6' },
    '.cm-content': { caretColor: 'var(--accent)', padding: '12px 0 120px' },
    '.cm-gutters': { backgroundColor: 'var(--bg)', color: 'var(--text-3)', border: 'none' },
    '.cm-lineNumbers .cm-gutterElement': { padding: '0 10px 0 14px' },
    '.cm-activeLine': { backgroundColor: 'var(--hover)' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--text)' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: 'var(--selection) !important' },
    '.cm-selectionMatch': { backgroundColor: 'var(--accent-soft)' },
    '.cm-matchingBracket': { backgroundColor: 'var(--accent-soft)', outline: '1px solid var(--accent)' },
    '.cm-foldPlaceholder': { backgroundColor: 'var(--bg-3)', border: 'none', color: 'var(--text-2)' },
    '.cm-tooltip': { backgroundColor: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '10px', boxShadow: 'var(--shadow)', overflow: 'hidden' },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--accent-soft)', color: 'var(--text)' },
    '.cm-panels': { backgroundColor: 'var(--bg-2)', color: 'var(--text)', borderTop: '1px solid var(--border)' },
    '.cm-panels input, .cm-panels button': { borderRadius: '8px' },
    '.cm-textfield': { backgroundColor: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)' },
    '.cm-button': { backgroundImage: 'none', backgroundColor: 'var(--bg-3)', border: '1px solid var(--border)', color: 'var(--text)' },
    '.cm-searchMatch': { backgroundColor: 'color-mix(in srgb, var(--warn) 30%, transparent)' },
    '.cm-searchMatch-selected': { backgroundColor: 'color-mix(in srgb, var(--warn) 55%, transparent)' },
  });
  const wrapping = new V.Compartment();
  const extensions = [
    V.lineNumbers(), V.highlightActiveLineGutter(), V.highlightActiveLine(), V.drawSelection(), V.history(),
    V.foldGutter({ openText: '▾', closedText: '▸' }), V.indentOnInput(), V.bracketMatching(), V.closeBrackets(),
    // « IA seulement » ou « Désactivée » : pas de menu de mots pendant la frappe (Ctrl+Espace l'ouvre quand même)
    V.autocompletion({ activateOnTyping: ['both', 'local'].includes(codeEngine()) }),
    V.highlightSelectionMatches(), V.syntaxHighlighting(highlight), theme, languageFor(path, V),
    wrapping.of(wrap ? V.EditorView.lineWrapping : []),
    V.keymap.of([
      { key: 'Mod-s', preventDefault: true, run: () => { onSave?.(); return true; } },
      ...V.closeBracketsKeymap, ...V.defaultKeymap, ...V.searchKeymap, ...V.historyKeymap, ...V.foldKeymap, ...V.completionKeymap, V.indentWithTab,
    ]),
    ...(readOnly ? [] : predictionExtensions(V, { path, ai })),
    V.EditorState.readOnly.of(readOnly),
    V.EditorView.updateListener.of((u) => { if (u.docChanged) onChange?.(u.state.doc.toString()); }),
    V.EditorView.contentAttributes.of({ 'aria-label': T('Contenu de {name}', { name: path.split('/').pop() }), autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' }),
  ];
  const host = h('div', { class: 'code-host' });
  mount.replaceChildren(host);
  const view = new V.EditorView({ state: V.EditorState.create({ doc: content, extensions }), parent: host });
  return {
    view,
    get content() { return view.state.doc.toString(); },
    setContent(text) {
      if (text === view.state.doc.toString()) return;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
    },
    setWrap(on) { view.dispatch({ effects: wrapping.reconfigure(on ? V.EditorView.lineWrapping : []) }); },
    // Pour l'assistant de code : la sélection, et remplacer le fichier ou la sélection (une seule étape, Ctrl+Z annule).
    selection() {
      const r = view.state.selection.main;
      return { from: r.from, to: r.to, text: view.state.sliceDoc(r.from, r.to) };
    },
    apply(text, range = null) {
      if (readOnly) throw new Error(T('Ce fichier est en lecture seule.'));
      const doc = view.state.doc.toString();
      let from = 0, to = doc.length, insert = text;
      if (range) {
        if (range.to > doc.length || view.state.sliceDoc(range.from, range.to) !== range.text) throw new Error(T('La sélection a changé depuis ta demande : refais-la.'));
        ({ from, to } = range);
      } else if (doc.endsWith('\n') && !text.endsWith('\n')) insert = `${text}\n`;
      const before = view.state.sliceDoc(from, to);
      view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true, userEvent: 'input.assistant' });
      return lineDiff(before, insert);
    },
    focus() { view.focus(); },
    destroy() { view.destroy(); },
  };
}
