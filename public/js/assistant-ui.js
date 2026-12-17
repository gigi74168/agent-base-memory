// Assistant de code, dans un panneau à droite de l'éditeur (en plein écran sur téléphone).
// Il travaille sur le dossier du fichier ouvert : il voit le fichier (ou la sélection) et les fichiers voisins,
// peut en lire d'autres, et propose de modifier ou créer plusieurs fichiers d'un coup.
// Chaque fichier proposé a « Appliquer » et « Voir les changements » ; « Tout appliquer » écrit tout.
// Sur le fichier ouvert, l'application passe par l'éditeur (Ctrl+Z annule).
// Le chatbot sur les notes a sa propre page : /chat (voir chat-page.js).
import { T } from './i18n.js';
import { h, ico, toast } from './ui.js';
import { api, notes as notesApi, files as filesApi } from './api.js';
import { renderMarkdown } from './md.js';
import { revealWords } from './ai-reveal.js';
import { streamChat, codeBlocks, lineDiff, diffView } from './ai-stream.js';
import { thinking, thoughtView, stepsFor } from './ai-thinking.js';

let panel = null;
const SS = {
  get: (k) => { try { return JSON.parse(sessionStorage.getItem(k)) || []; } catch { return []; } },
  set: (k, v) => { try { sessionStorage.setItem(k, JSON.stringify(v.slice(-30))); } catch { /* plein */ } },
};
const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const nameOf = (p) => p.split('/').pop();

export function assistantOpen() { return Boolean(panel); }
export function closeAssistant() { panel?.close(); }
// le fichier ouvert change : l'assistant ne peut plus l'appliquer
export function closeCodeAssistant() { if (panel) panel.close({ keepFocus: true }); }

