// Prédiction de code dans l'éditeur de code :
// - suggestions locales (mots du fichier + mots-clés du langage), sans IA, toujours disponibles ;
// - texte grisé proposé par l'IA (Réglages › Paramètres supplémentaires) : Tab pour l'accepter,
//   Ctrl+→ pour n'en prendre qu'un mot, Échap pour l'ignorer, ou un toucher sur le texte grisé au doigt.
import { api } from '../api.js';
import { T } from '../i18n.js';
import { LS } from '../ui.js';

// Moteur choisi sur cet appareil : 'both' (suggestions locales + IA), 'ai' (IA seulement), 'local' (sans IA), 'off'
export const LS_ENGINE = 'abm-code-engine';
export const ENGINES = ['both', 'ai', 'local', 'off'];
export function codeEngine() {
  const v = LS.get(LS_ENGINE, 'both');
  return ENGINES.includes(v) ? v : 'both';
}
const DELAY_MS = 550;
const PREFIX_CHARS = 6000;
const PREFIX_STEP = 2000;
const SUFFIX_CHARS = 2000;

// État du serveur (fournisseur prêt ou non), demandé une fois puis gardé jusqu'au prochain réglage.
let statusP = null;
export function aiStatus() {
  statusP ||= api('GET', '/api/v1/code-ai').catch(() => ({ ready: false }));
  return statusP;
}
export function resetAiStatus() { statusP = null; }

