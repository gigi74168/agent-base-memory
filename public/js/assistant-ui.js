// Chatbot IA (sur tes notes) et assistant de code (dans l'éditeur de code), dans un panneau à droite
// (en plein écran sur téléphone). La réponse arrive morceau par morceau. Dans l'assistant de code,
// chaque bloc de code proposé a un bouton « Appliquer » qui remplace le fichier (ou la sélection) :
// Ctrl+Z dans l'éditeur annule.
import { T } from './i18n.js';
import { h, ico, toast } from './ui.js';
import { api } from './api.js';
import { renderMarkdown } from './md.js';

let panel = null;
const SS = {
  get: (k) => { try { return JSON.parse(sessionStorage.getItem(k)) || []; } catch { return []; } },
  set: (k, v) => { try { sessionStorage.setItem(k, JSON.stringify(v.slice(-30))); } catch { /* plein */ } },
};

export function assistantOpen() { return Boolean(panel); }
export function closeAssistant() { panel?.close(); }
// le fichier ouvert change : l'assistant de code ne peut plus l'appliquer
export function closeCodeAssistant() { if (panel?.code) panel.close({ keepFocus: true }); }

// opts : { mode: 'notes' | 'code', code, notePath, resolve, openPath, go, prompt }
// code : { path, language, getContent(), getSelection() -> { from, to, text }, apply(text, range) }
export function openAssistant(opts = {}) {
  if (panel) panel.close({ keepFocus: true });
  const code = opts.code || null;
  let mode = code && opts.mode !== 'notes' ? 'code' : 'notes';
  const key = () => (mode === 'code' ? `abm-ai-code:${code.path}` : 'abm-ai-notes');
  let msgs = SS.get(key());
  let busy = null; // AbortController de la réponse en cours
  let ready = null; // le chatbot est-il activé ?
  const prevFocus = document.activeElement;

  const list = h('div', { class: 'ai-msgs', role: 'log', 'aria-live': 'polite' });
  const input = h('textarea', { class: 'input ai-input', rows: 1, placeholder: T('Écris ta question…'), 'aria-label': T('Message pour l\'assistant') });
  const send = h('button', { class: 'btn primary ai-send', type: 'button', 'aria-label': T('Envoyer'), title: T('Envoyer (Entrée)') }, ico('arrow-up'));
  const stop = h('button', { class: 'btn ai-stop', type: 'button', hidden: true }, ico('cross', 'ic-s'), T('Arrêter'));
  const sub = h('div', { class: 'ai-sub' });
  const tabs = h('div', { class: 'ai-tabs', role: 'tablist', 'aria-label': T('Sur quoi travaille l\'assistant') });
  const box = h('section', { class: 'ai-panel', role: 'dialog', 'aria-label': T('Assistant IA') },
    h('header', { class: 'ai-head' },
      h('div', { class: 'ai-title' }, ico('sparkles'), h('div', {}, h('h2', { text: T('Assistant IA') }), sub)),
      h('button', { class: 'icon-btn', type: 'button', title: T('Nouvelle discussion'), 'aria-label': T('Nouvelle discussion'), 'data-ai-new': '', onclick: () => { if (busy) busy.abort(); msgs = []; SS.set(key(), msgs); draw(); input.focus(); } }, ico('plus')),
      h('button', { class: 'icon-btn', type: 'button', title: T('Fermer'), 'aria-label': T('Fermer l\'assistant'), onclick: () => close() }, ico('cross'))),
    tabs,
    list,
    h('footer', { class: 'ai-foot' }, h('div', { class: 'ai-compose' }, input, send), stop));

  function setMode(m) {
    if (m === mode) return;
    if (busy) busy.abort();
    mode = m;
    if (panel?.box === box) panel.code = mode === 'code' ? code : null;
    msgs = SS.get(key());
    head(); draw();
  }
  function head() {
    tabs.replaceChildren();
    if (code) {
      for (const [m, label] of [['code', T('Ce fichier')], ['notes', T('Mes notes')]]) {
        tabs.append(h('button', { class: `lang-chip${m === mode ? ' on' : ''}`, type: 'button', role: 'tab', 'aria-selected': String(m === mode), 'data-ai-mode': m, onclick: () => setMode(m) }, label));
      }
    }
    tabs.hidden = !code;
    sub.textContent = mode === 'code' ? code.path.split('/').pop() : T('Répond à partir de tes notes');
    input.placeholder = mode === 'code' ? T('Demande une modification ou pose une question…') : T('Pose une question sur tes notes…');
  }

  const SUGGEST = {
    notes: [T('Résume ce que mes notes disent sur ce sujet'), T('Quelles notes parlent de mes projets en cours ?'), T('Fais-moi une liste des choses à faire trouvées dans mes notes')],
    code: [T('Explique ce code'), T('Trouve les bugs et corrige-les'), T('Ajoute des commentaires')],
  };

  function bubble(m, i) {
    const el = h('div', { class: `ai-msg ${m.role}${m.error ? ' err' : ''}`, 'data-i': i });
    if (m.role === 'user') { el.append(h('div', { class: 'ai-text', text: m.content })); return el; }
    if (m.error) { el.append(h('div', { class: 'ai-text', text: T(m.error) }), m.detail ? h('div', { class: 'ai-detail', text: m.detail }) : ''); return el; }
    const body = h('div', { class: 'ai-text md' });
    fill(body, m);
    el.append(body);
    if (m.sources?.length) {
      el.append(h('div', { class: 'ai-sources' }, h('span', { text: T('Notes consultées :') }),
        ...m.sources.map((s) => h('button', { class: 'chip', type: 'button', 'data-source': s.path, onclick: () => { if (matchMedia('(max-width: 760px)').matches) close({ keepFocus: true }); opts.openPath?.(s.path); } }, ico('paper', 'ic-s'), s.title))));
    }
    return el;
  }
  // Rend le Markdown de la réponse ; en mode code, ajoute « Appliquer » et « Copier » sur chaque bloc.
  function fill(body, m) {
    const { fragment } = renderMarkdown(m.content || '…', { path: opts.notePath || '', resolve: opts.resolve || (() => null) });
    body.replaceChildren(fragment);
    body.querySelectorAll('pre').forEach((pre, k) => {
      const text = pre.textContent.replace(/\n$/, '');
      const tools = h('div', { class: 'ai-code-tools' },
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => { navigator.clipboard?.writeText(text); toast(T('Copié')); } }, ico('copy', 'ic-s'), T('Copier')));
      if (m.target && code && m.done && mode === 'code') {
        const applied = m.applied === k;
        tools.prepend(h('button', { class: `btn ${applied ? 'ghost' : 'primary'} small`, type: 'button', 'data-ai-apply': '', disabled: applied, onclick: () => applyBlock(m, k, text) }, ico(applied ? 'check' : 'code', 'ic-s'), applied ? T('Appliqué') : m.target === 'selection' ? T('Remplacer la sélection') : T('Appliquer au fichier')));
      }
      pre.after(tools);
    });
  }
  function applyBlock(m, k, text) {
    try {
      const out = code.apply(text, m.target === 'selection' ? m.range : null);
      m.applied = k;
      SS.set(key(), msgs);
      draw();
      toast(T('Appliqué : +{plus} −{minus} lignes (Ctrl+Z annule)', { plus: out?.plus ?? 0, minus: out?.minus ?? 0 }), { ms: 4000 });
    } catch (e) { toast(T(e.message), { err: true }); }
  }

  function draw() {
    list.replaceChildren();
    if (ready === false) {
      list.append(h('div', { class: 'ai-empty' }, ico('sparkles', 'ic-l'),
        h('p', { text: T('Le chatbot IA n\'est pas activé.') }),
        h('p', { class: 'muted', text: T('Choisis un fournisseur (Ollama, OpenAI…) et active le chatbot dans Réglages › Paramètres supplémentaires.') }),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { close(); opts.go?.('/settings/plus'); } }, ico('gears', 'ic-s'), T('Ouvrir les réglages'))));
      input.disabled = true; send.disabled = true;
      return;
    }
    input.disabled = false; send.disabled = Boolean(busy);
    if (!msgs.length) {
      list.append(h('div', { class: 'ai-empty' }, ico('sparkles', 'ic-l'),
        h('p', { text: mode === 'code' ? T('Je peux expliquer ce fichier, le corriger ou le modifier pour toi.') : T('Pose-moi une question : je cherche dans tes notes.') }),
        h('div', { class: 'ai-suggest' }, ...SUGGEST[mode].map((s) => h('button', { class: 'chip', type: 'button', onclick: () => { input.value = s; ask(); } }, s)))));
      return;
    }
    msgs.forEach((m, i) => list.append(bubble(m, i)));
    list.scrollTop = list.scrollHeight;
  }

  async function ask() {
    const text = input.value.trim();
    if (!text || busy || ready === false) return;
    input.value = ''; grow();
    const ctx = {};
    let range = null;
    if (mode === 'code') {
      const sel = code.getSelection();
      ctx.path = code.path; ctx.language = code.language || ''; ctx.content = code.getContent();
      if (sel?.text?.trim()) { ctx.selection = sel.text; range = { from: sel.from, to: sel.to, text: sel.text }; }
    } else if (opts.notePath) ctx.path = opts.notePath;
    msgs.push({ role: 'user', content: text });
    const answer = { role: 'assistant', content: '', sources: [], done: false, range };
    msgs.push(answer);
    draw();
    const ctrl = new AbortController();
    busy = ctrl; stop.hidden = false; send.disabled = true;
    const el = () => list.querySelector(`.ai-msg[data-i="${msgs.indexOf(answer)}"] .ai-text`);
    let raf = 0;
    const paint = () => { raf = 0; const b = el(); if (b) { fill(b, answer); list.scrollTop = list.scrollHeight; } };
    try {
      const res = await fetch('/api/v1/ai/chat', {
        method: 'POST', credentials: 'same-origin', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'X-ABM': '1' },
        body: JSON.stringify({ mode, context: ctx, messages: msgs.filter((m) => !m.error && m !== answer).map((m) => ({ role: m.role, content: m.content })) }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        if (j.error === 'chat_off') { ready = false; msgs.splice(-2); draw(); return; }
        throw Object.assign(new Error(j.message || T('Erreur {status}', { status: res.status })), { detail: j.detail });
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) !== -1) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line) continue;
          const o = JSON.parse(line);
          if (o.type === 'meta') { answer.sources = o.sources || []; answer.target = o.target || null; }
          else if (o.type === 'delta') { answer.content += o.text; if (!raf) raf = requestAnimationFrame(paint); }
          else if (o.type === 'error') throw Object.assign(new Error(o.message), { detail: o.detail });
        }
      }
      answer.done = true;
      if (!answer.content.trim()) answer.content = T('(pas de réponse)');
    } catch (e) {
      if (ctrl.signal.aborted) { answer.done = true; answer.content += answer.content ? `\n\n_${T('(arrêté)')}_` : T('(arrêté)'); }
      else { answer.error = e.message || T('Erreur'); answer.detail = e.detail || ''; answer.done = true; }
    } finally {
      cancelAnimationFrame(raf);
      busy = null; stop.hidden = true;
      SS.set(key(), msgs.filter((m) => m.done !== false));
      draw();
      if (!matchMedia('(pointer: coarse)').matches) input.focus();
    }
  }

  const grow = () => { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 160)}px`; };
  input.addEventListener('input', grow);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(); }
  });
  send.addEventListener('click', ask);
  stop.addEventListener('click', () => busy?.abort());
  const onKey = (e) => { if (e.key === 'Escape' && !e.defaultPrevented && box.contains(document.activeElement)) { e.preventDefault(); close(); } };
  document.addEventListener('keydown', onKey);

  function close({ keepFocus = false } = {}) {
    if (busy) busy.abort();
    document.removeEventListener('keydown', onKey);
    box.remove();
    document.body.classList.remove('ai-open');
    if (panel?.box === box) panel = null;
    if (!keepFocus) prevFocus?.focus?.({ preventScroll: true });
  }
  panel = { box, close, code: mode === 'code' ? code : null };
  document.body.append(box);
  document.body.classList.add('ai-open');
  head(); draw();
  if (opts.prompt) { input.value = opts.prompt; grow(); }
  if (!matchMedia('(pointer: coarse)').matches) input.focus();
  api('GET', '/api/v1/ai').then((st) => { ready = Boolean(st.chat); draw(); }).catch(() => { ready = false; draw(); });
}
