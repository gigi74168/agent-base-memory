// Éditeur IA : quand tu sélectionnes du texte dans une note (éditeur visuel), une petite barre apparaît
// au-dessus : gras, italique, code, lien… et « Demander à l'IA ». L'IA réécrit le passage à côté de toi :
// tu vois sa version arriver, puis tu remplaces, tu ajoutes dessous, tu refais ou tu annules.
// Le passage reste surligné pendant que l'IA travaille ; le texte changé brille un instant (Ctrl+Z annule).
import { T } from '../i18n.js';
import { h, ico, isMobile } from '../ui.js';
import { api } from '../api.js';
import { streamEdit } from '../ai-stream.js';

// Mises en forme de la barre (même effet que les raccourcis de l'éditeur).
export const FORMATS = [
  { id: 'bold', label: 'B', title: () => T('Gras (Ctrl+B)'), key: 'Mod-b' },
  { id: 'italic', label: 'I', title: () => T('Italique (Ctrl+I)'), key: 'Mod-i', italic: true },
  { id: 'code', icon: 'code', title: () => T('Code') },
  { id: 'wiki', label: '[[', title: () => T('Lien vers une note') },
];

// Demandes toutes prêtes (l'IA reçoit la consigne en clair).
const QUICK = () => [
  { id: 'improve', icon: 'sparkles', label: T('Améliorer'), ask: 'Improve the writing: clearer and smoother, same meaning and length.' },
  { id: 'fix', icon: 'check', label: T('Corriger les fautes'), ask: 'Fix spelling, grammar and punctuation only. Change nothing else.' },
  { id: 'short', icon: 'filter', label: T('Raccourcir'), ask: 'Make it about half as long, keep the key facts.' },
  { id: 'long', icon: 'plus', label: T('Développer'), ask: 'Expand it with a bit more detail, same tone.' },
  { id: 'list', icon: 'dot-list', label: T('En liste'), ask: 'Turn it into a Markdown bullet list.' },
  { id: 'en', icon: 'globe', label: T('En anglais'), ask: 'Translate into English.' },
  { id: 'fr', icon: 'globe', label: T('En français'), ask: 'Translate into French.' },
  { id: 'continue', icon: 'pen', label: T('Continuer'), ask: 'Continue writing after the passage, 2 to 4 sentences, same tone.', append: true },
];

let aiState = null; // promesse : l'IA de rédaction est-elle prête pour ce compte ?
const aiReady = () => (aiState ||= api('GET', '/api/v1/ai').then((s) => Boolean(s.chat)).catch(() => false));

const dots = () => h('span', { class: 'ai-dots small', 'aria-hidden': 'true' },
  ...Array.from({ length: 9 }, (_, i) => h('i', { style: { '--d': (i % 3) + Math.floor(i / 3) } })));

