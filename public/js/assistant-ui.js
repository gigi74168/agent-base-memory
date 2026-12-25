// Assistant de code, dans un panneau à droite de l'éditeur (en plein écran sur téléphone).
// Il travaille sur le dossier du fichier ouvert : il voit le fichier (ou la sélection) et les fichiers voisins,
// peut en lire d'autres, et propose de modifier ou créer plusieurs fichiers d'un coup.
// Chaque fichier proposé a « Appliquer » et « Voir les changements » ; « Tout appliquer » écrit tout.
// Sur le fichier ouvert, l'application passe par l'éditeur (Ctrl+Z annule).
// Le chatbot sur les notes a sa propre page : /chat (voir chat-page.js).
// v0.17.8 : un vrai assistant. Il voit les numéros de ligne et peut ne changer que quelques lignes
// (blocs « file=… lines=12-18 » ou « after=12 »), il cherche sur le web (doc, erreurs) quand c'est prêt,
// on peut lui ajouter des fichiers du dossier, et les discussions sont gardées (historique par dossier).
// v0.18.5 : il a des outils (lire, chercher, modifier, vérifier) et regarde l'aperçu des pages qu'il fait
// (voir ai-preview.js et src/code-tools.js) ; ce qu'il propose s'applique toujours ici.
import { T } from './i18n.js';
import { h, ico, toast } from './ui.js';
import { api, notes as notesApi, files as filesApi } from './api.js';
import { renderMarkdown } from './md.js';
import { revealWords } from './ai-reveal.js';
import { streamChat, codeBlocks, lineDiff, diffView, applyLineEdits } from './ai-stream.js';
import { thinking, thoughtView, stepsFor } from './ai-thinking.js';
import { webLinks } from './ai-web.js';
import { composerPanel } from './composer.js';
import { previewDock, toolStep, lookStep, lookResult } from './ai-preview.js';

