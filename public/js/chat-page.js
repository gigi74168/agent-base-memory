// L'écran de chat (/chat) : la liste des chats à gauche (épinglés, dossiers, puis par date),
// et le chat ouvert à droite. Un chat temporaire (/chat/temp) reste dans la page : rien n'est
// envoyé à /chats, il disparaît quand on le quitte. On peut faire lire à l'IA un dossier ou des notes de la base
// (« Lire un dossier », « Lire une note ») : elle répond surtout à partir de ça.
// Les autres chats sont gardés sur le serveur, une liste par compte.
// Sur téléphone : la liste, puis le chat en plein écran avec un bouton retour.
import { T, LOCALE } from './i18n.js';
import { withCsp, AI_FRAME_SANDBOX } from './frame-csp.js';
import { extractText, EXTRACTABLE } from './doc-extract.js';
import { h, ico, toast, isMobile, confirmBox, downloadBlob } from './ui.js';
import { api, notes as notesApi, files as filesApi } from './api.js';
import { renderMarkdown } from './md.js';
import { revealWords } from './ai-reveal.js';
import { streamChat, codeBlocks, lineDiff } from './ai-stream.js';
import { thinking, thoughtView, stepsFor } from './ai-thinking.js';
import { webRun, webView, webLinks, favicon } from './ai-web.js';
import { popover, contextMenu } from './editors/common.js';
import { contextMeter, deleteButton, questionnaire, npsStrip, calm } from './fx.js';
import { composerPanel } from './composer.js';
import { docKind, docPreview, docSummary, docEditPrompt, codeFirst, DOC_LABEL, DOC_ICON } from './doc-preview.js';

let page = null; // l'écran en cours (gardé tant qu'on reste sur /chat)
const ROOT = '';
const bare = (list) => list.map(({ done, live, run, saving, ...m }) => m); // les messages sans ce qui ne vit que dans la page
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
export function leaveChatPage() { const old = page; page = null; old?.leave(); }

