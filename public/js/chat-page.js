// L'écran de chat (/chat) : la liste des discussions à gauche, rangées dans des dossiers,
// et la discussion à droite. On peut faire lire à l'IA un dossier ou des notes de la base
// (« Lire un dossier », « Lire une note ») : elle répond surtout à partir de ça.
// Les discussions sont gardées sur le serveur, une liste par compte.
// Sur téléphone : la liste, puis la discussion en plein écran avec un bouton retour.
import { T } from './i18n.js';
import { h, ico, toast, isMobile } from './ui.js';
import { api, notes as notesApi, files as filesApi } from './api.js';
import { renderMarkdown } from './md.js';
import { revealWords } from './ai-reveal.js';
import { streamChat, codeBlocks } from './ai-stream.js';
import { thinking, thoughtView, stepsFor } from './ai-thinking.js';
import { webRun, webView, favicon } from './ai-web.js';
import { popover } from './editors/common.js';

let page = null; // l'écran en cours (gardé tant qu'on reste sur /chat)
const ROOT = '';
const nameOf = (p) => p.split('/').pop();
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
const fmtBytes = (n) => (n >= 1024 ? `${Math.max(1, Math.round(n / 1024))} ${T('Ko')}` : `${n} o`);
// le texte envoyé à l'IA : le message, puis le contenu des fichiers joints
const withFiles = (m) => (m.attach?.length ? `${m.content}\n\n${m.attach.map((f) => `${T('Fichier joint : {name}', { name: f.name })}\n\`\`\`\n${f.text}\n\`\`\``).join('\n\n')}` : m.content);
const kindIcon = (p) => (/\.slides\.md$/i.test(p) ? 'multiples-screens' : /\.board\.json$/i.test(p) ? 'board' : /\.csv$/i.test(p) ? 'grid' : /\.html?$/i.test(p) ? 'globe' : 'paper');
const kindName = (p) => (/\.slides\.md$/i.test(p) ? T('Présentation') : /\.board\.json$/i.test(p) ? T('Tableau de projet') : /\.csv$/i.test(p) ? T('Tableur') : /\.html?$/i.test(p) ? T('Document') : /\.md$/i.test(p) ? T('Note') : T('Fichier'));
const noteTitle = (p) => nameOf(p).replace(/\.md$/i, '');
// les résultats web sont cités [1], [2]… : on en fait des liens vers les pages
const webLinks = (text, web) => {
  if (!web?.length) return text;
  const byN = new Map(web.filter((w) => w.n).map((w) => [w.n, w.url]));
  // [1] ou [[1]] (si le modèle double les crochets) → lien numéroté ; un vrai lien [1](…) reste tel quel
  return text.replace(/\[\[(\d{1,2})\]\]|\[(\d{1,2})\](?!\()/g, (all, a, b) => {
    const n = Number(a || b);
    return byN.has(n) ? `[[${n}](${byN.get(n)})]` : all;
  });
};

// ctx : { setView, topbar, setNav, renderRightPanel, go, state, modal, folderPicker, openPath, isOwner }
export async function showChatPage(ctx, id) {
  if (page?.root.isConnected) return page.open(id);
  page = buildPage(ctx);
  await page.start(id);
}
export function leaveChatPage() { page?.abort(); page = null; }

function buildPage(ctx) {
  const { go, state } = ctx;
  let data = { chats: [], folders: [] };
  let cur = null; // la discussion ouverte (complète), ou un brouillon sans id
  let busy = null; // AbortController de la réponse en cours
  let filter = '';
  const closed = new Set(JSON.parse(localStorage.getItem('abm-chat-closed') || '[]'));

  const search = h('input', { class: 'input chat-search', type: 'search', placeholder: T('Chercher une discussion…'), 'aria-label': T('Chercher une discussion'), autocomplete: 'off' });
  const listEl = h('nav', { class: 'chat-list', 'aria-label': T('Discussions') });
  const side = h('aside', { class: 'chat-side' },
    h('div', { class: 'chat-side-head' },
      h('button', { class: 'btn primary chat-new', type: 'button', 'data-chat-new': '', onclick: () => go('/chat/new') }, ico('plus', 'ic-s'), T('Nouvelle discussion')),
      h('button', { class: 'icon-btn', type: 'button', title: T('Nouveau dossier'), 'aria-label': T('Nouveau dossier'), 'data-chat-new-folder': '', onclick: () => newFolder() }, ico('folder'))),
    search, listEl);
  const titleIn = h('input', { class: 'chat-title', 'aria-label': T('Titre de la discussion'), placeholder: T('Nouvelle discussion'), maxlength: 120 });
  const folderSel = h('select', { class: 'input chat-folder-sel', 'aria-label': T('Dossier de la discussion') });
  const delBtn = h('button', { class: 'icon-btn', type: 'button', title: T('Supprimer la discussion'), 'aria-label': T('Supprimer la discussion'), 'data-chat-delete': '' }, ico('trash'));
  const backBtn = h('button', { class: 'icon-btn only-mobile chat-back', type: 'button', 'aria-label': T('Retour aux discussions'), onclick: () => go('/chat') }, ico('arrow-left'));
  const ctxBar = h('div', { class: 'chat-context', 'aria-label': T('Ce que l\'IA lit') });
  const msgsEl = h('div', { class: 'chat-msgs', role: 'log', 'aria-live': 'polite' });
  const input = h('textarea', { class: 'input chat-input', rows: 1, placeholder: T('Écris ton message…'), 'aria-label': T('Message pour l\'assistant') });
  const send = h('button', { class: 'chat-send', type: 'button', 'aria-label': T('Envoyer'), title: T('Envoyer (Entrée)') }, ico('arrow-up'));
  const stop = h('button', { class: 'chat-stop', type: 'button', hidden: true, 'aria-label': T('Arrêter'), title: T('Arrêter'), onclick: () => busy?.abort() }, ico('stop'));
  // recherche web : bouton globe si le moteur web est prêt ; le choix est gardé sur l'appareil
  let webOn = localStorage.getItem('abm-chat-web') === '1';
  const webBtn = h('button', { class: 'composer-btn chat-web', type: 'button', hidden: true, 'data-chat-web': '', title: T('Chercher aussi sur le web'), 'aria-pressed': String(webOn) }, ico('globe', 'ic-s'), h('span', { class: 'composer-btn-label', text: T('Web') }));
  webBtn.addEventListener('click', () => { webOn = !webOn; localStorage.setItem('abm-chat-web', webOn ? '1' : '0'); webBtn.setAttribute('aria-pressed', String(webOn)); });
  // recherche dans mes notes : allumée par défaut ; coupée, l'IA répond sans fouiller la base
  let notesOn = localStorage.getItem('abm-chat-notes') !== '0';
  const notesBtn = h('button', { class: 'composer-btn chat-notes', type: 'button', 'data-chat-notes': '', title: T('Chercher aussi dans mes notes'), 'aria-pressed': String(notesOn) }, ico('books', 'ic-s'), h('span', { class: 'composer-btn-label', text: T('Mes notes') }));
  notesBtn.addEventListener('click', () => { notesOn = !notesOn; localStorage.setItem('abm-chat-notes', notesOn ? '1' : '0'); notesBtn.setAttribute('aria-pressed', String(notesOn)); });
  // effort : « Rapide » répond vite, « Poussé » cherche partout (base + web) et fait plus d'actions
  let effort = localStorage.getItem('abm-chat-effort') === 'high' ? 'high' : 'low';
  const effortBtns = [['low', 'bolt', T('Rapide'), T('Réponse rapide et directe')], ['high', 'sparkles', T('Poussé'), T('Cherche partout (base et web) et fait plus d\'actions avant de répondre')]]
    .map(([v, icon, label, tip]) => h('button', { type: 'button', role: 'radio', class: 'effort-opt', 'data-effort': v, title: tip, onclick: () => setEffort(v) }, ico(icon, 'ic-s'), h('span', { text: label })));
  const effortBox = h('div', { class: 'composer-effort', role: 'radiogroup', 'aria-label': T('Effort de l\'IA') }, ...effortBtns);
  function setEffort(v) {
    effort = v; localStorage.setItem('abm-chat-effort', v);
    effortBtns.forEach((b) => { const on = b.dataset.effort === v; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
  }
  setEffort(effort);
  // ce que l'IA doit créer (menu « + ») et les fichiers joints (texte seulement)
  let make = null;
  let attach = []; // { name, size, text }
  const MAKES = { note: ['paper', T('Note'), '.md'], document: ['pen', T('Document'), '.html'], sheet: ['grid', T('Tableur'), '.csv'], slides: ['multiples-screens', T('Présentation'), '.slides.md'], board: ['board', T('Tableau de projet'), '.board.json'], code: ['code', T('Code ou page web'), '.html, .js, .py…'] };
  const pending = h('div', { class: 'composer-chips', hidden: true });
  function drawPending() {
    const chips = [];
    if (make) {
      chips.push(h('span', { class: 'composer-chip make', 'data-make': make }, ico(MAKES[make][0], 'ic-s'), h('span', { text: T('Créer : {kind}', { kind: MAKES[make][1].toLowerCase() }) }),
        h('button', { type: 'button', class: 'chip-x', 'aria-label': T('Retirer'), onclick: () => { make = null; drawPending(); } }, ico('cross', 'ic-s'))));
    }
    for (const f of attach) {
      chips.push(h('span', { class: 'composer-chip file', 'data-attach': f.name }, ico('paperclip', 'ic-s'), h('span', { class: 'composer-chip-name', text: f.name }), h('small', { text: fmtBytes(f.size) }),
        h('button', { type: 'button', class: 'chip-x', 'aria-label': T('Retirer {name}', { name: f.name }), onclick: () => { attach = attach.filter((x) => x !== f); drawPending(); } }, ico('cross', 'ic-s'))));
    }
    pending.hidden = !chips.length;
    pending.replaceChildren(...chips);
  }
  const fileIn = h('input', { type: 'file', multiple: true, hidden: true, 'data-attach-input': '', accept: '.txt,.md,.csv,.tsv,.json,.html,.htm,.xml,.yml,.yaml,.js,.ts,.py,.css,.sql,.sh,.log,.ini,.toml,text/*' });
  fileIn.addEventListener('change', async () => { await addFiles([...fileIn.files]); fileIn.value = ''; });
  async function addFiles(list) {
    for (const f of list) {
      if (attach.length >= 3) { toast(T('3 fichiers au plus par message'), { err: true }); break; }
      if (f.size > 200 * 1024) { toast(T('« {name} » est trop gros (200 Ko au plus)', { name: f.name }), { err: true }); continue; }
      const text = await f.text().catch(() => null);
      // un fichier binaire (image, PDF…) n'est pas lisible ici
      if (text == null || /\u0000/.test(text.slice(0, 4000))) { toast(T('« {name} » n\'est pas un fichier texte', { name: f.name }), { err: true }); continue; }
      // 60 000 caractères par fichier au plus (le reste est coupé, comme dans la discussion gardée)
      attach.push({ name: f.name, size: f.size, text: text.length > 60000 ? `${text.slice(0, 60000)}\n[…]` : text });
    }
    drawPending();
  }
  const plus = h('button', { class: 'composer-btn composer-plus', type: 'button', title: T('Ajouter'), 'aria-label': T('Ajouter un fichier ou choisir quoi créer'), 'aria-haspopup': 'menu', 'data-composer-plus': '' }, ico('plus'));
  plus.addEventListener('click', () => popover(plus, [
    { label: T('Joindre un fichier'), icon: 'paperclip', hint: T('texte, code, csv…'), run: () => fileIn.click() },
    { label: T('Lire un dossier'), icon: 'folder', run: () => pickFolder() },
    { label: T('Lire une note'), icon: 'paper', run: () => pickNote() },
    '-',
    ...Object.entries(MAKES).map(([k, [icon, label, hint]]) => ({ label: T('Créer : {kind}', { kind: label.toLowerCase() }), icon, hint, run: () => { make = k; drawPending(); input.focus(); } })),
  ], { label: T('Ajouter') }));
  const composer = h('div', { class: 'composer', 'data-composer': '' }, pending, input,
    h('div', { class: 'composer-bar' }, plus, notesBtn, webBtn, effortBox, h('span', { class: 'composer-space' }), send, stop), fileIn);
  // glisser-déposer des fichiers sur la barre de saisie
  composer.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); composer.classList.add('drop'); } });
  composer.addEventListener('dragleave', () => composer.classList.remove('drop'));
  composer.addEventListener('drop', (e) => { if (!e.dataTransfer?.files?.length) return; e.preventDefault(); composer.classList.remove('drop'); addFiles([...e.dataTransfer.files]); });
  const main = h('section', { class: 'chat-main', 'aria-label': T('Discussion') },
    h('header', { class: 'chat-head' }, backBtn, titleIn, folderSel, delBtn),
    ctxBar, msgsEl,
    h('footer', { class: 'chat-foot' }, composer,
      h('p', { class: 'chat-hint', text: T('L\'IA peut se tromper : vérifie ce qui compte.') })));
  const blocked = h('div', { class: 'chat-blocked', hidden: true });
  const layout = h('div', { class: 'chat-layout' }, side, main, blocked);
  const root = h('div', { class: 'view chat-view' }, layout);

  // ---------- liste ----------
  function drawList() {
    const q = filter.trim().toLowerCase();
    const shown = data.chats.filter((c) => !q || (c.title || '').toLowerCase().includes(q));
    const groups = [...data.folders.map((f) => [f, shown.filter((c) => c.folder === f)]), [ROOT, shown.filter((c) => !c.folder || !data.folders.includes(c.folder))]];
    listEl.replaceChildren();
    for (const [folder, chats] of groups) {
      if (q && !chats.length) continue;
      const isRoot = folder === ROOT;
      if (isRoot && !chats.length && data.folders.length) continue;
      const open = q || !closed.has(folder);
      const items = h('ul', { class: 'chat-items', hidden: !open }, ...chats.map((c) => h('li', {},
        withMenu(h('a', { class: `chat-item${cur?.id === c.id ? ' on' : ''}`, href: `/chat/${c.id}`, 'data-chat': c.id, 'aria-current': cur?.id === c.id ? 'page' : null,
          onclick: (e) => { e.preventDefault(); go(`/chat/${c.id}`); } },
        h('span', { class: 'chat-item-title', text: c.title || T('Nouvelle discussion') }),
        h('small', { text: fmtWhen(c.updated) })), c))));
      if (!chats.length) items.append(h('li', { class: 'chat-none', text: T('Aucune discussion ici.') }));
      if (isRoot && !data.folders.length) { listEl.append(items); continue; }
      const toggle = h('button', { class: 'chat-group-name', type: 'button', 'aria-expanded': String(Boolean(open)), onclick: () => {
        if (closed.has(folder)) closed.delete(folder); else closed.add(folder);
        localStorage.setItem('abm-chat-closed', JSON.stringify([...closed]));
        drawList();
      } }, ico(open ? 'chevron-down' : 'chevron-right', 'ic-s'), ico('folder', 'ic-s'), h('span', { text: isRoot ? T('Sans dossier') : folder }), h('small', { text: String(chats.length) }));
      const tools = isRoot ? [] : [
        h('button', { class: 'icon-btn small', type: 'button', title: T('Nouvelle discussion dans ce dossier'), 'aria-label': T('Nouvelle discussion dans {name}', { name: folder }), onclick: () => go(`/chat/new?folder=${encodeURIComponent(folder)}`) }, ico('plus', 'ic-s')),
        h('button', { class: 'icon-btn small', type: 'button', title: T('Renommer le dossier'), 'aria-label': T('Renommer le dossier {name}', { name: folder }), 'data-chat-folder-rename': folder, onclick: () => renameFolder(folder) }, ico('pen', 'ic-s')),
        h('button', { class: 'icon-btn small', type: 'button', title: T('Supprimer le dossier'), 'aria-label': T('Supprimer le dossier {name}', { name: folder }), 'data-chat-folder-delete': folder, onclick: () => deleteFolder(folder) }, ico('trash', 'ic-s')),
      ];
      listEl.append(h('div', { class: 'chat-group', 'data-chat-folder': folder }, h('div', { class: 'chat-group-head' }, toggle, ...tools), items));
    }
    if (!data.chats.length) listEl.append(h('p', { class: 'chat-empty-list', text: T('Tes discussions s\'afficheront ici.') }));
  }
  // clic droit (ou appui long sur téléphone) sur une discussion : renommer, déplacer, supprimer
  function withMenu(a, c) {
    const openMenu = (at) => popover(at, [
      { label: T('Renommer'), icon: 'pen', run: () => renameChat(c) },
      { label: T('Déplacer vers…'), icon: 'folder', run: () => moveChat(c) },
      '-',
      { label: T('Supprimer'), icon: 'trash', danger: true, run: () => confirmDelete(c) },
    ], { label: T('Discussion') });
    a.addEventListener('contextmenu', (e) => { e.preventDefault(); openMenu({ x: e.clientX, y: e.clientY }); });
    let timer = 0; let fired = false; let sx = 0; let sy = 0;
    a.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return;
      fired = false; sx = e.clientX; sy = e.clientY;
      timer = setTimeout(() => { fired = true; navigator.vibrate?.(10); openMenu({ x: sx, y: sy }); }, 500);
    });
    const cancel = () => clearTimeout(timer);
    a.addEventListener('pointerup', cancel);
    a.addEventListener('pointercancel', cancel);
    a.addEventListener('pointermove', (e) => { if (Math.abs(e.clientX - sx) + Math.abs(e.clientY - sy) > 10) cancel(); });
    // après un appui long, le doigt levé ne doit pas ouvrir la discussion
    a.addEventListener('click', (e) => { if (fired) { e.preventDefault(); e.stopImmediatePropagation(); fired = false; } }, true);
    return a;
  }
  async function patchChat(c, body) {
    try {
      const r = await api('PATCH', `/api/v1/chats/${c.id}`, { body });
      Object.assign(c, { title: r.title, folder: r.folder, updated: r.updated });
      if (cur?.id === c.id) { cur.title = r.title; cur.folder = r.folder || ''; titleIn.value = r.title || ''; drawFolderSel(); }
      drawList();
    } catch (e) { toast(T(e.message), { err: true }); }
  }
  function renameChat(c) {
    ctx.modal(T('Renommer la discussion'), (close) => {
      const inp = h('input', { class: 'input', value: c.title || '', maxlength: 120, 'aria-label': T('Titre de la discussion') });
      const form = h('form', {}, h('div', { class: 'field' }, inp),
        h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, T('Annuler')), h('button', { class: 'btn primary', type: 'submit' }, T('OK'))));
      form.addEventListener('submit', (e) => { e.preventDefault(); const t = inp.value.trim(); close(); if (t && t !== c.title) patchChat(c, { title: t }); });
      setTimeout(() => { inp.focus(); inp.select(); });
      return form;
    });
  }
  function moveChat(c) {
    ctx.modal(T('Déplacer la discussion'), (close) => {
      const pick = async (f) => { close(); if (f === '__new') { f = await newFolder(); if (!f) return; } if ((c.folder || '') !== f) patchChat(c, { folder: f }); };
      const opts = [['', T('Sans dossier')], ...data.folders.map((f) => [f, f]), ['__new', T('Nouveau dossier…')]];
      return [h('ul', { class: 'chat-move-list' }, ...opts.map(([v, label]) => h('li', {}, h('button', { class: `btn ghost${(c.folder || '') === v ? ' on' : ''}`, type: 'button', 'data-move-to': v, onclick: () => pick(v) },
        ico(v === '__new' ? 'plus' : 'folder', 'ic-s'), label)))),
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, T('Annuler')))];
    });
  }
  function confirmDelete(c) {
    ctx.modal(T('Supprimer cette discussion ?'), (close) => [
      h('p', { text: T('« {title} » sera supprimée pour de bon.', { title: c.title || T('Nouvelle discussion') }) }),
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, T('Annuler')),
        h('button', { class: 'btn danger', type: 'button', 'data-confirm-delete': '', onclick: async () => {
          close();
          try {
            await api('DELETE', `/api/v1/chats/${c.id}`);
            data.chats = data.chats.filter((x) => x.id !== c.id);
            toast(T('Discussion supprimée'));
            if (cur?.id === c.id) go('/chat'); else drawList();
          } catch (e) { toast(T(e.message), { err: true }); }
        } }, T('Supprimer'))),
    ]);
  }
  function fmtWhen(iso) {
    const d = new Date(iso);
    if (Number.isNaN(+d)) return '';
    const today = new Date().toDateString() === d.toDateString();
    return today ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString([], { day: 'numeric', month: 'short' });
  }
  async function reload() { data = await api('GET', '/api/v1/chats'); drawList(); drawFolderSel(); }

  // ---------- dossiers ----------
  function askName(title, value, label) {
    return new Promise((resolve) => {
      ctx.modal(title, (close) => {
        const inp = h('input', { class: 'input', value: value || '', maxlength: 60, 'aria-label': label, placeholder: T('Nom du dossier') });
        const form = h('form', {}, h('div', { class: 'field' }, inp),
          h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => { close(); resolve(null); } }, T('Annuler')), h('button', { class: 'btn primary', type: 'submit' }, T('OK'))));
        form.addEventListener('submit', (e) => { e.preventDefault(); const v = inp.value.trim(); close(); resolve(v || null); });
        return form;
      });
    });
  }
  async function newFolder() {
    const name = await askName(T('Nouveau dossier'), '', T('Nom du dossier'));
    if (!name) return null;
    try { const r = await api('POST', '/api/v1/chat-folders', { body: { name } }); closed.delete(r.folder); await reload(); return r.folder; } catch (e) { toast(T(e.message), { err: true }); return null; }
  }
  async function renameFolder(from) {
    const to = await askName(T('Renommer le dossier'), from, T('Nouveau nom'));
    if (!to || to === from) return;
    try { await api('PUT', '/api/v1/chat-folders', { body: { from, to } }); if (cur?.folder === from) cur.folder = to; await reload(); } catch (e) { toast(T(e.message), { err: true }); }
  }
  function deleteFolder(folder) {
    ctx.modal(T('Supprimer le dossier « {name} » ?', { name: folder }), (close) => [
      h('p', { text: T('Les discussions qu\'il contient ne sont pas supprimées : elles passent dans « Sans dossier ».') }),
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, T('Annuler')),
        h('button', { class: 'btn danger', type: 'button', onclick: async () => {
          close();
          try { await api('PUT', '/api/v1/chat-folders', { body: { from: folder, to: null } }); if (cur?.folder === folder) cur.folder = ''; await reload(); } catch (e) { toast(T(e.message), { err: true }); }
        } }, T('Supprimer le dossier'))),
    ]);
  }
  function drawFolderSel() {
    const value = cur?.folder || '';
    folderSel.replaceChildren(h('option', { value: '', text: T('Sans dossier') }),
      ...data.folders.map((f) => h('option', { value: f, text: f })),
      h('option', { value: '__new', text: T('Nouveau dossier…') }));
    folderSel.value = data.folders.includes(value) ? value : '';
  }
  folderSel.addEventListener('change', async () => {
    let f = folderSel.value;
    if (f === '__new') { f = await newFolder(); if (!f) { drawFolderSel(); return; } }
    cur.folder = f;
    drawFolderSel();
    if (cur.id) await save({ folder: f });
  });

  // ---------- ce que l'IA lit ----------
  function drawContext() {
    const c = cur.context;
    const chip = (kind, p) => h('span', { class: 'chip chat-ctx-chip', 'data-ctx': p },
      ico(kind === 'folders' ? 'folder' : 'paper', 'ic-s'),
      h('span', { text: kind === 'folders' ? (p || T('racine')) : noteTitle(p) }),
      h('button', { type: 'button', class: 'chip-x', 'aria-label': T('Ne plus lire {name}', { name: p }), onclick: () => setContext(kind, c[kind].filter((x) => x !== p)) }, ico('cross', 'ic-s')));
    ctxBar.replaceChildren(
      h('span', { class: 'chat-ctx-label' }, ico('books', 'ic-s'), c.folders.length || c.notes.length ? T('L\'IA lit :') : T('L\'IA cherche dans toute ta base.')),
      ...c.folders.map((p) => chip('folders', p)), ...c.notes.map((p) => chip('notes', p)),
      h('button', { class: 'btn ghost small', type: 'button', 'data-chat-add-folder': '', onclick: pickFolder }, ico('folder', 'ic-s'), T('Lire un dossier')),
      h('button', { class: 'btn ghost small', type: 'button', 'data-chat-add-note': '', onclick: pickNote }, ico('paper', 'ic-s'), T('Lire une note')));
  }
  async function setContext(kind, list) {
    cur.context = { ...cur.context, [kind]: [...new Set(list)].slice(0, 10) };
    drawContext();
    if (cur.id) await save({ context: cur.context });
  }
  function pickFolder() {
    ctx.modal(T('Quel dossier l\'IA doit-elle lire ?'), (close) => {
      const picker = ctx.folderPicker({ folders: state.folders, value: cur.context.folders[0] || '', label: T('Dossier à lire') });
      const form = h('form', {}, picker.el,
        h('p', { class: 'muted small', text: T('L\'IA répondra à partir des notes et fichiers de ce dossier (et de ses sous-dossiers).') }),
        h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, T('Annuler')), h('button', { class: 'btn primary', type: 'submit' }, T('Lire ce dossier'))));
      form.addEventListener('pick', () => form.requestSubmit());
      form.addEventListener('submit', (e) => { e.preventDefault(); close(); setContext('folders', [...cur.context.folders, picker.value()]); });
      return form;
    }, { cls: 'modal-picker' });
  }
  function pickNote() {
    ctx.modal(T('Quelle note l\'IA doit-elle lire ?'), (close) => {
      const q = h('input', { class: 'input', type: 'search', placeholder: T('Chercher une note…'), 'aria-label': T('Chercher une note'), autocomplete: 'off' });
      const ul = h('ul', { class: 'chat-note-pick', role: 'listbox' });
      const draw = () => {
        const s = q.value.trim().toLowerCase();
        const found = state.notes.filter((n) => !s || n.path.toLowerCase().includes(s) || (n.title || '').toLowerCase().includes(s)).slice(0, 40);
        ul.replaceChildren(...found.map((n) => h('li', {}, h('button', { type: 'button', class: 'chat-note-opt', 'data-note': n.path, onclick: () => { close(); setContext('notes', [...cur.context.notes, n.path]); } },
          ico('paper', 'ic-s'), h('b', { text: n.title || noteTitle(n.path) }), h('small', { text: n.path })))));
        if (!found.length) ul.append(h('li', { class: 'muted', text: T('Aucune note trouvée.') }));
      };
      q.addEventListener('input', draw);
      draw();
      return [q, ul, h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, T('Fermer')))];
    });
  }

  // ---------- discussion ----------
  async function save(patch) {
    try {
      const c = await api('PATCH', `/api/v1/chats/${cur.id}`, { body: patch });
      cur.title = c.title; cur.updated = c.updated;
      if (document.activeElement !== titleIn) titleIn.value = cur.title || '';
      const row = data.chats.find((x) => x.id === cur.id);
      if (row) Object.assign(row, { title: c.title, folder: c.folder, updated: c.updated });
      else data.chats.unshift({ id: c.id, title: c.title, folder: c.folder, updated: c.updated });
      data.chats.sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
      drawList();
    } catch (e) { toast(T(e.message), { err: true }); }
  }
  titleIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); titleIn.blur(); } });
  titleIn.addEventListener('change', () => { const t = titleIn.value.trim(); cur.title = t; if (cur.id && t) save({ title: t }); });
  delBtn.addEventListener('click', () => {
    if (!cur?.id) { go('/chat'); return; }
    confirmDelete(data.chats.find((x) => x.id === cur.id) || { id: cur.id, title: cur.title });
  });

  const SUGGEST = [T('Résume ce que j\'ai noté cette semaine'), T('Fais une liste des choses à faire à partir de mes notes'), T('Qu\'est-ce que j\'ai écrit sur ce sujet ?')];
  function bubble(m, i) {
    const el = h('div', { class: `chat-msg ${m.role}${m.error ? ' err' : ''}`, 'data-i': i });
    if (m.role === 'user') {
      el.append(h('div', { class: 'chat-text', text: m.content }));
      if (m.attach?.length) el.append(h('div', { class: 'chat-attach' }, ...m.attach.map((f) => h('span', { class: 'composer-chip file', title: f.name }, ico('paperclip', 'ic-s'), h('span', { class: 'composer-chip-name', text: f.name }), h('small', { text: fmtBytes(f.size || f.text?.length || 0) })))));
      if (!busy) {
        el.append(h('div', { class: 'chat-msg-tools' },
          h('button', { class: 'icon-btn small', type: 'button', title: T('Modifier'), 'aria-label': T('Modifier le message'), 'data-edit-msg': String(i), onclick: () => editMsg(el, i) }, ico('pen', 'ic-s'))));
      }
      return el;
    }
    if (m.error) { el.append(h('div', { class: 'chat-text', text: T(m.error) }), m.detail ? h('div', { class: 'ai-detail', text: m.detail }) : ''); return el; }
    if (m.live) el.append(m.live.el);
    else if (m.thought) el.append(thoughtView(m.thought));
    if (m.run) el.append(m.run.el);
    else if (m.search) el.append(webView(m.search));
    const body = h('div', { class: 'chat-text md' });
    fill(body, m);
    el.append(body);
    if (m.sources?.length && m.done !== false) {
      // seulement les notes utilisées ; au-delà de 3, un bouton « +N » montre le reste
      const chips = m.sources.map((s) => h('button', { class: 'chip', type: 'button', 'data-source': s.path, onclick: () => ctx.openPath(s.path) }, ico('paper', 'ic-s'), s.title || noteTitle(s.path)));
      const box = h('div', { class: 'ai-sources' }, h('span', { text: T('Notes utilisées :') }), ...chips.slice(0, 3));
      if (chips.length > 3) {
        const more = h('button', { class: 'chip more', type: 'button', 'aria-label': T('Voir toutes les notes'), text: `+${chips.length - 3}` });
        more.onclick = () => more.replaceWith(...chips.slice(3));
        box.append(more);
      }
      el.append(box);
    }
    if (m.web?.length && m.done !== false) {
      el.append(h('div', { class: 'ai-sources ai-web' }, h('span', { text: T('Sur le web :') }),
        ...m.web.map((w) => h('a', { class: 'chip', href: w.url, target: '_blank', rel: 'noopener noreferrer', 'data-web': w.url, title: w.title }, favicon(w.url), hostOf(w.url)))));
    }
    if (m.done !== false) {
      el.append(h('div', { class: 'chat-msg-tools' },
        h('button', { class: 'icon-btn small', type: 'button', title: T('Copier'), 'aria-label': T('Copier la réponse'), onclick: () => { navigator.clipboard?.writeText(m.content); toast(T('Copié')); } }, ico('copy', 'ic-s'))));
    }
    return el;
  }
  function fill(body, m) {
    body.hidden = !m.content && m.done === false; // pendant la réflexion, seul le bloc « Réfléchit » se voit
    if (body.hidden) return body.replaceChildren();
    const { fragment } = renderMarkdown(webLinks(m.content || '…', m.web), { path: '', resolve: state.resolve || (() => null) });
    body.replaceChildren(fragment);
    revealWords(body, m, m.done === false);
    if (m.done === false) return;
    // fichiers proposés par l'IA (```csv file=…) : un bouton les crée dans la base
    const blocks = codeBlocks(m.content);
    body.querySelectorAll('pre').forEach((pre, k) => {
      const blk = blocks[k];
      if (!blk?.path) return;
      const target = blk.path;
      const made = (m.created || []).includes(target);
      const openBtn = h('button', { class: 'btn ghost small', type: 'button', 'data-ai-open': target, hidden: !made, onclick: () => ctx.openPath(target) }, ico('external-link', 'ic-s'), T('Ouvrir'));
      // page web créée : aperçu en direct juste sous le code, isolé comme dans l'appli
      const page = /\.html?$/i.test(target) && made;
      const previewBtn = page ? h('button', { class: 'btn ghost small', type: 'button', 'data-ai-preview': target, 'aria-expanded': 'false' }, ico('eye', 'ic-s'), T('Aperçu')) : '';
      if (page) {
        previewBtn.onclick = () => {
          const box = previewBtn.closest('.ai-code-tools').nextElementSibling;
          if (box?.classList.contains('ai-page-preview')) { box.remove(); previewBtn.setAttribute('aria-expanded', 'false'); return; }
          const frame = h('iframe', { class: 'web-preview', title: T('Aperçu de la page'), sandbox: 'allow-scripts allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads allow-forms allow-pointer-lock', referrerpolicy: 'no-referrer', src: `/view/${target.split('/').map(encodeURIComponent).join('/')}?v=${Date.now()}` });
          previewBtn.closest('.ai-code-tools').after(h('div', { class: 'ai-page-preview web-preview-wrap' }, frame));
          previewBtn.setAttribute('aria-expanded', 'true');
        };
      }
      const makeBtn = h('button', { class: `btn ${made ? 'ghost' : 'primary'} small`, type: 'button', 'data-ai-create': target, disabled: made }, ico(made ? 'check' : kindIcon(target), 'ic-s'), made ? T('Créé') : T('Créer dans ta base'));
      makeBtn.onclick = () => createFile(m, target, blk.code, makeBtn);
      pre.before(h('div', { class: 'ai-file-head', 'data-ai-file': target }, ico(kindIcon(target), 'ic-s'), h('b', { text: target }), h('span', { class: 'ai-file-kind', text: kindName(target) })));
      pre.after(h('div', { class: 'ai-code-tools' }, makeBtn, openBtn, previewBtn,
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => { navigator.clipboard?.writeText(blk.code); toast(T('Copié')); } }, ico('copy', 'ic-s'), T('Copier'))));
    });
  }
  async function createFile(m, target, text, btn) {
    btn.disabled = true;
    const content = text.endsWith('\n') ? text : `${text}\n`;
    const isNote = /\.md$/i.test(target);
    try {
      let exists = true;
      try { await (isNote ? notesApi.get(target) : filesApi.get(target)); } catch { exists = false; }
      if (exists && !confirm(T('« {name} » existe déjà. Le remplacer ?', { name: target }))) { btn.disabled = false; return; }
      if (isNote) await notesApi.put(target, content); else await filesApi.put(target, content);
      m.created = [...new Set([...(m.created || []), target])];
      if (cur.id) await save({ messages: cur.messages.map(({ done, live, ...x }) => x) });
      ctx.refresh?.();
      drawMsgs();
      toast(T('Fichier créé : {name}', { name: target }), { ms: 4000 });
    } catch (e) { btn.disabled = false; toast(T(e.message), { err: true }); }
  }
  msgsEl.addEventListener('click', (e) => {
    const a = e.target.closest('a.wikilink');
    if (!a?.dataset.target) return;
    e.preventDefault();
    ctx.openPath(a.dataset.target);
  });
  function drawMsgs() {
    msgsEl.replaceChildren();
    if (!cur.messages.length) {
      msgsEl.append(h('div', { class: 'chat-welcome' }, ico('sparkles', 'ic-l'),
        h('h2', { text: T('Pose ta question') }),
        h('p', { class: 'muted', text: T('Je réponds à partir de tes notes. Ajoute un dossier ou une note au-dessus pour que je lise seulement ça.') }),
        h('div', { class: 'ai-suggest' }, ...SUGGEST.map((s) => h('button', { class: 'chip', type: 'button', onclick: () => { input.value = s; ask(); } }, s)))));
      return;
    }
    cur.messages.forEach((m, i) => msgsEl.append(bubble(m, i)));
    msgsEl.scrollTop = msgsEl.scrollHeight;
  }

  // modifier un message déjà envoyé : la suite de la discussion est refaite à partir de lui
  function editMsg(el, i) {
    if (busy) return;
    const m = cur.messages[i];
    const ta = h('textarea', { class: 'input chat-edit', rows: 2, 'aria-label': T('Modifier le message') });
    ta.value = m.content;
    const later = cur.messages.length - i - 1;
    const done = () => {
      const v = ta.value.trim();
      if (!v) return;
      if (v === m.content && !later) { drawMsgs(); return; }
      cur.messages.splice(i);
      ask(v, { attach: m.attach, make: m.make });
    };
    const fit = () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight, 260)}px`; };
    ta.addEventListener('input', fit);
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); done(); }
      else if (e.key === 'Escape') { e.preventDefault(); drawMsgs(); }
    });
    el.classList.add('editing');
    el.replaceChildren(ta, h('div', { class: 'chat-edit-actions' },
      later ? h('small', { class: 'muted', text: T('La réponse sera refaite.') }) : '',
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => drawMsgs() }, T('Annuler')),
      h('button', { class: 'btn primary small', type: 'button', 'data-edit-send': '', onclick: done }, T('Envoyer'))));
    fit(); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
  }

  async function ask(given, opts = {}) {
    const text = (typeof given === 'string' ? given : input.value).trim();
    if (!text || busy) return;
    const files = typeof given === 'string' ? (opts.attach || []) : attach;
    const want = typeof given === 'string' ? (opts.make || null) : make;
    if (typeof given !== 'string') { input.value = ''; grow(); attach = []; make = null; drawPending(); }
    const um = { role: 'user', content: text, at: new Date().toISOString() };
    if (files.length) um.attach = files.map(({ name, size, text: t }) => ({ name, size, text: t }));
    if (want) um.make = want;
    if (effort === 'high') um.effort = 'high';
    cur.messages.push(um);
    const useWeb = (webOn || effort === 'high') && !webBtn.hidden;
    const think = thinking();
    const st = stepsFor('notes', { context: cur.context, web: useWeb });
    think.step(st.start(), { id: 'base' });
    think.plan(st.plan());
    const answer = { role: 'assistant', content: '', sources: [], done: false, live: think };
    cur.messages.push(answer);
    drawMsgs();
    const ctrl = new AbortController();
    busy = ctrl; stop.hidden = false; send.hidden = true;
    // la discussion est créée sur le serveur au premier message
    if (!cur.id) {
      try {
        const c = await api('POST', '/api/v1/chats', { body: { title: titleIn.value.trim() || undefined, folder: cur.folder || undefined, context: cur.context, messages: [cur.messages[0]] } });
        cur.id = c.id; cur.title = c.title;
        history.replaceState({}, '', `/chat/${c.id}`);
        data.chats.unshift({ id: c.id, title: c.title, folder: c.folder, updated: c.updated });
        if (!titleIn.value.trim()) titleIn.value = c.title || '';
        drawList();
      } catch (e) {
        busy = null; stop.hidden = true; send.hidden = false; think.done(); delete answer.live;
        if (e.code === 'ai_denied') return start(null);
        Object.assign(answer, { error: e.message, done: true }); drawMsgs(); return;
      }
    }
    const el = () => msgsEl.querySelector(`.chat-msg[data-i="${cur.messages.indexOf(answer)}"] .chat-text`);
    let raf = 0; let wrote = false;
    const paint = () => { raf = 0; const b = el(); if (b) { fill(b, answer); msgsEl.scrollTop = msgsEl.scrollHeight; } };
    // la carte « recherche sur le web » se place sous la réflexion, dès la 1re recherche
    const webCard = () => {
      if (!answer.run) {
        answer.run = webRun();
        think.el.after(answer.run.el);
      }
      return answer.run;
    };
    try {
      await streamChat({
        mode: 'notes', context: cur.context, signal: ctrl.signal, web: useWeb, notes: notesOn, effort, make: want || undefined,
        messages: cur.messages.filter((m) => !m.error && m !== answer).map((m) => ({ role: m.role, content: withFiles(m) })),
        on: {
          meta: (o) => {
            answer.sources = [];
            const s = st.meta(o);
            think.step(s, { id: 'base', chips: st.chips(o.sources || []) });
          },
          done: (o) => { answer.sources = o.sources || []; if (o.web?.length) answer.web = o.web; else delete answer.web; },
          web: (o) => {
            const run = webCard();
            if (o.queries?.length && !o.results) run.start(o.queries);
            else run.results(o);
            const s = st.web(o); if (s) think.step(s, { id: 'web' });
            // pendant l'écriture, les [1], [2]… deviennent déjà des liens
            if (o.results?.length) answer.web = o.results.map(({ title, url, n }) => ({ title, url, n }));
          },
          delta: (t) => { if (!wrote) { wrote = true; think.step(st.write(), { id: 'write' }); } answer.content += t; if (!raf) raf = requestAnimationFrame(paint); },
          read: (o) => { answer.content = ''; wrote = false; think.step(st.read(o), { chips: st.chips(o.paths || o.notes || []) }); },
          // l'IA relance elle-même une recherche : on efface sa ligne « @search … »
          search: () => { answer.content = ''; wrote = false; },
        },
      });
      if (!answer.content.trim()) answer.content = T('(pas de réponse)');
    } catch (e) {
      if (ctrl.signal.aborted) answer.content += answer.content ? `\n\n_${T('(arrêté)')}_` : T('(arrêté)');
      else { answer.error = e.message || T('Erreur'); answer.detail = e.detail || ''; }
    } finally {
      cancelAnimationFrame(raf);
      answer.thought = think.done({ stopped: ctrl.signal.aborted }); delete answer.live;
      if (answer.run) { answer.search = answer.run.done({ stopped: ctrl.signal.aborted }); delete answer.run; }
      answer.done = true; answer.at = new Date().toISOString();
      busy = null; stop.hidden = true; send.hidden = false;
      if (root.isConnected) drawMsgs();
      if (cur.id) await save({ messages: cur.messages.map(({ done, live, run, ...m }) => m) });
      if (root.isConnected && !matchMedia('(pointer: coarse)').matches) input.focus();
    }
  }
  const grow = () => { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 200)}px`; };
  input.addEventListener('input', grow);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(); } });
  send.addEventListener('click', ask);
  search.addEventListener('input', () => { filter = search.value; drawList(); });

  // ---------- ouverture ----------
  function showBlocked(kind) {
    side.hidden = true; main.hidden = true; blocked.hidden = false;
    blocked.replaceChildren(h('div', { class: 'ai-empty' }, ico('sparkles', 'ic-l'),
      ...(kind === 'denied'
        ? [h('h2', { text: T('L\'IA n\'est pas activée pour ton compte') }), h('p', { class: 'muted', text: T('Le propriétaire ne t\'a pas donné accès à l\'IA.') })]
        : [h('h2', { text: T('Le chatbot IA n\'est pas activé.') }),
          h('p', { class: 'muted', text: T('Choisis un fournisseur (Ollama, OpenAI…) et active le chatbot dans Réglages › Paramètres supplémentaires.') }),
          ctx.isOwner() ? h('button', { class: 'btn primary', type: 'button', onclick: () => go('/settings/plus') }, ico('gears', 'ic-s'), T('Ouvrir les réglages')) : ''])));
  }
  async function open(id) {
    if (busy) busy.abort();
    const params = new URLSearchParams(location.search);
    if (!id || id === 'new') {
      cur = { id: null, title: '', folder: id === 'new' ? (params.get('folder') || '') : '', context: { folders: [], notes: [] }, messages: [] };
    } else {
      try { cur = await api('GET', `/api/v1/chats/${encodeURIComponent(id)}`); } catch (e) {
        toast(e.status === 404 ? T('Discussion introuvable') : T(e.message), { err: true });
        return go('/chat', { replace: true });
      }
      cur.context = { folders: cur.context?.folders || [], notes: cur.context?.notes || [] };
      cur.messages = cur.messages || [];
    }
    layout.classList.toggle('show-conv', Boolean(id));
    document.title = `${cur.title || T('Assistant')} · ${T('Mémoire')}`;
    titleIn.value = cur.title || '';
    delBtn.hidden = !cur.id;
    drawFolderSel(); drawContext(); drawMsgs(); drawList();
    if ((id || !isMobile()) && !matchMedia('(pointer: coarse)').matches) input.focus();
  }
  async function start(id) {
    ctx.setNav('chat');
    ctx.renderRightPanel();
    document.title = `${T('Assistant')} · ${T('Mémoire')}`;
    ctx.setView(ctx.topbar(h('div', { class: 'crumbs' }, ico('sparkles', 'ic-s'), h('b', { text: T('Assistant') }))), root);
    let st;
    try { st = await api('GET', '/api/v1/ai'); } catch { st = { chat: false }; }
    if (st.denied) return showBlocked('denied');
    if (!st.chat) return showBlocked('off');
    webBtn.hidden = !st.web;
    side.hidden = false; main.hidden = false; blocked.hidden = true;
    try { await reload(); } catch (e) { if (e.code === 'ai_denied') return showBlocked('denied'); toast(T(e.message), { err: true }); }
    await open(id);
  }
  return { root, open, start, abort: () => busy?.abort() };
}