let panel = null;
// Discussions de l'assistant de code, gardées sur cet appareil (40 au plus, les plus récentes d'abord).
const CONVS = 'abm-code-convs';
export const codeConvs = {
  all() { try { const v = JSON.parse(localStorage.getItem(CONVS)); return Array.isArray(v) ? v : []; } catch { return []; } },
  save(list) { try { localStorage.setItem(CONVS, JSON.stringify(list.slice(0, 40))); } catch { /* plein */ } },
  put(c) { this.save([c, ...this.all().filter((x) => x.id !== c.id)]); },
  remove(id) { this.save(this.all().filter((x) => x.id !== id)); },
};
const newId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const lineOf = (text, pos) => String(text).slice(0, pos).split('\n').length;
const ago = (t) => {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return T('à l\'instant');
  if (s < 3600) return T('il y a {n} min', { n: Math.round(s / 60) });
  if (s < 86400) return T('il y a {n} h', { n: Math.round(s / 3600) });
  return new Date(t).toLocaleDateString();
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
  // la dernière discussion sur ce fichier reprend là où on l'a laissée
  let conv = codeConvs.all().find((c) => c.path === code.path) || { id: newId(), path: code.path, folder, title: '', at: Date.now(), msgs: [] };
  let msgs = conv.msgs || [];
  const persist = () => {
    conv.msgs = msgs.filter((m) => m.done !== false).map(({ live, ...m }) => m).slice(-40);
    if (!conv.msgs.length) return;
    conv.title = conv.title || (conv.msgs.find((m) => m.role === 'user')?.content || '').slice(0, 70);
    conv.at = Date.now();
    codeConvs.put(conv);
  };
  const pinned = new Set(); // fichiers ajoutés au contexte à la main
  let webReady = false;
  let webOn = (() => { try { return localStorage.getItem('abm-code-web') !== '0'; } catch { return true; } })();
  let busy = null; // AbortController de la réponse en cours
  let ready = null; // l'IA est-elle disponible ? (false, 'denied' ou true)
  const base = new Map(); // contenu actuel des fichiers visés (null : nouveau fichier)
  const prevFocus = document.activeElement;

  const list = h('div', { class: 'ai-msgs', role: 'log', 'aria-live': 'polite' });
  const input = h('textarea', { class: 'input ai-input', rows: 1, placeholder: T('Demande une modification ou pose une question…'), 'aria-label': T('Message pour l\'assistant') });
  const send = h('button', { class: 'ai-send', type: 'button', 'aria-label': T('Envoyer'), title: T('Envoyer (Entrée)') }, ico('arrow-up'));
  const stop = h('button', { class: 'ai-stop', type: 'button', hidden: true, 'aria-label': T('Arrêter'), title: T('Arrêter') }, ico('stop'));
  const sub = h('div', { class: 'ai-sub' }, ico('folder', 'ic-s'), h('span', { text: folder || T('racine') }), h('span', { class: 'ai-sub-sep', text: '·' }), h('span', { text: nameOf(code.path) }));
  const SUGGEST = [T('Explique ce code'), T('Trouve les bugs et corrige-les'), T('Ajoute des tests pour ce fichier'), T('Découpe ce fichier en plusieurs fichiers')];
  const history = h('div', { class: 'ai-history', 'data-ai-history-list': '', hidden: true });
  const ctxBar = h('div', { class: 'ai-ctx', 'data-ai-ctx': '' });
  const look = previewDock(); // hors de la liste : un cadre déplacé dans la page se rechargerait
  // v0.17.8 : façon de travailler (menu « mode » de la nouvelle zone de message)
  const MODES = [
    { value: 'edit', icon: 'code', label: T('Proposer'), desc: T('Propose les modifications, tu les appliques') },
    { value: 'auto', icon: 'bolt', label: T('Auto'), desc: T('Applique tout seul ses modifications (Ctrl+Z annule)') },
    { value: 'plan', icon: 'list', label: T('Plan d\'abord'), desc: T('Explique son plan avant d\'écrire du code') },
    { value: 'ask', icon: 'message', label: T('Question'), desc: T('Répond sans toucher aux fichiers') },
  ];
  let codeMode = (() => { try { const v = localStorage.getItem('abm-code-mode'); return MODES.some((m) => m.value === v) ? v : 'edit'; } catch { return 'edit'; } })();
  const cpanel = composerPanel({
    input, send, stop, cls: 'ai-composer', tab: [ctxBar], storeKey: 'abm-code-model', model: true,
    plus: () => [
      { section: T('Contexte') },
      { label: T('Ajouter un fichier du dossier'), icon: 'paperclip', run: () => pickFile(ctxBar.querySelector('[data-ai-ctx-add]') || ctxBar) },
      { label: T('Nouvelle discussion'), icon: 'plus', run: () => startNew() },
      '-',
      { section: T('Demandes rapides') },
      ...SUGGEST.map((t) => ({ label: t, icon: 'sparkles', run: () => { input.value = t; ask(); } })),
    ],
    mode: { label: T('Façon de travailler'), value: codeMode, options: MODES, onChange: (v) => { codeMode = v; try { localStorage.setItem('abm-code-mode', v); } catch { /* */ } } },
  });
  const wide = h('button', { class: 'icon-btn only-desktop', type: 'button', title: T('Agrandir'), 'aria-label': T('Agrandir le panneau'), 'aria-pressed': 'false' }, ico('multiples-screens'));
  const box = h('section', { class: 'ai-panel ai-code', role: 'dialog', 'aria-label': T('Assistant de code') },
    h('header', { class: 'ai-head' },
      h('div', { class: 'ai-title' }, ico('sparkles'), h('div', {}, h('h2', { text: T('Assistant de code') }), sub)),
      wide,
      h('button', { class: 'icon-btn', type: 'button', title: T('Discussions'), 'aria-label': T('Discussions précédentes'), 'aria-expanded': 'false', 'data-ai-history': '', onclick: (e) => toggleHistory(e.currentTarget) }, ico('clock')),
      h('button', { class: 'icon-btn', type: 'button', title: T('Nouvelle discussion'), 'aria-label': T('Nouvelle discussion'), 'data-ai-new': '', onclick: () => startNew() }, ico('plus')),
      h('button', { class: 'icon-btn', type: 'button', title: T('Fermer'), 'aria-label': T('Fermer l\'assistant'), onclick: () => close() }, ico('cross'))),
    history,
    list,
    look.el,
    h('footer', { class: 'ai-foot' }, cpanel.el));
  const setWide = (on) => {
    box.classList.toggle('wide', on); wide.setAttribute('aria-pressed', String(on));
    try { localStorage.setItem('abm-ai-wide', on ? '1' : ''); } catch { /* */ }
  };
  wide.onclick = () => setWide(!box.classList.contains('wide'));
  try { if (localStorage.getItem('abm-ai-wide')) setWide(true); } catch { /* */ }


  // chemin complet d'un fichier proposé (« main.js » tout court : dans le dossier du fichier ouvert)
  const fullPath = (p) => {
    if (!p) return code.path;
    p = p.replace(/^\/+/, '');
    if (p === code.path || opts.exists?.(p) || !folder || p.startsWith(`${folder}/`)) return p;
    return opts.exists?.(`${folder}/${p}`) || !p.includes('/') ? `${folder}/${p}` : p;
  };
  const vers = new Map(); // version lue de chaque fichier
  async function current(p) {
    if (p === code.path) return code.getContent();
    if (base.has(p)) return base.get(p);
    let text = null;
    try {
      const r = /\.md$/i.test(p) ? await notesApi.get(p) : await filesApi.get(p);
      text = r.content ?? null;
      if (r.version) vers.set(p, r.version);
    } catch { text = null; }
    base.set(p, text);
    return text;
  }
  // blocs qui s'appliquent : un fichier entier (file=) ou quelques lignes (lines= / after=)
  // (un bloc « SEARCH/REPLACE » brut ou écarté par le serveur ne s'applique pas : il écrirait ses repères dans le fichier)
  const fits = (b) => (b.path || b.range) && !b.edits && !b.refused;
  const fileBlocks = (m) => codeBlocks(m.content).map((b, k) => ({ ...b, k })).filter(fits);
  const targetOf = (b) => (b.path ? fullPath(b.path) : code.path);
  const rangeLabel = (r) => (r.after != null ? T('après la ligne {n}', { n: r.after }) : r.from === r.to ? T('ligne {n}', { n: r.from }) : T('lignes {from}–{to}', { from: r.from, to: r.to }));
  // le fichier ouvert : on ne remplace que la partie qui change (Ctrl+Z annule, l'éditeur va aux lignes)
  function applyToOpen(next) {
    const cur = code.getContent();
    let a = 0;
    while (a < cur.length && a < next.length && cur[a] === next[a]) a++;
    let z = 0;
    while (z < cur.length - a && z < next.length - a && cur[cur.length - 1 - z] === next[next.length - 1 - z]) z++;
    return code.apply(next.slice(a, next.length - z), { from: a, to: cur.length - z, text: cur.slice(a, cur.length - z) });
  }
  // texte du fichier après quelques modifications de lignes (en tenant compte de celles déjà appliquées)
  async function withLines(m, target, blocks) {
    const before = await current(target);
    if (before == null) throw new Error(T('Fichier introuvable : {name}', { name: target }));
    const done = m.lineDone?.[target] || [];
    return { before, ...applyLineEdits(before, blocks.map((b) => ({ range: b.range, code: b.code, k: b.k, sum: b.sum })), done) };
  }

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
      el.append(h('div', { class: 'ai-apply-all' }, h('button', { class: 'btn primary', type: 'button', 'data-ai-apply-all': '', onclick: (e) => applyAll(m, pending, e.currentTarget) }, ico('check', 'ic-s'), new Set(pending.map(targetOf)).size > 1 ? T('Tout appliquer ({n} fichiers)', { n: new Set(pending.map(targetOf)).size }) : T('Tout appliquer ({n} modifications)', { n: pending.length }))));
    }
    return el;
  }

  // Rend le Markdown de la réponse ; chaque bloc de code a ses boutons.
  function fill(body, m) {
    body.hidden = !m.content && m.done === false; // pendant la réflexion, seul le bloc « Réfléchit » se voit
    if (body.hidden) return body.replaceChildren();
    const { fragment } = renderMarkdown(webLinks(m.content || '…', m.web), { path: code.path, resolve: opts.resolve || (() => null) });
    body.replaceChildren(fragment);
    revealWords(body, m, m.done === false);
    const blocks = codeBlocks(m.content);
    body.querySelectorAll('pre').forEach((pre, k) => {
      const blk = blocks[k] || { code: pre.textContent.replace(/\n$/, ''), path: null };
      const text = blk.code;
      const tools = h('div', { class: 'ai-code-tools' },
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => { navigator.clipboard?.writeText(text); toast(T('Copié')); } }, ico('copy', 'ic-s'), T('Copier')));
      const applied = (m.applied || []).includes(k);
      if (m.done && (blk.refused || blk.edits)) {
        tools.append(h('span', { class: 'muted ai-refused', 'data-ai-refused': '', text: blk.refused === 'partial' ? T('Pas appliqué : le code est incomplet.') : T('Pas appliqué : passage introuvable dans le fichier.') }));
      } else if (m.done && (blk.path || blk.range || m.target)) {
        const target = blk.path || blk.range ? targetOf(blk) : code.path;
        const sel = !blk.path && !blk.range && m.target === 'selection';
        const label = applied ? T('Appliqué') : sel ? T('Remplacer la sélection') : blk.range ? T('Appliquer ({where})', { where: rangeLabel(blk.range) }) : blk.path ? T('Appliquer') : T('Appliquer au fichier');
        tools.prepend(h('button', { class: `btn ${applied ? 'ghost' : 'primary'} small`, type: 'button', 'data-ai-apply': target, 'data-ai-lines': blk.range ? rangeLabel(blk.range) : null, disabled: applied, onclick: (e) => applyOne(m, k, blk, target, text, sel, e.currentTarget) }, ico(applied ? 'check' : 'code', 'ic-s'), label));
        if (!sel) {
          const preview = async () => (blk.range ? lineDiff(...(await withLines(m, target, [{ ...blk, k }]).then((r) => [r.before, r.text]))) : lineDiff(await current(target) ?? '', text));
          const diffBtn = h('button', { class: 'btn ghost small', type: 'button', 'data-ai-diff': '', 'aria-expanded': 'false' }, ico('eye', 'ic-s'), T('Voir les changements'));
          let shown = null;
          diffBtn.onclick = async () => {
            if (shown) { shown.remove(); shown = null; diffBtn.setAttribute('aria-expanded', 'false'); return; }
            try { shown = diffView(await preview()); } catch (ex) { toast(T(ex.message), { err: true }); return; }
            tools.after(shown); diffBtn.setAttribute('aria-expanded', 'true');
          };
          tools.append(diffBtn);
          if (blk.path || blk.range) {
            const stat = h('span', { class: 'ai-file-stat' });
            pre.before(h('div', { class: 'ai-file-head', 'data-ai-file': target }, ico('code', 'ic-s'), h('b', { text: target }),
              blk.range ? h('span', { class: 'ai-lines', 'data-ai-range': '', text: rangeLabel(blk.range) }) : '', stat));
            if (!applied) {
              (blk.range ? preview() : current(target).then((before) => (before == null ? null : lineDiff(before, text)))).then((d) => {
                if (d == null) { stat.replaceChildren(h('span', { class: 'badge ok', text: T('nouveau') })); return; }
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
    if (target === code.path) {
      const before = code.getContent();
      const next = before.endsWith('\n') && !text.endsWith('\n') ? `${text}\n` : text;
      applyToOpen(next);
      return { ...lineDiff(before, next), created: false };
    }
    const before = await current(target);
    if (/\r\n/.test(before || '') && !/\r\n/.test(text)) text = text.replace(/\n/g, '\r\n'); // fins de ligne Windows gardées
    // v0.20 : on écrit par-dessus la version lue ; si le fichier a changé entre-temps, le serveur refuse (rien n'est écrasé)
    const out = /\.md$/i.test(target)
      ? await notesApi.put(target, text, vers.get(target))
      : await filesApi.put(target, text.endsWith('\n') ? text : `${text}\n`, vers.get(target));
    if (out?.version) vers.set(target, out.version);
    base.set(target, text);
    return { ...lineDiff(before ?? '', text), created: before == null };
  }
  // quelques lignes d'un fichier : on calcule le nouveau texte, on l'écrit, on retient le décalage
  async function writeLines(m, target, blocks) {
    const r = await withLines(m, target, blocks);
    const out = await write(target, r.text);
    m.lineDone = { ...(m.lineDone || {}), [target]: [...(m.lineDone?.[target] || []), ...r.applied.map((x) => ({ range: x.range, delta: x.delta }))] };
    return out;
  }
  const doneToast = (target, out) => toast(target === code.path
    ? T('Appliqué : +{plus} −{minus} lignes (Ctrl+Z annule)', { plus: out.plus ?? 0, minus: out.minus ?? 0 })
    : out.created ? T('Fichier créé : {name}', { name: target }) : T('Enregistré : {name} (+{plus} −{minus})', { name: target, plus: out.plus ?? 0, minus: out.minus ?? 0 }), { ms: 4000 });
  async function applyOne(m, k, blk, target, text, sel, btn) {
    btn.disabled = true;
    try {
      const out = sel ? (code.apply(text, m.range) || {}) : blk.range ? await writeLines(m, target, [{ ...blk, k }]) : await write(target, text);
      m.applied = [...new Set([...(m.applied || []), k])];
      persist();
      if (target !== code.path) opts.onChanged?.();
      draw();
      doneToast(target, out);
    } catch (e) { btn.disabled = false; toast(T(e.message), { err: true }); }
  }
  async function applyAll(m, blocks, btn) {
    btn.disabled = true;
    let ok = 0;
    const byFile = new Map();
    for (const b of blocks) { const t = targetOf(b); if (!byFile.has(t)) byFile.set(t, []); byFile.get(t).push(b); }
    for (const [target, list] of byFile) {
      const lines = list.filter((b) => b.range);
      const whole = list.filter((b) => !b.range);
      try {
        for (const b of whole) await write(target, b.code);
        if (lines.length) await writeLines(m, target, lines);
        m.applied = [...new Set([...(m.applied || []), ...list.map((b) => b.k)])];
        ok++;
      } catch (e) { toast(`${target} : ${T(e.message)}`, { err: true, ms: 5000 }); }
    }
    persist();
    opts.onChanged?.();
    draw();
    if (ok) toast(T('{n} fichiers enregistrés', { n: ok }), { ms: 4000 });
  }

  // ---------- discussions ----------
  function startNew() {
    if (busy) busy.abort();
    persist();
    look.clear();
    conv = { id: newId(), path: code.path, folder, title: '', at: Date.now(), msgs: [] };
    msgs = conv.msgs;
    history.hidden = true;
    draw();
    input.focus();
  }
  function toggleHistory(btn) {
    history.hidden = !history.hidden;
    btn.setAttribute('aria-expanded', String(!history.hidden));
    if (!history.hidden) drawHistory();
  }
  function drawHistory() {
    const list = codeConvs.all().filter((c) => (c.folder ?? dirOf(c.path || '')) === folder);
    history.replaceChildren(h('div', { class: 'ai-history-head' }, h('b', { text: T('Discussions dans {folder}', { folder: folder || T('racine') }) }),
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => startNew() }, ico('plus', 'ic-s'), T('Nouvelle'))),
    ...(list.length ? list.map((c) => h('div', { class: `ai-history-item${c.id === conv.id ? ' on' : ''}`, 'data-ai-conv': c.id },
      h('button', { class: 'ai-history-open', type: 'button', onclick: () => { if (busy) busy.abort(); persist(); look.clear(); conv = c; msgs = c.msgs || []; history.hidden = true; draw(); } },
        h('span', { class: 'ai-history-title', text: c.title || T('Sans titre') }),
        h('small', { class: 'muted', text: `${nameOf(c.path || '')} · ${ago(c.at)} · ${T('{n} messages', { n: (c.msgs || []).length })}` })),
      h('button', { class: 'icon-btn small', type: 'button', title: T('Supprimer'), 'aria-label': T('Supprimer la discussion'), 'data-ai-conv-del': '', onclick: () => {
        codeConvs.remove(c.id);
        if (c.id === conv.id) { conv = { id: newId(), path: code.path, folder, title: '', at: Date.now(), msgs: [] }; msgs = conv.msgs; draw(); }
        drawHistory();
      } }, ico('trash', 'ic-s'))))
      : [h('p', { class: 'muted', text: T('Pas encore de discussion ici.') })]));
  }

  // ---------- contexte : fichier, sélection, fichiers ajoutés, web ----------
  function drawCtx() {
    const sel = code.getSelection?.();
    const content = code.getContent();
    const selTxt = sel?.text?.trim() ? T('{name} · lignes {from}–{to}', { name: nameOf(code.path), from: lineOf(content, sel.from), to: lineOf(content, sel.to) }) : nameOf(code.path);
    const chips = [h('span', { class: 'chip ai-ctx-chip on', title: code.path, 'data-ai-ctx-file': '' }, ico('code', 'ic-s'), h('span', { text: selTxt }))];
    for (const p of pinned) {
      chips.push(h('span', { class: 'chip ai-ctx-chip', title: p, 'data-ai-ctx-pin': p }, ico('paper', 'ic-s'), h('span', { text: nameOf(p) }),
        h('button', { type: 'button', class: 'chip-x', 'aria-label': T('Retirer {name}', { name: nameOf(p) }), onclick: () => { pinned.delete(p); drawCtx(); } }, ico('cross', 'ic-s'))));
    }
    const add = h('button', { class: 'chip ai-ctx-add', type: 'button', 'data-ai-ctx-add': '', title: T('Ajouter un fichier du dossier'), 'aria-expanded': 'false' }, ico('paperclip', 'ic-s'), h('span', { text: T('Fichier') }));
    add.onclick = () => pickFile(add);
    chips.push(add);
    if (webReady) {
      const web = h('button', { class: `chip ai-ctx-web${webOn ? ' on' : ''}`, type: 'button', 'aria-pressed': String(webOn), 'data-ai-ctx-web': '', title: webOn ? T('L\'assistant peut chercher sur le web') : T('Recherche web coupée') }, ico('globe', 'ic-s'), h('span', { text: T('Web') }));
      web.onclick = () => { webOn = !webOn; try { localStorage.setItem('abm-code-web', webOn ? '1' : '0'); } catch { /* */ } drawCtx(); };
      chips.push(web);
    }
    ctxBar.replaceChildren(...chips);
  }
  function pickFile(btn) {
    ctxBar.querySelector('.ai-ctx-menu')?.remove();
    const files = (opts.listFolder?.(folder) || []).filter((p) => p !== code.path && !pinned.has(p)).slice(0, 60);
    const menu = h('div', { class: 'ai-ctx-menu', role: 'menu' }, ...(files.length ? files.map((p) => h('button', { type: 'button', role: 'menuitem', 'data-ai-ctx-pick': p, onclick: () => { pinned.add(p); menu.remove(); drawCtx(); } }, ico('paper', 'ic-s'), h('span', { text: p.slice(folder ? folder.length + 1 : 0) })))
      : [h('p', { class: 'muted', text: T('Aucun autre fichier dans ce dossier.') })]));
    btn.setAttribute('aria-expanded', 'true');
    ctxBar.append(menu);
    const off = (e) => { if (!menu.contains(e.target) && e.target !== btn) { menu.remove(); btn.setAttribute('aria-expanded', 'false'); document.removeEventListener('pointerdown', off, true); } };
    setTimeout(() => document.addEventListener('pointerdown', off, true));
  }

  function draw() {
    drawCtx();
    list.replaceChildren();
    if (ready === false || ready === 'denied') {
      list.append(h('div', { class: 'ai-empty' }, ico('sparkles', 'ic-l'),
        ...(ready === 'denied'
          ? [h('p', { text: T('Le propriétaire ne t\'a pas donné accès à l\'IA.') })]
          : [h('p', { text: T('Le chatbot IA n\'est pas activé.') }),
            h('p', { class: 'muted', text: T('Choisis un fournisseur (Ollama, OpenAI…) et active le chatbot dans Réglages › IA et chatbot.') }),
            h('button', { class: 'btn primary', type: 'button', onclick: () => { close(); opts.go?.('/settings/plus'); } }, ico('gears', 'ic-s'), T('Ouvrir les réglages'))])));
      input.disabled = true; send.disabled = true;
      return;
    }
    input.disabled = false; send.disabled = Boolean(busy);
    if (!msgs.length) {
      list.append(h('div', { class: 'ai-empty' }, ico('sparkles', 'ic-l'),
        h('p', { text: T('Je travaille dans le dossier {folder} : je lis tes fichiers, je cherche sur le web si besoin, et je modifie juste les lignes qu\'il faut (ou plusieurs fichiers d\'un coup).', { folder: folder || T('racine') }) }),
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
    const content = code.getContent();
    const ctx = { path: code.path, language: code.language || '', content, folder, files: [...pinned], web: webReady && webOn, mode: codeMode, preview: true };
    let range = null;
    if (sel?.text?.trim()) { ctx.selection = sel.text; ctx.selFrom = lineOf(content, sel.from); ctx.selTo = lineOf(content, sel.to); range = { from: sel.from, to: sel.to, text: sel.text }; }
    base.clear();
    msgs.push({ role: 'user', content: text });
    const think = thinking();
    const st = stepsFor('code', { target: code.path });
    think.step(st.start());
    const answer = { role: 'assistant', content: '', done: false, range, reads: [], live: think };
    msgs.push(answer);
    draw();
    const ctrl = new AbortController();
    busy = ctrl; stop.hidden = false; send.hidden = true;
    const el = () => list.querySelector(`.ai-msg[data-i="${msgs.indexOf(answer)}"] .ai-text`);
    let raf = 0; let wrote = false; let fixing = false;
    const paint = () => { raf = 0; const b = el(); if (b) { fill(b, answer); list.scrollTop = list.scrollHeight; } };
    try {
      await streamChat({
        mode: 'code', context: ctx, signal: ctrl.signal, model: cpanel.model || undefined,
        messages: msgs.filter((m) => !m.error && m !== answer).map((m) => ({ role: m.role, content: m.content, ...(m.role === 'assistant' ? { applied: m.applied || [] } : {}) })), // l'IA sait ainsi ce que tu as appliqué
        on: {
          meta: (o) => { answer.target = o.target || null; think.step(st.meta(o)); },
          delta: (t) => { if (!wrote) { wrote = true; think.step(st.write()); } answer.content += t; if (!raf) raf = requestAnimationFrame(paint); },
          read: (o) => { answer.content = ''; wrote = false; think.step(st.read(o)); answer.reads.push(...(o.read || [])); draw(); },
          search: () => { answer.content = ''; wrote = false; draw(); },
          web: (o) => { const t = st.web(o); if (t) think.step(t); if (o.results?.length) answer.web = o.results.map(({ title, url, n }) => ({ title, url, n })); },
          open: (o) => { const t = st.open(o); if (t) think.step(t); if (o.n && !answer.web?.some((w) => w.n === o.n)) answer.web = [...(answer.web || []), { title: o.title, url: o.url, n: o.n }]; },
          reset: () => { answer.content = ''; wrote = false; draw(); },
          done: (o) => { if (o.web?.length) answer.web = o.web; else delete answer.web; },
          // v0.18.5 : ce que l'IA fait avec ses outils, et l'aperçu qu'elle regarde
          tool: (o) => { const t = toolStep(o, { fixing }); if (t) think.step(t, { kind: 'tool' }); },
          preview: (o) => { think.step(lookStep(o), { kind: 'tool' }); look.run(o); },
          previewed: (o) => {
            look.result(o);
            if (!o.refused) fixing = Boolean(o.errors);
            think.detail({ sub: [lookResult(o)] });
          },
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
      if (ctrl.signal.aborted) look.stop();
      busy = null; stop.hidden = true; send.hidden = false;
      persist();
      draw();
      if (!matchMedia('(pointer: coarse)').matches) input.focus();
    }
    // mode « Auto » : les modifications proposées s'appliquent tout de suite (Ctrl+Z annule)
    if (codeMode === 'auto' && !answer.error && !ctrl.signal.aborted) {
      const todo = fileBlocks(answer);
      if (todo.length) await applyAll(answer, todo, {});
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
    look.clear();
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
  api('GET', '/api/v1/ai').then((st) => { ready = st.denied ? 'denied' : Boolean(st.chat); webReady = Boolean(st.web); draw(); }).catch(() => { ready = false; draw(); });
  input.addEventListener('focus', () => drawCtx());
}