function buildPage(ctx) {
  const { go, state } = ctx;
  let data = { chats: [], folders: [] };
  let cur = null; // le chat ouvert (complet), ou un brouillon sans id
  let busy = null; // AbortController de la réponse en cours
  const running = new Map(); // v0.20 : id du chat → { chat, ctrl } des réponses encore en route (rouvrir les retrouve)
  let filter = '';
  const closed = new Set(JSON.parse(localStorage.getItem('abm-chat-closed') || '[]'));

  const search = h('input', { class: 'input chat-search', type: 'search', placeholder: T('Chercher un chat…'), 'aria-label': T('Chercher un chat'), autocomplete: 'off' });
  const listEl = h('nav', { class: 'chat-list', 'aria-label': T('Chats') });
  const hideBtn = h('button', { class: 'icon-btn small chat-side-hide', type: 'button', title: T('Cacher la liste des chats'), 'aria-label': T('Cacher la liste des chats'), 'data-chat-side': 'hide', onclick: () => setSide(false) }, ico('sidebar', 'ic-s'));
  const tempSide = h('button', { class: 'chat-temp-row', type: 'button', 'data-chat-temp': '', onclick: () => go('/chat/temp') }, ico('eye-off', 'ic-s'), h('span', { text: T('Chat temporaire') }), h('small', { text: T('rien n\'est gardé') }));
  const side = h('aside', { class: 'chat-side', 'aria-label': T('Liste des chats') },
    h('div', { class: 'chat-side-top' }, h('b', { text: T('Chats') }), hideBtn),
    h('div', { class: 'chat-side-head' },
      h('button', { class: 'btn primary chat-new', type: 'button', 'data-chat-new': '', onclick: () => go('/chat/new') }, ico('plus', 'ic-s'), T('Nouveau chat')),
      tempSide),
    search, listEl,
    h('div', { class: 'chat-side-foot' },
      h('button', { class: 'chat-help', type: 'button', 'data-chat-memory': '', onclick: () => memoryPanel() }, ico('lightbulb', 'ic-s'), T('Mémoire de l\'IA')),
      h('button', { class: 'chat-help', type: 'button', 'data-chat-import': '', onclick: () => importIn.click() }, ico('upload', 'ic-s'), T('Importer des chats')),
      h('button', { class: 'chat-help', type: 'button', 'data-chat-help': '', onclick: () => help() }, ico('info', 'ic-s'), T('Comment ça marche ?'))));
  // v0.20 : importer des chats (export d'ici, de ChatGPT ou de Claude)
  const importIn = h('input', { type: 'file', hidden: true, accept: '.json,application/json', 'data-chat-import-input': '' });
  importIn.addEventListener('change', async () => {
    const f = importIn.files?.[0]; importIn.value = '';
    if (!f) return;
    try {
      const r = await api('POST', '/api/v1/chats/import', { body: JSON.parse(await f.text()) });
      toast(T('{n} chats importés', { n: r.imported }));
      await reload();
    } catch (e) { toast(e instanceof SyntaxError ? T('Ce fichier n\'est pas du JSON.') : T(e.message), { err: true }); }
  });
  side.append(importIn);
  // en-tête du chat ouvert : une seule barre, avec seulement ce qui sert à ce moment-là
  const titleIn = h('input', { class: 'chat-title', 'aria-label': T('Titre du chat'), placeholder: T('Nouveau chat'), maxlength: 120 });
  const titleTxt = h('b', { class: 'chat-title-txt' });
  const folderBtn = h('button', { class: 'chat-in-folder', type: 'button', 'data-chat-in-folder': '', onclick: () => moveChat(cur) });
  const tempBtn = h('button', { class: 'btn ghost small chat-temp-btn', type: 'button', 'data-chat-temp-toggle': '', title: T('Un chat temporaire n\'est pas gardé dans ta liste'), onclick: () => go(cur?.temp ? '/chat/new' : '/chat/temp') }, ico('eye-off', 'ic-s'), T('Temporaire'));
  const keepBtn = h('button', { class: 'btn ghost small', type: 'button', 'data-chat-keep': '', title: T('L\'ajouter à la liste de tes chats'), onclick: () => keepChat(cur) }, ico('bookmark', 'ic-s'), T('Garder ce chat'));
  const newBtn = h('button', { class: 'icon-btn chat-new-top', type: 'button', title: T('Nouveau chat'), 'aria-label': T('Nouveau chat'), 'data-chat-new-top': '', onclick: () => go('/chat/new') }, ico('plus'));
  const moreBtn = h('button', { class: 'icon-btn', type: 'button', title: T('Options du chat'), 'aria-label': T('Options du chat'), 'aria-haspopup': 'menu', 'data-chat-more': '', onclick: () => popover(moreBtn, chatMenu(data.chats.find((x) => x.id === cur.id) || cur), { label: T('Options du chat') }) }, ico('dots-horizontal'));
  const showBtn = h('button', { class: 'icon-btn chat-side-show', type: 'button', title: T('Afficher la liste des chats'), 'aria-label': T('Afficher la liste des chats'), 'data-chat-side': 'show', onclick: () => setSide(true) }, ico('sidebar'));
  const backBtn = h('button', { class: 'icon-btn only-mobile chat-back', type: 'button', title: T('Retour aux chats'), 'aria-label': T('Retour aux chats'), onclick: () => go('/chat') }, ico('arrow-left'));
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
  const fileIn = h('input', { type: 'file', multiple: true, hidden: true, 'data-attach-input': '', accept: '.txt,.md,.csv,.tsv,.json,.html,.htm,.xml,.yml,.yaml,.js,.ts,.py,.css,.sql,.sh,.log,.ini,.toml,.pdf,.docx,.xlsx,.pptx,text/*,image/*,application/pdf' });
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
      // v0.20 : PDF, Word, Excel et PowerPoint : on en tire le texte ici, dans le navigateur
      if (EXTRACTABLE.test(f.name || '') || f.type === 'application/pdf') {
        if (f.size > 25 * 1024 * 1024) { toast(T('« {name} » est trop gros (25 Mo au plus)', { name: f.name }), { err: true }); continue; }
        const wait = toast(T('Lecture de « {name} »…', { name: f.name }), { ms: 60000 });
        try {
          const r = await extractText(f);
          if (!r?.text?.trim() || r.empty) { toast(T('« {name} » ne contient pas de texte lisible (document scanné ?)', { name: f.name }), { err: true }); continue; }
          const t = r.text.length > 60000 ? `${r.text.slice(0, 60000)}\n[…]` : r.text;
          attach.push({ name: f.name, size: f.size, text: r.cut ? `${t}\n[${T('{n} pages, seules les 200 premières sont lues', { n: r.pages })}]` : t });
        } catch { toast(T('« {name} » n\'a pas pu être lu', { name: f.name }), { err: true }); } finally { wait?.remove?.(); }
        continue;
      }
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
      { label: T('Joindre un fichier'), icon: 'paperclip', desc: T('PDF, Word, Excel, texte, code…'), run: () => fileIn.click() },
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
  const main = h('section', { class: 'chat-main', 'aria-label': T('Chat') },
    h('header', { class: 'topbar chat-head' }, backBtn, showBtn, folderBtn, titleTxt, titleIn, tempBtn, keepBtn, newBtn, moreBtn),
    ctxBar, msgsEl,
    h('footer', { class: 'chat-foot' }, panel.el,
      h('p', { class: 'chat-hint', text: T('L\'IA peut se tromper : vérifie ce qui compte.') })));
  const blocked = h('div', { class: 'chat-blocked', hidden: true });
  const layout = h('div', { class: 'chat-layout' }, side, main, blocked);
  const root = h('div', { class: 'view chat-view' }, layout);
  // ordinateur : la liste se cache (le choix est gardé sur l'appareil)
  function setSide(on) {
    layout.classList.toggle('side-off', !on);
    try { localStorage.setItem('abm-chat-side', on ? '1' : '0'); } catch { /* stockage plein */ }
    (on ? hideBtn : showBtn).focus({ preventScroll: true });
  }
  if (localStorage.getItem('abm-chat-side') === '0') layout.classList.add('side-off');

  // ---------- liste ----------
  const FOLDER_MAX = 5; // chats montrés par dossier avant « Voir les autres »
  let projects = {}; // v0.20 : dossiers devenus projets
  const unfolded = new Set();
  let found = null; // { q, results } : ce que le serveur a trouvé dans le texte des chats
  const row = (c, snippet = '') => {
    const a = h('a', { class: `chat-item${cur?.id === c.id ? ' on' : ''}`, href: `/chat/${c.id}`, 'data-chat': c.id, title: new Date(c.updated).toLocaleString(LOCALE, { dateStyle: 'long', timeStyle: 'short' }), 'aria-current': cur?.id === c.id ? 'page' : null,
      onclick: (e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); go(`/chat/${c.id}`); } },
    h('span', { class: 'chat-item-title', text: c.title || T('Nouveau chat') }), snippet ? h('small', { text: snippet }) : '');
    a.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-abm-chat', c.id); e.dataTransfer.effectAllowed = 'move'; });
    contextMenu(a, () => chatMenu(c), { label: T('Options du chat') });
    const more = h('button', { class: 'icon-btn small chat-item-more', type: 'button', title: T('Options du chat'), 'aria-label': T('Options de « {name} »', { name: c.title || T('Nouveau chat') }), 'aria-haspopup': 'menu', 'data-chat-item-more': c.id, onclick: () => popover(more, chatMenu(c), { label: T('Options du chat') }) }, ico('dots-horizontal', 'ic-s'));
    return h('li', { class: `chat-row${cur?.id === c.id ? ' on' : ''}` }, a, more);
  };
  const items = (list) => h('ul', { class: 'chat-items' }, ...list.map((c) => row(c)));
  // « Aujourd'hui », « Hier », « 7 derniers jours », « 30 derniers jours », puis par mois
  function dayGroup(iso) {
    const d = new Date(iso);
    if (Number.isNaN(+d)) return T('Plus ancien');
    const midnight = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate());
    const days = Math.round((midnight(new Date()) - midnight(d)) / 86400000);
    if (days <= 0) return T('Aujourd\'hui');
    if (days === 1) return T('Hier');
    if (days <= 7) return T('7 derniers jours');
    if (days <= 30) return T('30 derniers jours');
    const m = d.toLocaleDateString(LOCALE, { month: 'long', year: 'numeric' });
    return m[0].toUpperCase() + m.slice(1);
  }
  // déposer un chat sur un dossier l'y range ; sur les chats par date, il en sort
  function dropZone(el, folder) {
    const has = (e) => [...(e.dataTransfer?.types || [])].includes('text/x-abm-chat');
    el.addEventListener('dragover', (e) => { if (has(e)) { e.preventDefault(); el.classList.add('drop'); } });
    el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('drop'); });
    el.addEventListener('drop', (e) => {
      if (!has(e)) return;
      e.preventDefault(); el.classList.remove('drop');
      const c = data.chats.find((x) => x.id === e.dataTransfer.getData('text/x-abm-chat'));
      if (c && (c.folder || '') !== folder) patchChat(c, { folder });
    });
    return el;
  }
  const heading = (text, ...tools) => h('div', { class: 'chat-sec' }, h('span', { text }), ...tools);
  function drawList() {
    const q = filter.trim();
    if (q) return drawFound(q);
    const at = listEl.scrollTop;
    const out = [];
    const archived = data.chats.filter((c) => c.archived);
    const live = data.chats.filter((c) => !c.archived);
    const pinned = live.filter((c) => c.pinned);
    if (pinned.length) out.push(h('section', { 'data-chat-group': 'pinned' }, heading(T('Épinglés')), items(pinned)));
    const rest = live.filter((c) => !c.pinned);
    if (data.folders.length) {
      out.push(h('section', { 'data-chat-group': 'folders' },
        heading(T('Dossiers'), h('button', { class: 'icon-btn small', type: 'button', title: T('Nouveau dossier'), 'aria-label': T('Nouveau dossier'), 'data-chat-new-folder': '', onclick: () => newFolder() }, ico('plus', 'ic-s'))),
        ...data.folders.map((f) => folderBlock(f, rest.filter((c) => c.folder === f)))));
    }
    const loose = rest.filter((c) => !c.folder || !data.folders.includes(c.folder));
    const byDay = new Map();
    for (const c of loose) { const k = dayGroup(c.updated); byDay.set(k, [...(byDay.get(k) || []), c]); }
    if (byDay.size) out.push(dropZone(h('section', { 'data-chat-group': 'dates' }, ...[...byDay].flatMap(([k, list]) => [heading(k), items(list)])), ROOT));
    if (archived.length) {
      const openArch = unfolded.has('__archived');
      out.push(h('section', { 'data-chat-group': 'archived' },
        h('button', { class: 'chat-group-name', type: 'button', 'aria-expanded': String(openArch), onclick: () => { if (openArch) unfolded.delete('__archived'); else unfolded.add('__archived'); drawList(); } },
          ico(openArch ? 'chevron-down' : 'chevron-right', 'ic-s'), ico('archive', 'ic-s'), h('span', { text: T('Archivés') }), h('small', { text: String(archived.length) })),
        openArch ? items(archived) : ''));
    }
    if (!data.chats.length) out.push(h('p', { class: 'chat-empty-list', text: T('Tes chats s\'afficheront ici. Pour commencer, écris ta question.') }));
    else if (!data.folders.length) out.push(h('button', { class: 'chat-add-folder', type: 'button', 'data-chat-new-folder': '', onclick: () => newFolder() }, ico('folder', 'ic-s'), T('Nouveau dossier')));
    listEl.replaceChildren(...out);
    listEl.scrollTop = at;
  }
  function folderBlock(folder, chats) {
    const open = !closed.has(folder);
    const shown = unfolded.has(folder) ? chats : chats.slice(0, FOLDER_MAX);
    const toggle = h('button', { class: 'chat-group-name', type: 'button', 'aria-expanded': String(open), onclick: () => {
      if (closed.has(folder)) closed.delete(folder); else closed.add(folder);
      localStorage.setItem('abm-chat-closed', JSON.stringify([...closed]));
      drawList();
    } }, ico(open ? 'chevron-down' : 'chevron-right', 'ic-s'), ico('folder', 'ic-s'), h('span', { text: folder }), h('small', { text: String(chats.length) }));
    const menu = [
      { label: T('Nouveau chat dans ce dossier'), icon: 'plus', run: () => go(`/chat/new?folder=${encodeURIComponent(folder)}`) },
      { label: projects[folder] ? T('Modifier le projet…') : T('En faire un projet…'), icon: 'sparkles', run: () => projectPanel(folder) },
      { label: T('Renommer le dossier'), icon: 'pen', run: () => renameFolder(folder) },
      '-',
      { label: T('Supprimer le dossier'), icon: 'trash', danger: true, run: () => deleteFolder(folder) },
    ];
    const more = h('button', { class: 'icon-btn small chat-item-more', type: 'button', title: T('Options du dossier'), 'aria-label': T('Options du dossier {name}', { name: folder }), 'aria-haspopup': 'menu', 'data-chat-folder-more': folder, onclick: () => popover(more, menu, { label: T('Options du dossier') }) }, ico('dots-horizontal', 'ic-s'));
    const head = h('div', { class: 'chat-group-head' }, toggle, more);
    contextMenu(head, () => menu, { label: T('Options du dossier') });
    const list = open ? items(shown) : '';
    if (open && !chats.length) list.append(h('li', { class: 'chat-none', text: T('Aucun chat ici.') }));
    if (open && shown.length < chats.length) list.append(h('li', {}, h('button', { class: 'chat-see-more', type: 'button', onclick: () => { unfolded.add(folder); drawList(); } }, T('Voir les {n} autres', { n: chats.length - shown.length }))));
    return dropZone(h('div', { class: 'chat-group', 'data-chat-folder': folder }, head, list), folder);
  }
  // recherche : les titres tout de suite, puis ce que le serveur trouve dans le texte
  const flat = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  function drawFound(q) {
    const words = flat(q).split(/\s+/);
    const hits = data.chats.filter((c) => words.every((w) => flat(c.title).includes(w))).map((c) => row(c));
    const seen = new Set(data.chats.filter((c) => words.every((w) => flat(c.title).includes(w))).map((c) => c.id));
    if (found?.q === q) for (const x of found.results) { const c = data.chats.find((y) => y.id === x.id); if (c && !seen.has(c.id)) hits.push(row(c, x.snippet)); }
    listEl.replaceChildren(h('section', { 'data-chat-group': 'found' }, heading(T('Résultats')), hits.length ? h('ul', { class: 'chat-items' }, ...hits)
      : h('p', { class: 'chat-empty-list', text: found?.q === q ? T('Aucun chat trouvé.') : T('Recherche…') })));
  }
  let searchTimer = 0;
  function runSearch() {
    filter = search.value;
    clearTimeout(searchTimer);
    drawList();
    const q = filter.trim();
    if (!q) return;
    searchTimer = setTimeout(async () => {
      let results = [];
      try { results = (await api('GET', `/api/v1/chats/search?q=${encodeURIComponent(q)}`)).results; } catch { /* les titres suffisent */ }
      if (filter.trim() === q) { found = { q, results }; drawList(); }
    }, 220);
  }
  // le menu d'un chat : bouton « … », clic droit ou appui long
  const chatMenu = (c) => [
    { label: c.pinned ? T('Ne plus épingler') : T('Épingler'), icon: 'bookmark', run: () => patchChat(c, { pinned: !c.pinned }) },
    { label: T('Renommer'), icon: 'pen', run: () => renameChat(c) },
    { label: T('Déplacer vers…'), icon: 'folder', run: () => moveChat(c) },
    { label: c.archived ? T('Désarchiver') : T('Archiver'), icon: 'archive', run: () => patchChat(c, { archived: !c.archived }) },
    { label: T('Exporter (Markdown)'), icon: 'download', run: () => exportChat(c, 'md') },
    { label: T('Exporter (JSON)'), icon: 'download', run: () => exportChat(c, 'json') },
    '-',
    { label: T('Supprimer'), icon: 'trash', danger: true, run: () => confirmDelete(c) },
  ];
  async function exportChat(c, format) {
    try {
      const res = await fetch(`/api/v1/chats/${c.id}/export?format=${format}`, { headers: { 'X-ABM': '1' } });
      if (!res.ok) throw new Error(T('Export impossible'));
      downloadBlob(`${(c.title || 'chat').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'chat'}.${format === 'json' ? 'json' : 'md'}`, await res.blob());
    } catch (e) { toast(T(e.message), { err: true }); }
  }
  // v0.20 : la mémoire de l'IA, visible et modifiable
  function memoryPanel() {
    ctx.modal(T('Mémoire de l\'IA'), (close) => {
      const list = h('ul', { class: 'chat-memory-list', 'data-memory-list': '' });
      const inp = h('input', { class: 'input', maxlength: 400, placeholder: T('Ajouter quelque chose à retenir'), 'aria-label': T('Ajouter quelque chose à retenir') });
      const draw = (mem) => list.replaceChildren(...(mem.length ? mem.map((x) => h('li', {}, h('span', { text: x.text }), h('small', { class: 'muted', text: x.by === 'user' ? T('ajouté par toi') : T('retenu par l\'IA') }),
        h('button', { class: 'icon-btn small', type: 'button', title: T('Oublier'), 'aria-label': T('Oublier « {t} »', { t: x.text.slice(0, 40) }), onclick: async () => { draw((await api('DELETE', `/api/v1/chat-memory/${x.id}`)).memory); } }, ico('cross', 'ic-s'))))
        : [h('li', { class: 'muted', text: T('Rien pour l\'instant. Dis à l\'IA ce qu\'elle doit retenir, ou ajoute-le ici.') })]));
      api('GET', '/api/v1/chat-memory').then((r) => draw(r.memory)).catch((e) => toast(T(e.message), { err: true }));
      const form = h('form', { class: 'chat-memory-add' }, inp, h('button', { class: 'btn', type: 'submit' }, T('Ajouter')));
      form.addEventListener('submit', async (e) => { e.preventDefault(); const t = inp.value.trim(); if (!t) return; try { draw((await api('POST', '/api/v1/chat-memory', { body: { text: t } })).memory); inp.value = ''; } catch (er) { toast(T(er.message), { err: true }); } });
      return [h('p', { class: 'muted', text: T('Ce que l\'IA sait de toi d\'un chat à l\'autre. Elle l\'ajoute quand tu lui dis quelque chose d\'utile ; tu peux tout effacer.') }), list, form,
        h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, T('Fermer')))];
    });
  }
  // v0.20 : un dossier devient un projet : consignes et dossiers ou notes à lire, pour tous ses chats
  async function projectPanel(folder) {
    let p = null;
    try { p = (await api('GET', '/api/v1/chat-projects')).projects?.[folder] || null; } catch { /* nouveau */ }
    ctx.modal(T('Projet : {name}', { name: folder }), (close) => {
      const ta = h('textarea', { class: 'input', rows: 6, maxlength: 8000, placeholder: T('Ex. : réponds en anglais, je prépare un oral de stage…'), 'aria-label': T('Consignes du projet') });
      ta.value = p?.instructions || '';
      const reads = h('textarea', { class: 'input mono', rows: 3, placeholder: T('Un dossier ou une note par ligne'), 'aria-label': T('Dossiers et notes à lire') });
      reads.value = [...(p?.context?.folders || []), ...(p?.context?.notes || [])].join('\n');
      const form = h('form', {},
        h('div', { class: 'field' }, h('label', { text: T('Consignes pour l\'IA') }), ta),
        h('div', { class: 'field' }, h('label', { text: T('Dossiers et notes à lire') }), reads),
        h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, T('Annuler')), h('button', { class: 'btn primary', type: 'submit' }, T('Enregistrer'))));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const lines = reads.value.split('\n').map((x) => x.trim().replace(/^\/+|\/+$/g, '')).filter(Boolean);
        const context = { folders: lines.filter((x) => !/\.md$/i.test(x)), notes: lines.filter((x) => /\.md$/i.test(x)) };
        try { await api('PUT', `/api/v1/chat-projects/${encodeURIComponent(folder)}`, { body: { instructions: ta.value, context } }); close(); toast(T('Projet enregistré')); projects[folder] = { instructions: ta.value, context }; } catch (er) { toast(T(er.message), { err: true }); }
      });
      return form;
    });
  }
  async function patchChat(c, body) {
    try {
      const r = await api('PATCH', `/api/v1/chats/${c.id}`, { body });
      const entry = data.chats.find((x) => x.id === c.id) || c;
      Object.assign(entry, { title: r.title, folder: r.folder, updated: r.updated, pinned: r.pinned === true, archived: r.archived === true, rev: r.rev });
      if (cur?.id === c.id && Number.isInteger(r.rev)) cur.rev = Math.max(cur.rev || 0, r.rev);
      if (cur?.id === c.id) { cur.title = r.title; cur.folder = r.folder || ''; cur.pinned = r.pinned === true; drawHead(); }
      drawList();
    } catch (e) { toast(T(e.message), { err: true }); }
  }
  function renameChat(c) {
    ctx.modal(T('Renommer le chat'), (close) => {
      const inp = h('input', { class: 'input', value: c.title || '', maxlength: 120, 'aria-label': T('Titre du chat') });
      const form = h('form', {}, h('div', { class: 'field' }, inp),
        h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, T('Annuler')), h('button', { class: 'btn primary', type: 'submit' }, T('OK'))));
      form.addEventListener('submit', (e) => { e.preventDefault(); const t = inp.value.trim(); close(); if (t && t !== c.title) patchChat(c, { title: t }); });
      setTimeout(() => { inp.focus(); inp.select(); });
      return form;
    });
  }
  function moveChat(c) {
    ctx.modal(T('Ranger le chat'), (close) => {
      const pick = async (f) => { close(); if (f === '__new') { f = await newFolder(); if (!f) return; } if ((c.folder || '') === f) return; if (c.id) patchChat(c, { folder: f }); else { cur.folder = f; drawHead(); } };
      const opts = [['', T('Sans dossier')], ...data.folders.map((f) => [f, f]), ['__new', T('Nouveau dossier…')]];
      return [h('ul', { class: 'chat-move-list' }, ...opts.map(([v, label]) => h('li', {}, h('button', { class: `btn ghost${(c.folder || '') === v ? ' on' : ''}`, type: 'button', 'data-move-to': v, onclick: () => pick(v) },
        ico(v === '__new' ? 'plus' : 'folder', 'ic-s'), label)))),
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, T('Annuler')))];
    });
  }
  function confirmDelete(c) {
    ctx.modal(T('Supprimer ce chat ?'), (close) => [
      h('p', { text: T('« {title} » sera supprimé pour de bon.', { title: c.title || T('Nouveau chat') }) }),
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, T('Annuler')),
        deleteButton({ attrs: { 'data-confirm-delete': '' }, run: async () => {
          close();
          try {
            await api('DELETE', `/api/v1/chats/${c.id}`);
            data.chats = data.chats.filter((x) => x.id !== c.id);
            toast(T('Chat supprimé'));
            if (cur?.id === c.id) go('/chat'); else drawList();
          } catch (e) { toast(T(e.message), { err: true }); }
        } })),
    ]);
  }
  async function reload() { data = await api('GET', '/api/v1/chats'); api('GET', '/api/v1/chat-projects').then((r) => { projects = r.projects || {}; drawList(); }).catch(() => {}); drawList(); }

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
    try { const r = await api('POST', '/api/v1/chat-folders', { body: { name } }); closed.delete(r.folder); await reload(); if (cur) drawHead(); return r.folder; } catch (e) { toast(T(e.message), { err: true }); return null; }
  }
  async function renameFolder(from) {
    const to = await askName(T('Renommer le dossier'), from, T('Nouveau nom'));
    if (!to || to === from) return;
    try { await api('PUT', '/api/v1/chat-folders', { body: { from, to } }); if (cur?.folder === from) cur.folder = to; await reload(); drawHead(); } catch (e) { toast(T(e.message), { err: true }); }
  }
  function deleteFolder(folder) {
    ctx.modal(T('Supprimer le dossier « {name} » ?', { name: folder }), (close) => [
      h('p', { text: T('Les chats qu\'il contient ne sont pas supprimés : ils reviennent dans la liste.') }),
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, T('Annuler')),
        h('button', { class: 'btn danger', type: 'button', onclick: async () => {
          close();
          try { await api('PUT', '/api/v1/chat-folders', { body: { from: folder, to: null } }); if (cur?.folder === folder) cur.folder = ''; await reload(); drawHead(); } catch (e) { toast(T(e.message), { err: true }); }
        } }, T('Supprimer le dossier'))),
    ]);
  }
  // l'en-tête suit l'état du chat : neuf, temporaire, gardé
  function drawHead() {
    const said = cur.messages.length > 0;
    titleIn.value = cur.title || '';
    titleIn.hidden = !cur.id;
    titleTxt.hidden = Boolean(cur.id);
    titleTxt.textContent = cur.temp ? T('Chat temporaire') : T('Nouveau chat');
    folderBtn.hidden = !cur.folder || cur.temp;
    folderBtn.replaceChildren(ico('folder', 'ic-s'), h('span', { text: cur.folder || '' }));
    folderBtn.title = T('Dossier : {name}', { name: cur.folder || '' });
    folderBtn.setAttribute('aria-label', folderBtn.title);
    tempBtn.hidden = said || Boolean(cur.id);
    tempBtn.classList.toggle('on', Boolean(cur.temp));
    tempBtn.setAttribute('aria-pressed', String(Boolean(cur.temp)));
    keepBtn.hidden = !(cur.temp && said);
    keepBtn.disabled = Boolean(busy);
    newBtn.hidden = !said;
    moreBtn.hidden = !cur.id;
    backBtn.hidden = !data.chats.length && !data.folders.length;
    tempSide.classList.toggle('on', Boolean(cur.temp));
    main.classList.toggle('temp', Boolean(cur.temp));
  }
  // un chat temporaire qu'on veut finalement garder : il est enregistré comme les autres
  async function keepChat(chat) {
    try {
      const c = await api('POST', '/api/v1/chats', { body: { context: chat.context, messages: bare(chat.messages) } });
      chat.messages = []; // il est gardé : plus rien à perdre en le quittant
      if (root.isConnected) await reload();
      go(`/chat/${c.id}`, { replace: root.isConnected });
      toast(T('Chat gardé dans ta liste'));
    } catch (e) { toast(T(e.message), { err: true }); }
  }
  // en quittant un chat temporaire commencé, quelques secondes pour changer d'avis
  function dropTemp(chat) {
    if (chat?.temp && chat.messages.length) toast(T('Chat temporaire effacé'), { ms: 8000, action: { label: T('Le garder'), run: () => keepChat(chat) } });
  }
  function help() {
    const li = (icon, title, text) => h('li', {}, ico(icon, 'ic-s'), h('span', {}, h('b', { text: title }), h('span', { text })));
    ctx.modal(T('Comment ça marche ?'), (close) => [
      h('ul', { class: 'chat-help-list' },
        li('message', T('Écris comme à quelqu\'un'), T('Pose ta question avec tes mots, puis Entrée. Tu peux continuer la conversation autant que tu veux.')),
        li('books', T('Mes notes'), T('Allumé, l\'IA cherche la réponse dans tes notes. Éteint, elle répond sans les regarder.')),
        webBtn.hidden ? null : li('globe', T('Web'), T('Allumé, elle cherche aussi sur internet et te donne ses sources.')),
        li('plus', T('Le bouton +'), T('Pour joindre un fichier ou une image, choisir ce qu\'elle lit, ou lui faire créer un document.')),
        li('bolt', T('Rapide ou Poussé'), T('Rapide répond tout de suite. Poussé cherche partout et prend plus de temps.')),
        li('eye-off', T('Chat temporaire'), T('Il n\'est pas gardé : il disparaît quand tu le quittes.'))),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: close }, T('Compris')))]);
  }

  // ---------- ce que l'IA lit ----------
  function drawContext() {
    const c = cur.context;
    // rien de précis choisi : pas de barre, l'IA cherche dans toute la base (dit à l'accueil du chat)
    ctxBar.hidden = !c.folders.length && !c.notes.length;
    const chip = (kind, p) => h('span', { class: 'chip chat-ctx-chip', 'data-ctx': p },
      ico(kind === 'folders' ? 'folder' : 'paper', 'ic-s'),
      h('span', { text: kind === 'folders' ? (p || T('racine')) : noteTitle(p) }),
      h('button', { type: 'button', class: 'chip-x', 'aria-label': T('Ne plus lire {name}', { name: p }), onclick: () => setContext(kind, c[kind].filter((x) => x !== p)) }, ico('cross', 'ic-s')));
    ctxBar.replaceChildren(
      h('span', { class: 'chat-ctx-label' }, ico('books', 'ic-s'), T('L\'IA lit seulement :')),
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
  // v0.20 : les enregistrements d'un même chat partent l'un après l'autre, avec son numéro de version
  // (un autre onglet qui a écrit entre-temps est repéré au lieu d'être écrasé)
  function save(patch, chat = cur, { quiet = false } = {}) {
    const run = async () => {
      try {
        const body = 'messages' in patch && Number.isInteger(chat.rev) ? { ...patch, rev: chat.rev } : patch;
        const c = await api('PATCH', `/api/v1/chats/${chat.id}`, { body });
        chat.rev = c.rev;
        if (quiet) return;
        chat.title = c.title; chat.updated = c.updated;
        if (chat === cur && document.activeElement !== titleIn) titleIn.value = chat.title || '';
        const entry = data.chats.find((x) => x.id === chat.id);
        if (entry) Object.assign(entry, { title: c.title, folder: c.folder, updated: c.updated, archived: c.archived === true });
        else data.chats.unshift({ id: c.id, title: c.title, folder: c.folder, updated: c.updated });
        data.chats.sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
        drawList();
      } catch (e) {
        if (e.code === 'chat_changed') toast(T(e.message), { err: true, action: { label: T('Recharger'), run: () => open(chat.id) } });
        else if (!quiet) toast(T(e.message), { err: true });
      }
    };
    chat.saving = (chat.saving || Promise.resolve()).then(run);
    return chat.saving;
  }
  titleIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); titleIn.blur(); } });
  titleIn.addEventListener('change', () => { const t = titleIn.value.trim(); cur.title = t; if (cur.id && t) save({ title: t }); });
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
        el.append(h('div', { class: 'chat-msg-tools' }, branchNav(m, i),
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
      // une note est gardée dans les stats : pas dans un chat temporaire
      ...(cur.temp ? [] : [rateBtn('up', 'thumbs-up', T('Bonne réponse')), rateBtn('down', 'thumbs-down', T('Mauvaise réponse'))]),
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
      if (cur.id) await save({ messages: bare(cur.messages) });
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
      else if (cur.id) await save({ messages: bare(cur.messages) }).catch(() => {});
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
    const alts = forkAt(cur, i - 1);
    ask(um.content, { attach: um.attach, make: um.make, doc: um.doc, images: um.images, alts });
  }
  // v0.20 : relancer ou modifier ne perd plus rien : l'ancienne suite devient une autre version (‹ 1/2 ›)
  const strip = ({ alts, alti, ...m }) => m;
  function forkAt(chat, at) {
    const tail = bare(chat.messages.slice(at));
    chat.messages.splice(at);
    if (!tail.length) return null;
    const first = tail[0];
    const all = (first.alts || []).map((t) => (t[0]?.sameImages ? [{ ...t[0], images: first.images, sameImages: undefined }, ...t.slice(1)] : t));
    const pos = Number.isInteger(first.alti) ? Math.min(first.alti, all.length) : all.length;
    all.splice(pos, 0, [strip(first), ...tail.slice(1)]);
    return all.slice(-8); // 9 versions au plus
  }
  function switchBranch(at, to) {
    if (busy) return;
    const first = cur.messages[at];
    if (!first?.alts?.length) return;
    // v0.20 : « sameImages » = les images du message affiché : on les remet avant de changer de version
    const all = first.alts.map((t) => (t[0]?.sameImages ? [{ ...t[0], images: first.images, sameImages: undefined }, ...t.slice(1)] : t));
    const pos = Number.isInteger(first.alti) ? Math.min(first.alti, all.length) : all.length;
    all.splice(pos, 0, [strip(first), ...bare(cur.messages.slice(at + 1))]);
    const pick = all[to];
    if (!pick) return;
    const rest = all.filter((_, k) => k !== to);
    // v0.20 : les versions gardées n'ont pas d'images : même question → mêmes images
    const head = { ...pick[0], alts: rest, alti: to };
    cur.messages.splice(at, cur.messages.length - at, head, ...pick.slice(1));
    drawMsgs();
    if (cur.id) save({ messages: bare(cur.messages) });
  }
  function branchNav(m, i) {
    if (!m.alts?.length) return '';
    const n = m.alts.length + 1;
    const k = Number.isInteger(m.alti) ? Math.min(m.alti, n - 1) : n - 1;
    return h('span', { class: 'chat-branch', 'data-branch': `${k + 1}/${n}` },
      h('button', { class: 'icon-btn small', type: 'button', disabled: k === 0, 'aria-label': T('Version précédente'), title: T('Version précédente'), onclick: () => switchBranch(i, k - 1) }, ico('chevron-left', 'ic-s')),
      h('small', { text: `${k + 1}/${n}` }),
      h('button', { class: 'icon-btn small', type: 'button', disabled: k === n - 1, 'aria-label': T('Version suivante'), title: T('Version suivante'), onclick: () => switchBranch(i, k + 1) }, ico('chevron-right', 'ic-s')));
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
    const frame = h('iframe', { class: 'ai-artifact-frame', title, sandbox: AI_FRAME_SANDBOX, referrerpolicy: 'no-referrer', 'data-artifact-frame': '' });
    frame.srcdoc = withCsp(/<\/body>/i.test(blk.code) ? blk.code.replace(/<\/body>/i, `${sizer}</body>`) : `${blk.code}${sizer}`);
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
      if (exists && !update && !(await confirmBox(T('« {name} » existe déjà. Le remplacer ?', { name: target }), { ok: T('Remplacer') }))) { btn.disabled = false; return; }
      if (isNote) await notesApi.put(target, content); else await filesApi.put(target, content);
      m.created = [...new Set([...(m.created || []), target])];
      if (cur.id) await save({ messages: bare(cur.messages) });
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
  // accueil d'un chat vide : quatre façons de commencer, dites simplement
  function welcome() {
    if (cur.temp) {
      return h('div', { class: 'chat-welcome temp', 'data-chat-welcome': 'temp' }, ico('eye-off', 'ic-l'),
        h('h2', { text: T('Chat temporaire') }),
        h('p', { class: 'muted', text: T('Il n\'apparaît pas dans ta liste et disparaît quand tu le quittes ou recharges la page.') }),
        h('p', { class: 'muted small', text: T('Tes messages partent quand même chez ton fournisseur d\'IA, et les fichiers que tu crées restent dans ta base.') }));
    }
    const card = (id, icon, title, text, run) => { const b = h('button', { class: 'chat-start', type: 'button', 'data-chat-start': id, onclick: () => run(b) }, ico(icon), h('b', { text: title }), h('small', { text })); return b; };
    return h('div', { class: 'chat-welcome', 'data-chat-welcome': '' }, ico('sparkles', 'ic-l'),
      h('h2', { text: T('Que veux-tu faire ?') }),
      h('p', { class: 'muted', text: T('Écris ta question en bas, ou choisis par où commencer.') }),
      h('div', { class: 'chat-starts' },
        card('notes', 'books', T('Interroger mes notes'), T('Voir des exemples de questions'), (b) => popover(b, SUGGEST.map((s) => ({ label: s, icon: 'message', run: () => ask(s) })), { label: T('Exemples de questions') })),
        webBtn.hidden ? '' : card('web', 'globe', T('Chercher sur internet'), T('Avec les sources des réponses'), () => { if (!webOn) webBtn.click(); input.placeholder = T('Que veux-tu chercher sur internet ?'); input.focus(); }),
        card('make', 'pen', T('Créer un document'), T('Note, tableur, présentation…'), (b) => popover(b, Object.entries(MAKES).map(([k, [icon, label]]) => ({ label, icon, run: () => { make = k; drawPending(); input.placeholder = T('De quoi doit-il parler ?'); input.focus(); } })), { label: T('Créer') })),
        card('read', 'folder', T('Choisir ce que l\'IA lit'), T('Un dossier ou une note précise'), (b) => popover(b, [{ label: T('Lire un dossier'), icon: 'folder', run: () => pickFolder() }, { label: T('Lire une note'), icon: 'paper', run: () => pickNote() }], { label: T('Choisir ce que l\'IA lit') }))));
  }
  function drawMsgs() {
    msgsEl.replaceChildren();
    if (!cur.messages.length) { msgsEl.append(welcome()); meterUpdate(); return; }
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
    if (cur.id) await save({ messages: bare(cur.messages) });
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
      const alts = forkAt(cur, i);
      ask(v, { attach: m.attach, make: m.make, images: m.images, alts });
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
    if (opts.alts?.length) { um.alts = opts.alts; um.alti = opts.alts.length; }
    const chat = cur; // la réponse va à ce chat, même si on en ouvre un autre entre-temps
    chat.messages.push(um);
    const useWeb = (webOn || effort === 'high') && !webBtn.hidden;
    const think = thinking();
    const st = stepsFor('notes', { context: chat.context, web: useWeb });
    think.step(st.start(), { id: 'base' });
    think.plan(st.plan());
    const answer = { role: 'assistant', content: '', sources: [], done: false, live: think };
    chat.messages.push(answer);
    const ctrl = new AbortController();
    busy = ctrl; stop.hidden = false; send.hidden = true;
    const track = () => { if (chat.id) running.set(chat.id, { chat, ctrl }); };
    track();
    drawHead(); drawMsgs();
    // la discussion est créée sur le serveur au premier message
    if (!chat.id && !chat.temp) {
      try {
        const c = await api('POST', '/api/v1/chats', { body: { folder: chat.folder || undefined, context: chat.context, messages: [chat.messages[0]] } });
        chat.id = c.id; chat.title = c.title; chat.rev = c.rev; track();
        if (cur === chat && root.isConnected) history.replaceState({}, '', `/chat/${c.id}`);
        data.chats.unshift({ id: c.id, title: c.title, folder: c.folder, updated: c.updated });
        if (cur === chat) drawHead();
        drawList();
      } catch (e) {
        if (busy === ctrl) { busy = null; stop.hidden = true; send.hidden = false; }
        think.done(); delete answer.live;
        if (e.code === 'ai_denied') return start(null);
        Object.assign(answer, { error: e.message, done: true }); if (cur === chat) { drawHead(); drawMsgs(); } return;
      }
    }
    const el = () => cur === chat && msgsEl.querySelector(`.chat-msg[data-i="${chat.messages.indexOf(answer)}"] .chat-text`);
    let raf = 0; let wrote = false;
    // v0.20 : la réponse est enregistrée en cours de route (toutes les 8 s) : une coupure ne la perd plus
    let lastSave = Date.now();
    const keepPartial = () => { if (chat.id && Date.now() - lastSave > 8000) { lastSave = Date.now(); save({ messages: bare(chat.messages) }, chat, { quiet: true }); } };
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
        mode: 'notes', context: chat.context, project: chat.folder || undefined, webBefore: chat.messages.some((m) => m.search || (m.sources || []).some((x) => /^https?:/.test(x?.url || ''))), signal: ctrl.signal, web: useWeb, notes: notesOn, effort, make: want || undefined, model: panel.model || undefined,
        messages: forAi(chat.messages.filter((m) => m !== answer)),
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
          // v0.20 : l'IA a retenu quelque chose (Mémoire de l'IA)
          remember: (o) => { think.step(T('A retenu : {fact}', { fact: o.fact }), { tool: 'remember' }); },
          // « Écrit la réponse » seulement pour du vrai texte (pas une ligne « @search … » ou « @read … »)
          delta: (t) => { answer.content += t; keepPartial(); if (!wrote && /\S/.test(answer.content) && !/^\s*@/.test(answer.content)) { wrote = true; think.step(st.write(), { id: 'write' }); } if (!raf) raf = requestAnimationFrame(paint); },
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
      if (busy === ctrl) { busy = null; stop.hidden = true; send.hidden = false; }
      if (root.isConnected && cur === chat) { drawHead(); drawMsgs(); }
      // v0.20 : le chat reste « en route » jusqu'à ce que la dernière version soit enregistrée
      try { if (chat.id) await save({ messages: bare(chat.messages) }, chat); } finally { if (running.get(chat.id)?.ctrl === ctrl) running.delete(chat.id); }
      if (root.isConnected && cur === chat && !matchMedia('(pointer: coarse)').matches) input.focus();
    }
  }
  const grow = () => { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 200)}px`; };
  input.addEventListener('input', () => { grow(); meterUpdate(); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(); } });
  send.addEventListener('click', ask);
  search.addEventListener('input', runSearch);

  // ---------- ouverture ----------
  function showBlocked(kind) {
    side.hidden = true; main.hidden = true; blocked.hidden = false;
    blocked.replaceChildren(ctx.topbar(h('div', { class: 'crumbs' }, ico('sparkles', 'ic-s'), h('b', { text: T('Assistant') }))), h('div', { class: 'ai-empty' }, ico('sparkles', 'ic-l'),
      ...(kind === 'denied'
        ? [h('h2', { text: T('L\'IA n\'est pas activée pour ton compte') }), h('p', { class: 'muted', text: T('Le propriétaire ne t\'a pas donné accès à l\'IA.') })]
        : [h('h2', { text: T('Le chatbot IA n\'est pas activé.') }),
          h('p', { class: 'muted', text: T('Choisis un fournisseur (Ollama, OpenAI…) et active le chatbot dans Réglages › IA et chatbot.') }),
          ctx.isOwner() ? h('button', { class: 'btn primary', type: 'button', onclick: () => go('/settings/plus') }, ico('gears', 'ic-s'), T('Ouvrir les réglages')) : ''])));
  }
  async function open(id) {
    // v0.20 : une réponse en cours dans un chat gardé continue en arrière-plan (elle est enregistrée à la fin) ;
    // seul un chat temporaire l'arrête, puisqu'il disparaît
    if (busy) { if (cur?.temp || !cur?.id) busy.abort(); busy = null; stop.hidden = true; send.hidden = false; }
    const params = new URLSearchParams(location.search);
    const before = cur;
    if (!id || id === 'new' || id === 'temp') {
      cur = { id: null, title: '', folder: id === 'new' ? (params.get('folder') || '') : '', context: { folders: [], notes: [] }, messages: [], ...(id === 'temp' ? { temp: true } : {}) };
    } else if (running.has(id)) {
      // v0.20 : sa réponse est encore en route : on reprend le même chat (rien de rechargé, Arrêter revient)
      const r = running.get(id);
      cur = r.chat;
      if (!r.ctrl.signal.aborted && r.chat.messages.at(-1)?.done !== true) { busy = r.ctrl; stop.hidden = false; send.hidden = true; }
    } else {
      try { cur = await api('GET', `/api/v1/chats/${encodeURIComponent(id)}`); } catch (e) {
        toast(e.status === 404 ? T('Chat introuvable') : T(e.message), { err: true });
        return go('/chat', { replace: true });
      }
      cur.context = { folders: cur.context?.folders || [], notes: cur.context?.notes || [] };
      cur.messages = cur.messages || [];
    }
    if (before !== cur) dropTemp(before);
    // téléphone : « /chat » montre la liste ; tant qu'elle est vide, on arrive directement sur un chat prêt
    layout.classList.toggle('show-conv', Boolean(id) || (!data.chats.length && !data.folders.length));
    input.placeholder = T('Écris ton message…');
    document.title = `${cur.title || T('Assistant')} · ${T('Mémoire')}`;
    drawHead(); drawContext(); drawMsgs(); drawList();
    if ((id || !isMobile()) && !matchMedia('(pointer: coarse)').matches) input.focus();
  }
  async function start(id) {
    ctx.setNav('chat');
    ctx.renderRightPanel();
    document.title = `${T('Assistant')} · ${T('Mémoire')}`;
    ctx.setView(root);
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
  return { root, open, start, leave: () => { if (cur?.temp || !cur?.id) busy?.abort(); dropTemp(cur); } };
}