// opts : { code, resolve, go, exists(path), onChanged(), prompt }
// code : { path, language, getContent(), getSelection() -> { from, to, text }, apply(text, range) }
export function openAssistant(opts = {}) {
  if (panel) panel.close({ keepFocus: true });
  const code = opts.code;
  if (!code) return;
  const folder = dirOf(code.path);
  const key = `abm-ai-code:${code.path}`;
  let msgs = SS.get(key);
  let busy = null; // AbortController de la réponse en cours
  let ready = null; // l'IA est-elle disponible ? (false, 'denied' ou true)
  const base = new Map(); // contenu actuel des fichiers visés (null : nouveau fichier)
  const prevFocus = document.activeElement;

  const list = h('div', { class: 'ai-msgs', role: 'log', 'aria-live': 'polite' });
  const input = h('textarea', { class: 'input ai-input', rows: 1, placeholder: T('Demande une modification ou pose une question…'), 'aria-label': T('Message pour l\'assistant') });
  const send = h('button', { class: 'btn primary ai-send', type: 'button', 'aria-label': T('Envoyer'), title: T('Envoyer (Entrée)') }, ico('arrow-up'));
  const stop = h('button', { class: 'btn ai-stop', type: 'button', hidden: true }, ico('cross', 'ic-s'), T('Arrêter'));
  const sub = h('div', { class: 'ai-sub' }, ico('folder', 'ic-s'), h('span', { text: folder || T('racine') }), h('span', { class: 'ai-sub-sep', text: '·' }), h('span', { text: nameOf(code.path) }));
  const wide = h('button', { class: 'icon-btn only-desktop', type: 'button', title: T('Agrandir'), 'aria-label': T('Agrandir le panneau'), 'aria-pressed': 'false' }, ico('multiples-screens'));
  const box = h('section', { class: 'ai-panel ai-code', role: 'dialog', 'aria-label': T('Assistant de code') },
    h('header', { class: 'ai-head' },
      h('div', { class: 'ai-title' }, ico('sparkles'), h('div', {}, h('h2', { text: T('Assistant de code') }), sub)),
      wide,
      h('button', { class: 'icon-btn', type: 'button', title: T('Nouvelle discussion'), 'aria-label': T('Nouvelle discussion'), 'data-ai-new': '', onclick: () => { if (busy) busy.abort(); msgs = []; SS.set(key, msgs); draw(); input.focus(); } }, ico('plus')),
      h('button', { class: 'icon-btn', type: 'button', title: T('Fermer'), 'aria-label': T('Fermer l\'assistant'), onclick: () => close() }, ico('cross'))),
    list,
    h('footer', { class: 'ai-foot' }, h('div', { class: 'ai-compose' }, input, send), stop));
  const setWide = (on) => {
    box.classList.toggle('wide', on); wide.setAttribute('aria-pressed', String(on));
    try { localStorage.setItem('abm-ai-wide', on ? '1' : ''); } catch { /* */ }
  };
  wide.onclick = () => setWide(!box.classList.contains('wide'));
  try { if (localStorage.getItem('abm-ai-wide')) setWide(true); } catch { /* */ }

  const SUGGEST = [T('Explique ce code'), T('Trouve les bugs et corrige-les'), T('Ajoute des tests pour ce fichier'), T('Découpe ce fichier en plusieurs fichiers')];

  // chemin complet d'un fichier proposé (« main.js » tout court : dans le dossier du fichier ouvert)
  const fullPath = (p) => {
    if (!p) return code.path;
    p = p.replace(/^\/+/, '');
    if (p === code.path || opts.exists?.(p) || !folder || p.startsWith(`${folder}/`)) return p;
    return opts.exists?.(`${folder}/${p}`) || !p.includes('/') ? `${folder}/${p}` : p;
  };
  async function current(p) {
    if (p === code.path) return code.getContent();
    if (base.has(p)) return base.get(p);
    let text = null;
    try { text = (/\.md$/i.test(p) ? await notesApi.get(p) : await filesApi.get(p)).content ?? null; } catch { text = null; }
    base.set(p, text);
    return text;
  }
  const fileBlocks = (m) => codeBlocks(m.content).map((b, k) => ({ ...b, k })).filter((b) => b.path);

  function bubble(m, i) {
    const el = h('div', { class: `ai-msg ${m.role}${m.error ? ' err' : ''}`, 'data-i': i });
    if (m.role === 'user') { el.append(h('div', { class: 'ai-text', text: m.content })); return el; }
    if (m.error) { el.append(h('div', { class: 'ai-text', text: T(m.error) }), m.detail ? h('div', { class: 'ai-detail', text: m.detail }) : ''); return el; }
    if (m.live) el.append(m.live.el);
    else if (m.thought) el.append(thoughtView(m.thought));
    if (!m.thought && !m.live && m.reads?.length) el.append(h('div', { class: 'ai-reads' }, ico('paper', 'ic-s'), h('span', { text: T('A lu : {files}', { files: m.reads.map(nameOf).join(', ') }) })));
    const body = h('div', { class: 'ai-text md' });
    fill(body, m);
    el.append(body);
    const pending = m.done ? fileBlocks(m).filter((b) => !(m.applied || []).includes(b.k)) : [];
    if (pending.length > 1) {
      el.append(h('div', { class: 'ai-apply-all' }, h('button', { class: 'btn primary', type: 'button', 'data-ai-apply-all': '', onclick: (e) => applyAll(m, pending, e.currentTarget) }, ico('check', 'ic-s'), T('Tout appliquer ({n} fichiers)', { n: pending.length }))));
    }
    return el;
  }

  // Rend le Markdown de la réponse ; chaque bloc de code a ses boutons.
  function fill(body, m) {
    body.hidden = !m.content && m.done === false; // pendant la réflexion, seul le bloc « Réfléchit » se voit
    if (body.hidden) return body.replaceChildren();
    const { fragment } = renderMarkdown(m.content || '…', { path: code.path, resolve: opts.resolve || (() => null) });
    body.replaceChildren(fragment);
    revealWords(body, m, m.done === false);
    const blocks = codeBlocks(m.content);
    body.querySelectorAll('pre').forEach((pre, k) => {
      const blk = blocks[k] || { code: pre.textContent.replace(/\n$/, ''), path: null };
      const text = blk.code;
      const tools = h('div', { class: 'ai-code-tools' },
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => { navigator.clipboard?.writeText(text); toast(T('Copié')); } }, ico('copy', 'ic-s'), T('Copier')));
      const applied = (m.applied || []).includes(k);
      if (m.done && (blk.path || m.target)) {
        const target = blk.path ? fullPath(blk.path) : code.path;
        const sel = !blk.path && m.target === 'selection';
        const label = applied ? T('Appliqué') : sel ? T('Remplacer la sélection') : blk.path ? T('Appliquer') : T('Appliquer au fichier');
        tools.prepend(h('button', { class: `btn ${applied ? 'ghost' : 'primary'} small`, type: 'button', 'data-ai-apply': target, disabled: applied, onclick: (e) => applyOne(m, k, target, text, sel, e.currentTarget) }, ico(applied ? 'check' : 'code', 'ic-s'), label));
        if (!sel) {
          const diffBtn = h('button', { class: 'btn ghost small', type: 'button', 'data-ai-diff': '', 'aria-expanded': 'false' }, ico('eye', 'ic-s'), T('Voir les changements'));
          let shown = null;
          diffBtn.onclick = async () => {
            if (shown) { shown.remove(); shown = null; diffBtn.setAttribute('aria-expanded', 'false'); return; }
            shown = diffView(lineDiff(await current(target) ?? '', text));
            tools.after(shown); diffBtn.setAttribute('aria-expanded', 'true');
          };
          tools.append(diffBtn);
          if (blk.path) {
            const stat = h('span', { class: 'ai-file-stat' });
            pre.before(h('div', { class: 'ai-file-head', 'data-ai-file': target }, ico('code', 'ic-s'), h('b', { text: target }), stat));
            if (!applied) {
              current(target).then((before) => {
                if (before == null) { stat.replaceChildren(h('span', { class: 'badge ok', text: T('nouveau') })); return; }
                const d = lineDiff(before, text);
                stat.replaceChildren(h('span', { class: 'add', text: `+${d.plus}` }), ' ', h('span', { class: 'del', text: `−${d.minus}` }));
              }).catch(() => {});
            }
          }
        }
      }
      pre.after(tools);
    });
  }

  async function write(target, text) {
    if (target === code.path) return { ...(code.apply(text, null) || {}), created: false };
    const before = await current(target);
    if (/\.md$/i.test(target)) await notesApi.put(target, text);
    else await filesApi.put(target, text.endsWith('\n') ? text : `${text}\n`);
    base.set(target, text);
    return { ...lineDiff(before ?? '', text), created: before == null };
  }
  async function applyOne(m, k, target, text, sel, btn) {
    btn.disabled = true;
    try {
      const out = sel ? (code.apply(text, m.range) || {}) : await write(target, text);
      m.applied = [...new Set([...(m.applied || []), k])];
      SS.set(key, msgs);
      if (target !== code.path) opts.onChanged?.();
      draw();
      toast(target === code.path
        ? T('Appliqué : +{plus} −{minus} lignes (Ctrl+Z annule)', { plus: out.plus ?? 0, minus: out.minus ?? 0 })
        : out.created ? T('Fichier créé : {name}', { name: target }) : T('Enregistré : {name} (+{plus} −{minus})', { name: target, plus: out.plus ?? 0, minus: out.minus ?? 0 }), { ms: 4000 });
    } catch (e) { btn.disabled = false; toast(T(e.message), { err: true }); }
  }
  async function applyAll(m, blocks, btn) {
    btn.disabled = true;
    let ok = 0;
    for (const b of blocks) {
      try { await write(fullPath(b.path), b.code); m.applied = [...new Set([...(m.applied || []), b.k])]; ok++; } catch (e) { toast(`${fullPath(b.path)} : ${T(e.message)}`, { err: true, ms: 5000 }); }
    }
    SS.set(key, msgs);
    opts.onChanged?.();
    draw();
    if (ok) toast(T('{n} fichiers enregistrés', { n: ok }), { ms: 4000 });
  }

  function draw() {
    list.replaceChildren();
    if (ready === false || ready === 'denied') {
      list.append(h('div', { class: 'ai-empty' }, ico('sparkles', 'ic-l'),
        ...(ready === 'denied'
          ? [h('p', { text: T('Le propriétaire ne t\'a pas donné accès à l\'IA.') })]
          : [h('p', { text: T('Le chatbot IA n\'est pas activé.') }),
            h('p', { class: 'muted', text: T('Choisis un fournisseur (Ollama, OpenAI…) et active le chatbot dans Réglages › Paramètres supplémentaires.') }),
            h('button', { class: 'btn primary', type: 'button', onclick: () => { close(); opts.go?.('/settings/plus'); } }, ico('gears', 'ic-s'), T('Ouvrir les réglages'))])));
      input.disabled = true; send.disabled = true;
      return;
    }
    input.disabled = false; send.disabled = Boolean(busy);
    if (!msgs.length) {
      list.append(h('div', { class: 'ai-empty' }, ico('sparkles', 'ic-l'),
        h('p', { text: T('Je travaille dans le dossier {folder} : je lis tes fichiers, je corrige, et je peux créer ou modifier plusieurs fichiers d\'un coup.', { folder: folder || T('racine') }) }),
        h('div', { class: 'ai-suggest' }, ...SUGGEST.map((s) => h('button', { class: 'chip', type: 'button', onclick: () => { input.value = s; ask(); } }, s)))));
      return;
    }
    msgs.forEach((m, i) => list.append(bubble(m, i)));
    list.scrollTop = list.scrollHeight;
  }

  async function ask() {
    const text = input.value.trim();
    if (!text || busy || ready === false || ready === 'denied') return;
    input.value = ''; grow();
    const sel = code.getSelection();
    const ctx = { path: code.path, language: code.language || '', content: code.getContent(), folder };
    let range = null;
    if (sel?.text?.trim()) { ctx.selection = sel.text; range = { from: sel.from, to: sel.to, text: sel.text }; }
    base.clear();
    msgs.push({ role: 'user', content: text });
    const think = thinking();
    const st = stepsFor('code', { target: code.path });
    think.step(st.start());
    const answer = { role: 'assistant', content: '', done: false, range, reads: [], live: think };
    msgs.push(answer);
    draw();
    const ctrl = new AbortController();
    busy = ctrl; stop.hidden = false; send.disabled = true;
    const el = () => list.querySelector(`.ai-msg[data-i="${msgs.indexOf(answer)}"] .ai-text`);
    let raf = 0; let wrote = false;
    const paint = () => { raf = 0; const b = el(); if (b) { fill(b, answer); list.scrollTop = list.scrollHeight; } };
    try {
      await streamChat({
        mode: 'code', context: ctx, signal: ctrl.signal,
        messages: msgs.filter((m) => !m.error && m !== answer).map((m) => ({ role: m.role, content: m.content })),
        on: {
          meta: (o) => { answer.target = o.target || null; think.step(st.meta(o)); },
          delta: (t) => { if (!wrote) { wrote = true; think.step(st.write()); } answer.content += t; if (!raf) raf = requestAnimationFrame(paint); },
          read: (o) => { answer.content = ''; wrote = false; think.step(st.read(o)); answer.reads.push(...(o.read || [])); draw(); },
          search: () => { answer.content = ''; wrote = false; draw(); },
        },
      });
      answer.done = true;
      if (!answer.content.trim()) answer.content = T('(pas de réponse)');
    } catch (e) {
      if (ctrl.signal.aborted) { answer.done = true; answer.content += answer.content ? `\n\n_${T('(arrêté)')}_` : T('(arrêté)'); }
      else if (e.code === 'chat_off' || e.code === 'ai_denied') { ready = e.code === 'ai_denied' ? 'denied' : false; msgs.splice(-2); }
      else { answer.error = e.message || T('Erreur'); answer.detail = e.detail || ''; answer.done = true; }
    } finally {
      cancelAnimationFrame(raf);
      answer.thought = think.done({ stopped: ctrl.signal.aborted }); delete answer.live;
      busy = null; stop.hidden = true;
      SS.set(key, msgs.filter((m) => m.done !== false).map(({ live, ...m }) => m));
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
  panel = { box, close, code };
  document.body.append(box);
  document.body.classList.add('ai-open');
  draw();
  if (opts.prompt) { input.value = opts.prompt; grow(); }
  if (!matchMedia('(pointer: coarse)').matches) input.focus();
  api('GET', '/api/v1/ai').then((st) => { ready = st.denied ? 'denied' : Boolean(st.chat); draw(); }).catch(() => { ready = false; draw(); });
}
