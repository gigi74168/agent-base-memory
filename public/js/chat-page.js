// L'écran de chat (/chat) : la liste des discussions à gauche, rangées dans des dossiers,
// et la discussion à droite. On peut faire lire à l'IA un dossier ou des notes de la base
// (« Lire un dossier », « Lire une note ») : elle répond surtout à partir de ça.
// Les discussions sont gardées sur le serveur, une liste par compte.
// Sur téléphone : la liste, puis la discussion en plein écran avec un bouton retour.
import { T, LOCALE } from './i18n.js';
import { h, ico, toast, isMobile } from './ui.js';
import { api, notes as notesApi, files as filesApi } from './api.js';
import { renderMarkdown } from './md.js';
import { revealWords } from './ai-reveal.js';
import { streamChat, codeBlocks, lineDiff } from './ai-stream.js';
import { thinking, thoughtView, stepsFor } from './ai-thinking.js';
import { webRun, webView, webLinks, favicon } from './ai-web.js';
import { popover } from './editors/common.js';
import { contextMeter, deleteButton, questionnaire, npsStrip, calm } from './fx.js';
import { composerPanel } from './composer.js';
import { docKind, docPreview, docSummary, docEditPrompt, codeFirst, DOC_LABEL, DOC_ICON } from './doc-preview.js';