// ed : l'objet renvoyé par liveMarkdownEditor ; V : les classes CodeMirror (loadVendor) ; title : nom de la note.
export function attachAiEditor(ed, V, { title = () => '', host }) {
  const { view } = ed;
  const { StateField, StateEffect, Decoration, EditorView } = V;

  // surlignage du passage en cours et éclat du texte changé
  const setMarks = StateEffect.define();
  const marks = StateField.define({
    create: () => Decoration.none,
    update(deco, tr) {
      deco = deco.map(tr.changes);
      for (const e of tr.effects) if (e.is(setMarks)) deco = e.value;
      return deco;
    },
    provide: (f) => EditorView.decorations.from(f),
  });
  view.dispatch({ effects: StateEffect.appendConfig.of(marks) });
  const mark = (ranges) => view.dispatch({ effects: setMarks.of(Decoration.set(ranges.filter((r) => r.to > r.from).map((r) => Decoration.mark({ class: r.cls }).range(r.from, r.to)), true)) });
  let flashTimer = null;

  const bar = h('div', { class: 'sel-bar', role: 'toolbar', 'aria-label': T('Sélection'), 'data-slot': 'ai-editor-toolbar', hidden: true });
  const panel = h('div', { class: 'ai-ed', role: 'dialog', 'aria-label': T('Demander à l\'IA'), 'data-slot': 'ai-editor', hidden: true });
  host.append(bar, panel);

  const btn = (attrs, ...kids) => h('button', { type: 'button', onmousedown: (e) => e.preventDefault(), ...attrs }, ...kids);
  for (const f of FORMATS) {
    bar.append(btn({ class: 'sel-btn', title: f.title(), 'aria-label': f.title(), 'data-format': f.id, 'data-sound': 'tick', onclick: () => { ed[f.id](); place(); } },
      f.icon ? ico(f.icon, 'ic-s') : f.italic ? h('i', { text: f.label }) : f.label));
  }
  const askBtn = btn({ class: 'sel-btn sel-ai', title: T('Demander à l\'IA (Ctrl+K)'), 'data-format': 'ai', 'data-sound': 'open', hidden: true, onclick: () => openPanel() },
    ico('sparkles', 'ic-s'), h('span', { text: T('Demander à l\'IA') }));
  bar.append(h('span', { class: 'sel-sep', 'aria-hidden': 'true' }), askBtn);
  aiReady().then((ok) => { askBtn.hidden = !ok; bar.querySelector('.sel-sep').hidden = !ok; });

  // ---------- position ----------
  let job = null; // { range: {from,to,text}, ctrl, text, instruction, append }
  const sel = () => view.state.selection.main;
  function rectOf(from, to) {
    const a = view.coordsAtPos(from); const b = view.coordsAtPos(to, -1);
    if (!a || !b) return null;
    return { top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom), left: a.top === b.top ? Math.min(a.left, b.left) : view.contentDOM.getBoundingClientRect().left + 24, right: Math.max(a.right, b.right) };
  }
  function put(el, r, below) {
    const w = el.offsetWidth; const hgt = el.offsetHeight;
    const box = host.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    let x = (r.left + r.right) / 2 - w / 2;
    x = Math.max(8, Math.min(x, vw - w - 8));
    let y = below ? r.bottom + 10 : r.top - hgt - 10;
    if (!below && y < Math.max(8, box.top + 4)) y = r.bottom + 10;
    if (below && y + hgt > innerHeight - 8) y = Math.max(8, r.top - hgt - 10);
    // coordonnées dans le bloc de l'éditeur (position: relative)
    el.style.transform = `translate(${Math.round(x - box.left)}px, ${Math.round(y - box.top)}px)`;
  }
  function place() {
    if (!view.dom.isConnected) return api_.destroy(); // la note a été fermée
    if (job) { bar.hidden = true; const r = rectOf(job.range.from, job.range.to); if (r) put(panel, r, true); return; }
    const s = sel();
    const show = view.hasFocus && !s.empty && view.state.sliceDoc(s.from, s.to).trim();
    if (!show) { bar.hidden = true; return; }
    const r = rectOf(s.from, s.to);
    if (!r || r.bottom < 0 || r.top > innerHeight) { bar.hidden = true; return; }
    bar.hidden = false;
    put(bar, r, isMobile()); // sur téléphone, sous la sélection (le menu du système est au-dessus)
  }
  let raf = 0;
  const later = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(place); };
  const onSel = () => later();
  document.addEventListener('selectionchange', onSel);
  view.scrollDOM.addEventListener('scroll', later, { passive: true });
  addEventListener('resize', later);
  view.contentDOM.addEventListener('blur', () => setTimeout(() => { if (!bar.contains(document.activeElement)) bar.hidden = true; }, 120));
  view.contentDOM.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !askBtn.hidden && !sel().empty) { e.preventDefault(); e.stopPropagation(); openPanel(); }
  });

  // ---------- la demande ----------
  const input = h('input', { class: 'ai-ed-input', type: 'text', placeholder: T('Dis à l\'IA quoi faire avec ce passage…'), 'aria-label': T('Consigne pour l\'IA'), maxlength: '500' });
  const sendBtn = h('button', { type: 'button', class: 'ai-ed-send', title: T('Envoyer'), 'aria-label': T('Envoyer'), 'data-sound': 'send', onclick: () => run(input.value.trim()) }, ico('arrow-up', 'ic-s'));
  const quick = h('div', { class: 'ai-ed-quick' });
  for (const q of QUICK()) quick.append(h('button', { type: 'button', class: 'ai-ed-chip', 'data-ask': q.id, 'data-sound': 'tick', onclick: () => run(q.ask, q) }, ico(q.icon, 'ic-s'), h('span', { text: q.label })));
  const head = h('div', { class: 'ai-ed-head' }, ico('sparkles', 'ic-s ai-ed-spark'), input, sendBtn);
  const out = h('div', { class: 'ai-ed-out', 'aria-live': 'polite' });
  const foot = h('div', { class: 'ai-ed-foot' });
  panel.append(head, quick, out, foot);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); run(input.value.trim()); }
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  });
  panel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && job?.result != null) { e.preventDefault(); accept(job.append ? 'after' : 'replace'); }
  });

  function openPanel() {
    const s = sel();
    if (s.empty) return;
    job = { range: { from: s.from, to: s.to, text: view.state.sliceDoc(s.from, s.to) }, ctrl: null, result: null };
    mark([{ from: s.from, to: s.to, cls: 'cm-ai-sel' }]);
    panel.classList.remove('busy', 'ready', 'failed');
    out.replaceChildren(); foot.replaceChildren(); quick.hidden = false; head.hidden = false;
    input.value = '';
    panel.hidden = false;
    place();
    input.focus();
  }

  async function run(instruction, preset = null) {
    if (!job || !instruction) return;
    job.ctrl?.abort();
    const ctrl = new AbortController();
    Object.assign(job, { ctrl, instruction, append: Boolean(preset?.append), result: null, preset });
    const { from, to, text } = job.range;
    const doc = view.state.doc;
    quick.hidden = true; head.hidden = true;
    panel.classList.add('busy'); panel.classList.remove('ready', 'failed');
    const label = h('span', { class: 'ai-ed-status shimmer', text: preset ? `${preset.label}…` : T('L\'IA écrit…') });
    const stop = h('button', { type: 'button', class: 'btn ghost small', onclick: () => close() }, T('Arrêter'));
    const live = h('div', { class: 'ai-ed-text' });
    out.replaceChildren(h('div', { class: 'ai-ed-line' }, dots(), label, h('span', { class: 'grow' }), stop), live);
    foot.replaceChildren();
    place();
    let acc = '';
    try {
      const final = await streamEdit({
        text, instruction, title: title(),
        before: doc.sliceString(Math.max(0, from - 1500), from),
        after: doc.sliceString(to, Math.min(doc.length, to + 1500)),
        signal: ctrl.signal,
        on: { delta: (t) => { acc += t; live.textContent = acc.replace(/^\s+/, ''); place(); } },
      });
      if (ctrl.signal.aborted || job?.ctrl !== ctrl) return;
      job.result = final ?? acc.trim();
      live.textContent = job.result;
      panel.classList.remove('busy'); panel.classList.add('ready');
      const ok = job.append;
      out.firstChild.replaceChildren(ico('check', 'ic-s ai-ed-ok'), h('span', { class: 'ai-ed-status', text: preset ? preset.label : instruction.slice(0, 60) }));
      foot.replaceChildren(
        h('button', { type: 'button', class: 'btn primary small', 'data-ai-accept': ok ? 'after' : 'replace', 'data-sound': 'confirm', onclick: () => accept(ok ? 'after' : 'replace') }, ico('check', 'ic-s'), ok ? T('Ajouter') : T('Remplacer')),
        ok ? '' : h('button', { type: 'button', class: 'btn small', 'data-ai-accept': 'after', onclick: () => accept('after') }, ico('plus', 'ic-s'), T('Ajouter dessous')),
        h('button', { type: 'button', class: 'btn ghost small', onclick: () => run(instruction, preset) }, ico('arrow-left', 'ic-s'), T('Refaire')),
        h('span', { class: 'grow' }),
        h('button', { type: 'button', class: 'btn ghost small', 'data-sound': 'close', onclick: () => close() }, T('Annuler')));
      place();
      foot.querySelector('.btn.primary')?.focus();
    } catch (e) {
      if (ctrl.signal.aborted) return;
      panel.classList.remove('busy'); panel.classList.add('failed');
      out.replaceChildren(h('div', { class: 'ai-ed-err', role: 'alert', text: T(e.message || 'Erreur') }));
      foot.replaceChildren(
        h('button', { type: 'button', class: 'btn small', onclick: () => run(instruction, preset) }, T('Réessayer')),
        h('span', { class: 'grow' }),
        h('button', { type: 'button', class: 'btn ghost small', onclick: () => close() }, T('Fermer')));
      place();
    }
  }

  function accept(how) {
    if (!job || job.result == null) return;
    const { from, to, text } = job.range;
    if (view.state.sliceDoc(from, to) !== text) { out.append(h('div', { class: 'ai-ed-err', role: 'alert', text: T('La sélection a changé depuis ta demande : refais-la.') })); return; }
    const res = job.result;
    let at = from, end = to, insert = res;
    if (how === 'after') { at = to; end = to; insert = (/\n$/.test(text) ? '' : (res.includes('\n') || text.includes('\n') ? '\n\n' : ' ')) + res; }
    view.dispatch({ changes: { from: at, to: end, insert }, selection: { anchor: at + insert.length }, scrollIntoView: true, userEvent: 'input.ai' });
    const fFrom = how === 'after' ? at + (insert.length - res.length) : at;
    close();
    mark([{ from: fFrom, to: fFrom + res.length, cls: 'cm-ai-flash' }]);
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => mark([]), 1600);
  }

  function close() {
    job?.ctrl?.abort();
    job = null;
    panel.hidden = true;
    mark([]);
    view.focus();
    later();
  }
  // un clic ailleurs ferme la fenêtre (sauf pendant que l'IA écrit)
  const outside = (e) => { if (!view.dom.isConnected) return api_.destroy(); if (job && !panel.contains(e.target) && !panel.classList.contains('busy')) close(); };
  document.addEventListener('mousedown', outside, true);

  const api_ = {
    bar, panel,
    open: openPanel,
    destroy() {
      job?.ctrl?.abort();
      document.removeEventListener('selectionchange', onSel);
      document.removeEventListener('mousedown', outside, true);
      removeEventListener('resize', later);
      clearTimeout(flashTimer);
      bar.remove(); panel.remove();
    },
  };
  return api_;
}