const LANG_NAMES = { js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', py: 'python', html: 'html', htm: 'html', css: 'css', scss: 'scss', json: 'json', md: 'markdown', sql: 'sql', xml: 'xml', svg: 'svg', yml: 'yaml', yaml: 'yaml', sh: 'shell', bash: 'shell', toml: 'toml', go: 'go', rs: 'rust', java: 'java', c: 'c', h: 'c', cpp: 'cpp', php: 'php', rb: 'ruby', lua: 'lua', vue: 'vue', svelte: 'svelte' };
export const languageName = (path) => {
  const name = path.split('/').pop().toLowerCase();
  if (name === 'dockerfile') return 'dockerfile';
  return LANG_NAMES[name.split('.').pop()] || '';
};

// Partie déjà tapée du texte grisé : on garde la suite si ce que tu tapes correspond.
export function advanceGhost(ghost, inserted) {
  if (!ghost || !inserted || !ghost.text.startsWith(inserted)) return null;
  const rest = ghost.text.slice(inserted.length);
  return rest ? { pos: ghost.pos + inserted.length, text: rest } : null;
}

// Premier « mot » du texte grisé (pour Ctrl+→) : espaces de tête compris.
export function firstWord(text) {
  const m = text.match(/^\s*(\w+|[^\w\s]+)/);
  return m ? m[0] : text;
}

export function predictionExtensions(V, { path, ai = true }) {
  const out = [];
  const engine = codeEngine();
  if (engine === 'both' || engine === 'local') {
    // les mots du fichier s'ajoutent aux suggestions du langage (mots-clés, variables, extraits)
    out.push(V.EditorState.languageData.of(() => [{ autocomplete: V.completeAnyWord }]));
  }
  if (!ai || (engine !== 'both' && engine !== 'ai')) return out;

  const setGhost = V.StateEffect.define();
  const ghostField = V.StateField.define({
    create: () => null,
    update(g, tr) {
      for (const e of tr.effects) if (e.is(setGhost)) return e.value;
      if (!g) return null;
      if (tr.docChanged) {
        // tu tapes la suite exacte du texte grisé : il raccourcit au lieu de disparaître
        let inserted = null;
        let ok = true;
        tr.changes.iterChanges((fa, ta, _fb, _tb, ins) => {
          if (inserted !== null || fa !== g.pos || ta !== fa) { ok = false; return; }
          inserted = ins.toString();
        });
        return ok ? advanceGhost(g, inserted) : null;
      }
      if (tr.selection) {
        const sel = tr.state.selection.main;
        if (!sel.empty || sel.head !== g.pos) return null;
      }
      return g;
    },
    provide: (f) => V.EditorView.decorations.from(f, (g) => (g ? V.Decoration.set([V.Decoration.widget({ widget: new GhostWidget(g.text), side: 1 }).range(g.pos)]) : V.Decoration.none)),
  });

  class GhostWidget extends V.WidgetType {
    constructor(text) { super(); this.text = text; }
    eq(o) { return o.text === this.text; }
    toDOM(view) {
      const span = document.createElement('span');
      span.className = 'cm-ghost';
      span.textContent = this.text;
      span.title = T('Tab pour accepter, Échap pour ignorer');
      span.setAttribute('aria-hidden', 'true');
      const btn = document.createElement('span');
      btn.className = 'cm-ghost-accept';
      btn.textContent = T('Accepter');
      span.append(btn);
      // au doigt (pas de touche Tab) : toucher le texte grisé l'accepte
      span.addEventListener('pointerdown', (e) => { e.preventDefault(); accept(view); });
      span.addEventListener('mousedown', (e) => e.preventDefault());
      return span;
    }
    ignoreEvent() { return true; }
  }

  function accept(view, part = false) {
    const g = view.state.field(ghostField, false);
    if (!g) return false;
    const text = part ? firstWord(g.text) : g.text;
    view.dispatch({ changes: { from: g.pos, insert: text }, selection: { anchor: g.pos + text.length }, userEvent: 'input.ghost', scrollIntoView: true });
    return true;
  }
  const dismiss = (view) => {
    if (!view.state.field(ghostField, false)) return false;
    view.dispatch({ effects: setGhost.of(null) });
    return true;
  };

  const fetcher = V.ViewPlugin.fromClass(class {
    constructor(view) { this.view = view; this.timer = null; this.ctrl = null; this.status = null; aiStatus().then((s) => { this.status = s; }); }
    update(u) {
      if (!u.docChanged && !u.selectionSet) return;
      this.cancel();
      // seulement quand tu tapes (pas pour un collage, un annuler ou un clic ailleurs)
      const typed = u.transactions.some((tr) => tr.isUserEvent('input.type') || tr.isUserEvent('delete.backward') || tr.isUserEvent('input.complete') || tr.isUserEvent('input.indent'));
      if (!typed || u.state.field(ghostField, false)) return;
      this.timer = setTimeout(() => this.request(), DELAY_MS);
    }
    cancel() { clearTimeout(this.timer); this.timer = null; this.ctrl?.abort(); this.ctrl = null; }
    async request() {
      const view = this.view;
      const st = view.state;
      if (!this.status?.ready || st.readOnly || !view.hasFocus) return;
      const sel = st.selection.main;
      // le menu des mots peut rester ouvert : Entrée choisit un mot, Tab prend le texte grisé
      if (!sel.empty) return;
      // pas au milieu d'un mot : seulement en fin de ligne ou devant une fermeture
      const after = st.doc.sliceString(sel.head, st.doc.lineAt(sel.head).to);
      if (!/^[\s)\]}"'`;,>]*$/.test(after)) return;
      // le début envoyé avance par paliers, pas à chaque lettre : un serveur local garde ainsi son cache
      let from = Math.max(0, Math.ceil((sel.head - PREFIX_CHARS) / PREFIX_STEP) * PREFIX_STEP);
      if (from && st.doc.lineAt(from).to < sel.head - PREFIX_STEP) from = st.doc.lineAt(from).to + 1; // début d'une ligne
      const before = st.doc.sliceString(from, sel.head);
      if (!before.trim()) return;
      const suffix = st.doc.sliceString(sel.head, Math.min(st.doc.length, sel.head + SUFFIX_CHARS));
      const ctrl = new AbortController();
      this.ctrl = ctrl;
      const docAt = st.doc;
      let r;
      try {
        r = await api('POST', '/api/v1/code-ai/complete', { body: { prefix: before, suffix, file: path.split('/').pop(), language: languageName(path) }, signal: ctrl.signal });
      } catch (e) {
        if (e.name !== 'AbortError' && e.code === 'ai_off') { resetAiStatus(); this.status = { ready: false }; }
        return;
      }
      if (ctrl.signal.aborted || view.state.doc !== docAt || view.state.selection.main.head !== sel.head) return;
      if (r?.text && r.text.trim()) view.dispatch({ effects: setGhost.of({ pos: sel.head, text: r.text }) });
    }
    destroy() { this.cancel(); }
  });

  out.push(ghostField, fetcher,
    V.Prec.highest(V.keymap.of([
      { key: 'Tab', run: (view) => accept(view) },
      { key: 'Mod-ArrowRight', run: (view) => accept(view, true) },
      { key: 'Escape', run: dismiss },
    ])),
    V.EditorView.focusChangeEffect.of((_st, focusing) => (focusing ? null : setGhost.of(null))));
  return out;
}