let page = null; // l'écran en cours (gardé tant qu'on reste sur /chat)
const ROOT = '';
const nameOf = (p) => p.split('/').pop();
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
const fmtBytes = (n) => (n >= 1024 ? `${Math.max(1, Math.round(n / 1024))} ${T('Ko')}` : `${n} o`);
// le texte envoyé à l'IA : le message, puis le contenu des fichiers joints
const withFiles = (m) => {
  let t = m.attach?.length ? `${m.content}\n\n${m.attach.map((f) => `${T('Fichier joint : {name}', { name: f.name })}\n\`\`\`\n${f.text}\n\`\`\``).join('\n\n')}` : m.content;
  // document écrit par l'IA, à modifier (v0.13.2)
  if (m.doc?.path) t = `${t}\n\n${docEditPrompt(m.doc)}`;
  return t;
};
// vitesse sous une réponse : « ⚡ 33,2 tok/s · 75 tokens · 2,3 s »
const fmt1 = (n) => new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1 }).format(n || 0);
export function usageText(u) {
  if (!u || !(u.tokens > 0)) return '';
  const parts = [];
  if (u.tps > 0) parts.push(T('{n} tok/s', { n: fmt1(u.tps) }));
  parts.push(T('{n} tokens', { n: `${u.estimated ? '≈' : ''}${new Intl.NumberFormat(LOCALE).format(u.tokens)}` }));
  if (u.ms > 0) parts.push(`${fmt1(u.ms / 1000)} s`);
  return parts.join(' · ');
}
// ce que le serveur a mesuré (llama.cpp, Ollama) : lecture du prompt, cache, contexte occupé
export function usageDetail(u) {
  if (!u || !u.ctxUsed) return '';
  const n = (v) => new Intl.NumberFormat(LOCALE).format(Math.round(v));
  return [T('mesuré par le serveur'),
    u.prompt ? `${T('prompt : {n} tokens', { n: n(u.prompt) })}${u.cached ? ` (${T('dont {n} repris du cache', { n: n(u.cached) })})` : ''}` : '',
    u.promptTps ? T('lecture : {n} tok/s', { n: fmt1(u.promptTps) }) : '',
    u.ctxMax ? T('contexte : {used} sur {max}', { used: n(u.ctxUsed), max: n(u.ctxMax) }) : '',
    u.ctxTemp ? T('dont {n} de pages et fichiers lus, libérés au prochain message', { n: n(u.ctxTemp) }) : ''].filter(Boolean).join(' · ');
}
// ce que l'IA reçoit : sans les erreurs ni les messages déjà résumés (« Compacter »), le résumé à leur place
const forAi = (list) => list.filter((m) => !m.error && !m.compacted).map((m) => (m.compact
  ? { role: 'user', content: `(Summary of our earlier conversation, written by you — continue from it:)\n${m.content}` }
  : { role: m.role, content: withFiles(m), ...(m.images?.length ? { images: m.images } : {}) }));
// v0.17.8 : une image jointe est réduite (1280 px au plus, JPEG) avant de partir : plus léger pour l'IA et la discussion gardée
export function shrinkImage(file, max = 1280) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad_image')); };
    img.src = url;
  });
}
const kindIcon = (p) => (/\.slides\.md$/i.test(p) ? 'multiples-screens' : /\.board\.json$/i.test(p) ? 'board' : /\.csv$/i.test(p) ? 'grid' : /\.html?$/i.test(p) ? 'globe' : 'paper');
const kindName = (p) => (/\.slides\.md$/i.test(p) ? T('Présentation') : /\.board\.json$/i.test(p) ? T('Tableau de projet') : /\.csv$/i.test(p) ? T('Tableur') : /\.html?$/i.test(p) ? T('Document') : /\.md$/i.test(p) ? T('Note') : T('Fichier'));
const noteTitle = (p) => nameOf(p).replace(/\.md$/i, '');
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
  // v0.17.8 : l'effort se choisit dans le menu « mode » de la nouvelle zone de message
  const EFFORTS = [
    { value: 'low', icon: 'bolt', label: T('Rapide'), desc: T('Réponse rapide et directe'), attrs: { class: 'effort-opt', 'data-effort': 'low' } },
    { value: 'high', icon: 'sparkles', label: T('Poussé'), desc: T('Cherche partout (base et web) et fait plus d\'actions avant de répondre'), attrs: { class: 'effort-opt', 'data-effort': 'high' } },
  ];
  let panel = null;
  function setEffort(v) {
    effort = v; localStorage.setItem('abm-chat-effort', v);
    panel?.setMode(v);
  }
  // ce que l'IA doit créer (menu « + ») et les fichiers joints (texte seulement)
  let make = null;
  let attach = []; // { name, size, text }
  let images = []; // v0.17.8 : { name, url } (data URL réduite)
  let editDoc = null; // { path, text } : document de l'IA à modifier avec le prochain message
  const MAKES = { note: ['paper', T('Note'), '.md'], document: ['pen', T('Document'), '.html'], sheet: ['grid', T('Tableur'), '.csv'], slides: ['multiples-screens', T('Présentation'), '.slides.md'], board: ['board', T('Tableau de projet'), '.board.json'], code: ['code', T('Code ou page web'), '.html, .js, .py…'] };
  const pending = h('div', { class: 'composer-chips', hidden: true });
  function drawPending() {
    const chips = [];
    if (make) {
      chips.push(h('span', { class: 'composer-chip make', 'data-make': make }, ico(MAKES[make][0], 'ic-s'), h('span', { text: T('Créer : {kind}', { kind: MAKES[make][1].toLowerCase() }) }),
        h('button', { type: 'button', class: 'chip-x', 'aria-label': T('Retirer'), onclick: (e) => leave(e, () => { make = null; }) }, ico('cross', 'ic-s'))));
    }
    if (editDoc) {
      chips.push(h('span', { class: 'composer-chip make doc', 'data-edit-doc': editDoc.path }, ico('pen', 'ic-s'), h('span', { class: 'composer-chip-name', text: T('Modifier : {name}', { name: nameOf(editDoc.path) }) }),
        h('button', { type: 'button', class: 'chip-x', 'aria-label': T('Ne plus modifier ce document'), onclick: (e) => leave(e, () => { editDoc = null; }) }, ico('cross', 'ic-s'))));
    }
    for (const im of images) {
      chips.push(h('span', { class: 'composer-chip image', 'data-attach-image': im.name }, h('img', { src: im.url, alt: im.name }), h('span', { class: 'composer-chip-name', text: im.name }),
        h('button', { type: 'button', class: 'chip-x', 'aria-label': T('Retirer {name}', { name: im.name }), onclick: (e) => leave(e, () => { images = images.filter((x) => x !== im); }) }, ico('cross', 'ic-s'))));
    }
    for (const f of attach) {
      chips.push(h('span', { class: 'composer-chip file', 'data-attach': f.name }, ico('paperclip', 'ic-s'), h('span', { class: 'composer-chip-name', text: f.name }), h('small', { text: fmtBytes(f.size) }),
        h('button', { type: 'button', class: 'chip-x', 'aria-label': T('Retirer {name}', { name: f.name }), onclick: (e) => leave(e, () => { attach = attach.filter((x) => x !== f); }) }, ico('cross', 'ic-s'))));
    }
    pending.hidden = !chips.length;
    pending.replaceChildren(...chips);
    meterUpdate();
  }
  // une pastille retirée s'efface en glissant avant de disparaître
  function leave(e, fn) {
    const chip = e.currentTarget.closest('.composer-chip');
    fn();
    if (!chip || calm()) { drawPending(); return; }
    chip.classList.add('leaving');
    setTimeout(drawPending, 190);
  }
  // jauge du contexte : la part de ce que l'IA peut lire d'un coup qu'occupe la discussion
  const meter = contextMeter({ onCompact: () => compactChat() });
  meter.classList.add('composer-meter');
  let aiModel = '';
  // v0.18.5 : le vrai maximum (llama.cpp, Ollama) et les vrais tokens de la dernière réponse
  let ctxMax = 0;
  async function readContext() {
    const m = panel?.model || '';
    try {
      const r = await api('GET', `/api/v1/ai/context${m ? `?model=${encodeURIComponent(m)}` : ''}`);
      if (m === (panel?.model || '')) { ctxMax = r.max || 0; meterUpdate(); }
    } catch { /* la jauge reste une estimation */ }
  }
  function meterUpdate() {
    if (!cur) return;
    const hist = (cur.messages || []).filter((m) => !m.compacted).reduce((a, m) => a + String(m.content || '').length + (m.attach || []).reduce((b, f) => b + (f.text?.length || f.size || 0), 0), 0);
    // la dernière réponse dit combien le contexte contenait vraiment ; le texte ajouté depuis reste estimé
    const lastMsg = (cur.messages || []).at(-1);
    // sans ce que les outils ont lu pour cette réponse : le prochain message ne le renvoie pas
    const real = lastMsg?.role === 'assistant' && lastMsg.usage?.ctxUsed ? Math.max(1, lastMsg.usage.ctxUsed - (lastMsg.usage.ctxTemp || 0)) : 0;
    const talk = Math.min(real, Math.round(hist / 4));
    const max = ctxMax || (real && lastMsg.usage.ctxMax) || 0;
    meter.update({ model: panel?.model || aiModel, limit: max || 32000, real: Boolean(max && real), realMax: Boolean(max), note: real ? usageDetail(lastMsg.usage) : '', parts: [
      { label: T('Consignes et notes lues'), chars: 6000, ...(real ? { tokens: real - talk } : {}), color: 'var(--text-3)' },
      { label: T('Discussion'), chars: hist, ...(real ? { tokens: talk } : {}), color: 'var(--accent)', compactable: true },
      { label: T('Fichiers et document joints'), chars: attach.reduce((a, f) => a + f.text.length, 0) + (editDoc?.text?.length || 0), color: 'var(--ai)' },
      { label: T('Ton message'), chars: input.value.length, color: 'var(--ok)' },
    ] });
  }
  const fileIn = h('input', { type: 'file', multiple: true, hidden: true, 'data-attach-input': '', accept: '.txt,.md,.csv,.tsv,.json,.html,.htm,.xml,.yml,.yaml,.js,.ts,.py,.css,.sql,.sh,.log,.ini,.toml,text/*,image/*' });
  const imageIn = h('input', { type: 'file', multiple: true, hidden: true, 'data-attach-image-input': '', accept: 'image/png,image/jpeg,image/webp,image/gif' });
  imageIn.addEventListener('change', async () => { await addFiles([...imageIn.files]); imageIn.value = ''; });
  fileIn.addEventListener('change', async () => { await addFiles([...fileIn.files]); fileIn.value = ''; });
  async function addFiles(list) {
    for (const f of list) {
      // v0.17.8 : une image part avec le message (l'IA la voit, si le modèle sait lire les images)
      if (/^image\//.test(f.type)) {
        if (images.length >= 4) { toast(T('4 images au plus par message'), { err: true }); continue; }
        if (f.size > 20 * 1024 * 1024) { toast(T('« {name} » est trop gros (20 Mo au plus)', { name: f.name }), { err: true }); continue; }
        try { images.push({ name: f.name || T('image'), url: await shrinkImage(f) }); } catch { toast(T('« {name} » n\'est pas une image lisible', { name: f.name }), { err: true }); }
        continue;
      }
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
  const MAKE_COLORS = { note: 'var(--file-md)', document: 'var(--file-word)', sheet: 'var(--file-excel)', slides: 'var(--file-ppt)', board: 'var(--file-board)', code: 'var(--file-code)' };
  panel = composerPanel({
    input, send, stop, pending, cls: 'chat-composer',
    tab: [notesBtn, webBtn],
    meter,
    plus: () => [
      { section: T('Joindre') },
      { label: T('Joindre une image'), icon: 'image', desc: T('photo, capture…'), attrs: { 'data-attach-image': '' }, run: () => imageIn.click() },
      { label: T('Joindre un fichier'), icon: 'paperclip', desc: T('texte, code, csv…'), run: () => fileIn.click() },
      { label: T('Lire un dossier'), icon: 'folder', run: () => pickFolder() },
      { label: T('Lire une note'), icon: 'paper', run: () => pickNote() },
      '-',
      { section: T('Créer') },
      ...Object.entries(MAKES).map(([k, [icon, label, hint]]) => ({ label, icon, color: MAKE_COLORS[k], desc: hint, attrs: { 'data-make-pick': k }, run: () => { make = k; drawPending(); input.focus(); } })),
    ],
    mode: { label: T('Effort de l\'IA'), value: effort, options: EFFORTS, onChange: (v) => setEffort(v) },
    model: true,
    onModel: () => readContext(),
  });
  const composer = panel.card;
  composer.append(fileIn, imageIn);
  // v0.17.8 : coller une image (Ctrl+V) l'ajoute au message
  input.addEventListener('paste', (e) => {
    const imgs = [...(e.clipboardData?.files || [])].filter((f) => /^image\//.test(f.type));
    if (!imgs.length) return;
    e.preventDefault();
    addFiles(imgs);
  });
  // glisser-déposer des fichiers sur la barre de saisie
  composer.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); composer.classList.add('drop'); } });
  composer.addEventListener('dragleave', () => composer.classList.remove('drop'));
  composer.addEventListener('drop', (e) => { if (!e.dataTransfer?.files?.length) return; e.preventDefault(); composer.classList.remove('drop'); addFiles([...e.dataTransfer.files]); });
  const main = h('section', { class: 'chat-main', 'aria-label': T('Discussion') },
    h('header', { class: 'chat-head' }, backBtn, titleIn, folderSel, delBtn),
    ctxBar, msgsEl,
    h('footer', { class: 'chat-foot' }, panel.el,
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
        deleteButton({ attrs: { 'data-confirm-delete': '' }, run: async () => {
          close();
          try {
            await api('DELETE', `/api/v1/chats/${c.id}`);
            data.chats = data.chats.filter((x) => x.id !== c.id);
            toast(T('Discussion supprimée'));
            if (cur?.id === c.id) go('/chat'); else drawList();
          } catch (e) { toast(T(e.message), { err: true }); }
        } })),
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
    if (m.compact) {
      const body = h('div', { class: 'md' });
      body.append(renderMarkdown(m.content, { path: '', resolve: state.resolve || (() => null) }).fragment);
      return h('details', { class: 'chat-compact-note', 'data-i': i, 'data-compact-note': '' },
        h('summary', {}, ico('sparkles', 'ic-s'), T('Discussion compactée : {n} messages résumés', { n: m.compact })), body);
    }
    const el = h('div', { class: `chat-msg ${m.role}${m.error ? ' err' : ''}${m.compacted ? ' compacted' : ''}`, 'data-i': i });
    if (m.role === 'user') {
      if (m.images?.length) el.append(h('div', { class: 'chat-images', 'data-msg-images': '' }, ...m.images.map((u) => h('img', { src: u, alt: T('Image jointe'), loading: 'lazy' }))));
      el.append(h('div', { class: 'chat-text', text: m.content }));
      if (m.doc?.path) el.append(h('div', { class: 'chat-attach' }, h('span', { class: 'composer-chip make doc', title: m.doc.path, 'data-msg-doc': m.doc.path }, ico('pen', 'ic-s'), h('span', { class: 'composer-chip-name', text: T('Modifier : {name}', { name: nameOf(m.doc.path) }) }))));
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
    if (m.done !== false) el.append(answerBar(m, i, el));
    return el;
  }
  // Barre sous une réponse : 👍 / 👎 (+ commentaire), relancer, copier, et la vitesse de l'IA
  function answerBar(m, i, el) {
    const rateBtn = (v, icon, label) => h('button', {
      class: `icon-btn small chat-rate${m.rating === v ? ' on' : ''}`, type: 'button', title: label, 'aria-label': label,
      'aria-pressed': String(m.rating === v), 'data-rate': v, onclick: () => rate(m, i, el, m.rating === v ? null : v),
    }, ico(icon, 'ic-s'));
    const last = i === cur.messages.length - 1 && cur.messages[i - 1]?.role === 'user';
    const speed = usageText(m.usage);
    const bar = h('div', { class: 'chat-msg-tools answer-bar', 'data-answer-bar': String(i) },
      rateBtn('up', 'thumbs-up', T('Bonne réponse')),
      rateBtn('down', 'thumbs-down', T('Mauvaise réponse')),
      last && !busy ? h('button', { class: 'icon-btn small', type: 'button', title: T('Relancer'), 'aria-label': T('Relancer la réponse'), 'data-regen': '', onclick: () => regenerate(i) }, ico('refresh', 'ic-s')) : '',
      h('button', { class: 'icon-btn small', type: 'button', title: T('Copier'), 'aria-label': T('Copier la réponse'), 'data-copy-answer': '', onclick: () => { navigator.clipboard?.writeText(m.content); toast(T('Copié')); } }, ico('copy', 'ic-s')),
      speed ? h('span', { class: 'answer-speed', 'data-answer-speed': '', title: [m.model, usageDetail(m.usage), m.usage?.estimated ? T('tokens estimés (le fournisseur ne les donne pas)') : ''].filter(Boolean).join(' · ') }, ico('bolt', 'ic-s'), h('span', { text: speed })) : '',
      m.usage?.ctxFull ? h('span', { class: 'answer-speed full', 'data-ctx-full': '', text: T('Arrêtée : contexte plein') })
        : m.usage?.trimmed ? h('span', { class: 'answer-speed', 'data-ctx-trimmed': String(m.usage.trimmed), title: T('Le contexte du modèle est petit pour cette demande : l\'appli a retiré ou raccourci d\'anciens messages, des pages lues ou des notes pour pouvoir répondre.'), text: T('Contexte serré : raccourci') }) : '');
    if (m.rating === 'down' && m.comment) bar.append(h('div', { class: 'answer-comment', 'data-answer-comment': '' }, ico('message', 'ic-s'), h('span', { text: m.comment })));
    return bar;
  }
  const rateId = (m, i) => `${cur.id || 'new'}:${i}:${String(m.at || '').replace(/[^\w:.-]/g, '')}`.slice(0, 120);
  async function rate(m, i, el, v, comment) {
    const before = { rating: m.rating, comment: m.comment };
    if (v) m.rating = v; else delete m.rating;
    if (v === 'down' && comment != null) { if (comment) m.comment = comment; else delete m.comment; }
    if (v !== 'down') delete m.comment;
    el.querySelector('[data-answer-bar]')?.replaceWith(answerBar(m, i, el));
    try {
      await api('POST', '/api/v1/ai/rating', { body: { id: rateId(m, i), rating: v || null, comment: v === 'down' ? (m.comment || '') : '', model: m.model || '', provider: m.provider || '' } });
      if (cur.id) await save({ messages: cur.messages.map(({ done, live, run, ...x }) => x) });
    } catch (e) {
      Object.assign(m, before); if (!before.rating) delete m.rating; if (!before.comment) delete m.comment;
      el.querySelector('[data-answer-bar]')?.replaceWith(answerBar(m, i, el));
      toast(T(e.message), { err: true }); return;
    }
    // v0.17.8 : 👍 ou 👎 → une note de 0 à 10 (et, pour 👎, ce qui n'allait pas) ; le texte arrive dès qu'on a noté
    if (v && comment == null) askComment(m, i, el, v);
    else if (v) toast(v === 'up' ? T('Merci, c\'est noté 👍') : T('Merci, c\'est noté'));
    else el.querySelector('.answer-feedback')?.remove();
  }
  // 👎 : on demande ce qui n'allait pas, en quelques touches (raisons à cocher) et un mot facultatif
  const REASONS = () => [['faux', T('C\'est faux')], ['vieux', T('Pas à jour')], ['hors', T('Hors sujet')], ['incomplet', T('Incomplet')], ['long', T('Trop long')], ['sources', T('Mauvaises sources')]];
  function askComment(m, i, el, v = 'down') {
    el.querySelector('.answer-feedback')?.remove();
    const picked = new Set();
    const reasons = v === 'down' ? h('div', { class: 'fb-reasons', role: 'group', 'aria-label': T('Qu\'est-ce qui n\'allait pas ?') }, ...REASONS().map(([id, label], k) => {
      const b = h('button', { type: 'button', class: 'fb-reason', 'aria-pressed': 'false', 'data-feedback-reason': id, style: { animationDelay: `${k * 35}ms` } }, h('i', { class: 'qn-cb' }), h('span', { text: label }));
      b.addEventListener('click', () => { if (picked.has(label)) picked.delete(label); else picked.add(label); b.classList.toggle('on', picked.has(label)); b.setAttribute('aria-pressed', String(picked.has(label))); });
      return b;
    })) : null;
    const text = (said) => [picked.size ? `[${[...picked].join(', ')}]` : '', String(said || '').trim()].filter(Boolean).join(' ');
    const close = () => { box.classList.add('leaving'); setTimeout(() => box.remove(), calm() ? 0 : 180); };
    const strip = npsStrip({ question: v === 'up' ? T('Super ! Quelle note tu lui donnes ?') : T('Quelle note tu donnes à cette réponse ?'), send: async ({ score, comment }) => {
      const said = text(comment);
      m.score = score;
      await api('POST', '/api/v1/feedback', { body: { score, comment: [said, m.model ? `(${m.model})` : ''].filter(Boolean).join(' ') } });
      if (v === 'down') await rate(m, i, el, 'down', said);
      else if (cur.id) await save({ messages: cur.messages.map(({ done, live, run, ...x }) => x) }).catch(() => {});
      setTimeout(close, calm() ? 0 : 1400);
    } });
    strip.querySelector('[data-nps-send]')?.setAttribute('data-feedback-send', '');
    const box = h('div', { class: 'answer-feedback', 'data-answer-feedback': v },
      reasons ? h('b', { class: 'fb-q', text: T('Qu\'est-ce qui n\'allait pas ?') }) : '', reasons || '', strip,
      h('div', { class: 'chat-edit-actions' }, h('button', { class: 'btn ghost small', type: 'button', 'data-feedback-skip': '', onclick: () => { close(); toast(T('Merci, c\'est noté')); } }, T('Passer'))));
    // le bouton Envoyer de la carte est refait quand on choisit une note : on lui remet son repère
    new MutationObserver(() => strip.querySelector('[data-nps-send]:not([data-feedback-send])')?.setAttribute('data-feedback-send', '')).observe(strip, { childList: true, subtree: true });
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } });
    el.querySelector('[data-answer-bar]')?.after(box);
  }
  // relancer : la dernière réponse est refaite à partir du même message
  function regenerate(i) {
    if (busy) return;
    const um = cur.messages[i - 1];
    if (um?.role !== 'user') return;
    cur.messages.splice(i - 1);
    ask(um.content, { attach: um.attach, make: um.make, doc: um.doc, images: um.images });
  }
  function fill(body, m) {
    body.hidden = !m.content && m.done === false; // pendant la réflexion, seul le bloc « Réfléchit » se voit
    if (body.hidden) return body.replaceChildren();
    const { fragment } = renderMarkdown(webLinks(m.content || '…', m.web), { path: '', resolve: state.resolve || (() => null) });
    body.replaceChildren(fragment);
    revealWords(body, m, m.done === false);
    if (m.done === false) return;
    // documents écrits par l'IA (```csv file=…) : une carte avec un vrai aperçu, le code,
    // « Créer dans ta base » et « Modifier avec l'IA » (v0.13.2)
    const blocks = codeBlocks(m.content);
    body.querySelectorAll('pre').forEach((pre, k) => {
      const blk = blocks[k];
      if (blk?.path) pre.replaceWith(docCard(m, blk, pre));
      else if (blk?.lang === 'artifact') { const spot = document.createComment(''); pre.replaceWith(spot); spot.replaceWith(artifactCard(m, blk, pre)); }
      else if (blk?.lang === 'questionnaire') { const q = askCard(m, blk); if (q) pre.replaceWith(q); }
    });
  }
  // v0.17.6 : mini page web de l'IA (statistiques, graphique, petite appli), en direct dans un cadre
  // isolé : pas d'accès à l'appli ni à tes cookies. Sa hauteur suit son contenu.
  function artifactCard(m, blk, pre) {
    const title = blk.info?.match(/title=["']?([^"'\n]+)/)?.[1]?.trim() || T('Mini page');
    const sizer = '<script>(()=>{const s=()=>parent.postMessage({abmArtifact:1,h:Math.ceil(document.documentElement.scrollHeight)},"*");addEventListener("load",s);new ResizeObserver(s).observe(document.documentElement);setTimeout(s,50)})()</' + 'script>';
    const frame = h('iframe', { class: 'ai-artifact-frame', title, sandbox: 'allow-scripts allow-modals allow-forms allow-pointer-lock allow-popups', referrerpolicy: 'no-referrer', 'data-artifact-frame': '' });
    frame.srcdoc = /<\/body>/i.test(blk.code) ? blk.code.replace(/<\/body>/i, `${sizer}</body>`) : `${blk.code}${sizer}`;
    const onMsg = (e) => {
      if (!frame.isConnected) { removeEventListener('message', onMsg); return; }
      if (e.source !== frame.contentWindow || !e.data?.abmArtifact) return;
      frame.style.height = `${Math.max(120, Math.min(Number(e.data.h) || 0, card.classList.contains('big') ? 4000 : 640))}px`;
    };
    addEventListener('message', onMsg);
    pre.classList.add('ai-doc-code');
    let showCode = false;
    // le code s'affiche à la place de la page sans la retirer (elle garde son état et ne se recharge pas)
    pre.hidden = true;
    const panel = h('div', { class: 'ai-artifact-panel' }, frame, pre);
    const codeBtn = h('button', { class: 'btn ghost small', type: 'button', 'data-artifact-code': '', title: T('Code'), 'aria-label': T('Code'), onclick: () => { showCode = !showCode; pre.hidden = !showCode; frame.hidden = showCode; codeBtn.classList.toggle('on', showCode); } }, ico('code', 'ic-s'), h('span', { class: 'lbl-x', text: T('Code') }));
    const bigBtn = h('button', { class: 'btn ghost small', type: 'button', 'data-artifact-big': '', title: T('Agrandir'), 'aria-label': T('Agrandir'), onclick: () => { card.classList.toggle('big'); frame.contentWindow?.postMessage('resize', '*'); } }, ico('multiples-screens', 'ic-s'), h('span', { class: 'lbl-x', text: T('Agrandir') }));
    const target = `Pages/${title.replace(/[\\/:*?"<>|#[\]]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Page'}.html`;
    const made = (m.created || []).includes(target);
    const saveBtn = h('button', { class: `btn ${made ? 'ghost' : 'primary'} small`, type: 'button', 'data-artifact-save': '', disabled: made }, ico(made ? 'check' : 'globe', 'ic-s'), made ? T('Enregistrée') : T('Garder dans ta base'));
    saveBtn.onclick = () => createFile(m, target, blk.code, saveBtn);
    const card = h('div', { class: 'ai-artifact', 'data-artifact': title },
      h('div', { class: 'ai-artifact-head' }, h('span', { class: 'ai-doc-ico' }, ico('globe', 'ic-s')), h('b', { text: title }), h('span', { class: 'ai-file-kind', text: T('Mini page') })),
      panel,
      h('div', { class: 'ai-code-tools' }, saveBtn, bigBtn, codeBtn,
        h('button', { class: 'btn ghost small', type: 'button', title: T('Copier'), 'aria-label': T('Copier'), onclick: () => { navigator.clipboard?.writeText(blk.code); toast(T('Copié')); } }, ico('copy', 'ic-s'), h('span', { class: 'lbl-x', text: T('Copier') }))));
    // une fois arrivée, la carte ne rejoue plus son entrée (sinon « Réduire » la refaisait apparaître en glissant)
    card.addEventListener('animationend', () => card.classList.add('settled'), { once: true });
    return card;
  }
  // v0.17.6 : questionnaire envoyé par l'IA quand elle hésite ; les réponses partent comme ton message suivant
  function askCard(m, blk) {
    let q = null;
    try { q = JSON.parse(blk.code); } catch { return null; }
    const qs = (Array.isArray(q?.questions) ? q.questions : []).filter((x) => x?.q && Array.isArray(x.options) && x.options.length).slice(0, 4);
    if (!qs.length) return null;
    const at = cur.messages.indexOf(m);
    const answered = at >= 0 && at < cur.messages.length - 1;
    if (answered) {
      const next = cur.messages[at + 1];
      return h('div', { class: 'ai-ask done', 'data-ask': 'done' }, ico('check-circle', 'ic-s'), h('span', { text: q.title || qs[0].q }),
        next?.role === 'user' ? h('small', { class: 'muted', text: T('Répondu') }) : '');
    }
    const steps = qs.map((x, k) => ({ id: `q${k}`, q: String(x.q), multi: x.multi === true, other: true, options: x.options.map((o) => ({ value: String(o), label: String(o) })) }));
    const card = questionnaire({
      title: q.title || '', steps, submitLabel: T('Envoyer mes réponses'), doneTitle: T('Réponses envoyées'),
      finish: async (ans) => {
        if (busy) throw new Error('busy');
        const lines = steps.map((s) => {
          const picked = (ans[s.id] || []).filter((v) => v !== '__other');
          if (ans[`${s.id}_other`]) picked.push(ans[`${s.id}_other`]);
          return `- ${s.q} ${picked.length ? picked.join(', ') : T('(pas de réponse)')}`;
        });
        setTimeout(() => ask(`${T('Mes réponses :')}\n${lines.join('\n')}`), 350);
      },
    });
    card.classList.add('ai-ask');
    card.dataset.ask = 'open';
    return card;
  }
  // la version précédente d'un document dans la discussion (pour « +3 −1 lignes »)
  function previousVersion(m, path) {
    const at = cur.messages.indexOf(m);
    for (let j = at - 1; j >= 0; j--) {
      const x = cur.messages[j];
      if (x.role === 'user' && x.doc?.path === path && typeof x.doc.text === 'string') return x.doc.text;
      if (x.role !== 'assistant' || x.error) continue;
      const b = codeBlocks(x.content).filter((y) => y.path === path).pop();
      if (b) return b.code;
    }
    return null;
  }
  function docCard(m, blk, pre) {
    const target = blk.path;
    const kind = docKind(target);
    const made = (m.created || []).includes(target);
    const prev = previousVersion(m, target);
    const update = prev != null; // nouvelle version d'un document déjà écrit dans la discussion
    const diff = update ? lineDiff(prev, blk.code) : null;
    const card = h('div', { class: `ai-doc kind-${kind}`, 'data-ai-doc': target });
    const head = h('div', { class: 'ai-file-head ai-doc-head', 'data-ai-file': target },
      h('span', { class: 'ai-doc-ico' }, ico(DOC_ICON[kind] || 'paper', 'ic-s')),
      h('span', { class: 'ai-doc-name' }, h('b', { text: nameOf(target) }), h('small', { text: [target.includes('/') ? target.slice(0, target.lastIndexOf('/')) : '', docSummary(target, blk.code)].filter(Boolean).join(' · ') })),
      h('span', { class: 'ai-file-kind', text: DOC_LABEL()[kind] }),
      diff ? h('span', { class: 'ai-file-stat', title: T('Changements depuis la version d\'avant'), 'data-ai-doc-diff': '' }, h('span', { class: 'add', text: `+${diff.plus}` }), h('span', { class: 'del', text: `−${diff.minus}` })) : '');
    // onglets Aperçu / Code
    let preview = null;
    const panel = h('div', { class: 'ai-doc-panel' });
    const tabs = ['preview', 'code'].map((t) => h('button', { type: 'button', role: 'tab', class: 'ai-doc-tab', 'data-doc-tab': t, onclick: () => show(t) }, ico(t === 'preview' ? 'eye' : 'code', 'ic-s'), t === 'preview' ? T('Aperçu') : T('Code')));
    pre.classList.add('ai-doc-code');
    const show = (t) => {
      tabs.forEach((b) => { const on = b.dataset.docTab === t; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
      if (t === 'preview') panel.replaceChildren(preview ||= docPreview(target, blk.code, { resolve: state.resolve || (() => null) }));
      else panel.replaceChildren(pre);
    };
    const openBtn = h('button', { class: 'btn ghost small', type: 'button', 'data-ai-open': target, hidden: !made, onclick: () => ctx.openPath(target) }, ico('external-link', 'ic-s'), T('Ouvrir'));
    const makeLabel = made ? T('Créé') : update ? T('Mettre à jour dans ta base') : T('Créer dans ta base');
    const makeBtn = h('button', { class: `btn ${made ? 'ghost' : 'primary'} small`, type: 'button', 'data-ai-create': target, disabled: made }, ico(made ? 'check' : kindIcon(target), 'ic-s'), makeLabel);
    makeBtn.onclick = () => createFile(m, target, blk.code, makeBtn, { update });
    const modifyBtn = h('button', { class: 'btn ghost small', type: 'button', 'data-ai-modify': target, title: T('Demande à l\'IA de changer ce document') }, ico('sparkles', 'ic-s'), T('Modifier avec l\'IA'));
    modifyBtn.onclick = () => {
      editDoc = { path: target, text: blk.code };
      drawPending();
      input.placeholder = T('Que faut-il changer dans « {name} » ?', { name: nameOf(target) });
      input.focus();
    };
    const tools = h('div', { class: 'ai-code-tools ai-doc-tools' }, makeBtn, openBtn, modifyBtn,
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => { navigator.clipboard?.writeText(blk.code); toast(T('Copié')); } }, ico('copy', 'ic-s'), T('Copier')));
    card.append(head, h('div', { class: 'ai-doc-tabs', role: 'tablist', 'aria-label': T('Vue du document') }, ...tabs), panel, tools);
    show(codeFirst(target) ? 'code' : 'preview');
    return card;
  }
  async function createFile(m, target, text, btn, { update = false } = {}) {
    btn.disabled = true;
    const content = text.endsWith('\n') ? text : `${text}\n`;
    const isNote = /\.md$/i.test(target);
    try {
      let exists = true;
      try { await (isNote ? notesApi.get(target) : filesApi.get(target)); } catch { exists = false; }
      // nouvelle version demandée avec « Modifier avec l'IA » : on remplace sans redemander
      if (exists && !update && !confirm(T('« {name} » existe déjà. Le remplacer ?', { name: target }))) { btn.disabled = false; return; }
      if (isNote) await notesApi.put(target, content); else await filesApi.put(target, content);
      m.created = [...new Set([...(m.created || []), target])];
      if (cur.id) await save({ messages: cur.messages.map(({ done, live, ...x }) => x) });
      ctx.refresh?.();
      drawMsgs();
      toast(update ? T('Fichier mis à jour : {name}', { name: target }) : T('Fichier créé : {name}', { name: target }), { ms: 4000 });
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
      meterUpdate();
      return;
    }
    cur.messages.forEach((m, i) => msgsEl.append(bubble(m, i)));
    msgsEl.scrollTop = msgsEl.scrollHeight;
    meterUpdate();
  }
  // v0.17.6 : « Compacter » (jauge du contexte) : l'IA résume les anciens messages ; ils restent
  // affichés (grisés) mais elle ne lit plus que le résumé et les derniers échanges.
  async function compactChat() {
    if (busy || !cur) return;
    const live = cur.messages.filter((m) => !m.compacted && !m.compact && !m.error);
    const keep = 2; // le dernier échange reste tel quel
    const old = live.slice(0, Math.max(0, live.length - keep));
    if (old.length < 2) { toast(T('Pas encore assez de messages à résumer')); return; }
    const prev = cur.messages.find((m) => m.compact && !m.compacted);
    const r = await api('POST', '/api/v1/ai/compact', { body: { messages: forAi([...(prev ? [prev] : []), ...old]) } });
    for (const m of old) m.compacted = true;
    for (const m of live) if (m.usage) delete m.usage.ctxUsed; // le contexte mesuré avant n'est plus le bon
    if (prev) prev.compacted = true;
    const at = cur.messages.indexOf(live[live.length - keep] || live.at(-1));
    cur.messages.splice(at < 0 ? cur.messages.length : at, 0, { role: 'assistant', content: r.summary, compact: old.length + (prev ? prev.compact : 0), at: new Date().toISOString() });
    drawMsgs();
    if (cur.id) await save({ messages: cur.messages.map(({ done, live: l, run, ...x }) => x) });
    toast(T('Discussion compactée'));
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
      ask(v, { attach: m.attach, make: m.make, images: m.images });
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
    const pics = typeof given === 'string' ? (opts.images || []) : images.map((x) => x.url);
    const text = (typeof given === 'string' ? given : input.value).trim() || (pics.length ? T('Regarde cette image.') : '');
    if (!text || busy) return;
    const files = typeof given === 'string' ? (opts.attach || []) : attach;
    const want = typeof given === 'string' ? (opts.make || null) : make;
    const doc = typeof given === 'string' ? (opts.doc || null) : editDoc;
    if (typeof given !== 'string') { input.value = ''; grow(); attach = []; images = []; make = null; editDoc = null; input.placeholder = T('Écris ton message…'); drawPending(); }
    const um = { role: 'user', content: text, at: new Date().toISOString() };
    if (files.length) um.attach = files.map(({ name, size, text: t }) => ({ name, size, text: t }));
    if (pics.length) um.images = pics;
    if (want) um.make = want;
    if (doc?.path) um.doc = { path: doc.path, text: doc.text || '' };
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
        mode: 'notes', context: cur.context, signal: ctrl.signal, web: useWeb, notes: notesOn, effort, make: want || undefined, model: panel.model || undefined,
        messages: forAi(cur.messages.filter((m) => m !== answer)),
        on: {
          meta: (o) => {
            answer.sources = [];
            const s = st.meta(o);
            think.step(s, { id: 'base', chips: st.chips(o.sources || []) });
          },
          done: (o) => {
            answer.sources = o.sources || []; if (o.web?.length) answer.web = o.web; else delete answer.web;
            if (o.usage) { answer.usage = o.usage; if (o.usage.ctxMax) ctxMax = o.usage.ctxMax; else if (o.usage.ctxUsed) readContext(); }
            if (o.model) answer.model = o.model;
            if (o.provider) answer.provider = o.provider;
          },
          web: (o) => {
            const run = webCard();
            if (o.queries?.length && !o.results) run.start(o.queries);
            else run.results(o);
            // une recherche qui démarre est un appel d'outil (point bleu) ; ses résultats, une étape normale
            const s = st.web(o); if (s) think.step(s, { id: 'web', ...(o.queries?.length && !o.results ? { tool: 'web_search' } : {}) });
            // pendant l'écriture, les [1], [2]… deviennent déjà des liens
            if (o.results?.length) answer.web = o.results.map(({ title, url, n }) => ({ title, url, n }));
          },
          // llama.cpp dit où il en est de la lecture du prompt
          prompt: (o) => { think.retract('prompt'); if (!wrote && o.total > 2000 && o.done < o.total) think.step(T('Lit le contexte : {pct} %', { pct: Math.round((o.done / o.total) * 100) }), { id: 'prompt' }); },
          // l'IA ouvre une page trouvée, puis l'a lue (ou pas)
          open: (o) => {
            webCard().open(o);
            const s = st.open(o); if (s) think.step(s, { id: 'web', ...(o.state === 'now' ? { tool: 'open_page' } : {}) });
            if (o.n && !answer.web?.some((w) => w.n === o.n)) answer.web = [...(answer.web || []), { title: o.title, url: o.url, n: o.n }];
          },
          reset: () => { if (wrote) think.retract('write'); answer.content = ''; wrote = false; paint(); },
          think: (t) => think.thought(t),
          // « Écrit la réponse » seulement pour du vrai texte (pas une ligne « @search … » ou « @read … »)
          delta: (t) => { answer.content += t; if (!wrote && /\S/.test(answer.content) && !/^\s*@/.test(answer.content)) { wrote = true; think.step(st.write(), { id: 'write' }); } if (!raf) raf = requestAnimationFrame(paint); },
          read: (o) => { if (wrote) think.retract('write'); answer.content = ''; wrote = false; think.step(st.read(o), { tool: 'read_file', chips: st.chips(o.paths || o.notes || []) }); },
          // l'IA relance elle-même une recherche : on efface sa ligne « @search … » ; ce qu'elle a écrit
          // avant d'appeler un outil rejoint sa réflexion
          search: (o) => {
            if (wrote) think.retract('write');
            const said = o?.said || (/^\s*@/.test(answer.content) ? '' : answer.content.trim());
            answer.content = ''; wrote = false;
            if (said) think.thought(said);
            if (raf) { cancelAnimationFrame(raf); raf = 0; }
            paint();
          },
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
  input.addEventListener('input', () => { grow(); meterUpdate(); });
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
          h('p', { class: 'muted', text: T('Choisis un fournisseur (Ollama, OpenAI…) et active le chatbot dans Réglages › IA et chatbot.') }),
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
    aiModel = st.model || '';
    readContext();
    side.hidden = false; main.hidden = false; blocked.hidden = true;
    try { await reload(); } catch (e) { if (e.code === 'ai_denied') return showBlocked('denied'); toast(T(e.message), { err: true }); }
    await open(id);
  }
  return { root, open, start, abort: () => busy?.abort() };
}
