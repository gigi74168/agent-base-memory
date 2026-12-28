// Agent Base Memory : interface web (sans framework).
import { T, LANG, LOCALE } from './i18n.js';
import { renderOnboarding, onboardingPending, langPicker, templatePicker, applyTemplate, remotePanel } from './onboarding.js';
import { startTour } from './tour.js';
import { api, ApiError, enc, notes as notesApi, files as filesApi, folders as foldersApi, trash as trashApi } from './api.js';
import { kindOf, KINDS, TEXT_KINDS, join as joinPath } from './editors/common.js';
import { renderMarkdown, makeResolver, toggleTask, splitFrontmatter } from './md.js';
import { shareModal, sharesSection } from './shares-ui.js';
import { grantModal, withMeModal, grantsSection } from './grants-ui.js';
import { visibilityToggle } from './visibility.js';
import { autoSummaryPanel, autoSummaryWake } from './autosum-ui.js';
import { membersPanel, fmtSize as fmtSpace } from './accounts-ui.js';
import { codeAiPanel, chatAiPanel } from './code-ai-ui.js';
import { mcpServersPanel } from './mcp-ui.js';
import { openAssistant, closeCodeAssistant } from './assistant-ui.js';
import { showChatPage, leaveChatPage } from './chat-page.js';
import { folderPicker } from './folder-picker.js';
import { noteAiSection } from './note-ai.js';
import { otpField } from './otp.js';
import { dropzone, fileChip, relPathOf, filesFromDrop } from './dropzone.js';
import { sankeyCard, tokensCard, aiStatsCard, latencyCard } from './stats-ui.js';
import { keepViewport } from './viewport.js';
import { loader, loaderNames, themeLoader } from './ai-thinking.js';
import { avatarEl } from './avatar.js';
import { profileSection, aiProfileSection } from './profile-ui.js';
import { installMistralFx } from './mistral-fx.js';
import { installSounds, soundPrefs, setSoundPrefs, playSound, PACKS, SOUNDS } from './sound.js';
import { toggleRow, installTooltips, installShortcutSheet, installSparks, holdToConfirm, deleteButton, archiveButton, expandButton, bookmarkButton, liveKbd, passwordStrength, areaChart, calm } from './fx.js';
import { appearanceSection } from './look.js';

// ---------- petits outils ----------
import { $, ico, h, iconBtn, debounce, isMobile, fmtDate, fmtSize, LS, toast, downloadBlob, passwordField, trapFocus, confirmBox, glyph, swap } from './ui.js';
import { popover, contextMenu, loadVendor } from './editors/common.js';
const stripMd = (p) => p.replace(/\.md$/i, '');
const isSlides = (p) => /\.slides\.md$/i.test(p);
const displayName = (p) => p.split('/').pop().replace(/\.slides\.md$/i, '').replace(/\.md$/i, '');
export { toast };

// ---------- thèmes ----------
// La liste, le thème par défaut et les anciens noms sont dans theme-boot.js, les couleurs dans css/themes.css.
export const THEMES = window.abmThemes.liste;
// v0.17.5 : le changement de thème se fait en fondu (View Transitions) quand le navigateur sait
function setThemeSmooth(id) {
  if (document.startViewTransition && !calm() && document.documentElement.dataset.theme !== id) document.startViewTransition(() => setTheme(id));
  else setTheme(id);
}
function setTheme(id) {
  id = window.abmThemes.apply(id);
  try { localStorage.setItem('abm-theme', id); } catch { /* rien */ }
  refreshGraphColors();
}
const motionOff = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'aucune';
const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

// ---------- état ----------
const state = {
  notes: [], images: [], files: [], folders: [], tags: [], revision: null,
  file: null, // fichier ouvert : { path, kind, view }
  resolve: () => null,
  current: null, // { path, data, content, version, dirty, mode }
  route: null,
  graph: null, miniGraph: null,
  openFolders: new Set(LS.get('abm-open', [])),
  poll: null,
};

async function loadIndex() {
  const [n, imgs, fls, folders, tags] = await Promise.all([
    notesApi.list(),
    api('GET', '/api/v1/images').then((r) => r.images),
    filesApi.list().catch(() => []),
    api('GET', '/api/v1/folders').then((r) => r.folders),
    api('GET', '/api/v1/tags').then((r) => r.tags),
  ]);
  state.notes = n; state.images = imgs; state.files = fls; state.folders = folders; state.tags = tags;
  state.resolve = makeResolver(n.map((x) => x.path), [...new Set([...imgs.map((x) => x.path), ...fls.map((x) => x.path)])]);
  renderTree();
  state.onIndex?.();
}

// ---------- routeur ----------
function go(url, { replace = false } = {}) {
  if (location.pathname + location.search !== url) history[replace ? 'replaceState' : 'pushState']({}, '', url);
  route();
}
window.addEventListener('popstate', () => route());
const noteUrl = (p) => `/note/${enc(p)}`;
const fileUrl = (p) => `/file/${enc(p)}`;
const openPath = (p) => go(/\.md$/i.test(p) ? noteUrl(p) : fileUrl(p));
// Sur un fichier de code ouvert : l'assistant de code (panneau à droite). Ailleurs : l'écran de chat.
function assistant(extra = {}) {
  const code = extra.code || state.file?.view?.assistantTarget || null;
  if (!code) return go('/chat');
  const known = new Set([...state.notes.map((n) => n.path), ...state.files.map((f) => f.path)]);
  const listFolder = (f) => [...known].filter((p) => (f ? p.startsWith(`${f}/`) : true)).sort();
  openAssistant({ resolve: state.resolve, go, code, exists: (p) => known.has(p), listFolder, onChanged: () => loadIndex().catch(() => {}), ...extra });
}
function chatCtx() {
  return { setView, topbar, setNav, renderRightPanel, go, state, modal, folderPicker, openPath, isOwner, refresh: () => loadIndex().catch(() => {}) };
}

async function route() {
  closeDrawers();
  const p = decodeURIComponent(location.pathname);
  if (state.current?.dirty) await saveNow();
  if (state.file) { const f = state.file; state.file = null; closeCodeAssistant(); await f.view?.destroy(); }
  if (p === '/chat' || p.startsWith('/chat/')) return showChatPage(chatCtx(), p.slice(6) || null);
  leaveChatPage();
  if (p.startsWith('/note/')) return openNote(p.slice(6));
  state.current = null;
  if (p.startsWith('/file/')) return openFile(p.slice(6));
  if (p === '/browse' || p.startsWith('/browse/')) return showExplorer(p.slice(8));
  if (p === '/graph') return showGraph();
  if (p === '/search') return showSearch(new URLSearchParams(location.search));
  if (p === '/settings' || p.startsWith('/settings/')) return showSettings(p.slice(10));
  if (p === '/trash') return showTrash();
  return showHome();
}

// ---------- démarrage ----------
async function boot() {
  // page de rendu pour les captures d'écran des agents : seulement le contenu
  if (location.pathname === '/render') return (await import('./render.js')).renderPage();
  installTooltips();
  installSparks();
  installSounds();
  installMistralFx(); // v0.21 : gerbes de pixels du thème Mistral
  let st;
  try { st = await api('GET', '/api/auth/status'); } catch { st = null; }
  if (!st) return renderFatal();
  // lien d'invitation reçu du propriétaire (le jeton est après le #, jamais envoyé au serveur dans l'adresse)
  if (location.pathname === '/invite') return renderInvite();
  if (!st.configured) return renderOnboarding(onboardingCtx({ notes: st.notes || 0 }));
  if (!st.loggedIn) return renderLogin();
  if (onboardingPending()) return renderOnboarding(onboardingCtx({ resumeRemote: true }));
  await startApp();
}
function onboardingCtx(extra) {
  return { THEMES, setTheme, themeGrid, startApp, startTour: () => startTour({ force: true, me: state.me, go, newNote: () => newNoteModal() }), ...extra };
}
function renderFatal() {
  $('#root').replaceChildren(h('div', { class: 'auth-screen' }, h('div', { class: 'auth-card' },
    h('h1', { text: T('Serveur injoignable') }), h('p', { class: 'sub', text: T('Vérifie que le conteneur tourne, puis recharge la page.') }),
    h('button', { class: 'btn primary', onclick: () => location.reload() }, T('Réessayer')))));
}

// ---------- installation (1re fois) ----------
function authShell(...kids) {
  const card = h('form', { class: 'auth-card', autocomplete: 'on' }, swap(h('img', { class: 'auth-logo', src: '/img/logo.svg', alt: '' }), 'logo', 'auth-logo'), ...kids);
  $('#root').replaceChildren(h('div', { class: 'auth-screen' }, card));
  return card;
}
function errBox() { return h('div', { class: 'msg err hidden', role: 'alert' }); }
function showErr(box, e) { box.textContent = T(e?.message || String(e)); box.classList.remove('hidden'); box.style.animation = 'none'; void box.offsetWidth; box.style.animation = ''; }

function renderLogin() {
  const err = errBox();
  const userIn = h('input', { class: 'input', id: 'username', name: 'username', required: true, autocomplete: 'username', autocapitalize: 'none' });
  const passIn = h('input', { class: 'input', id: 'password', name: 'password', type: 'password', required: true, autocomplete: 'current-password' });
  const codeBox = otpField({ id: 'code', name: 'code', required: true });
  const code = codeBox.input;
  const btn = h('button', { class: 'btn primary', type: 'submit', style: { width: '100%' } }, T('Se connecter'));
  // « Rester connecté » : cochée par défaut, sauf si on l'a décochée la dernière fois sur cet appareil.
  const remember = h('input', { type: 'checkbox', id: 'remember', name: 'remember' });
  remember.checked = localStorage.getItem('abm.remember') !== '0';
  const form = authShell(
    h('h1', { text: T('Ta mémoire') }),
    h('p', { class: 'sub', text: T('Connecte-toi pour retrouver tes notes.') }),
    err,
    h('div', { class: 'field' }, h('label', { for: 'username', text: T('Identifiant') }), userIn),
    h('div', { class: 'field' }, h('label', { for: 'password', text: T('Mot de passe') }), passwordField(passIn)),
    h('div', { class: 'field' }, h('label', { for: 'code', text: T('Code à 6 chiffres') }), codeBox),
    h('label', { class: 'remember-row', for: 'remember' }, remember, h('span', { text: T('Rester connecté') })),
    btn,
  );
  userIn.focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    btn.disabled = true;
    try {
      await codeBox.verify(api('POST', '/api/auth/login', { body: { username: userIn.value.trim(), password: passIn.value, code: code.value.trim(), remember: remember.checked } }));
      try { localStorage.setItem('abm.remember', remember.checked ? '1' : '0'); } catch {}
      // Connexion demandée par un client MCP (OAuth) : on retourne sur sa page de validation.
      const next = new URLSearchParams(location.search).get('next');
      if (next && /^\/oauth\/authorize\?/.test(next)) { location.replace(next); return; }
      await startApp();
    } catch (ex) { showErr(err, ex); } finally { btn.disabled = false; }
  });
}

// ---------- invitation : la personne choisit son mot de passe et active son code à 6 chiffres ----------
async function renderInvite() {
  const token = decodeURIComponent(location.hash.slice(1));
  let info;
  try { info = await api('GET', `/api/auth/invite?token=${encodeURIComponent(token)}`); } catch (e) {
    authShell(h('h1', { text: T('Invitation') }), h('p', { class: 'sub', text: T(e.message) }),
      h('a', { class: 'btn primary', href: '/', style: { width: '100%' } }, T('Aller à la connexion')));
    return;
  }
  const err = errBox();
  const passIn = h('input', { class: 'input', id: 'password', name: 'password', type: 'password', required: true, minlength: '10', autocomplete: 'new-password' });
  const userIn = h('input', { class: 'input', id: 'username', name: 'username', autocomplete: 'username', value: info.username, readonly: true });
  const btn = h('button', { class: 'btn primary', type: 'submit', style: { width: '100%' } }, T('Continuer'));
  const form = authShell(
    h('h1', { text: T('Bienvenue, {name}', { name: info.username }) }),
    h('p', { class: 'sub', text: T('Tu as été invité dans Agent Base Memory. Tu auras ta propre base, et l\'espace « Partagé » en commun.') }),
    err,
    h('div', { class: 'field' }, h('label', { for: 'username', text: T('Identifiant') }), userIn),
    h('div', { class: 'field' }, h('label', { for: 'password', text: T('Choisis ton mot de passe (10 caractères minimum)') }), passwordField(passIn), passwordStrength(passIn, { min: 10 })),
    btn);
  passIn.focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    btn.disabled = true;
    try {
      const setup = await api('POST', '/api/auth/invite', { body: { token, password: passIn.value } });
      inviteTwofa(token, setup);
    } catch (ex) { showErr(err, ex); } finally { btn.disabled = false; }
  });
}
function inviteTwofa(token, setup) {
  const err = errBox();
  const codeBox = otpField({ id: 'code', name: 'code', required: true });
  const code = codeBox.input;
  const qr = h('div', { class: 'qr' });
  qr.innerHTML = window.DOMPurify.sanitize(setup.qrSvg, { USE_PROFILES: { svg: true } });
  const btn = h('button', { class: 'btn primary', type: 'submit', style: { width: '100%' } }, T('Activer et entrer'));
  const form = authShell(
    h('h1', { text: T('Double authentification') }),
    h('p', { class: 'sub', text: T('Scanne ce QR code avec ton appli de codes (Google Authenticator, 2FAS, Aegis, Bitwarden…), puis tape le code à 6 chiffres.') }),
    qr,
    h('a', { href: setup.otpauth, class: 'btn ghost only-mobile', style: { width: '100%', marginBottom: '8px' } }, T('Ouvrir dans l\'appli de codes')),
    h('div', { class: 'secret', title: T('Clé à saisir à la main si le QR ne marche pas'), text: setup.secret }),
    err,
    h('div', { class: 'field' }, h('label', { for: 'code', text: T('Code à 6 chiffres') }), codeBox),
    btn);
  code.focus();
  code.addEventListener('input', () => { if (/^\d{6}$/.test(code.value)) form.requestSubmit(); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      await codeBox.verify(api('POST', '/api/auth/invite/confirm', { body: { token, code: code.value.trim() } }));
      history.replaceState({}, '', '/');
      await startApp();
    } catch (ex) { showErr(err, ex); } finally { btn.disabled = false; }
  });
}

// ---------- plusieurs comptes ----------
const isOwner = () => state.me?.role !== 'member';
// l'avatar du compte connecté ; refreshMyAvatar() le remet à jour partout après un changement
const myAvatar = (size) => avatarEl({ name: state.me?.user || '', avatar: state.me?.avatar || null, size });
export function refreshMyAvatar() {
  document.querySelectorAll('[data-me-avatar]').forEach((b) => b.querySelector('.avatar')?.replaceWith(myAvatar(Number(b.dataset.meAvatar) || 26)));
}
// le partage par lien ne concerne que la base du propriétaire
const canShare = () => isOwner() && state.me?.base !== 'shared';
// partager un document de sa base avec un autre compte du serveur (tout le monde, pas depuis le Partagé)
const canGrant = () => !!state.me?.multi && state.me?.base !== 'shared';
// Choix de la base : la sienne ou l'espace « Partagé » (cookie lu par le serveur, puis on recharge tout).
function baseSwitch() {
  if (!state.me?.multi) return null;
  const cur = state.me.base === 'shared' ? 'shared' : 'me';
  const pick = (b) => {
    if (b === cur) return;
    document.cookie = b === 'shared' ? 'abm_base=shared; path=/; samesite=lax; max-age=31536000' : 'abm_base=; path=/; samesite=lax; max-age=0';
    location.href = '/';
  };
  return h('div', { class: 'base-switch', role: 'radiogroup', 'aria-label': T('Base ouverte') },
    [['me', 'user', T('Ma base')], ['shared', 'users', T('Partagé')]].map(([b, icon, label]) => h('button', {
      type: 'button', role: 'radio', class: `base-chip${b === cur ? ' on' : ''}`, 'aria-checked': String(b === cur), 'data-base': b, onclick: () => pick(b),
    }, ico(icon, 'ic-s'), h('span', { text: label }))),
    // documents qu'un autre compte m'a partagés (ils restent dans sa base : on les ouvre à part)
    h('button', { type: 'button', class: 'base-chip', 'data-base': 'with-me', title: T('Documents partagés avec moi'), onclick: () => withMeModal({ modal }) },
      ico('link', 'ic-s'), h('span', { text: T('Avec moi') })));
}

// ---------- coquille de l'appli ----------
let els = {};
async function startApp() {
  if (['/login', '/setup', '/invite'].includes(location.pathname)) history.replaceState({}, '', '/');
  try { state.me = await api('GET', '/api/auth/status'); } catch { state.me = {}; }
  document.documentElement.dataset.base = state.me.base === 'shared' ? 'shared' : 'me';
  const left = h('aside', { class: 'sidebar left', 'aria-label': T('Fichiers'), 'data-tour': 'files' },
    h('div', { class: 'side-head' }, h('h2', { text: T('Fichiers') }),
      iconBtn('plus', T('Nouveau…'), (e) => newMenu(e.currentTarget), { 'data-tour': 'new' }),
      iconBtn('upload', T('Importer des fichiers'), () => importFiles()),
      iconBtn('grid', T('Ouvrir l’explorateur de fichiers'), () => { closeDrawers(); go('/browse'); }, { class: 'icon-btn', 'data-open-explorer': '' }),
      iconBtn('gears', T('Réglages'), () => { closeDrawers(); go('/settings'); }, { class: 'icon-btn only-mobile' }),
      iconBtn('cross', T('Fermer'), () => closeDrawers(), { class: 'icon-btn only-mobile' })),
    baseSwitch(),
    h('div', { class: 'side-body' }, h('ul', { class: 'tree', id: 'tree', role: 'tree' })),
    h('div', { class: 'side-foot' }, h('button', { class: 'side-trash', type: 'button', 'data-nav': 'trash', onclick: () => { closeDrawers(); go('/trash'); } }, ico('trash', 'ic-s'), h('span', { text: T('Corbeille') }))));
  const right = h('aside', { class: 'sidebar right', 'aria-label': T('Liens') },
    h('div', { class: 'side-head' }, h('h2', { text: T('Liens') }), iconBtn('cross', T('Fermer le panneau'), () => (els.app.classList.contains('right-open') ? closeDrawers() : toggleRight()))),
    h('div', { class: 'side-body', id: 'right-body' }));
  const main = h('main', { class: 'main', id: 'main', tabindex: '-1' });
  const skip = document.querySelector('.skip-link');
  if (skip) skip.textContent = T('Aller au contenu');
  const ribbon = h('nav', { class: 'ribbon', 'aria-label': T('Menu') },
    Object.assign(swap(h('img', { class: 'logo', src: '/img/logo.svg', alt: T('Accueil'), style: { cursor: 'pointer' } }), 'logo', 'logo'), { onclick: () => go('/') }),
    iconBtn('sidebar', T('Afficher/masquer les fichiers (Ctrl+B)'), () => toggleLeft()),
    iconBtn('folder', T('Explorateur de fichiers (Ctrl+Maj+E)'), () => go('/browse'), { 'data-nav': 'browse' }),
    iconBtn('search', T('Rechercher (Ctrl+K)'), () => palette(), { 'data-tour': 'search' }),
    iconBtn('compass', T('Vue graphe (Ctrl+G)'), () => go('/graph'), { 'data-nav': 'graph', 'data-tour': 'graph' }),
    iconBtn('plus', T('Nouveau… (Ctrl+N : note)'), (e) => newMenu(e.currentTarget)),
    iconBtn('sparkles', T('Assistant IA (Ctrl+J)'), () => assistant(), { 'data-ai': '', 'data-nav': 'chat', 'data-tour': 'ai' }),
    h('div', { class: 'spacer' }),
    iconBtn('trash', T('Corbeille'), () => go('/trash'), { 'data-nav': 'trash' }),
    iconBtn('palette', T('Changer de thème'), () => cycleTheme()),
    h('button', { class: 'icon-btn ribbon-avatar', type: 'button', title: T('Mon profil'), 'aria-label': T('Mon profil'), 'data-tour': 'profile', 'data-me-avatar': '', onclick: () => go('/settings/profil') }, myAvatar(26)),
    iconBtn('gears', T('Réglages'), () => go('/settings'), { 'data-nav': 'settings', 'data-tour': 'settings' }));
  // Téléphone : l'accueil est toujours à un toucher ; les réglages sont en haut à droite de l'accueil et dans le tiroir des fichiers.
  const nav = h('nav', { class: 'bottom-nav', 'aria-label': T('Navigation') },
    navBtn('home', T('Accueil'), () => { closeDrawers(); go('/'); }, 'home'),
    navBtn('folder', T('Fichiers'), () => (els.app.classList.contains('left-open') ? closeDrawers() : openLeft()), 'files'),
    h('button', { class: 'new', type: 'button', 'aria-label': T('Nouveau'), 'data-tour': 'new', onclick: (e) => newMenu(e.currentTarget) }, h('span', { class: 'bubble' }, ico('plus')), T('Nouvelle')),
    navBtn('search', T('Chercher'), () => go('/search'), 'search'),
    navBtn('compass', T('Graphe'), () => go('/graph'), 'graph'));
  const scrim = h('div', { class: 'scrim', onclick: () => closeDrawers() });
  const app = h('div', { class: `app${LS.get('abm-left-closed', false) ? ' left-closed' : ''}`, id: 'app' }, ribbon, left, main, right, nav, scrim);
  $('#root').replaceChildren(app);
  els = { app, main, right: $('#right-body'), tree: $('#tree'), nav };
  state.stopViewport?.();
  state.stopViewport = keepViewport(app);
  installSwipe(app);
  installContextMenus();
  installTreeDrop(els.tree.closest('.side-body'));
  try { await loadIndex(); } catch (e) { return handleAuthError(e); }
  const st = await api('GET', '/api/v1/status').catch(() => null);
  state.revision = st?.revision ?? null;
  clearInterval(state.poll);
  state.poll = setInterval(pollStatus, 5000);
  startLive();
  route();
  // v0.17.8 : résumés automatiques (si activés) : le serveur rattrape tout de suite les notes en attente
  if (state.me?.ai !== false) setTimeout(() => autoSummaryWake(), 3000);
  checkUpdate();
  clearInterval(state.updPoll);
  state.updPoll = setInterval(checkUpdate, 3 * 3600000);
}

// ---------- mise à jour disponible ----------
async function checkUpdate() {
  const v = await api('GET', '/api/v1/version').catch(() => null);
  state.version = v;
  if (v?.updateAvailable) showUpdateBanner(v);
}
function showUpdateBanner(v) {
  if (LS.get('abm-update-dismissed', '') === v.latest || document.querySelector('.update-banner')) return;
  const bar = h('div', { class: 'update-banner', role: 'status' },
    ico('sparkles', 'ic-s'),
    h('span', { class: 'txt', text: T('La version {v} est disponible.', { v: v.latest }) }),
    h('button', { class: 'btn primary small', type: 'button', onclick: () => updateModal(v) }, T('Voir')),
    iconBtn('cross', T('Plus tard'), () => { LS.set('abm-update-dismissed', v.latest); bar.remove(); }));
  document.body.append(bar);
}
function updateModal(v) {
  const cmd = 'docker compose pull && docker compose up -d';
  modal(T('Mise à jour disponible'), (close) => [
    h('p', { text: T('Tu as la version {cur}, la {v} est sortie.', { cur: v.version, v: v.latest }) }),
    h('p', { text: T('Dans le dossier de ton docker-compose.yml, lance :') }),
    h('div', { class: 'cmd-box' }, h('code', { text: cmd }),
      iconBtn('copy', T('Copier'), () => { navigator.clipboard?.writeText(cmd); toast(T('Commande copiée')); })),
    h('p', { class: 'muted', text: T('Sur un NAS (UGREEN, ZimaOS, Portainer…) : recrée le conteneur en retéléchargeant l’image. Tes notes ne bougent pas, elles sont dans ton dossier de données.') }),
    h('div', { class: 'actions' },
      h('a', { class: 'btn ghost', href: v.changelog, target: '_blank', rel: 'noopener' }, ico('external-link'), T('Nouveautés')),
      h('button', { class: 'btn primary', type: 'button', onclick: close }, T('OK'))),
  ]);
}
function navBtn(icon, label, onclick, key) {
  return h('button', { type: 'button', 'data-nav': key, 'data-tour': key, onclick }, ico(icon), label);
}
function setNav(key) {
  document.querySelectorAll('[data-nav]').forEach((b) => b.classList.toggle('on', b.dataset.nav === key));
}
function toggleLeft() {
  if (isMobile()) return openLeft();
  // dans le chat, la liste des chats prend la place des fichiers : on les montre à la demande
  if (els.main.querySelector('.chat-view')) { els.app.classList.toggle('chat-files'); return; }
  els.app.classList.toggle('left-closed');
  LS.set('abm-left-closed', els.app.classList.contains('left-closed'));
}
function openLeft() { els.app.classList.add('left-open'); els.app.classList.remove('right-open'); }
function openRight() { els.app.classList.add('right-open'); els.app.classList.remove('left-open'); }
function toggleRight() {
  if (matchMedia('(max-width: 1100px)').matches) return els.app.classList.contains('right-open') ? closeDrawers() : openRight();
  els.app.classList.toggle('right-closed');
  LS.set('abm-right-closed', els.app.classList.contains('right-closed'));
}
function closeDrawers() { els.app?.classList.remove('left-open', 'right-open'); }
function cycleTheme() {
  const cur = document.documentElement.dataset.theme;
  const i = THEMES.findIndex((t) => t.id === cur);
  const next = THEMES[(i + 1) % THEMES.length];
  setThemeSmooth(next.id);
  toast(T('Thème {name}', { name: T(next.name) }));
}
// glisser depuis le bord gauche (mobile) pour ouvrir les fichiers
function installSwipe(app) {
  let x0 = null, y0 = null;
  app.addEventListener('touchstart', (e) => { const t = e.touches[0]; x0 = t.clientX; y0 = t.clientY; }, { passive: true });
  app.addEventListener('touchend', (e) => {
    if (x0 == null || !isMobile()) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - x0, dy = Math.abs(t.clientY - y0);
    if (x0 < 28 && dx > 60 && dy < 50) openLeft();
    else if (app.classList.contains('left-open') && dx < -60 && dy < 50) closeDrawers();
    x0 = null;
  }, { passive: true });
}
function handleAuthError(e) {
  if (e instanceof ApiError && e.status === 401) { clearInterval(state.poll); state.es?.close(); state.es = null; renderLogin(); return true; }
  toast(T(e.message || 'Erreur'), { err: true });
  return false;
}

async function pollStatus({ force = false } = {}) {
  if (document.hidden) return;
  // avec le flux en direct, le sondage n'est plus qu'un filet de sécurité
  if (!force && state.liveOn && Date.now() - (state.lastPoll || 0) < 30000) return;
  state.lastPoll = Date.now();
  let st;
  try { st = await api('GET', '/api/v1/status'); } catch (e) { if (e.status === 401) handleAuthError(e); return; }
  if (st.revision === state.revision) return;
  state.revision = st.revision;
  await loadIndex().catch(() => {});
  if (state.file?.view) { state.file.view.refresh?.().catch?.(() => {}); return; }
  const c = state.current;
  if (c && !c.dirty && !c.saving) {
    try {
      const fresh = await notesApi.get(c.path);
      if (fresh.version !== c.version && state.current === c && !c.dirty) applyFresh(c, fresh);
    } catch (e) { if (e.status === 404) { toast(T('La note a été supprimée ou déplacée.')); go('/'); } }
  } else if (c?.dirty) {
    // modifiée ici ET ailleurs : la sauvegarde montrera le choix (garder la mienne / prendre la leur)
  } else if (state.route === 'graph') loadGraphData();
  else if (state.route === 'home') showHome();
}
// Une note ouverte a changé sur un autre appareil (ou par un agent) : on l'affiche tout de suite.
function applyFresh(c, fresh) {
  c.data = fresh; c.content = fresh.content; c.version = fresh.version;
  const view = $('#note-view');
  if (c.mode === 'edit' && !isSlides(c.path)) {
    if (c.live?.applyRemote && c.live.view?.dom?.isConnected) { c.live.applyRemote(fresh.content); renderRightPanel(); return liveFlash(); }
    const ta = view?.querySelector('textarea.editor');
    if (ta) {
      const cur = ta.value; const text = fresh.content;
      let a = 0; const max = Math.min(cur.length, text.length);
      while (a < max && cur[a] === text[a]) a++;
      let b = 0;
      while (b < max - a && cur[cur.length - 1 - b] === text[text.length - 1 - b]) b++;
      ta.setRangeText(text.slice(a, text.length - b), a, cur.length - b, 'preserve');
      renderRightPanel(); return liveFlash();
    }
  }
  const top = view?.scrollTop || 0;
  renderNoteBody(); renderRightPanel();
  if (view) view.scrollTop = top;
  liveFlash();
}
function liveFlash() { setSaveState(T('Mis à jour en direct'), 'live'); }

// Flux en direct : le serveur prévient dès qu'une note ou un fichier change (autre appareil, agent, disque).
function startLive() {
  state.es?.close();
  state.liveOn = false;
  if (!window.EventSource) return;
  const es = new EventSource('/api/v1/events');
  state.es = es;
  es.addEventListener('hello', (e) => {
    state.liveOn = true; document.documentElement.dataset.live = '1';
    // reconnexion : on rattrape ce qui a changé pendant la coupure (le compteur repart de zéro si le serveur a redémarré)
    let rev = null;
    try { rev = JSON.parse(e.data).revision; } catch { /* ancien serveur */ }
    if (rev != null && state.revision != null && rev !== state.revision) liveRefresh();
  });
  es.addEventListener('change', (e) => {
    let ev = null;
    try { ev = JSON.parse(e.data); } catch { /* fallback */ }
    if (ev?.revision != null && ev.revision === state.revision) return;
    liveRefresh();
  });
  es.onerror = () => { state.liveOn = false; delete document.documentElement.dataset.live; };
}
const liveRefresh = debounce(() => pollStatus({ force: true }), 120);
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.es) pollStatus({ force: true }); });

// ---------- arbre des fichiers ----------
function buildTree() {
  const root = { dirs: new Map(), notes: [] };
  const dirOf = (path) => {
    let node = root;
    if (!path) return node;
    let acc = '';
    for (const part of path.split('/')) {
      acc = acc ? `${acc}/${part}` : part;
      if (!node.dirs.has(part)) node.dirs.set(part, { name: part, path: acc, dirs: new Map(), notes: [] });
      node = node.dirs.get(part);
    }
    return node;
  };
  for (const f of state.folders) dirOf(f);
  for (const n of state.notes) dirOf(n.folder).notes.push(n);
  for (const f of state.files) dirOf(f.folder).notes.push({ ...f, isFile: true });
  return root;
}
function renderTree() {
  if (!els.tree) return;
  const activePath = state.current?.path || state.file?.path;
  // Rien n'a changé dans la liste (cas des mises à jour en direct) : on garde les mêmes éléments,
  // sinon un appui long ou un glisser en cours sur la liste serait coupé.
  const sig = JSON.stringify([activePath, LANG, coarse(), [...state.openFolders].sort(), state.folders, state.notes.map((n) => n.path), state.files.map((f) => [f.path, f.kind, f.name])]);
  if (sig === els.tree.dataset.sig && els.tree.childElementCount) return;
  els.tree.dataset.sig = sig;
  const make = (node) => {
    const items = [];
    const dirs = [...node.dirs.values()].sort((a, b) => a.name.localeCompare(b.name, LANG));
    for (const d of dirs) {
      if (d.name === 'attachments' && !d.dirs.size && d.notes.every((x) => x.kind === 'image')) continue;
      const open = state.openFolders.has(d.path);
      const kids = h('div', { class: `tree-children${open ? '' : ' closed'}` }, h('ul', { class: 'tree', role: 'group' }, make(d)));
      const btn = h('button', { class: `tree-item${open ? ' open' : ''}`, type: 'button', role: 'treeitem', 'aria-expanded': String(open), title: d.path, 'data-ctx-folder': d.path },
        ico('chevron-right', 'ic-s chev'), ico('folder', 'ic-s'), h('span', { text: d.name }));
      btn.addEventListener('click', () => {
        const nowOpen = !state.openFolders.has(d.path);
        if (nowOpen) state.openFolders.add(d.path); else state.openFolders.delete(d.path);
        LS.set('abm-open', [...state.openFolders]);
        btn.classList.toggle('open', nowOpen); btn.setAttribute('aria-expanded', String(nowOpen));
        kids.classList.toggle('closed', !nowOpen);
      });
      items.push(h('li', {}, btn, kids));
    }
    for (const n of node.notes.sort((a, b) => a.name.localeCompare(b.name, LANG))) {
      const k = n.isFile ? n.kind : (isSlides(n.path) ? 'slides' : 'note');
      const b = h('button', { class: `tree-item${n.path === activePath ? ' active' : ''}${n.isFile ? ' is-file' : ''}`, type: 'button', role: 'treeitem', 'data-path': n.path, 'data-ctx-path': n.path, 'data-kind': k, title: n.path, draggable: coarse() ? 'false' : 'true', onclick: () => openPath(n.path) },
        ico(KINDS[k]?.icon || 'paper', 'ic-s'), h('span', { text: n.isFile ? n.name : displayName(n.path) }));
      items.push(h('li', {}, b));
    }
    return items;
  };
  const items = make(buildTree());
  els.tree.replaceChildren(...(items.length ? items : [h('li', { class: 'empty', text: T('Aucune note pour l\'instant.') })]));
}
// Liste de gauche : glisser une note ou un fichier sur un dossier le déplace ; glisser des fichiers
// de l'ordinateur sur un dossier les importe dedans (dans le vide : à la racine).
function installTreeDrop(zone) {
  if (!zone) return;
  let dragging = null;
  let openTimer = null;
  const clear = () => zone.querySelectorAll('.drop-on').forEach((x) => x.classList.remove('drop-on'));
  const targetOf = (e) => {
    const f = e.target.closest('[data-ctx-folder]');
    return f ? { el: f, dest: f.dataset.ctxFolder } : { el: zone, dest: '' };
  };
  zone.addEventListener('dragstart', (e) => {
    const b = e.target.closest('.tree-item[data-path]'); if (!b) return;
    dragging = b.dataset.path;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragging);
  });
  zone.addEventListener('dragend', () => { dragging = null; clear(); clearTimeout(openTimer); });
  zone.addEventListener('dragover', (e) => {
    const files = e.dataTransfer?.types?.includes('Files');
    if (!files && !dragging) return;
    const { el, dest } = targetOf(e);
    if (dragging && parentOf(dragging) === dest) { clear(); return; }
    e.preventDefault();
    e.dataTransfer.dropEffect = files ? 'copy' : 'move';
    if (!el.classList.contains('drop-on')) {
      clear(); el.classList.add('drop-on');
      // un dossier fermé s'ouvre si on reste dessus
      clearTimeout(openTimer);
      if (dest && !state.openFolders.has(dest)) openTimer = setTimeout(() => { if (el.classList.contains('drop-on') && !state.openFolders.has(dest)) el.click(); }, 700);
    }
  });
  zone.addEventListener('dragleave', (e) => { if (!zone.contains(e.relatedTarget)) { clear(); clearTimeout(openTimer); } });
  zone.addEventListener('drop', async (e) => {
    const files = [...(e.dataTransfer?.files || [])];
    if (!files.length && !dragging) return;
    e.preventDefault();
    clear(); clearTimeout(openTimer);
    const { dest } = targetOf(e);
    if (files.length) { await uploadInto(dest, await filesFromDrop(e.dataTransfer)); if (dest) { state.openFolders.add(dest); LS.set('abm-open', [...state.openFolders]); renderTree(); } return; }
    const p = dragging; dragging = null;
    if (parentOf(p) !== dest) await moveInto([p], dest);
  });
}
function markActiveInTree(path) {
  els.tree?.querySelectorAll('.tree-item.active').forEach((b) => b.classList.remove('active'));
  const b = els.tree?.querySelector(`.tree-item[data-path="${CSS.escape(path)}"]`);
  if (b) b.classList.add('active');
  // ouvre les dossiers parents
  const parts = path.split('/').slice(0, -1);
  let acc = '', changed = false;
  for (const p of parts) { acc = acc ? `${acc}/${p}` : p; if (!state.openFolders.has(acc)) { state.openFolders.add(acc); changed = true; } }
  if (changed) { LS.set('abm-open', [...state.openFolders]); renderTree(); }
}

// ---------- vues ----------
function topbar(...kids) {
  return h('header', { class: 'topbar' },
    iconBtn('menu', T('Fichiers'), () => toggleLeft(), { class: 'icon-btn' }), ...kids,
    iconBtn('sparkles', T('Assistant IA'), () => assistant(), { class: 'icon-btn only-mobile', 'data-ai': '' }));
}
// Un dossier du fil d'Ariane : un toucher ouvre les fichiers sur ce dossier.
function crumbFolder(dir, label) {
  return h('button', { class: 'crumb-dir', type: 'button', 'data-ctx-folder': dir, title: T('Voir le dossier {name}', { name: label }), onclick: () => revealFolder(dir) }, label);
}
function revealFolder(dir) {
  let acc = '';
  for (const part of dir.split('/')) { acc = acc ? `${acc}/${part}` : part; state.openFolders.add(acc); }
  LS.set('abm-open', [...state.openFolders]);
  renderTree();
  if (isMobile()) openLeft(); else els.app.classList.remove('left-closed');
  requestAnimationFrame(() => els.tree?.querySelector(`[data-ctx-folder="${CSS.escape(dir)}"]`)?.scrollIntoView({ block: 'center' }));
}
function setView(...nodes) {
  if (state.graph) { state.graph._destructor?.(); state.graph = null; }
  els.main.replaceChildren(...nodes);
}

// notes épinglées (sur cet appareil) : en haut de l'accueil
const pins = () => { try { const v = JSON.parse(localStorage.getItem('abm-pins') || '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; } };
function setPin(path, on) {
  const list = pins().filter((p) => p !== path);
  if (on) list.unshift(path);
  try { localStorage.setItem('abm-pins', JSON.stringify(list.slice(0, 24))); } catch { /* stockage plein */ }
}

function showHome() {
  state.route = 'home'; setNav('home'); document.title = 'Agent Base Memory';
  renderRightPanel();
  const recent = [...state.notes, ...state.files.filter((f) => f.kind !== 'image').map((f) => ({ ...f, title: f.name, isFile: true }))].sort((a, b) => b.mtime.localeCompare(a.mtime)).slice(0, 8);
  const body = h('div', { class: 'doc stagger' },
    h('div', { class: 'home-hero' }, swap(h('img', { src: '/img/logo.svg', alt: '' }), 'logo', 'hero-logo'), h('h1', { text: T('Ta mémoire') }), h('p', { text: T('Les notes que toi et tes agents partagez.') })),
    h('div', { class: 'stats' },
      h('div', { class: 'stat' }, h('b', { text: state.notes.length }), h('span', { text: T('notes') })),
      h('div', { class: 'stat' }, h('b', { text: state.files.filter((f) => f.kind !== 'image').length }), h('span', { text: T('fichiers') })),
      h('div', { class: 'stat' }, h('b', { text: state.images.length }), h('span', { text: T('images') })),
      h('div', { class: 'stat' }, h('b', { text: state.tags.length }), h('span', { text: T('tags') }))),
    h('div', { class: 'search-box', style: { marginBottom: '22px' } }, ico('search'),
      h('input', { class: 'input', placeholder: T('Rechercher dans les notes…'), type: 'search', onkeydown: (e) => { if (e.key === 'Enter' && e.target.value.trim()) go(`/search?q=${encodeURIComponent(e.target.value.trim())}`); } })),
    ...pinnedBlock(),
    recent.length ? h('h3', { text: T('Modifiées récemment') }) : h('div', { class: 'empty' }, T('Commence par créer une note, ou demande à un agent d\'en écrire une.')),
    h('div', { class: 'grid-cards' }, recent.map((n) => h('button', { class: 'result', type: 'button', 'data-ctx-path': n.path, onclick: () => openPath(n.path) },
      h('b', {}, ico(KINDS[n.isFile ? n.kind : (isSlides(n.path) ? 'slides' : 'note')]?.icon || 'paper', 'ic-s'), ` ${n.title}`), h('div', { class: 'path', text: `${n.folder || T('racine')} · ${fmtDate(n.mtime)}` })))),
    state.tags.length ? h('h3', { text: T('Tags') }) : null,
    state.tags.length ? h('div', { class: 'chips', style: { padding: 0 } }, state.tags.slice(0, 40).map((t) => h('button', { class: 'chip', onclick: () => go(`/search?tag=${encodeURIComponent(t.tag)}`) }, `#${t.tag} · ${t.count}`))) : null,
    h('div', { class: 'new-row' },
      h('button', { class: 'btn primary', onclick: () => newNoteModal() }, ico('plus'), T('Nouvelle note')),
      ...['document', 'sheet', 'slides', 'board', 'code'].map((k) => h('button', { class: 'btn', onclick: () => newFileModal(k) }, ico(KINDS[k].icon, 'ic-s'), KINDS[k].label)),
      h('button', { class: 'btn ghost', onclick: () => importFiles() }, ico('upload', 'ic-s'), T('Importer'))));
  setView(topbar(h('div', { class: 'crumbs' }, h('b', { text: T('Accueil') })),
    h('button', { class: 'icon-btn only-mobile home-avatar', type: 'button', title: T('Mon profil'), 'aria-label': T('Mon profil'), 'data-me-avatar': '28', onclick: () => go('/settings/profil') }, myAvatar(28)),
    iconBtn('gears', T('Réglages'), () => go('/settings'), { class: 'icon-btn only-mobile', 'data-nav': 'settings' })), h('div', { class: 'view' }, body));
}

// ---------- note ----------
function pinnedBlock() {
  const known = new Map([...state.notes.map((n) => [n.path, { ...n }]), ...state.files.map((f) => [f.path, { ...f, title: f.name, isFile: true }])]);
  const list = pins().map((p) => known.get(p)).filter(Boolean);
  if (!list.length) return [];
  return [h('h3', { text: T('Épinglées') }), h('div', { class: 'grid-cards pinned', 'data-pinned': '' }, list.map((n) => h('button', { class: 'result', type: 'button', 'data-ctx-path': n.path, onclick: () => openPath(n.path) },
    h('b', {}, ico('bookmark', 'ic-s'), ` ${n.title}`), h('div', { class: 'path', text: n.folder || T('racine') }))))];
}

async function openNote(path) {
  state.route = 'note'; setNav('');
  const p = state.resolve(stripMd(path), '') || path;
  let data;
  try { data = await notesApi.get(p); } catch (e) {
    if (e.status === 404) {
      setView(topbar(h('div', { class: 'crumbs' }, h('b', { text: T('Introuvable') }))),
        h('div', { class: 'view' }, h('div', { class: 'doc' }, h('h1', { text: T('Note introuvable') }), h('p', { text: T('« {path} » n\'existe pas (ou plus).', { path }) }),
          h('button', { class: 'btn primary', onclick: () => createNote(path) }, ico('plus'), T('La créer')))));
      return;
    }
    return handleAuthError(e);
  }
  const prevMode = state.current?.path === data.path ? state.current.mode : null;
  state.current = { path: data.path, data, content: data.content, version: data.version, dirty: false, saving: false, mode: prevMode || LS.get('abm-mode', 'read') };
  document.title = `${data.title} · ${T('Mémoire')}`;
  markActiveInTree(data.path);
  renderNoteShell();
  renderRightPanel();
}

function renderNoteShell() {
  const c = state.current;
  const crumbs = h('div', { class: 'crumbs' });
  const parts = c.path.split('/');
  parts.forEach((part, i) => {
    if (i) crumbs.append(ico('chevron-right', 'ic-s'));
    crumbs.append(i === parts.length - 1 ? h('b', { text: displayName(part), 'data-ctx-path': c.path }) : crumbFolder(parts.slice(0, i + 1).join('/'), part));
  });
  const saveState = h('span', { class: 'save-state', id: 'save-state', 'aria-live': 'polite' });
  const modeBtn = iconBtn(c.mode === 'edit' ? 'eye' : 'pen', c.mode === 'edit' ? T('Lecture (Ctrl+E)') : T('Modifier (Ctrl+E)'), () => toggleMode(), { id: 'mode-btn' });
  const more = iconBtn('dots-horizontal', T('Plus d\'actions'), (e) => noteMenu(e.currentTarget));
  const linksBtn = iconBtn('link', T('Liens et rétroliens'), () => toggleRight());
  const pinBtn = bookmarkButton({ saved: pins().includes(c.path), onchange: (on) => setPin(c.path, on) });
  pinBtn.classList.add('note-pin');
  // v0.17.6 : qui voit la note (Privé / Équipe / Lien public) et « Archiver » (5 s pour annuler)
  const vis = canShare() || canGrant() ? visibilityToggle({ path: c.path, modal, canShare, canGrant, shareModal, grantModal }) : null;
  const archived = /^Archives\//.test(c.path);
  const archBtn = archived
    ? h('button', { class: 'btn ghost small note-unarchive', type: 'button', 'data-unarchive': '', onclick: () => archiveNote(c.path, false) }, ico('archive', 'ic-s'), T('Désarchiver'))
    : archiveButton({ label: T('Archiver'), pending: T('Archivée'), undo: T('Annuler'), tone: 'var(--warn)', commit: () => archiveNote(c.path, true) });
  archBtn.classList.add('note-archive');
  setView(topbar(crumbs, saveState, vis, pinBtn, archBtn, modeBtn, linksBtn, more), h('div', { class: 'view', id: 'note-view' }));
  renderNoteBody();
}

// Archiver : la note part dans « Archives/ » (même chemin dessous), ses liens suivent ; Désarchiver la remet.
async function archiveNote(path, on) {
  const to = on ? `Archives/${path}` : path.replace(/^Archives\//, '');
  try {
    if (state.current?.path === path) await saveNow();
    const r = await notesApi.move(path, to);
    await loadIndex();
    if (state.current?.path === path) go(noteUrl(r.to || to), { replace: true });
    toast(on ? T('Note archivée dans Archives') : T('Note désarchivée'), on ? { action: { label: T('Annuler'), run: () => archiveNote(r.to || to, false) } } : {});
  } catch (e) { toast(T(e.message), { err: true }); }
}

function toggleMode() {
  const c = state.current; if (!c) return;
  c.mode = c.mode === 'edit' ? 'read' : 'edit';
  LS.set('abm-mode', c.mode);
  const b = $('#mode-btn');
  b.replaceChildren(ico(c.mode === 'edit' ? 'eye' : 'pen'));
  b.title = c.mode === 'edit' ? T('Lecture (Ctrl+E)') : T('Modifier (Ctrl+E)');
  b.setAttribute('aria-label', b.title);
  renderNoteBody();
}

function renderedDoc(text, path) {
  const { fragment, frontmatter } = renderMarkdown(text, { path, resolve: state.resolve });
  const doc = h('article', { class: 'md' });
  if (frontmatter) {
    const chips = frontmatter.split('\n').filter((l) => /^[\w-]+:\s*\S/.test(l)).slice(0, 8).map((l) => h('span', { class: 'chip', text: l.trim() }));
    if (chips.length) doc.append(h('div', { class: 'frontmatter' }, chips));
  }
  doc.append(fragment);
  doc.addEventListener('click', (e) => {
    const a = e.target.closest('a.wikilink, a.tag');
    if (!a) return;
    e.preventDefault();
    if (a.dataset.tag) return go(`/search?tag=${encodeURIComponent(a.dataset.tag)}`);
    if (a.dataset.create) return createNote(a.dataset.create);
    const t = a.dataset.target;
    if (/\.md$/i.test(t)) go(noteUrl(t)); else if (/\.(png|jpe?g|gif|webp|avif|svg)$/i.test(t)) window.open(`/files/${enc(t)}`, '_blank', 'noopener'); else go(fileUrl(t));
  });
  return doc;
}

function renderNoteBody() {
  const c = state.current; const view = $('#note-view'); if (!c || !view) return;
  if (isSlides(c.path)) return renderSlidesBody(c, view);
  if (c.mode === 'read') {
    const doc = renderedDoc(c.content, c.path);
    doc.addEventListener('change', (e) => {
      if (e.target.matches('input[type="checkbox"][data-task]')) {
        c.content = toggleTask(c.content, Number(e.target.dataset.task));
        markDirty(); saveNow();
      }
    });
    view.replaceChildren(h('div', { class: 'doc' }, doc));
    view.ondblclick = (e) => { if (!e.target.closest('a, input, img') && !isMobile()) toggleMode(); };
    return;
  }
  view.ondblclick = null;
  if (LS.get('abm-editor', 'visual') !== 'markdown') return renderLiveEditor(c, view);
  const ta = h('textarea', { class: 'editor', spellcheck: 'true', 'aria-label': T('Contenu de la note'), autocapitalize: 'sentences' });
  ta.value = c.content;
  const preview = h('div', { class: 'preview-pane' });
  const updatePreview = debounce(() => { preview.replaceChildren(h('div', { class: 'doc' }, renderedDoc(ta.value, c.path))); }, 250);
  const split = LS.get('abm-split', false) && !isMobile();
  const wrap = h('div', { class: 'editor-wrap' }, editorToolbar(ta, () => { LS.set('abm-split', !LS.get('abm-split', false)); renderNoteBody(); }, editorSwitch('visual')), ta);
  view.replaceChildren(split ? h('div', { class: 'split' }, wrap, preview) : wrap);
  if (split) updatePreview();
  ta.addEventListener('input', () => { c.content = ta.value; markDirty(); scheduleSave(); if (split) updatePreview(); wikiSuggest(ta); });
  ta.addEventListener('keydown', (e) => editorKeys(e, ta));
  ta.addEventListener('blur', () => setTimeout(() => closeSuggest(), 150));
  ta.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
    if (files.length) { e.preventDefault(); files.forEach((f) => uploadImage(f, ta)); }
  });
  installDrop(view, ta);
  if (!isMobile()) ta.focus({ preventScroll: true });
}

// Bouton qui passe de l'éditeur visuel au Markdown brut, et inversement (le choix est gardé sur l'appareil).
function editorSwitch(to) {
  return h('button', { class: 'btn ghost small editor-switch', type: 'button', 'data-editor-switch': to, title: to === 'visual' ? T('Voir les titres, le gras et les images en écrivant') : T('Écrire le Markdown brut, avec tous les signes'),
    onmousedown: (e) => e.preventDefault(),
    onclick: async () => { if (state.current?.dirty) await saveNow(); LS.set('abm-editor', to); renderNoteBody(); } },
  ico(to === 'visual' ? 'eye' : 'code', 'ic-s'), h('span', { text: to === 'visual' ? T('Éditeur visuel') : T('Markdown brut') }));
}
// Éditeur visuel : on voit les titres, le gras, les listes et les images en écrivant (le fichier reste en Markdown).
async function renderLiveEditor(c, view) {
  const host = h('div', { class: 'live-host' });
  const wrap = h('div', { class: 'editor-wrap live' });
  view.replaceChildren(wrap);
  const { liveMarkdownEditor } = await import('./editors/livemd.js');
  if (state.current !== c || !view.isConnected) return;
  const ed = await liveMarkdownEditor(host, {
    content: c.content, path: c.path, resolve: state.resolve,
    notes: () => state.notes.map((n) => n.path),
    placeholder: T('Écris ici… # pour un titre, - pour une liste, [[ pour un lien'),
    onChange: (text) => { c.content = text; markDirty(); scheduleSave(); },
    onSave: () => saveNow(),
    onImageFiles: (files) => files.forEach((f) => uploadImage(f, ed.shim)),
    onOpenLink: (target) => { if (!target) return; const p = state.resolve(target, c.path); if (p) openPath(p); else createNote(target); },
  });
  c.live = ed;
  const file = h('input', { type: 'file', accept: 'image/*', multiple: true, class: 'hidden', onchange: (e) => { [...e.target.files].forEach((f) => uploadImage(f, ed.shim)); e.target.value = ''; } });
  const tb = (label, title, fn, extra = {}) => h('button', { class: 'icon-btn', type: 'button', title, 'aria-label': title, onmousedown: (e) => e.preventDefault(), onclick: fn, ...extra }, glyph(label));
  const headMenu = (e) => popover(e.currentTarget, [1, 2, 3].map((n) => ({ label: T('Titre {n}', { n }), icon: 'paper', hint: '#'.repeat(n), run: () => ed.prefix(`${'#'.repeat(n)} `) })), { label: T('Titre') });
  const bar = h('div', { class: 'toolbar', role: 'toolbar', 'aria-label': T('Mise en forme') },
    tb('H', T('Titre'), headMenu, { 'data-act': 'heading' }),
    tb('B', T('Gras (Ctrl+B)'), () => ed.bold(), { 'data-act': 'bold' }),
    tb(h('i', { text: 'I' }), T('Italique (Ctrl+I)'), () => ed.italic(), { 'data-act': 'italic' }),
    h('span', { class: 'sep' }),
    tb('•', T('Liste'), () => ed.prefix('- ')),
    tb('1.', T('Liste numérotée'), () => ed.prefix('1. ')),
    tb(ico('check-circle', 'ic-s'), T('Case à cocher'), () => ed.prefix('- [ ] ')),
    tb('❝', T('Citation'), () => ed.prefix('> ')),
    tb(ico('code', 'ic-s'), T('Code'), () => ed.code()),
    h('span', { class: 'sep' }),
    tb('[[', T('Lien vers une note'), () => ed.wiki()),
    tb(ico('gallery', 'ic-s'), T('Ajouter une image'), () => file.click()),
    tb(ico('grid', 'ic-s'), T('Insérer un tableau'), () => ed.table(), { 'data-act': 'table' }),
    file,
    h('span', { class: 'grow' }),
    editorSwitch('markdown'));
  wrap.append(bar, host);
  installDrop(view, ed.shim);
  if (!isMobile()) ed.focus();
  // éditeur IA : barre sur la sélection (mise en forme + « Demander à l'IA »)
  const [{ attachAiEditor }, V] = await Promise.all([import('./editors/ai-editor.js'), loadVendor()]);
  if (state.current === c && wrap.isConnected) attachAiEditor(ed, V, { host: wrap, title: () => c.path.split('/').pop().replace(/\.md$/i, '') });
}

function editorToolbar(ta, toggleSplit, extra = null) {
  const wrapSel = (before, after = before, placeholder = '') => () => {
    const { selectionStart: s, selectionEnd: e, value } = ta;
    const sel = value.slice(s, e) || placeholder;
    ta.setRangeText(before + sel + after, s, e, 'end');
    if (!value.slice(s, e)) ta.setSelectionRange(s + before.length, s + before.length + sel.length);
    ta.focus(); ta.dispatchEvent(new Event('input'));
  };
  const linePrefix = (prefix) => () => {
    const { selectionStart: s, value } = ta;
    const ls = value.lastIndexOf('\n', s - 1) + 1;
    ta.setRangeText(prefix, ls, ls, 'end');
    ta.focus(); ta.dispatchEvent(new Event('input'));
  };
  const file = h('input', { type: 'file', accept: 'image/*', multiple: true, class: 'hidden', onchange: (e) => { [...e.target.files].forEach((f) => uploadImage(f, ta)); e.target.value = ''; } });
  const tb = (label, title, fn, extra = {}) => h('button', { class: 'icon-btn', type: 'button', title, 'aria-label': title, onmousedown: (e) => e.preventDefault(), onclick: fn, ...extra }, glyph(label));
  return h('div', { class: 'toolbar', role: 'toolbar', 'aria-label': T('Mise en forme') },
    tb('B', T('Gras (Ctrl+B)'), wrapSel('**', '**', T('gras')), { 'data-act': 'bold' }),
    tb(h('i', { text: 'I' }), T('Italique (Ctrl+I)'), wrapSel('*', '*', T('italique')), { 'data-act': 'italic' }),
    tb('H', T('Titre'), linePrefix('## ')),
    h('span', { class: 'sep' }),
    tb('•', T('Liste'), linePrefix('- ')),
    tb(ico('check-circle', 'ic-s'), T('Case à cocher'), linePrefix('- [ ] ')),
    tb('❝', T('Citation'), linePrefix('> ')),
    tb(ico('code', 'ic-s'), T('Code'), wrapSel('`', '`', 'code')),
    h('span', { class: 'sep' }),
    tb('[[', T('Lien vers une note'), wrapSel('[[', ']]', 'note')),
    tb(ico('gallery', 'ic-s'), T('Ajouter une image'), () => file.click()),
    file,
    h('span', { class: 'sep hide-mobile' }),
    tb(ico('multiples-screens', 'ic-s'), T('Aperçu côte à côte'), toggleSplit, { class: 'icon-btn hide-mobile' }),
    extra ? h('span', { class: 'grow' }) : null,
    extra,
  );
}

function editorKeys(e, ta) {
  if (suggestState.open) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); moveSuggest(e.key === 'ArrowDown' ? 1 : -1); return; }
    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pickSuggest(ta); return; }
    if (e.key === 'Escape') { e.preventDefault(); closeSuggest(); return; }
  }
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'b') { e.preventDefault(); e.stopPropagation(); $('.toolbar button[data-act="bold"]')?.click(); }
  if (mod && e.key.toLowerCase() === 'i') { e.preventDefault(); $('.toolbar button[data-act="italic"]')?.click(); }
  if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); saveNow(); }
  if (e.key === 'Tab' && !mod) {
    e.preventDefault();
    ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input'));
  }
  if (e.key === 'Enter' && !e.shiftKey) {
    // continue les listes
    const s = ta.selectionStart; const v = ta.value;
    const ls = v.lastIndexOf('\n', s - 1) + 1;
    const line = v.slice(ls, s);
    const m = /^(\s*)([-*+] \[[ xX]\] |[-*+] |(\d+)\. )/.exec(line);
    if (m) {
      e.preventDefault();
      if (line.trim() === m[2].trim()) { ta.setRangeText('', ls, s, 'end'); }
      else {
        let bullet = m[2].replace(/\[[xX]\]/, '[ ]');
        if (m[3]) bullet = `${Number(m[3]) + 1}. `;
        ta.setRangeText(`\n${m[1]}${bullet}`, s, ta.selectionEnd, 'end');
      }
      ta.dispatchEvent(new Event('input'));
    }
  }
}

// --- sauvegarde automatique, conflits ---
function markDirty() { const c = state.current; if (!c) return; c.dirty = true; setSaveState(T('Modifié…'), ''); }
const scheduleSave = debounce(() => saveNow(), 900);
function setSaveState(text, cls) { const el = $('#save-state'); if (el) { el.textContent = text; el.className = `save-state ${cls}`; } }
async function saveNow({ force = false } = {}) {
  const c = state.current;
  if (!c || (!c.dirty && !force) || c.saving) return;
  c.saving = true; setSaveState(T('Enregistrement…'), 'saving');
  const content = c.content;
  try {
    const r = await notesApi.put(c.path, content, force ? undefined : c.version);
    c.version = r.version;
    if (r.revision != null && state.revision != null && r.revision === state.revision + 1) {
      state.revision = r.revision;
      // rien d'autre n'a changé : la liste de gauche n'est relue que si le titre ou les tags bougent
      if (r.title !== c.data?.title || String(r.tags) !== String(c.data?.tags)) loadIndex().catch(() => {});
    }
    if (c.data) {
      c.data.version = r.version; c.data.title = r.title;
      c.data.tags = r.tags; c.data.size = r.size; c.data.mtime = r.mtime;
    }
    c.dirty = c.content !== content;
    setSaveState(c.dirty ? T('Modifié…') : T('Enregistré'), '');
    if (c.dirty) scheduleSave();
  } catch (e) {
    if (e.status === 409) {
      const fresh = await notesApi.get(c.path).catch(() => null);
      if (fresh) showConflict(fresh, T('Quelqu\'un (un agent ?) a modifié cette note pendant que tu écrivais.'));
      setSaveState(T('Conflit'), 'err');
    } else if (e.status === 401) handleAuthError(e);
    else { setSaveState(T('Erreur'), 'err'); toast(T('Pas enregistré : {msg}', { msg: T(e.message) }), { err: true }); }
  } finally { c.saving = false; }
}
function showConflict(fresh, text) {
  const c = state.current; const view = $('#note-view'); if (!c || !view || $('.conflict')) return;
  const box = h('div', { class: 'conflict', role: 'alert' }, ico('alert-triangle'), h('span', { style: { flex: '1 1 200px' }, text }),
    h('button', { class: 'btn', onclick: () => { c.data = fresh; c.content = fresh.content; c.version = fresh.version; c.dirty = false; box.remove(); setSaveState(T('À jour'), ''); renderNoteBody(); renderRightPanel(); } }, T('Prendre leur version')),
    h('button', { class: 'btn primary', onclick: () => { c.version = fresh.version; c.dirty = true; box.remove(); saveNow({ force: true }); } }, T('Garder la mienne')));
  view.prepend(box);
}
window.addEventListener('beforeunload', (e) => { if (state.current?.dirty) { saveNow(); e.preventDefault(); } });
document.addEventListener('visibilitychange', () => { if (document.hidden && state.current?.dirty) saveNow(); });

// --- images : coller, glisser, bouton ---
async function uploadImage(file, ta) {
  const c = state.current; if (!c) return;
  if (file.size > 25 * 1024 * 1024) return toast(T('Image trop lourde.'), { err: true });
  toast(T('Envoi de l\'image…'), { ms: 1200 });
  try {
    const r = await api('POST', `/api/v1/images?note=${encodeURIComponent(c.path)}`, { body: file, headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name || 'image') } });
    state.images.push({ path: r.path });
    state.resolve = makeResolver(state.notes.map((x) => x.path), [...state.images.map((x) => x.path), ...state.files.map((x) => x.path)]);
    const s = ta.selectionStart;
    const before = ta.value.slice(0, s);
    const text = `${before && !before.endsWith('\n') ? '\n' : ''}${r.markdown}\n`;
    ta.setRangeText(text, s, ta.selectionEnd, 'end');
    ta.dispatchEvent(new Event('input'));
    toast(T('Image ajoutée'));
  } catch (e) { toast(T('Image refusée : {msg}', { msg: T(e.message) }), { err: true }); }
}
// Choisir une image (fichier, photo ou appareil photo sur téléphone) et l'envoyer près de la note.
function pickAndUploadImage(notePath) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept: 'image/*', class: 'hidden' });
    const done = (v) => { input.remove(); resolve(v); };
    input.addEventListener('cancel', () => done(null));
    input.addEventListener('change', async () => {
      const f = input.files[0];
      if (!f) return done(null);
      if (f.size > 25 * 1024 * 1024) { toast(T('Image trop lourde.'), { err: true }); return done(null); }
      toast(T('Envoi de l\'image…'), { ms: 1200 });
      try {
        const r = await api('POST', `/api/v1/images?note=${encodeURIComponent(notePath)}`, { body: f, headers: { 'Content-Type': f.type || 'application/octet-stream', 'X-Filename': encodeURIComponent(f.name || 'image') } });
        state.images.push({ path: r.path });
        state.resolve = makeResolver(state.notes.map((x) => x.path), [...state.images.map((x) => x.path), ...state.files.map((x) => x.path)]);
        toast(T('Image ajoutée'));
        done(r);
      } catch (e) { toast(T('Image refusée : {msg}', { msg: T(e.message) }), { err: true }); done(null); }
    });
    document.body.append(input);
    input.click();
  });
}
function installDrop(view, ta) {
  let zone = null, depth = 0;
  view.ondragenter = (e) => { if (![...e.dataTransfer.types].includes('Files')) return; e.preventDefault(); depth++; if (!zone) { zone = h('div', { class: 'dropzone' }, T('Lâche l\'image ici')); view.append(zone); } };
  view.ondragover = (e) => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); };
  view.ondragleave = () => { if (--depth <= 0) { zone?.remove(); zone = null; depth = 0; } };
  view.ondrop = (e) => {
    zone?.remove(); zone = null; depth = 0;
    const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;
    e.preventDefault(); files.forEach((f) => uploadImage(f, ta));
  };
}

// --- suggestions [[ ---
const suggestState = { open: false, el: null, items: [], sel: 0, start: 0 };
function caretCoords(ta, pos) {
  const cs = getComputedStyle(ta);
  const div = h('div');
  for (const p of ['boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderLeftWidth', 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'tabSize', 'wordSpacing']) div.style[p] = cs[p];
  Object.assign(div.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', top: '0', left: '-9999px' });
  div.textContent = ta.value.slice(0, pos);
  const mark = h('span', { text: '​' });
  div.append(mark);
  document.body.append(div);
  const top = mark.offsetTop + parseFloat(cs.lineHeight || '20'), left = mark.offsetLeft;
  div.remove();
  return { top: top - ta.scrollTop + ta.offsetTop, left: left + ta.offsetLeft };
}
function wikiSuggest(ta) {
  const s = ta.selectionStart;
  const before = ta.value.slice(Math.max(0, s - 120), s);
  const m = /\[\[([^\[\]\n|#]*)$/.exec(before);
  if (!m) return closeSuggest();
  const q = m[1].toLowerCase();
  const norm = (x) => x.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const nq = norm(q);
  const items = state.notes.filter((n) => !nq || norm(n.title).includes(nq) || norm(n.path).includes(nq))
    .sort((a, b) => (norm(a.title).startsWith(nq) ? 0 : 1) - (norm(b.title).startsWith(nq) ? 0 : 1) || a.title.localeCompare(b.title, LANG))
    .slice(0, 8);
  const exact = items.some((n) => norm(n.name) === nq);
  suggestState.items = items.map((n) => ({ label: n.title, hint: n.folder, insert: n.name }));
  if (q && !exact) suggestState.items.push({ label: T('Créer « {name} »', { name: m[1] }), hint: T('nouvelle note'), insert: m[1], create: true });
  if (!suggestState.items.length) return closeSuggest();
  suggestState.start = s - m[1].length;
  suggestState.sel = 0;
  if (!suggestState.el) {
    suggestState.el = h('div', { class: 'suggest', role: 'listbox' });
    ta.parentElement.append(suggestState.el);
  }
  const { top, left } = caretCoords(ta, s);
  const maxLeft = ta.parentElement.clientWidth - 260;
  Object.assign(suggestState.el.style, { top: `${top + 4}px`, left: `${Math.max(8, Math.min(left, maxLeft))}px` });
  suggestState.open = true;
  drawSuggest(ta);
}
function drawSuggest(ta) {
  suggestState.el.replaceChildren(...suggestState.items.map((it, i) => h('button', {
    class: `palette-item${i === suggestState.sel ? ' sel' : ''}`, type: 'button', role: 'option',
    onmousedown: (e) => { e.preventDefault(); suggestState.sel = i; pickSuggest(ta); },
  }, ico(it.create ? 'plus' : 'paper', 'ic-s'), h('span', { text: it.label }), it.hint ? h('small', { text: it.hint }) : null)));
}
function moveSuggest(d) { suggestState.sel = (suggestState.sel + d + suggestState.items.length) % suggestState.items.length; drawSuggest(document.querySelector('.editor')); }
function pickSuggest(ta) {
  const it = suggestState.items[suggestState.sel]; if (!it) return;
  const s = ta.selectionStart;
  const after = ta.value.slice(s, s + 2) === ']]' ? '' : ']]';
  ta.setRangeText(`${it.insert}${after}`, suggestState.start, s, 'end');
  if (!after) ta.setSelectionRange(ta.selectionStart + 2, ta.selectionStart + 2);
  closeSuggest();
  ta.dispatchEvent(new Event('input'));
}
function closeSuggest() { suggestState.open = false; suggestState.el?.remove(); suggestState.el = null; }

// --- menu de la note ---
function noteMenu(anchor) {
  const c = state.current; if (!c) return;
  modal(T('Note'), (close) => [
    h('div', { class: 'palette-list' },
      menuItem('pen', T('Renommer ou déplacer'), () => { close(); moveNoteModal(c.path); }),
      menuItem('copy', T('Copier le lien [[…]]'), () => { navigator.clipboard?.writeText(`[[${stripMd(c.data.name)}]]`); toast(T('Lien copié')); close(); }),
      canShare() ? menuItem('users', T('Partager…'), () => { close(); shareModal(c.path, 'file', { modal }); }) : null,
      canGrant() ? menuItem('user', T('Partager avec un compte…'), () => { close(); grantModal(c.path, { modal }); }) : null,
      menuItem('clock', T('Historique des versions'), () => { close(); historyModal(c.path); }),
      // v0.17.6 : sur téléphone, Épingler et Archiver passent ici (la barre du haut est trop étroite)
      menuItem('bookmark', pins().includes(c.path) ? T('Désépingler') : T('Épingler'), () => { close(); const on = !pins().includes(c.path); setPin(c.path, on); toast(on ? T('Note épinglée') : T('Note désépinglée')); }),
      menuItem('archive', /^Archives\//.test(c.path) ? T('Désarchiver') : T('Archiver'), () => { close(); archiveNote(c.path, !/^Archives\//.test(c.path)); }),
      menuItem('compass', T('Voir dans le graphe'), () => { close(); go(`/graph?center=${encodeURIComponent(c.path)}`); }),
      menuItem('download', T('Télécharger le .md'), () => { close(); downloadText(c.data.name, c.content); }),
      menuItem('trash', T('Supprimer'), () => { close(); deleteNoteModal(c.path); }, true)),
  ]);
  void anchor;
}
function menuItem(icon, label, onclick, danger = false) {
  return h('button', { class: 'palette-item', type: 'button', onclick, style: danger ? { color: 'var(--danger)' } : null }, ico(icon, 'ic-s'), h('span', { text: label }));
}
function downloadText(name, text) { downloadBlob(name, new Blob([text], { type: 'text/markdown' })); }

// ---------- fenêtres ----------
function modal(title, build, { cls = '' } = {}) {
  const overlay = h('div', { class: 'overlay' });
  const box = h('div', { class: `modal ${cls}`.trim(), role: 'dialog', 'aria-modal': 'true', 'aria-label': title });
  const prevFocus = document.activeElement;
  let release = () => {};
  const close = () => { release(); overlay.remove(); box.remove(); document.removeEventListener('keydown', onKey, true); prevFocus?.focus?.({ preventScroll: true }); };
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  overlay.addEventListener('click', close);
  document.addEventListener('keydown', onKey, true);
  if (title) box.append(h('h3', { text: title }));
  box.append(...[build(close)].flat().filter(Boolean));
  document.body.append(overlay, box);
  release = trapFocus(box, [overlay]); // v0.20 : le focus reste dans la fenêtre, le reste est inerte
  setTimeout(() => box.querySelector('input:not([type=hidden]), button.primary, button')?.focus(), 30);
  return close;
}
function formModal(title, fields, submitLabel, onSubmit, { danger = false, cls = '' } = {}) {
  modal(title, (close) => {
    const err = errBox();
    // type 'folder' : un vrai sélecteur de dossier (arborescence), sinon un champ texte
    const inputs = fields.map((f) => (f.type === 'folder'
      ? folderPicker({ folders: state.folders, value: f.value || '', label: f.label })
      : h('input', { class: 'input', id: `f-${f.name}`, name: f.name, value: f.value || '', placeholder: f.placeholder || '', list: f.list || null, autocomplete: 'off', autocapitalize: 'off' })));
    const valueOf = (x) => (typeof x.value === 'function' ? x.value() : x.value.trim());
    const btn = h('button', { class: `btn ${danger ? 'danger' : 'primary'}`, type: 'submit' }, submitLabel);
    const form = h('form', {},
      err,
      fields.map((f, i) => h('div', { class: `field${f.type === 'folder' ? ' field-folder' : ''}` }, f.label ? h('label', { for: f.type === 'folder' ? null : `f-${f.name}`, text: f.label }) : null, inputs[i].el || inputs[i])),
      fields.find((f) => f.list) ? h('datalist', { id: 'dl-folders' }, state.folders.map((x) => h('option', { value: x }))) : null,
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, T('Annuler')), btn));
    form.addEventListener('pick', () => form.requestSubmit());
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); btn.disabled = true;
      try { await onSubmit(Object.fromEntries(fields.map((f, i) => [f.name, valueOf(inputs[i])]))); close(); } catch (ex) { showErr(err, ex); } finally { btn.disabled = false; }
    });
    return form;
  }, { cls: fields.some((f) => f.type === 'folder') ? `modal-picker ${cls}`.trim() : cls });
}

function currentFolder() {
  if (state.file) return state.file.path.includes('/') ? state.file.path.slice(0, state.file.path.lastIndexOf('/')) : '';
  return state.current?.data?.folder || '';
}
function newNoteModal(folder = null) {
  formModal(T('Nouvelle note'), [
    { name: 'title', label: T('Titre'), placeholder: T('Ma nouvelle note') },
    { name: 'folder', type: 'folder', label: T('Où la ranger ?'), value: folder ?? currentFolder() },
  ], T('Créer'), async ({ title, folder: f }) => {
    if (!title) throw new Error(T('Donne un titre à la note.'));
    await createNote(f ? `${f.replace(/\/+$/, '')}/${title}` : title, { title, edit: true });
  });
}
function newFolderModal(parent = null) {
  formModal(T('Nouveau dossier'), [
    { name: 'name', label: T('Nom du dossier'), placeholder: '2027' },
    { name: 'parent', type: 'folder', label: T('Dans quel dossier ?'), value: parent ?? currentFolder() },
  ], T('Créer'), async ({ name, parent: dir }) => {
    if (!name) throw new Error(T('Donne un nom au dossier.'));
    const r = await foldersApi.create(joinPath(dir, name.replace(/^\/+|\/+$/g, '')));
    await loadIndex();
    go(browseUrl(r.path));
    toast(T('Dossier créé'));
  });
}
async function createNote(path, { title = null, edit = true } = {}) {
  const clean = stripMd(path.trim());
  const name = title || clean.split('/').pop();
  const r = await notesApi.create(`${clean}.md`, `# ${name}\n\n`);
  await loadIndex();
  if (edit) LS.set('abm-mode', 'edit');
  go(noteUrl(r.path));
  toast(T('Note créée'));
}
function moveNoteModal(path) {
  formModal(T('Renommer ou déplacer'), [{ name: 'to', label: T('Nouveau chemin'), value: stripMd(path) }], T('Valider'), async ({ to }) => {
    if (!to) throw new Error(T('Indique un chemin.'));
    const r = await notesApi.move(path, `${stripMd(to)}.md`);
    await loadIndex();
    go(noteUrl(r.to), { replace: true });
    toast(r.updatedLinks ? T('Déplacée. Liens mis à jour : {n}', { n: r.updatedLinks }) : T('Déplacée'));
  });
}
function deleteNoteModal(path) {
  modal(T('Supprimer cette note ?'), (close) => [
    h('p', { text: T('« {name} » ira dans la corbeille. Tu pourras la restaurer pendant {n} jours.', { name: stripMd(path), n: state.trashDays || 30 }) }),
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost', onclick: close }, T('Annuler')),
      deleteButton({ run: async () => {
        try {
          const r = await notesApi.remove(path);
          const here = state.current?.path === path;
          if (here) state.current = null;
          await loadIndex(); close();
          if (here) go('/');
          undoToast(T('Note mise à la corbeille'), r);
        } catch (e) { toast(T(e.message), { err: true }); }
      } })),
  ]);
}
async function historyModal(path, load = notesApi.history) {
  let hist = [];
  try { hist = await load(path); } catch (e) { return toast(T(e.message), { err: true }); }
  // v0.20 : chaque version s'ouvre (ce qui a changé depuis) et peut être remise
  modal(T('Historique'), (close) => h('div', { class: 'palette-list' },
    hist.length ? hist.map((x, i) => h('button', { class: 'palette-item', type: 'button', disabled: i === 0 ? '' : null, title: i === 0 ? T('Version actuelle') : T('Voir cette version'), onclick: () => { close(); versionModal(path, x); } },
      ico('clock', 'ic-s'), h('span', { text: x.message || T('modification') }), h('small', { text: `${x.author || '?'} · ${fmtDate(x.date)}` })))
      : h('div', { class: 'empty', text: T('Pas d\'historique (Git désactivé ou note jamais modifiée).') })));
}

async function versionModal(path, x) {
  // v0.20 : la version affichée maintenant ; si la note change pendant qu'on regarde, la remise est refusée
  const isNote = path.toLowerCase().endsWith('.md');
  const seen = await (isNote ? notesApi.get(path) : filesApi.get(path)).then((r) => r?.version || null, () => null);
  let d;
  try { d = await api('GET', `/api/v1/history/diff?path=${encodeURIComponent(path)}&hash=${encodeURIComponent(x.hash)}`); } catch (e) { return toast(T(e.message), { err: true }); }
  const lines = String(d.diff || '').split('\n').filter((l) => !/^(?:diff --git|index |--- |\+\+\+ )/.test(l));
  modal(T('Version du {date}', { date: fmtDate(x.date) }), (close) => [
    h('pre', { class: 'version-diff', 'aria-label': T('Ce qui a changé depuis cette version') }, lines.length ? lines.map((l) => h('span', { class: l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : l.startsWith('@@') ? 'hunk' : '', text: `${l}\n` })) : T('Aucune différence avec la version actuelle.')),
    h('p', { class: 'muted', text: T('En vert : ajouté depuis. En rouge : retiré depuis.') }),
    h('div', { class: 'actions' },
      h('button', { class: 'btn ghost', type: 'button', onclick: close }, T('Fermer')),
      h('button', { class: 'btn primary', type: 'button', onclick: async () => {
        if (!(await confirmBox(T('Remettre cette version ? La version actuelle reste dans l\'historique.'), { ok: T('Remettre'), danger: false }))) return;
        try {
          await api('POST', '/api/v1/history/restore', { body: { path, hash: x.hash, expected_version: seen || undefined } });
          close(); toast(T('Version remise'));
          if (state.current?.path === path) (path.toLowerCase().endsWith('.md') ? openNote(path) : openFile(path));
        } catch (e) { toast(T(e.message), { err: true }); }
      } }, T('Remettre cette version'))),
  ], { cls: 'wide' });
}


// ---------- présentations (.slides.md) ----------
async function renderSlidesBody(c, view) {
  const mod = await import('./editors/slides.js');
  if (state.current !== c) return;
  view.ondblclick = null;
  if (c.mode === 'read') {
    const { slides } = mod.splitSlides(c.content);
    const grid = h('div', { class: 'slides-read' }, slides.map((md, i) => h('button', { class: 'slide-card', type: 'button', 'aria-label': T('Présenter à partir de la diapo {n}', { n: i + 1 }), onclick: () => mod.present(slides, i, { path: c.path, resolve: state.resolve }) },
      mod.renderSlide(md, { path: c.path, resolve: state.resolve, cls: 'mini' }), h('span', { class: 'slide-n', text: i + 1 }))));
    view.replaceChildren(h('div', { class: 'doc wide' },
      h('div', { class: 'slides-read-head' }, h('h1', { text: displayName(c.path) }), h('span', { class: 'muted', text: `${slides.length} diapo${slides.length > 1 ? 's' : ''}` }),
        h('span', { class: 'grow' }),
        h('button', { class: 'btn primary', type: 'button', onclick: () => mod.present(slides, 0, { path: c.path, resolve: state.resolve }) }, ico('multiples-screens', 'ic-s'), T('Présenter'))),
      grid));
    view.ondblclick = (e) => { if (!e.target.closest('button') && !isMobile()) toggleMode(); };
    return;
  }
  const mount = h('div', { class: 'slides-mount' });
  view.replaceChildren(mount);
  c.slidesEditor = mod.slidesEditor(mount, {
    path: c.path, content: c.content,
    resolve: (...a) => state.resolve(...a), // suit les images ajoutées entre-temps
    onChange: (text) => { c.content = text; markDirty(); scheduleSave(); },
    pickImage: () => pickAndUploadImage(c.path),
    dialog: (title, body, okLabel, onOk) => modal(title, (close) => [...body,
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, T('Annuler')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { onOk(); close(); } }, okLabel))], { cls: 'slide-settings' }),
  });
}

// ---------- fichiers : documents, tableurs, code, Office ----------
async function openFile(path) {
  state.route = 'file'; setNav('');
  const meta = state.files.find((f) => f.path === path);
  const kind = meta?.kind || kindOf(path);
  if (kind === 'note' || kind === 'slides') return go(noteUrl(path), { replace: true });
  const entry = { path, kind, view: null };
  state.file = entry;
  document.title = `${path.split('/').pop()} · ${T('Mémoire')}`;
  const crumbs = h('div', { class: 'crumbs' });
  const parts = path.split('/');
  parts.forEach((part, i) => {
    if (i) crumbs.append(ico('chevron-right', 'ic-s'));
    crumbs.append(i === parts.length - 1 ? h('b', { 'data-ctx-path': path }, ico(KINDS[kind]?.icon || 'archive', 'ic-s'), h('span', { text: part })) : crumbFolder(parts.slice(0, i + 1).join('/'), part));
  });
  const saveState = h('span', { class: 'save-state', id: 'save-state', 'aria-live': 'polite' });
  const extra = h('span', { class: 'topbar-extra' });
  const more = iconBtn('dots-horizontal', T('Plus d\'actions'), () => fileMenu(path, kind));
  const mount = h('div', { class: `file-view kind-${kind}` });
  setView(topbar(crumbs, saveState, extra, iconBtn('info', T('Infos du fichier'), () => toggleRight()), more), h('div', { class: 'view file-scroll', id: 'file-view' }, mount));
  markActiveInTree(path);
  renderRightPanel();
  const { openFileView } = await import('./editors/index.js');
  try {
    const v = await openFileView(mount, {
      path, kind, size: meta?.size,
      onAssistant: (code) => assistant({ code }),
      setState: (text, cls) => setSaveState(text, cls),
      prompt: (title, fields, submitLabel, onSubmit) => formModal(title, fields, submitLabel, onSubmit),
      onCopy: async (name, content) => {
        try {
          const target = joinPath(path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '', name);
          const r = isSlides(target) ? await notesApi.create(target, content) : await filesApi.upload(target, new Blob([content], { type: 'text/plain;charset=utf-8' }));
          await loadIndex();
          openPath(r.path);
          toast(T('Copie modifiable créée'));
        } catch (e) { toast(T(e.message), { err: true }); }
      },
    });
    if (state.file !== entry) { await v.destroy(); return; }
    entry.view = v;
    if (v.toolbar?.length) extra.replaceChildren(...v.toolbar);
    if (TEXT_KINDS.has(kind)) setSaveState(T('Enregistré'), '');
  } catch (e) {
    if (e.status === 404) {
      mount.replaceChildren(h('div', { class: 'doc' }, h('h1', { text: T('Fichier introuvable') }), h('p', { text: T('« {path} » n\'existe pas (ou plus).', { path }) })));
      return;
    }
    if (!handleAuthError(e)) mount.replaceChildren(h('div', { class: 'doc' }, h('h1', { text: T('Ouverture impossible') }), h('p', { text: T(e.message) })));
  }
}

function fileMenu(path, kind) {
  modal(path.split('/').pop(), (close) => [
    h('div', { class: 'palette-list' },
      menuItem('pen', T('Renommer ou déplacer'), () => { close(); moveFileModal(path); }),
      menuItem('copy', T('Copier le lien [[…]]'), () => { navigator.clipboard?.writeText(`[[${path.split('/').pop()}]]`); toast(T('Lien copié')); close(); }),
      TEXT_KINDS.has(kind) ? menuItem('clock', T('Historique des versions'), () => { close(); historyModal(path, filesApi.history); }) : null,
      h('a', { class: 'palette-item', href: `/files/${enc(path)}`, download: path.split('/').pop(), onclick: () => close() }, ico('download', 'ic-s'), h('span', { text: T('Télécharger') })),
      menuItem('trash', T('Supprimer'), () => { close(); deleteFileModal(path); }, true)),
  ]);
}
function moveFileModal(path) {
  formModal(T('Renommer ou déplacer'), [{ name: 'to', label: T('Nouveau chemin (avec l\'extension)'), value: path }], T('Valider'), async ({ to }) => {
    if (!to) throw new Error(T('Indique un chemin.'));
    await state.file?.view?.saver?.flush();
    const r = await filesApi.move(path, to);
    await loadIndex();
    go(fileUrl(r.to || to), { replace: true });
    toast(T('Fichier déplacé'));
  });
}
function deleteFileModal(path) {
  modal(T('Supprimer ce fichier ?'), (close) => [
    h('p', { text: T('« {path} » ira dans la corbeille. Tu pourras le restaurer pendant {n} jours.', { path, n: state.trashDays || 30 }) }),
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost', onclick: close }, T('Annuler')),
      deleteButton({ run: async () => {
        try {
          if (state.file?.path === path) { state.file.view?.saver?.schedule.cancel(); if (state.file.view?.saver) state.file.view.saver.dirty = false; }
          const r = await filesApi.remove(path); await loadIndex(); close();
          if (state.file?.path === path) go('/');
          undoToast(T('Fichier mis à la corbeille'), r);
        } catch (e) { toast(T(e.message), { err: true }); }
      } })),
  ]);
}

// ---------- clic droit et appui long : menus des notes, fichiers et dossiers ----------
function installContextMenus() {
  contextMenu(document.body, (_e, el) => {
    if (el.dataset.ctxFolder != null) return folderMenuItems(el.dataset.ctxFolder);
    return itemMenuItems(el.dataset.ctxPath);
  }, { selector: '[data-ctx-path], [data-ctx-folder]', label: T('Actions') });
}
function itemMenuItems(path) {
  if (!path) return null;
  const isNote = /\.md$/i.test(path);
  const name = path.split('/').pop();
  const meta = isNote ? null : state.files.find((f) => f.path === path);
  const kind = isNote ? (isSlides(path) ? 'slides' : 'note') : (meta?.kind || kindOf(path));
  const url = isNote ? noteUrl(path) : fileUrl(path);
  return [
    { label: T('Ouvrir'), icon: KINDS[kind]?.icon || 'paper', run: () => openPath(path) },
    isMobile() ? null : { label: T('Ouvrir dans un nouvel onglet'), icon: 'external-link', run: () => window.open(url, '_blank', 'noopener') },
    kind === 'document' && /\.html?$/i.test(path) ? { label: T('Voir la page seule'), icon: 'eye', run: () => window.open(`/view/${enc(path)}`, '_blank', 'noopener') } : null,
    '-',
    { label: T('Renommer ou déplacer'), icon: 'pen', run: () => (isNote ? moveNoteModal(path) : moveFileModal(path)) },
    { label: T('Dupliquer'), icon: 'copy', run: () => duplicatePath(path) },
    { label: T('Copier le lien [[…]]'), icon: 'link', run: () => { navigator.clipboard?.writeText(`[[${isNote ? stripMd(name) : name}]]`); toast(T('Lien copié')); } },
    canShare() ? { label: T('Partager…'), icon: 'users', run: () => shareModal(path, 'file', { modal }) } : null,
    canGrant() ? { label: T('Partager avec un compte…'), icon: 'user', run: () => grantModal(path, { modal }) } : null,
    { label: T('Télécharger'), icon: 'download', run: () => downloadPath(path) },
    isNote || TEXT_KINDS.has(kind) ? { label: T('Historique des versions'), icon: 'clock', run: () => historyModal(path, isNote ? notesApi.history : filesApi.history) } : null,
    isNote ? { label: T('Voir dans le graphe'), icon: 'compass', run: () => go(`/graph?center=${encodeURIComponent(path)}`) } : null,
    '-',
    { label: T('Supprimer'), icon: 'trash', danger: true, run: () => (isNote ? deleteNoteModal(path) : deleteFileModal(path)) },
  ];
}
function folderMenuItems(dir) {
  const inExp = state.route === 'explorer' && exp.dir === dir;
  return [
    inExp ? null : { label: T('Ouvrir dans l’explorateur'), icon: 'grid', run: () => go(browseUrl(dir)) },
    { label: T('Nouveau dossier ici'), icon: 'folder', run: () => newFolderHere(dir) },
    inExp ? null : '-',
    { label: T('Nouvelle note ici'), icon: 'paper', run: () => newNoteModal(dir) },
    { label: T('Nouveau document ici'), icon: KINDS.document.icon, run: () => newFileModal('document', dir) },
    { label: T('Nouveau tableur ici'), icon: KINDS.sheet.icon, run: () => newFileModal('sheet', dir) },
    { label: T('Nouvelle présentation ici'), icon: KINDS.slides.icon, run: () => newFileModal('slides', dir) },
    { label: T('Nouveau tableau de projet ici'), icon: KINDS.board.icon, run: () => newFileModal('board', dir) },
    { label: T('Importer des fichiers ici'), icon: 'upload', run: () => importFiles(dir) },
    '-',
    dir && canShare() ? { label: T('Partager…'), icon: 'users', run: () => shareModal(dir, 'folder', { modal }) } : null,
    { label: T('Copier le chemin du dossier'), icon: 'copy', run: () => { navigator.clipboard?.writeText(dir); toast(T('Chemin copié')); } },
    dir ? { label: T('Supprimer le dossier'), icon: 'trash', danger: true, run: () => deleteFolderModal(dir) } : null,
  ];
}
// « Rapport.html » → « Rapport (copie).html », puis « (copie 2) »… sans jamais écraser.
function copyPath(path) {
  const taken = new Set([...state.notes, ...state.files].map((x) => x.path.toLowerCase()));
  const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';
  const base = path.slice(dir.length);
  const ext = (/\.slides\.md$/i.exec(base) || /\.[a-z0-9]{1,8}$/i.exec(base) || [''])[0];
  const stem = base.slice(0, base.length - ext.length);
  for (let i = 1; i < 500; i++) {
    const cand = `${dir}${stem} (${i === 1 ? T('copie') : T('copie {n}', { n: i })})${ext}`;
    if (!taken.has(cand.toLowerCase())) return cand;
  }
  return `${dir}${stem} (${Date.now()})${ext}`;
}
async function duplicatePath(path) {
  try {
    if (state.current?.path === path && state.current.dirty) await saveNow();
    await state.file?.view?.saver?.flush?.();
    const to = copyPath(path);
    let r;
    if (/\.md$/i.test(path)) r = await notesApi.create(to, (await notesApi.get(path)).content);
    else {
      r = await filesApi.upload(to, new Blob([await filesApi.raw(path)], { type: 'application/octet-stream' }));
    }
    await loadIndex();
    toast(T('Copie créée : {name}', { name: r.path.split('/').pop() }));
  } catch (e) { toast(T(e.message), { err: true }); }
}
async function downloadPath(path) {
  if (/\.md$/i.test(path)) {
    try { downloadText(path.split('/').pop(), (await notesApi.get(path)).content); } catch (e) { toast(T(e.message), { err: true }); }
    return;
  }
  const a = h('a', { href: `/files/${enc(path)}`, download: path.split('/').pop(), class: 'hidden' });
  document.body.append(a); a.click(); a.remove();
}

// menu « Nouveau »
function newMenu(anchor) {
  popover(anchor, [
    { label: T('Note'), icon: 'paper', hint: 'Ctrl+N', run: () => newNoteModal() },
    { label: T('Document'), icon: KINDS.document.icon, hint: '.html', run: () => newFileModal('document') },
    { label: T('Tableur'), icon: KINDS.sheet.icon, hint: '.csv', run: () => newFileModal('sheet') },
    { label: T('Présentation'), icon: KINDS.slides.icon, hint: '.slides.md', run: () => newFileModal('slides') },
    { label: T('Tableau de projet'), icon: KINDS.board.icon, hint: T('kanban'), run: () => newFileModal('board') },
    { label: T('Code ou texte'), icon: KINDS.code.icon, hint: '.js, .py, .txt…', run: () => newFileModal('code') },
    '-',
    { label: T('Dossier'), icon: 'folder', run: () => newFolderModal() },
    { label: T('Importer des fichiers'), icon: 'upload', hint: T('Word, Excel…'), run: () => importFiles() },
  ]);
}
function newFileModal(kind, folder = null) {
  const isCode = kind === 'code';
  formModal(T('Nouveau : {kind}', { kind: KINDS[kind].label.toLowerCase() }), [
    { name: 'title', label: isCode ? T('Nom du fichier (avec l\'extension)') : T('Titre'), placeholder: isCode ? 'script.py' : kind === 'sheet' ? T('Mon tableau') : kind === 'slides' ? T('Mon diaporama') : kind === 'board' ? T('Mon projet') : T('Mon document') },
    { name: 'folder', type: 'folder', label: T('Où le ranger ?'), value: folder ?? currentFolder() },
  ], T('Créer'), async ({ title, folder }) => {
    if (!title) throw new Error(T('Donne un nom.'));
    if (/[\\/]/.test(title)) throw new Error(T('Le nom ne doit pas contenir de / (choisis le dossier en dessous).'));
    const { newDocumentHtml } = await import('./editors/doc.js');
    const { newSlidesMd } = await import('./editors/slides.js');
    let name = title, content = '';
    if (kind === 'document') { name = `${title}.html`; content = newDocumentHtml(title); }
    else if (kind === 'sheet') { name = `${title}.csv`; content = '﻿Colonne A;Colonne B;Colonne C\n'; }
    else if (kind === 'slides') { name = `${title}.slides.md`; content = newSlidesMd(title); }
    else if (kind === 'board') { const { newBoardText } = await import('./editors/board.js'); name = `${title}.board.json`; content = newBoardText(title); }
    else if (!/\.[a-z0-9]{1,8}$/i.test(title) && !/^(dockerfile|makefile)$/i.test(title)) name = `${title}.txt`;
    const target = joinPath(folder, name);
    if (kind === 'slides') {
      const r = await notesApi.create(target, content);
      await loadIndex(); LS.set('abm-mode', 'edit'); go(noteUrl(r.path));
    } else {
      const r = await filesApi.upload(target, new Blob([content], { type: 'text/plain;charset=utf-8' }));
      await loadIndex(); go(fileUrl(r.path));
    }
    toast(T('Créé'));
  });
}
// Importer des fichiers : une fenêtre avec une zone où glisser les fichiers (ou cliquer pour les choisir).
// Chaque fichier a sa carte avec l'état de l'import ; un seul fichier importé s'ouvre tout de suite.
function importFiles(folder = null, { open = true } = {}) {
  const dest = folder ?? currentFolder();
  modal(T('Importer des fichiers'), (close) => {
    const list = h('div', { class: 'dz-files', role: 'list', 'aria-label': T('Fichiers importés') });
    let total = 0, ok = 0, last = null, running = Promise.resolve();
    const run = async (files) => {
      const chips = files.map((f) => { const c = fileChip(f); list.append(c); return c; });
      total += files.length;
      for (const [k, f] of files.entries()) {
        chips[k].set('busy', T('Import…'));
        try {
          const target = joinPath(dest, relPathOf(f));
          last = /\.md$/i.test(f.name) ? (await notesApi.create(target, await f.text())).path : (await filesApi.upload(target, f)).path;
          ok++;
          chips[k].set('ok');
        } catch (e) { chips[k].set('err', T(e.message)); }
      }
      await loadIndex();
      if (ok) toast(T('Fichiers importés : {n}', { n: ok }));
      if (open && total === 1 && ok === 1 && last) { close(); openPath(last); }
    };
    const zone = dropzone({
      hint: dest ? T('Dans « {folder} » · ou clique pour les choisir', { folder: dest }) : T('À la racine · ou clique pour les choisir'),
      onFiles: (files) => { running = running.then(() => run(files)); },
    });
    setTimeout(() => zone.focus(), 40);
    return [zone, list, h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: close }, T('Fermer')))];
  }, { cls: 'import-modal' });
}

// ---------- explorateur de fichiers en grand (/browse/dossier) ----------
// Façon explorateur de Windows : grandes icônes ou liste, tri, filtre, sélection multiple,
// double-clic pour ouvrir, clic droit et appui long, glisser-déposer pour importer ou déplacer.
const exp = { dir: '', sel: new Set(), anchor: null, filter: '', items: [], dragging: null };
const coarse = () => matchMedia('(pointer: coarse)').matches;
const parentOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const browseUrl = (dir) => (dir ? `/browse/${enc(dir)}` : '/browse');
function folderIsEmpty(dir) {
  const inside = (p) => p === dir || p.startsWith(`${dir}/`);
  return !state.notes.some((n) => inside(n.folder)) && !state.files.some((f) => inside(f.folder)) && !state.folders.some((f) => f !== dir && inside(f));
}
function explorerItems(dir) {
  const folders = state.folders.filter((f) => parentOf(f) === dir).map((f) => ({ type: 'folder', path: f, name: f.split('/').pop(), kind: 'folder' }));
  const mtimeOf = (f) => [...state.notes, ...state.files].filter((x) => x.folder === f || x.folder.startsWith(`${f}/`)).reduce((m, x) => (x.mtime > m ? x.mtime : m), '');
  folders.forEach((f) => { f.mtime = mtimeOf(f.path); f.count = state.notes.filter((n) => n.folder === f.path).length + state.files.filter((x) => x.folder === f.path).length + state.folders.filter((x) => parentOf(x) === f.path).length; });
  const notes = state.notes.filter((n) => n.folder === dir).map((n) => ({ type: 'item', path: n.path, name: displayName(n.path), fullName: n.path.split('/').pop(), kind: isSlides(n.path) ? 'slides' : 'note', mtime: n.mtime, size: n.size }));
  const files = state.files.filter((f) => f.folder === dir).map((f) => ({ type: 'item', path: f.path, name: f.name, fullName: f.name, kind: f.kind || kindOf(f.path), mtime: f.mtime, size: f.size }));
  const sort = LS.get('abm-exp-sort', { key: 'name', desc: false });
  const cmp = {
    name: (a, b) => a.name.localeCompare(b.name, LANG, { numeric: true }),
    date: (a, b) => (a.mtime || '').localeCompare(b.mtime || ''),
    size: (a, b) => (a.size || 0) - (b.size || 0),
    type: (a, b) => (KINDS[a.kind]?.label || '').localeCompare(KINDS[b.kind]?.label || '', LANG) || a.name.localeCompare(b.name, LANG),
  }[sort.key] || ((a, b) => a.name.localeCompare(b.name, LANG));
  const order = (arr) => { arr.sort(cmp); if (sort.desc) arr.reverse(); return arr; };
  let all = [...order(folders), ...order([...notes, ...files])];
  const q = exp.filter.trim().toLowerCase();
  if (q) all = all.filter((x) => x.name.toLowerCase().includes(q));
  return all;
}
function showExplorer(dir) {
  dir = dir.replace(/\/+$/, '');
  if (dir && !state.folders.includes(dir)) { toast(T('Dossier introuvable : {path}', { path: dir }), { err: true }); return go('/browse', { replace: true }); }
  if (exp.dir !== dir) { exp.sel.clear(); exp.anchor = null; exp.filter = ''; }
  exp.dir = dir;
  state.route = 'explorer'; setNav('browse');
  document.title = `${dir ? dir.split('/').pop() : T('Tous les fichiers')} · ${T('Mémoire')}`;
  const view = LS.get('abm-exp-view', 'grid');
  // fil d'Ariane : chaque dossier est cliquable, et on peut y déposer des éléments
  const crumbs = h('div', { class: 'exp-crumbs', role: 'navigation', 'aria-label': T('Emplacement') });
  const addCrumb = (path, label) => {
    const b = h('button', { class: 'exp-crumb', type: 'button', 'data-drop-folder': path, onclick: () => go(browseUrl(path)) }, label);
    if (path) b.dataset.ctxFolder = path;
    crumbs.append(b);
  };
  addCrumb('', h('span', {}, ico('home', 'ic-s'), h('span', { class: 'lbl', text: T('Mémoire') })));
  let acc = '';
  for (const part of dir ? dir.split('/') : []) { acc = acc ? `${acc}/${part}` : part; crumbs.append(ico('chevron-right', 'ic-s sep')); addCrumb(acc, part); }
  const filterIn = h('input', { class: 'input exp-filter', type: 'search', placeholder: T('Filtrer ce dossier…'), 'aria-label': T('Filtrer ce dossier'), value: exp.filter });
  filterIn.addEventListener('input', debounce(() => { exp.filter = filterIn.value; drawExplorerBody(); }, 120));
  const tools = h('div', { class: 'exp-tools' },
    iconBtn('arrow-left', T('Précédent'), () => history.back(), { class: 'icon-btn exp-back' }),
    iconBtn('arrow-up', T('Dossier parent (Retour arrière)'), () => go(browseUrl(parentOf(dir))), { disabled: !dir || null }),
    crumbs,
    filterIn,
    // v0.17.6 : boutons qui s'ouvrent au survol (icône → icône + texte), groupés sur leur ligne pour avoir la place de s'ouvrir
    h('div', { class: 'exp-actions' },
    expandButton({ icon: 'filter', label: T('Trier'), onclick: (e) => sortMenu(e.currentTarget), attrs: { 'data-exp-sort': '' } }),
    expandButton({ icon: view === 'grid' ? 'dot-list' : 'grid', label: view === 'grid' ? T('Afficher en liste') : T('Afficher en grandes icônes'), onclick: () => { LS.set('abm-exp-view', view === 'grid' ? 'list' : 'grid'); showExplorer(exp.dir); }, attrs: { id: 'exp-view-btn' } }),
    expandButton({ icon: 'folder', label: T('Nouveau dossier'), onclick: () => newFolderHere(exp.dir), attrs: { 'data-exp-new-folder': '' } }),
    h('button', { class: 'btn primary small exp-new', type: 'button', onclick: (e) => explorerNewMenu(e.currentTarget) }, ico('plus', 'ic-s'), h('span', { text: T('Nouveau') })),
    expandButton({ icon: 'upload', label: T('Importer des fichiers ici'), onclick: () => importFiles(exp.dir, { open: false }), attrs: { class: 'eb exp-upload' } })));
  const body = h('div', { class: `exp-body ${view}`, id: 'exp-body', tabindex: '0', role: 'listbox', 'aria-multiselectable': 'true', 'aria-label': T('Contenu du dossier'), 'data-ctx-folder': dir, 'data-drop-folder': dir });
  const status = h('footer', { class: 'exp-status', id: 'exp-status', 'aria-live': 'polite' });
  setView(topbar(h('div', { class: 'crumbs' }, h('b', { text: T('Explorateur') }))),
    h('div', { class: 'explorer' }, tools, body, status));
  installExplorerEvents(body);
  state.onIndex = () => { if (state.route === 'explorer') drawExplorerBody(); };
  drawExplorerBody();
  if (!coarse()) body.focus({ preventScroll: true });
}
function sortMenu(anchor) {
  const cur = LS.get('abm-exp-sort', { key: 'name', desc: false });
  const set = (key) => { LS.set('abm-exp-sort', { key, desc: cur.key === key ? !cur.desc : key === 'date' || key === 'size' }); drawExplorerBody(); };
  const mark = (key) => (cur.key === key ? (cur.desc ? '↓' : '↑') : '');
  popover(anchor, [
    { label: T('Nom'), icon: 'paper', hint: mark('name'), run: () => set('name') },
    { label: T('Date de modification'), icon: 'clock', hint: mark('date'), run: () => set('date') },
    { label: T('Type'), icon: 'tag', hint: mark('type'), run: () => set('type') },
    { label: T('Taille'), icon: 'archive', hint: mark('size'), run: () => set('size') },
  ], { label: T('Trier') });
}
function explorerNewMenu(anchor) {
  const d = exp.dir;
  popover(anchor, [
    { label: T('Dossier'), icon: 'folder', run: () => newFolderHere(d) },
    '-',
    { label: T('Note'), icon: 'paper', run: () => newNoteModal(d) },
    { label: T('Document'), icon: KINDS.document.icon, hint: '.html', run: () => newFileModal('document', d) },
    { label: T('Tableur'), icon: KINDS.sheet.icon, hint: '.csv', run: () => newFileModal('sheet', d) },
    { label: T('Présentation'), icon: KINDS.slides.icon, hint: '.slides.md', run: () => newFileModal('slides', d) },
    { label: T('Tableau de projet'), icon: KINDS.board.icon, hint: T('kanban'), run: () => newFileModal('board', d) },
    { label: T('Code ou texte'), icon: KINDS.code.icon, run: () => newFileModal('code', d) },
    '-',
    { label: T('Importer des fichiers ici'), icon: 'upload', run: () => importFiles(d, { open: false }) },
  ], { label: T('Nouveau') });
}
function newFolderHere(dir) {
  formModal(T('Nouveau dossier'), [{ name: 'name', label: T('Nom du dossier'), value: T('Nouveau dossier') }], T('Créer'), async ({ name }) => {
    if (!name) throw new Error(T('Donne un nom au dossier.'));
    if (/[\\/]/.test(name)) throw new Error(T('Le nom ne doit pas contenir de /'));
    const r = await foldersApi.create(joinPath(dir, name));
    await loadIndex();
    if (state.route === 'explorer') { if (!coarse()) exp.sel = new Set([r.path]); drawExplorerBody(); }
    toast(T('Dossier créé'));
  });
}
function deleteFolderModal(dir) {
  const empty = folderIsEmpty(dir);
  const n = state.notes.filter((x) => x.path.startsWith(`${dir}/`)).length + state.files.filter((x) => x.path.startsWith(`${dir}/`)).length;
  modal(T('Supprimer ce dossier ?'), (close) => [
    h('p', { text: empty ? T('Le dossier vide « {name} » sera supprimé.', { name: dir }) : T('Le dossier « {name} » et ses {n} éléments iront dans la corbeille. Tu pourras tout restaurer pendant {d} jours.', { name: dir, n, d: state.trashDays || 30 }) }),
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost', onclick: close }, T('Annuler')),
      deleteButton({ run: async () => {
        try {
          const r = await foldersApi.remove(dir, { all: !empty }); await loadIndex(); close();
          if (state.route === 'explorer' && (exp.dir === dir || exp.dir.startsWith(`${dir}/`))) go(browseUrl(parentOf(dir)));
          if (r.trashId) undoToast(T('Dossier mis à la corbeille'), r); else toast(T('Dossier supprimé'));
        } catch (e) { toast(T(e.message), { err: true }); }
      } })),
  ]);
}
// Après une suppression : « Annuler » remet l'élément à sa place depuis la corbeille.
function undoToast(text, r) {
  if (!r?.trashId) return toast(text);
  toast(text, { action: { label: T('Annuler'), run: async () => {
    try { const b = await trashApi.restore(r.trashId); await loadIndex(); toast(b.renamed ? T('Restauré sous « {path} »', { path: b.path }) : T('Restauré')); } catch (e) { toast(T(e.message), { err: true }); }
  } } });
}
function itemIcon(it, big) {
  if (it.kind === 'image' && big) return h('img', { class: 'exp-thumb', src: `/files/${enc(it.path)}`, alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' });
  return h('span', { class: `exp-ico k-${it.kind}` }, ico(it.type === 'folder' ? 'folder' : (KINDS[it.kind]?.icon || 'paper')));
}
function drawExplorerBody() {
  const body = $('#exp-body'); if (!body) return;
  const view = body.classList.contains('list') ? 'list' : 'grid';
  exp.items = explorerItems(exp.dir);
  const known = new Set(exp.items.map((x) => x.path));
  exp.sel = new Set([...exp.sel].filter((p) => known.has(p)));
  const rows = exp.items.map((it, i) => {
    const typeLabel = it.type === 'folder' ? T('Dossier') : (KINDS[it.kind]?.label || T('Fichier'));
    const el = h('div', {
      class: `exp-item${exp.sel.has(it.path) ? ' sel' : ''}`, role: 'option', 'aria-selected': String(exp.sel.has(it.path)), tabindex: '-1',
      'data-i': i, 'data-path-x': it.path, title: it.type === 'folder' ? it.path : (it.fullName || it.name),
      draggable: coarse() ? 'false' : 'true',
    });
    if (it.type === 'folder') { el.dataset.ctxFolder = it.path; el.dataset.dropFolder = it.path; } else el.dataset.ctxPath = it.path;
    if (view === 'grid') el.append(itemIcon(it, true), h('span', { class: 'exp-name', text: it.name }));
    else el.append(h('span', { class: 'exp-cell name' }, itemIcon(it, false), h('span', { class: 'exp-name', text: it.name })),
      h('span', { class: 'exp-cell type', text: typeLabel }),
      h('span', { class: 'exp-cell date', text: it.mtime ? fmtDate(it.mtime) : '' }),
      h('span', { class: 'exp-cell size', text: it.type === 'folder' ? T('{n} éléments', { n: it.count }) : fmtSize(it.size || 0) }));
    return el;
  });
  const head = view === 'list' ? h('div', { class: 'exp-head', 'aria-hidden': 'true' },
    ...[['name', T('Nom')], ['type', T('Type')], ['date', T('Modifié')], ['size', T('Taille')]].map(([k, l]) => h('button', { class: `exp-cell ${k}`, type: 'button', tabindex: '-1', onclick: () => { const cur = LS.get('abm-exp-sort', { key: 'name', desc: false }); LS.set('abm-exp-sort', { key: k, desc: cur.key === k ? !cur.desc : false }); drawExplorerBody(); } }, l))) : null;
  const empty = !rows.length ? h('div', { class: 'exp-empty' }, ico('folder'), h('p', { text: exp.filter ? T('Rien ne correspond à « {q} ».', { q: exp.filter }) : T('Ce dossier est vide.') }),
    exp.filter ? null : h('p', { class: 'muted', text: coarse() ? T('Touche « Nouveau » pour créer, ou importe des fichiers.') : T('Glisse des fichiers ici pour les importer, ou clique sur « Nouveau ».') }),
    !exp.filter && exp.dir && folderIsEmpty(exp.dir) ? h('button', { class: 'btn ghost small', type: 'button', onclick: () => deleteFolderModal(exp.dir) }, ico('trash', 'ic-s'), T('Supprimer ce dossier vide')) : null) : null;
  body.replaceChildren(...[head, ...rows, empty].filter(Boolean));
  drawExplorerStatus();
}
function drawExplorerStatus() {
  const st = $('#exp-status'); if (!st) return;
  const n = exp.items.length, k = exp.sel.size;
  const size = exp.items.filter((x) => exp.sel.has(x.path) && x.type !== 'folder').reduce((s, x) => s + (x.size || 0), 0);
  st.replaceChildren(...[h('span', { text: T('{n} éléments', { n }) }),
    k ? h('span', { text: k === 1 ? T('1 élément sélectionné') : T('{n} éléments sélectionnés', { n: k }) }) : null,
    k && size ? h('span', { text: fmtSize(size) }) : null,
    k > 1 ? h('button', { class: 'btn ghost small', type: 'button', onclick: () => deleteSelection() }, ico('trash', 'ic-s'), T('Supprimer')) : null].filter(Boolean));
}
function setSelection(paths, anchor = null) {
  exp.sel = new Set(paths);
  if (anchor != null) exp.anchor = anchor;
  $('#exp-body')?.querySelectorAll('.exp-item').forEach((el) => { const on = exp.sel.has(el.dataset.pathX); el.classList.toggle('sel', on); el.setAttribute('aria-selected', String(on)); });
  drawExplorerStatus();
}
function openExplorerItem(it) {
  if (!it) return;
  if (it.type === 'folder') go(browseUrl(it.path)); else openPath(it.path);
}
function focusItem(i) {
  const body = $('#exp-body'); const el = body?.querySelector(`.exp-item[data-i="${i}"]`);
  if (!el) return;
  el.scrollIntoView({ block: 'nearest' });
  exp.focus = i;
  body.querySelectorAll('.exp-item.focus').forEach((x) => x.classList.remove('focus'));
  el.classList.add('focus');
}
function installExplorerEvents(body) {
  const itemOf = (e) => { const el = e.target.closest('.exp-item'); return el ? { el, it: exp.items[Number(el.dataset.i)] } : null; };
  body.addEventListener('click', (e) => {
    const hit = itemOf(e);
    if (!hit) { if (e.target === body) setSelection([]); return; }
    const i = Number(hit.el.dataset.i);
    // téléphone et tablette : un toucher ouvre, comme dans l'explorateur du téléphone
    if (coarse() && !e.ctrlKey && !e.metaKey && !e.shiftKey && !exp.sel.size) return openExplorerItem(hit.it);
    if (e.shiftKey && exp.anchor != null) {
      const [a, b] = [Math.min(exp.anchor, i), Math.max(exp.anchor, i)];
      setSelection(exp.items.slice(a, b + 1).map((x) => x.path));
    } else if (e.ctrlKey || e.metaKey || (coarse() && exp.sel.size)) {
      const s = new Set(exp.sel); if (s.has(hit.it.path)) s.delete(hit.it.path); else s.add(hit.it.path);
      setSelection(s, i);
    } else setSelection([hit.it.path], i);
    focusItem(i);
  });
  body.addEventListener('dblclick', (e) => { const hit = itemOf(e); if (hit && !coarse()) openExplorerItem(hit.it); });
  body.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea')) return;
    const n = exp.items.length;
    const cur = exp.focus ?? (exp.anchor ?? -1);
    const grid = body.classList.contains('grid');
    const cols = grid ? Math.max(1, Math.round(body.clientWidth / (body.querySelector('.exp-item')?.offsetWidth + 8 || 120))) : 1;
    const move = (to) => {
      if (!n) return;
      const i = Math.max(0, Math.min(n - 1, to));
      if (e.shiftKey && exp.anchor != null) { const [a, b] = [Math.min(exp.anchor, i), Math.max(exp.anchor, i)]; setSelection(exp.items.slice(a, b + 1).map((x) => x.path)); } else setSelection([exp.items[i].path], i);
      focusItem(i);
    };
    const k = e.key;
    if (k === 'ArrowRight' && grid) { e.preventDefault(); move(cur + 1); }
    else if (k === 'ArrowLeft' && grid) { e.preventDefault(); move(cur - 1); }
    else if (k === 'ArrowDown') { e.preventDefault(); move(cur < 0 ? 0 : cur + cols); }
    else if (k === 'ArrowUp' && e.altKey) { e.preventDefault(); if (exp.dir) go(browseUrl(parentOf(exp.dir))); }
    else if (k === 'ArrowUp') { e.preventDefault(); move(cur < 0 ? 0 : cur - cols); }
    else if (k === 'Home') { e.preventDefault(); move(0); }
    else if (k === 'End') { e.preventDefault(); move(n - 1); }
    else if (k === 'Enter') { e.preventDefault(); if (exp.sel.size === 1) openExplorerItem(exp.items.find((x) => exp.sel.has(x.path))); }
    else if (k === 'Backspace') { e.preventDefault(); if (exp.dir) go(browseUrl(parentOf(exp.dir))); }
    else if (k === 'Delete') { e.preventDefault(); deleteSelection(); }
    else if (k === 'F2') { e.preventDefault(); if (exp.sel.size === 1) renameInExplorer([...exp.sel][0]); }
    else if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'a') { e.preventDefault(); setSelection(exp.items.map((x) => x.path)); }
    else if (k === 'Escape') { if (exp.sel.size) { e.preventDefault(); e.stopPropagation(); setSelection([]); } }
  });
  // glisser un élément sur un dossier pour le déplacer ; glisser des fichiers de l'ordinateur pour les importer
  const root = body.closest('.explorer');
  root.addEventListener('dragstart', (e) => {
    const hit = itemOf(e); if (!hit) return;
    if (!exp.sel.has(hit.it.path)) setSelection([hit.it.path], Number(hit.el.dataset.i));
    exp.dragging = [...exp.sel];
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', exp.dragging.join('\n'));
  });
  root.addEventListener('dragend', () => { exp.dragging = null; root.querySelectorAll('.drop-on').forEach((x) => x.classList.remove('drop-on')); });
  const dropTarget = (e) => e.target.closest('[data-drop-folder]');
  root.addEventListener('dragover', (e) => {
    const t = dropTarget(e); if (!t) return;
    const files = e.dataTransfer?.types?.includes('Files');
    if (!files && !exp.dragging) return;
    const dest = t.dataset.dropFolder;
    if (exp.dragging && (exp.dragging.includes(dest) || exp.dragging.every((p) => parentOf(p) === dest))) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = files ? 'copy' : 'move';
    root.querySelectorAll('.drop-on').forEach((x) => x !== t && x.classList.remove('drop-on'));
    t.classList.add('drop-on');
  });
  root.addEventListener('dragleave', (e) => { const t = dropTarget(e); if (t && !t.contains(e.relatedTarget)) t.classList.remove('drop-on'); });
  root.addEventListener('drop', async (e) => {
    const t = dropTarget(e); if (!t) return;
    e.preventDefault();
    t.classList.remove('drop-on');
    const dest = t.dataset.dropFolder;
    if (e.dataTransfer.files?.length) return uploadInto(dest, await filesFromDrop(e.dataTransfer));
    if (exp.dragging) { const list = exp.dragging; exp.dragging = null; await moveInto(list, dest); }
  });
}
async function uploadInto(dest, list) {
  let ok = 0;
  toast(T('Import en cours ({n})…', { n: list.length }), { ms: 1500 });
  for (const f of list) {
    try {
      const target = joinPath(dest, relPathOf(f));
      if (/\.md$/i.test(f.name)) await notesApi.create(target, await f.text()); else await filesApi.upload(target, f);
      ok++;
    } catch (e) { toast(`${relPathOf(f)} : ${T(e.message)}`, { err: true, ms: 5000 }); }
  }
  await loadIndex();
  if (ok) toast(T('Fichiers importés : {n}', { n: ok }));
}
async function moveInto(paths, dest) {
  let ok = 0, links = 0;
  for (const p of paths) {
    if (state.folders.includes(p)) { toast(T('Pour l\'instant, on ne peut pas déplacer un dossier entier : déplace ce qu\'il contient.'), { err: true, ms: 4500 }); continue; }
    const to = joinPath(dest, p.split('/').pop());
    if (to === p) continue;
    try {
      if (/\.md$/i.test(p)) { const r = await notesApi.move(p, to); links += r.updatedLinks || 0; } else await filesApi.move(p, to);
      ok++;
    } catch (e) { toast(`${p.split('/').pop()} : ${T(e.message)}`, { err: true, ms: 5000 }); }
  }
  await loadIndex();
  if (ok) toast(links ? T('Déplacés : {n}. Liens mis à jour : {k}', { n: ok, k: links }) : T('Déplacés : {n}', { n: ok }));
}
function renameInExplorer(path) {
  if (state.folders.includes(path)) { toast(T('Pour l\'instant, on ne peut pas renommer un dossier : crée-en un autre et déplace ce qu\'il contient.'), { err: true, ms: 4500 }); return; }
  const isNote = /\.md$/i.test(path);
  const base = path.split('/').pop();
  const ext = isNote ? (isSlides(path) ? '.slides.md' : '.md') : /\.board\.json$/i.test(base) ? '.board.json' : (/\.[a-z0-9]{1,8}$/i.exec(base)?.[0] || '');
  const stem = base.slice(0, base.length - ext.length);
  formModal(T('Renommer'), [{ name: 'name', label: ext ? T('Nouveau nom (l\'extension {ext} est gardée)', { ext }) : T('Nouveau nom'), value: stem }], T('Renommer'), async ({ name }) => {
    if (!name) throw new Error(T('Indique un nom.'));
    if (/[\\/]/.test(name)) throw new Error(T('Le nom ne doit pas contenir de /'));
    const to = joinPath(parentOf(path), name + ext);
    if (to === path) return;
    const r = isNote ? await notesApi.move(path, to) : await filesApi.move(path, to);
    await loadIndex();
    exp.sel = new Set([r.to || to]); drawExplorerBody();
    toast(r.updatedLinks ? T('Renommé. Liens mis à jour : {n}', { n: r.updatedLinks }) : T('Renommé'));
  });
}
function moveSelectionModal(paths) {
  formModal(T('Déplacer vers…'), [{ name: 'folder', label: T('Dossier (vide = racine)'), value: exp.dir, list: 'dl-folders' }], T('Déplacer'), async ({ folder }) => {
    await moveInto(paths, folder.replace(/^\/+|\/+$/g, ''));
  });
}
function deleteSelection() {
  const paths = [...exp.sel];
  if (!paths.length) return;
  if (paths.length === 1) {
    const p = paths[0];
    if (state.folders.includes(p)) return deleteFolderModal(p);
    return /\.md$/i.test(p) ? deleteNoteModal(p) : deleteFileModal(p);
  }
  modal(T('Supprimer {n} éléments ?', { n: paths.length }), (close) => [
    h('p', { text: T('Ils iront dans la corbeille. Tu pourras les restaurer pendant {n} jours.', { n: state.trashDays || 30 }) }),
    h('ul', { class: 'exp-del-list' }, paths.slice(0, 8).map((p) => h('li', { text: p.split('/').pop() })), paths.length > 8 ? h('li', { text: '…' }) : null),
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost', onclick: close }, T('Annuler')),
      deleteButton({ run: async () => {
        let ok = 0;
        for (const p of paths) {
          try {
            if (state.folders.includes(p)) await foldersApi.remove(p, { all: !folderIsEmpty(p) });
            else if (/\.md$/i.test(p)) await notesApi.remove(p); else await filesApi.remove(p);
            ok++;
          } catch (e) { toast(`${p.split('/').pop()} : ${T(e.message)}`, { err: true, ms: 5000 }); }
        }
        exp.sel.clear(); close(); await loadIndex();
        toast(T('Éléments mis à la corbeille : {n}', { n: ok }), { action: { label: T('Voir la corbeille'), run: () => go('/trash') } });
      } })),
  ]);
}

// ---------- palette rapide (Ctrl+K) ----------
function palette() {
  const commands = [
    { label: T('Nouvelle note'), icon: 'plus', run: () => newNoteModal() },
    ...['document', 'sheet', 'slides', 'board', 'code'].map((k) => ({ label: T('Nouveau : {kind}', { kind: KINDS[k].label.toLowerCase() }), icon: KINDS[k].icon, run: () => newFileModal(k) })),
    { label: T('Importer des fichiers'), icon: 'upload', run: () => importFiles() },
    { label: T('Vue graphe'), icon: 'compass', run: () => go('/graph') },
    { label: T('Recherche plein texte'), icon: 'search', run: () => go('/search') },
    { label: T('Réglages'), icon: 'gears', run: () => go('/settings') },
    ...THEMES.map((t) => ({ label: T('Thème : {name}', { name: T(t.name) }), icon: 'palette', run: () => { setTheme(t.id); toast(T('Thème {name}', { name: T(t.name) })); } })),
  ];
  modal(null, (close) => {
    const input = h('input', { class: 'input', placeholder: T('Ouvrir une note ou lancer une commande…'), 'aria-label': T('Rechercher'), autocomplete: 'off' });
    const list = h('div', { class: 'palette-list', role: 'listbox' });
    let items = [], sel = 0;
    const norm = (x) => x.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const draw = () => {
      const q = norm(input.value.trim());
      const noteItems = state.notes.filter((n) => !q || norm(n.title).includes(q) || norm(n.path).includes(q))
        .sort((a, b) => (q ? (norm(a.title).startsWith(q) ? 0 : 1) - (norm(b.title).startsWith(q) ? 0 : 1) : b.mtime.localeCompare(a.mtime)))
        .slice(0, 30).map((n) => ({ label: n.title, hint: n.folder, icon: isSlides(n.path) ? 'multiples-screens' : 'paper', run: () => go(noteUrl(n.path)) }));
      const fileItems = state.files.filter((f) => f.kind !== 'image' && (!q || norm(f.name).includes(q) || norm(f.path).includes(q))).slice(0, q ? 20 : 6)
        .map((f) => ({ label: f.name, hint: f.folder, icon: KINDS[f.kind]?.icon || 'archive', run: () => go(fileUrl(f.path)) }));
      const cmd = commands.filter((c) => !q || norm(c.label).includes(q));
      items = [...noteItems, ...fileItems, ...cmd];
      if (q && !state.notes.some((n) => norm(n.title) === q)) items.push({ label: T('Créer « {name} »', { name: input.value.trim() }), icon: 'plus', run: () => createNote(input.value.trim()).catch((e) => toast(T(e.message), { err: true })) });
      if (q.length > 2) items.push({ label: T('Chercher « {q} » dans le texte', { q: input.value.trim() }), icon: 'search', run: () => go(`/search?q=${encodeURIComponent(input.value.trim())}`) });
      sel = Math.min(sel, Math.max(0, items.length - 1));
      list.replaceChildren(...items.map((it, i) => h('button', { class: `palette-item${i === sel ? ' sel' : ''}`, type: 'button', onclick: () => { close(); it.run(); } },
        ico(it.icon, 'ic-s'), h('span', { text: it.label }), it.hint ? h('small', { text: it.hint }) : null)));
      list.children[sel]?.scrollIntoView({ block: 'nearest' });
    };
    input.addEventListener('input', () => { sel = 0; draw(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = (sel + 1) % items.length; draw(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = (sel - 1 + items.length) % items.length; draw(); }
      else if (e.key === 'Enter') { e.preventDefault(); const it = items[sel]; if (it) { close(); it.run(); } }
    });
    draw();
    return [input, list];
  }, { cls: 'palette' });
}

// ---------- recherche ----------
async function showSearch(params) {
  state.route = 'search'; setNav('search'); document.title = T('Recherche · Mémoire');
  renderRightPanel();
  const q = params.get('q') || '';
  const tag = params.get('tag') || '';
  const input = h('input', { class: 'input', type: 'search', placeholder: T('Mots à chercher…'), value: q, 'aria-label': T('Recherche'), enterkeyhint: 'search' });
  const results = h('div', { class: 'results' });
  const run = async () => {
    const v = input.value.trim();
    history.replaceState({}, '', `/search?${new URLSearchParams({ ...(v ? { q: v } : {}), ...(tag ? { tag } : {}) })}`);
    let list = [];
    try {
      if (v) list = (await api('GET', `/api/v1/search?${new URLSearchParams({ q: v, limit: '50', ...(tag ? { tag } : {}) })}`)).results;
      else if (tag) list = (await api('GET', `/api/v1/notes?tag=${encodeURIComponent(tag)}`)).notes;
    } catch (e) { return handleAuthError(e); }
    if (!v && !tag) return results.replaceChildren(h('div', { class: 'empty', text: T('Tape un mot : titre, contenu, tag…') }));
    if (!list.length) return results.replaceChildren(h('div', { class: 'empty', text: T('Rien trouvé.') }));
    const terms = v.toLowerCase().split(/\s+/).filter(Boolean);
    results.replaceChildren(...list.map((n, i) => {
      const p = h('p');
      if (n.snippet) highlight(p, n.snippet, terms);
      return h('button', { class: 'result', type: 'button', 'data-ctx-path': n.path, style: { animationDelay: `${Math.min(i, 10) * 25}ms` }, onclick: () => go(noteUrl(n.path)) },
        h('b', { text: n.title }), h('div', { class: 'path', text: n.path }), n.snippet ? p : null);
    }));
  };
  input.addEventListener('input', debounce(run, 220));
  setView(topbar(h('div', { class: 'crumbs' }, h('b', { text: tag ? `${T('Tag')} #${tag}` : T('Recherche') }))),
    h('div', { class: 'view' }, h('div', { class: 'doc' },
      h('div', { class: 'search-box', style: { marginBottom: '16px' } }, ico('search'), input),
      tag ? h('div', { class: 'chips', style: { padding: '0 0 14px' } }, h('button', { class: 'chip', onclick: () => go(`/search${q ? `?q=${encodeURIComponent(q)}` : ''}`) }, `#${tag} ✕`)) : null,
      results)));
  if (!isMobile()) input.focus();
  run();
}
function highlight(el, text, terms) {
  if (!terms.length) { el.textContent = text; return; }
  const norm = (x) => x.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const nt = norm(text);
  let i = 0;
  while (i < text.length) {
    let best = -1, len = 0;
    for (const t of terms) { const j = nt.indexOf(norm(t), i); if (j !== -1 && (best === -1 || j < best)) { best = j; len = t.length; } }
    if (best === -1) { el.append(text.slice(i)); break; }
    el.append(text.slice(i, best), h('mark', { text: text.slice(best, best + len) }));
    i = best + len;
  }
}

// Change le contenu de la note ouverte depuis un panneau (liens et résumé de l'IA), puis l'enregistre.
// Marche en lecture, dans l'éditeur visuel et dans le Markdown brut ; Ctrl+Z ne l'annule pas (édition « à distance »).
async function editCurrentNote(path, fn) {
  const c = state.current;
  if (!c || c.path !== path) return;
  const next = fn(c.content);
  if (next === c.content) return;
  c.content = next;
  const ta = $('#note-view')?.querySelector('textarea.editor');
  if (c.mode === 'edit' && c.live?.applyRemote && c.live.view?.dom?.isConnected) c.live.applyRemote(next);
  else if (c.mode === 'edit' && ta) ta.value = next;
  else renderNoteBody();
  markDirty();
  await saveNow();
  // liens sortants à jour dans le panneau
  try { const fresh = await notesApi.get(path); if (state.current === c && !c.dirty) { c.data = fresh; c.version = fresh.version; renderRightPanel(); } } catch { /* rien */ }
}

// ---------- panneau de droite ----------
async function renderRightPanel() {
  if (!els.right) return;
  if (LS.get('abm-right-closed', false)) els.app.classList.add('right-closed');
  const c = state.current;
  if (state.miniGraph) { state.miniGraph._destructor?.(); state.miniGraph = null; }
  if (state.file) {
    const f = state.files.find((x) => x.path === state.file.path);
    const back = state.notes.length ? await notesApi.backlinks(state.file.path).catch(() => []) : [];
    els.right.replaceChildren(
      h('div', { class: 'panel-section' }, h('h3', { text: T('Fichier') }),
        h('dl', { class: 'file-info' },
          h('dt', { text: T('Type') }), h('dd', { text: KINDS[state.file.kind]?.label || T('Fichier') }),
          f ? [h('dt', { text: T('Taille') }), h('dd', { text: fmtSize(f.size) }), h('dt', { text: T('Modifié') }), h('dd', { text: fmtDate(f.mtime) })] : null,
          h('dt', { text: T('Dossier') }), h('dd', { text: f?.folder || T('racine') }))),
      h('div', { class: 'panel-section' }, h('h3', { text: `${T('Rétroliens')} · ${back.length}` }),
        back.length ? back.map((b) => h('button', { class: 'link-card', type: 'button', onclick: () => go(noteUrl(b.path)) }, h('span', { text: b.title }), b.context ? h('small', { text: b.context }) : null))
          : h('div', { class: 'empty', text: T('Aucune note ne pointe ici.') })));
    return;
  }
  if (!c) {
    els.right.replaceChildren(h('div', { class: 'panel-section' }, h('h3', { text: T('Tags') }),
      state.tags.length ? h('div', { class: 'chips' }, state.tags.slice(0, 50).map((t) => h('button', { class: 'chip', onclick: () => go(`/search?tag=${encodeURIComponent(t.tag)}`) }, `#${t.tag}`))) : h('div', { class: 'empty', text: T('Aucun tag.') })));
    return;
  }
  const path = c.path;
  let back = [];
  try { back = await notesApi.backlinks(path); } catch { /* rien */ }
  if (state.current?.path !== path) return;
  const byPath = new Map(state.notes.map((n) => [n.path, n]));
  const mini = h('div', { class: 'mini-graph' });
  els.right.replaceChildren(...[
    noteAiSection({ path, resolve: state.resolve, onEdit: (fn) => editCurrentNote(path, fn), onOpen: (p) => go(noteUrl(p)),
      content: () => (state.current?.path === path ? state.current.content : ''), onSaved: () => pollStatus({ force: true }) }),
    h('div', { class: 'panel-section' }, h('h3', { text: T('Carte locale') }), mini),
    h('div', { class: 'panel-section' }, h('h3', { text: `${T('Rétroliens')} · ${back.length}` }),
      back.length ? back.map((b) => h('button', { class: 'link-card', type: 'button', onclick: () => go(noteUrl(b.path)) }, h('span', { text: b.title }), b.context ? h('small', { text: b.context }) : null))
        : h('div', { class: 'empty', text: T('Aucune note ne pointe ici.') })),
    h('div', { class: 'panel-section' }, h('h3', { text: `${T('Liens sortants')} · ${(c.data.links || []).length}` }),
      (c.data.links || []).length ? c.data.links.map((l) => h('button', { class: 'link-card', type: 'button', onclick: () => go(noteUrl(l)) }, h('span', { text: byPath.get(l)?.title || stripMd(l) })))
        : h('div', { class: 'empty', text: T('Pas de lien. Écris [[ pour en créer.') })),
    (c.data.tags || []).length ? h('div', { class: 'panel-section' }, h('h3', { text: T('Tags') }), h('div', { class: 'chips' }, c.data.tags.map((t) => h('button', { class: 'chip', onclick: () => go(`/search?tag=${encodeURIComponent(t)}`) }, `#${t}`)))) : null,
    (c.data.attachments || []).length ? h('div', { class: 'panel-section' }, h('h3', { text: T('Images') }), h('div', { class: 'chips' }, c.data.attachments.map((a) => h('a', { class: 'chip', href: `/files/${enc(a)}`, target: '_blank', rel: 'noopener', text: a.split('/').pop() })))) : null,
    h('div', { class: 'panel-section' }, h('div', { class: 'empty', text: T('Modifiée le {date}', { date: fmtDate(c.data.mtime) }) })),
  ].filter(Boolean));
  // la mini-carte ne se calcule que quand le panneau est vraiment visible (économise la batterie sur téléphone)
  const io = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) { io.disconnect(); buildMiniGraph(mini, path); }
  });
  io.observe(mini);
}

// ---------- graphe ----------
const FOLDER_HUES = [262, 28, 160, 205, 330, 95, 50, 0, 185, 290];
function folderColor(folder) {
  const top = (folder || '').split('/')[0];
  if (!top) return cssVar('--accent-ink');
  let hsh = 0; for (const ch of top) hsh = (hsh * 31 + ch.charCodeAt(0)) >>> 0;
  return `hsl(${FOLDER_HUES[hsh % FOLDER_HUES.length]} ${cssVar('--tint-dot')})`;
}
// mélange de deux couleurs #rrggbb (t = 0 : la 1re, 1 : la 2e) ; sinon la 2e
function mixHex(a, b, t) {
  const p = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : null);
  const x = p(a); const y = p(b);
  if (!x || !y) return b || a || '#888888';
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(', ')})`;
}
function nodeColor(n) {
  if (n.type === 'missing') return cssVar('--graph-missing');
  if (n.type === 'tag') return cssVar('--graph-tag');
  // v0.14 : couleur au choix (dossier, premier tag, nombre de liens)
  if (graphOpts.color === 'tag') return n.tags?.length ? folderColor(n.tags[0]) : cssVar('--text-3');
  if (graphOpts.color === 'links') return mixHex(cssVar('--text-3'), cssVar('--accent-ink'), Math.min(1, Math.sqrt(n.degree || 0) / 4));
  return folderColor(n.folder);
}
// Forces du graphe : les notes sans lien sont tirées vers le centre (comme une gravité) au lieu
// d'être repoussées loin du reste ; « spread » (0,5 à 2) règle l'écartement général.
function graphForces(g, spread = 1) {
  g.d3Force('charge')?.strength(-42 * spread).distanceMax(240 * spread);
  g.d3Force('link')?.distance(34 * spread);
  let nodes = [];
  const gravity = (alpha) => {
    for (const n of nodes) {
      const k = (n.degree ? 0.035 : 0.14) / spread * alpha;
      n.vx -= (n.x || 0) * k; n.vy -= (n.y || 0) * k;
    }
  };
  gravity.initialize = (ns) => { nodes = ns; };
  g.d3Force('gravity', gravity);
}
const coarsePointer = () => matchMedia('(pointer: coarse)').matches;
function makeGraph(el, { onClick, labels = 'hover', small = false, spread = 1 } = {}) {
  if (!window.ForceGraph) { el.append(h('div', { class: 'empty', text: T('Graphe indisponible.') })); return null; }
  let hover = null; const neighbors = new Map();
  // Au doigt : un 1er toucher montre la note et ses voisines, un 2e (ou « Ouvrir ») l'ouvre.
  const touch = !small && coarsePointer();
  let picked = null;
  const pick = h('div', { class: 'graph-pick hidden', role: 'status' });
  const choose = (n) => {
    picked = n; hover = n;
    if (!n) { pick.classList.add('hidden'); return; }
    const deg = neighbors.get(n.id)?.size || 0;
    pick.replaceChildren(h('div', { class: 'meta' }, h('b', { text: n.title }), h('small', { text: n.type === 'missing' ? T('Note pas encore créée') : n.type === 'tag' ? T('Tag') : T('{n} liens', { n: deg }) })),
      h('button', { class: 'btn primary small', type: 'button', onclick: () => onClick?.(n) }, n.type === 'missing' ? T('Créer') : T('Ouvrir')),
      iconBtn('cross', T('Fermer'), () => choose(null)));
    pick.classList.remove('hidden');
  };
  const g = window.ForceGraph()(el)
    .backgroundColor('rgba(0,0,0,0)')
    .nodeId('id')
    .nodeRelSize(small ? 3 : 4)
    .nodeVal((n) => 1 + Math.sqrt(n.degree || 0) * (small ? 0.8 : 1.6))
    .linkColor(() => cssVar('--graph-link'))
    .linkWidth((l) => (hover && (l.source.id === hover.id || l.target.id === hover.id) ? 2 : 1))
    .linkDirectionalParticles((l) => (hover && (l.source.id === hover.id || l.target.id === hover.id) ? 2 : 0))
    .linkDirectionalParticleWidth(2)
    // v0.20 : animations coupées (appareil ou réglage) : le graphe se place d'un coup, sans bouger
    .warmupTicks(motionOff() ? (small ? 80 : 200) : 0)
    .cooldownTicks(motionOff() ? 0 : (small ? 80 : 200))
    .d3VelocityDecay(0.3)
    .enableNodeDrag(!small)
    .onNodeHover((n) => { if (!touch) hover = n; el.style.cursor = n ? 'pointer' : ''; })
    .onNodeClick((n) => { if (touch && picked !== n) choose(n); else onClick?.(n); })
    .onBackgroundClick(() => { if (touch) choose(null); })
    .nodeCanvasObject((n, ctx, scale) => {
      const r = Math.sqrt(1 + Math.sqrt(n.degree || 0) * (small ? 0.8 : 1.6)) * (small ? 3 : 4);
      const dim = hover && hover !== n && !(neighbors.get(hover.id)?.has(n.id));
      ctx.globalAlpha = dim ? 0.18 : 1;
      ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, 2 * Math.PI);
      ctx.fillStyle = n.center ? cssVar('--accent-ink') : nodeColor(n);
      ctx.fill();
      if (n.type === 'missing') { ctx.strokeStyle = cssVar('--bg'); ctx.lineWidth = 1.5 / scale; ctx.stroke(); }
      const showLabel = labels === 'always' || n === hover || n.center || (!small && scale > 1.6) || (hover && neighbors.get(hover.id)?.has(n.id));
      if (showLabel) {
        const fs = (small ? 10 : 12) / scale;
        ctx.font = `${n === hover ? 600 : 500} ${fs}px ${cssVar('--font') || 'sans-serif'}`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        ctx.fillStyle = cssVar('--text');
        ctx.fillText(n.title.length > 40 ? `${n.title.slice(0, 38)}…` : n.title, n.x, n.y + r + 2 / scale);
      }
      ctx.globalAlpha = 1;
    })
    .nodePointerAreaPaint((n, color, ctx, scale) => { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(n.x, n.y, Math.max(8, (touch ? 22 : 10) / (scale || 1)), 0, 2 * Math.PI); ctx.fill(); });
  if (!small) graphForces(g, spread);
  el.__graph = g; // lu par les tests e2e (positions des nœuds)
  if (touch) el.append(pick);
  g.__spread = (v) => { graphForces(g, v); g.d3ReheatSimulation(); };
  g.__redraw = () => { g.nodeCanvasObject(g.nodeCanvasObject()); };
  g.__setData = (data) => {
    neighbors.clear();
    for (const l of data.links) {
      const s = l.source.id ?? l.source, t = l.target.id ?? l.target;
      if (!neighbors.has(s)) neighbors.set(s, new Set()); if (!neighbors.has(t)) neighbors.set(t, new Set());
      neighbors.get(s).add(t); neighbors.get(t).add(s);
    }
    g.graphData(data);
  };
  const ro = new ResizeObserver(() => { g.width(el.clientWidth); g.height(el.clientHeight); });
  ro.observe(el);
  const orig = g._destructor?.bind(g);
  g._destructor = () => { ro.disconnect(); g.pauseAnimation?.(); orig?.(); el.replaceChildren(); };
  return g;
}
// les couleurs sont lues à chaque image, mais une carte au repos ne se redessine pas toute seule
function refreshGraphColors() { for (const g of [state.graph, state.miniGraph]) g?.__redraw?.(); }

async function buildMiniGraph(el, path) {
  if (state.current?.path !== path || !el.isConnected) return;
  let data;
  try { data = await api('GET', `/api/v1/graph?center=${encodeURIComponent(path)}&depth=1`); } catch { return; }
  if (state.current?.path !== path || !el.isConnected) return;
  const g = makeGraph(el, { small: true, labels: 'always', onClick: (n) => { if (n.type === 'note' && n.id !== path) go(noteUrl(n.id)); else if (n.type === 'missing') createNote(n.title); } });
  if (!g) return;
  data.nodes.forEach((n) => { if (n.id === path) n.center = true; });
  g.__setData(data);
  g.onEngineStop(() => g.zoomToFit(300, 24));
  state.miniGraph = g;
}

const graphOpts = { unresolved: LS.get('abm-g-unresolved', true), tags: LS.get('abm-g-tags', false), orphans: LS.get('abm-g-orphans', true), filter: '', color: LS.get('abm-g-color', 'folder'), sort: LS.get('abm-g-sort', 'links') };
async function showGraph() {
  state.route = 'graph'; setNav('graph'); document.title = T('Graphe · Mémoire');
  renderRightPanel();
  const center = new URLSearchParams(location.search).get('center');
  const el = h('div', { class: 'graph-view', id: 'graph' });
  const check = (key, label) => h('label', {}, h('input', { type: 'checkbox', checked: graphOpts[key], onchange: (e) => { graphOpts[key] = e.target.checked; LS.set(`abm-g-${key}`, e.target.checked); loadGraphData(); } }), label);
  const filter = h('input', { class: 'input', type: 'search', placeholder: T('Filtrer (titre, dossier, tag)…'), value: graphOpts.filter, oninput: debounce((e) => { graphOpts.filter = e.target.value; loadGraphData(); }, 200) });
  const spreadIn = h('input', { type: 'range', min: '0.5', max: '2', step: '0.1', value: String(LS.get('abm-g-spread', 1)), 'aria-label': T('Écartement des notes'),
    oninput: debounce((e) => { const v = Number(e.target.value); LS.set('abm-g-spread', v); state.graph?.__spread(v); }, 120) });
  // v0.14 : choix en pastilles (couleur des notes, tri de la liste)
  const seg = (key, opts, after) => {
    const box = h('div', { class: 'seg graph-seg', role: 'radiogroup' });
    const draw = () => box.replaceChildren(...opts.map(([v, label]) => h('button', { type: 'button', role: 'radio', class: `seg-opt${graphOpts[key] === v ? ' on' : ''}`, 'aria-checked': String(graphOpts[key] === v), 'data-g-opt': `${key}:${v}`,
      onclick: () => { graphOpts[key] = v; LS.set(`abm-g-${key}`, v); draw(); after(); } }, label)));
    draw();
    return box;
  };
  const colorSeg = seg('color', [['folder', T('Dossier')], ['tag', T('Tag')], ['links', T('Liens')]], () => state.graph?.__redraw?.());
  const sortSeg = seg('sort', [['links', T('Les plus liées')], ['name', T('A → Z')], ['folder', T('Dossier')]], () => drawGraphList());
  const closeBtn = h('button', { class: 'icon-btn graph-tools-close', type: 'button', 'aria-label': T('Fermer'), onclick: () => setTools(false) }, ico('cross'));
  const tools = h('div', { class: `graph-tools${LS.get('abm-g-tools', !isMobile()) ? '' : ' hidden'}`, 'data-graph-tools': '' },
    h('div', { class: 'graph-tools-head' }, h('span', { class: 'sheet-grab', 'aria-hidden': 'true' }), h('b', { text: T('Filtres et affichage') }), closeBtn),
    filter,
    h('div', { class: 'graph-field' }, h('small', { text: T('Couleur des notes') }), colorSeg),
    check('tags', T('Afficher les tags')), check('unresolved', T('Notes pas encore créées')), check('orphans', T('Notes sans lien')),
    h('label', { class: 'graph-range' }, h('span', { text: T('Écartement') }), spreadIn),
    h('button', { class: 'btn', onclick: () => state.graph?.zoomToFit(500, isMobile() ? 24 : 40) }, ico('compass', 'ic-s'), T('Recentrer')));
  // la liste des notes du graphe, triée (les plus liées, A → Z, par dossier)
  const listBox = h('div', { class: 'graph-list-body' });
  const list = h('div', { class: `graph-list${LS.get('abm-g-list', false) ? '' : ' hidden'}`, 'data-graph-list': '' },
    h('div', { class: 'graph-tools-head' }, h('span', { class: 'sheet-grab', 'aria-hidden': 'true' }), h('b', { text: T('Trier les notes') }),
      h('button', { class: 'icon-btn graph-tools-close', type: 'button', 'aria-label': T('Fermer'), onclick: () => setList(false) }, ico('cross'))),
    sortSeg, listBox);
  const setTools = (on) => { tools.classList.toggle('hidden', !on); LS.set('abm-g-tools', on); if (on && isMobile()) setList(false); syncDock(); };
  const setList = (on) => { list.classList.toggle('hidden', !on); LS.set('abm-g-list', on); if (on) { drawGraphList(); if (isMobile()) setTools(false); } syncDock(); };
  const toggleTools = iconBtn('filter', T('Filtres'), () => setTools(tools.classList.contains('hidden')));
  const toggleList = iconBtn('dot-list', T('Trier les notes'), () => setList(list.classList.contains('hidden')));
  // téléphone : une barre de boutons en bas du graphe, toujours visible (filtres, tri, tags, recentrer)
  const dockBtn = (icon, label, on, attrs = {}) => h('button', { type: 'button', class: 'graph-dock-btn', onclick: on, ...attrs }, ico(icon, 'ic-s'), h('span', { text: label }));
  const tagBtn = dockBtn('tag', T('Tags'), () => { graphOpts.tags = !graphOpts.tags; LS.set('abm-g-tags', graphOpts.tags); const box = tools.querySelectorAll('input[type=checkbox]')[0]; if (box) box.checked = graphOpts.tags; syncDock(); loadGraphData(); }, { 'data-g-dock': 'tags' });
  const gdock = h('div', { class: 'graph-dock', 'data-graph-dock': '' },
    dockBtn('filter', T('Filtres'), () => setTools(tools.classList.contains('hidden')), { 'data-g-dock': 'tools' }),
    dockBtn('dot-list', T('Trier'), () => setList(list.classList.contains('hidden')), { 'data-g-dock': 'list' }),
    tagBtn,
    dockBtn('compass', T('Recentrer'), () => state.graph?.zoomToFit(500, 24), { 'data-g-dock': 'fit' }));
  function syncDock() {
    gdock.querySelector('[data-g-dock=tools]')?.classList.toggle('on', !tools.classList.contains('hidden'));
    gdock.querySelector('[data-g-dock=list]')?.classList.toggle('on', !list.classList.contains('hidden'));
    tagBtn.classList.toggle('on', !!graphOpts.tags);
    tagBtn.setAttribute('aria-pressed', String(!!graphOpts.tags));
  }
  syncDock();
  function drawGraphList() {
    if (list.classList.contains('hidden')) return;
    const notes = (state.graph?.graphData().nodes || []).filter((n) => n.type === 'note');
    const by = graphOpts.sort;
    notes.sort(by === 'name' ? (a, b) => a.title.localeCompare(b.title, LOCALE)
      : by === 'folder' ? (a, b) => (a.folder || '').localeCompare(b.folder || '', LOCALE) || a.title.localeCompare(b.title, LOCALE)
        : (a, b) => (b.degree || 0) - (a.degree || 0) || a.title.localeCompare(b.title, LOCALE));
    listBox.replaceChildren(...(notes.length ? notes.slice(0, 300).map((n, i) => h('div', { class: 'graph-list-row', 'data-graph-row': n.id, style: { '--i': String(Math.min(i, 14)) } },
      h('i', { class: 'graph-dot', style: { background: nodeColor(n) } }),
      h('button', { type: 'button', class: 'graph-list-name', onclick: () => go(noteUrl(n.id)) }, h('b', { text: n.title }), h('small', { text: [n.folder || T('racine'), ...(n.tags || []).slice(0, 2).map((t) => `#${t}`)].join(' · ') })),
      h('span', { class: 'graph-list-n', title: T('Liens'), text: String(n.degree || 0) }),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': T('Voir dans le graphe'), onclick: () => { const g = state.graph; if (!g || n.x == null) return; if (isMobile()) setList(false); g.centerAt(n.x, n.y, 500); g.zoom(3, 500); } }, ico('search', 'ic-s'))))
      : [h('p', { class: 'empty', text: T('Aucune note à afficher.') })]));
  }
  state.graphList = drawGraphList;
  setView(topbar(h('div', { class: 'crumbs' }, h('b', { text: center ? T('Graphe autour de {name}', { name: stripMd(center.split('/').pop()) }) : T('Graphe') })), toggleList, toggleTools,
    center ? iconBtn('arrow-left', T('Tout le graphe'), () => go('/graph')) : null), el, tools, list, gdock, h('div', { class: 'graph-legend', id: 'graph-legend' }));
  state.graph = makeGraph(el, { spread: LS.get('abm-g-spread', 1), onClick: (n) => { if (n.type === 'note') go(noteUrl(n.id)); else if (n.type === 'tag') go(`/search?tag=${encodeURIComponent(n.id.slice(4))}`); else if (n.type === 'missing') createNote(n.title).catch((e) => toast(T(e.message), { err: true })); } });
  state.graphCenter = center;
  await loadGraphData(true);
}
async function loadGraphData(first = false) {
  const g = state.graph; if (!g) return;
  let data;
  const qs = new URLSearchParams({ unresolved: String(graphOpts.unresolved), tags: String(graphOpts.tags), ...(state.graphCenter ? { center: state.graphCenter, depth: '2' } : {}) });
  try { data = await api('GET', `/api/v1/graph?${qs}`); } catch (e) { return handleAuthError(e); }
  if (g !== state.graph) return;
  let { nodes, links } = data;
  const f = graphOpts.filter.trim().toLowerCase();
  if (f) {
    const keep = new Set(nodes.filter((n) => n.title.toLowerCase().includes(f) || n.id.toLowerCase().includes(f) || (n.tags || []).some((t) => t.toLowerCase().includes(f.replace(/^#/, '')))).map((n) => n.id));
    nodes = nodes.filter((n) => keep.has(n.id)); links = links.filter((l) => keep.has(l.source) && keep.has(l.target));
  }
  if (!graphOpts.orphans) {
    const linked = new Set(links.flatMap((l) => [l.source, l.target]));
    nodes = nodes.filter((n) => linked.has(n.id));
  }
  if (state.graphCenter) nodes.forEach((n) => { if (n.id === state.graphCenter) n.center = true; });
  // conserve les positions des nœuds déjà placés (pas de saut à chaque rafraîchissement)
  const old = new Map((g.graphData().nodes || []).map((n) => [n.id, n]));
  nodes = nodes.map((n) => { const o = old.get(n.id); return o ? Object.assign(o, n) : { ...n }; });
  g.__setData({ nodes, links: links.map((l) => ({ ...l })) });
  if (first) g.onEngineStop(() => { if (!g.__fitted) { g.__fitted = true; g.zoomToFit(500, isMobile() ? 24 : 50); } });
  state.graphList?.();
  const tops = [...new Set(nodes.filter((n) => n.type === 'note').map((n) => (n.folder || '').split('/')[0]))].slice(0, 8);
  const legend = $('#graph-legend');
  if (legend) legend.replaceChildren(h('div', { text: `${nodes.filter((n) => n.type === 'note').length} notes · ${links.length} liens` }),
    ...tops.map((t) => h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } }, h('i', { style: { width: '8px', height: '8px', borderRadius: '50%', background: folderColor(t), display: 'inline-block' } }), t || T('racine'))));
}

// ---------- corbeille ----------
// Ce qui est supprimé (par toi, un agent ou une personne avec un lien de partage) reste ici trashDays jours.
async function showTrash() {
  state.route = 'trash'; setNav('trash');
  renderRightPanel();
  document.title = `${T('Corbeille')} · ${T('Mémoire')}`;
  const list = h('div', { class: 'trash-list', 'aria-live': 'polite' }, h('p', { class: 'empty', text: T('Chargement…') }));
  const emptyBtn = h('button', { class: 'btn ghost small danger-text', type: 'button', disabled: true, onclick: () => emptyTrashModal() }, ico('trash', 'ic-s'), T('Vider la corbeille'));
  const intro = h('p', { class: 'settings-desc trash-intro' });
  setView(topbar(h('div', { class: 'crumbs' }, ico('trash', 'ic-s'), h('b', { text: T('Corbeille') }))),
    h('div', { class: 'view' }, h('section', { class: 'doc trash', 'aria-labelledby': 'trash-title' },
      h('div', { class: 'trash-head' }, h('h1', { id: 'trash-title', text: T('Corbeille') }), emptyBtn), intro, list)));
  const who = (a) => (a === 'web' ? T('toi') : a);
  const draw = async () => {
    let r;
    try { r = await trashApi.list(); } catch (e) { list.replaceChildren(h('p', { class: 'empty', text: T(e.message) })); return; }
    state.trashDays = r.days;
    intro.textContent = T('Ce que tu supprimes reste ici {n} jours, puis disparaît tout seul. Les agents peuvent aussi restaurer ce qu\'ils ont supprimé.', { n: r.days });
    emptyBtn.disabled = !r.items.length;
    if (!r.items.length) {
      list.replaceChildren(h('div', { class: 'trash-empty' }, h('span', { class: 'trash-empty-ico' }, ico('trash')), h('p', { text: T('La corbeille est vide.') })));
      return;
    }
    list.replaceChildren(...r.items.map((it, i) => {
      const folder = it.path.includes('/') ? it.path.slice(0, it.path.lastIndexOf('/')) : T('racine');
      const name = it.type === 'folder' ? it.name : it.name.replace(/\.md$/i, '');
      const left = Math.max(0, Math.ceil((Date.parse(it.deletedAt) + r.days * 86400000 - Date.now()) / 86400000));
      const row = h('div', { class: 'trash-row', 'data-trash-id': it.id, style: { '--i': String(Math.min(i, 12)) } },
        h('span', { class: `exp-ico k-${it.kind}` }, ico(it.type === 'folder' ? 'folder' : (KINDS[it.kind]?.icon || 'paper'))),
        h('div', { class: 'trash-meta' },
          h('b', { text: name }),
          h('small', { text: [T('dans {folder}', { folder }), it.type === 'folder' ? T('{n} éléments', { n: it.count }) : fmtSize(it.size || 0)].join(' · ') }),
          h('small', { text: T('Supprimé {date} par {who} · encore {n} j', { date: fmtDate(it.deletedAt), who: who(it.author), n: left }) })),
        h('div', { class: 'trash-acts' },
          h('button', { class: 'btn small trash-restore', type: 'button', title: T('Restaurer'), 'aria-label': T('Restaurer'), onclick: async (e) => {
            e.currentTarget.disabled = true;
            try {
              const b = await trashApi.restore(it.id);
              row.classList.add('leaving'); await loadIndex();
              toast(b.renamed ? T('Restauré sous « {path} »', { path: b.path }) : T('Restauré'), { action: { label: T('Ouvrir'), run: () => go(b.type === 'folder' ? browseUrl(b.path) : (/\.md$/i.test(b.path) ? noteUrl(b.path) : `/file/${enc(b.path)}`)) } });
              setTimeout(draw, 260);
            } catch (err) { e.currentTarget.disabled = false; toast(T(err.message), { err: true }); }
          } }, ico('archive', 'ic-s'), h('span', { text: T('Restaurer') })),
          // v0.17.5 : effacer pour de bon = la boîte d'archive, avec 5 s pour se raviser
          archiveButton({ label: T('Effacer'), pending: T('Effacé'), undo: T('Annuler'), tone: 'var(--danger)',
            onArchive: () => row.classList.add('pending-del'), onUndo: () => row.classList.remove('pending-del'),
            commit: async () => {
              try { await trashApi.remove(it.id); row.classList.add('leaving'); setTimeout(draw, 260); toast(T('Supprimé pour de bon')); } catch (err) { row.classList.remove('pending-del'); toast(T(err.message), { err: true }); }
            } })));
      return row;
    }));
  };
  const emptyTrashModal = () => modal(T('Vider la corbeille ?'), (close) => [
    h('p', { text: T('Tout ce qui est dans la corbeille sera effacé définitivement.') }),
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost', onclick: close }, T('Annuler')),
      holdToConfirm({ label: T('Maintenir pour vider'), done: T('Vidée'), cls: 'btn primary', run: async () => {
        try { const r = await trashApi.empty(); setTimeout(close, 450); toast(T('Corbeille vidée : {n} élément(s)', { n: r.removed })); draw(); } catch (err) { toast(T(err.message), { err: true }); throw err; }
      } })),
  ]);
  state.onIndex = () => { if (state.route === 'trash') draw(); };
  await draw();
}

// ---------- réglages : stats d'utilisation ----------
function statsSection() {
  const note = (text) => h('p', { class: 'empty', style: { padding: 0 }, text });
  let days = LS.get('abm-stats-days', 7);
  const fmtN = (n) => new Intl.NumberFormat(LOCALE).format(n || 0);
  const cols = h('div', { class: 'settings-stats stats-cols', 'aria-live': 'polite' });
  let flows = [];
  const sankey = sankeyCard({ statsFlows: () => flows });
  const tokens = tokensCard();
  const aiCard = aiStatsCard();
  const latCard = latencyCard();
  const agentsBox = h('div', { class: 'stats-agents' }, h('p', { class: 'empty', text: T('Chargement…') }));
  // v0.17.5 : courbe d'activité (agents et appli, jour par jour) qui se dessine
  const activity = h('div', { class: 'stats-activity', 'data-stats-activity': '' });
  let actSig = '';
  const periods = [7, 30, 90].map((d) => h('button', { type: 'button', role: 'radio', class: 'lang-chip', 'data-days': String(d), onclick: () => { days = d; LS.set('abm-stats-days', d); sync(); load(); } }, T('{n} jours', { n: d })));
  const sync = () => periods.forEach((b) => { const on = Number(b.dataset.days) === days; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
  sync();
  const reset = h('button', { class: 'btn ghost small danger-text', type: 'button', onclick: () => modal(T('Remettre les stats à zéro ?'), (close) => [
    h('p', { text: T('Tous les compteurs repartent de zéro, pour tous les agents.') }),
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost', onclick: close }, T('Annuler')),
      h('button', { class: 'btn primary', style: { background: 'var(--danger)' }, onclick: async () => { await api('DELETE', '/api/v1/stats'); close(); load(); toast(T('Stats remises à zéro')); } }, T('Remettre à zéro'))),
  ]) }, T('Remettre à zéro'));
  const shortDay = (k) => new Date(`${k}T12:00:00`).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' });
  const bars = (vals, labels, cls) => {
    const max = Math.max(1, ...vals);
    return vals.map((v, i) => h('span', { class: cls, style: { '--h': `${Math.round((v / max) * 100)}%`, '--i': String(i) }, title: `${labels[i]} : ${fmtN(v)}` }, cls === 'bar' ? h('i', {}) : null));
  };
  let first = true;
  const load = async () => {
    let st;
    try { st = await api('GET', `/api/v1/stats?days=${days}`); } catch (e) { agentsBox.replaceChildren(h('p', { class: 'empty', text: T(e.message) })); return; }
    const agents = st.agents.filter((a) => !a.web);
    const web = st.agents.find((a) => a.web);
    const errors = agents.reduce((n, a) => n + a.errors, 0);
    const totalAgents = agents.reduce((n, a) => n + a.total, 0);
    cols.replaceChildren(...[[totalAgents, T('requêtes des agents')], [agents.length, T('agents actifs')], [errors, T('erreurs')]].map(([n, l]) => h('div', {}, h('b', { class: 'count', text: fmtN(n) }), h('small', { text: l }))));
    const labels = st.days.map((d) => shortDay(d.day));
    const agentDays = st.days.map((_, i) => agents.reduce((n, a) => n + (a.perDay[i] || 0), 0));
    const webDays = st.days.map((_, i) => web?.perDay[i] || 0);
    const sigA = JSON.stringify([agentDays, webDays]);
    if (sigA !== actSig) {
      actSig = sigA;
      const half = Math.floor(st.days.length / 2);
      const sum = (a, from, to) => a.slice(from, to).reduce((x, y) => x + y, 0);
      const before = sum(agentDays, 0, half) + sum(webDays, 0, half);
      const after = sum(agentDays, half) + sum(webDays, half);
      activity.replaceChildren(areaChart({ title: T('Activité sur {n} jours', { n: days }), total: fmtN(st.total), delta: before ? Math.round(((after - before) / before) * 100) : null, labels,
        series: [{ label: T('Agents'), color: 'var(--cat-1)', values: agentDays }, { label: T('Toi (appli)'), color: 'var(--cat-3)', values: webDays }] }));
    }
    // le diagramme ne se redessine que si les flux ont changé (pas d'animation toutes les 15 s)
    const sig = JSON.stringify(st.flows || []);
    if (sig !== flows.sig) { flows = st.flows || []; flows.sig = sig; sankey.draw(); }
    tokens.load();
    aiCard.load(days);
    latCard.load(days);
    const row = (a, label, sub) => h('div', { class: `stats-agent${a.web ? ' web' : ''}` },
      h('div', { class: 'stats-agent-head' },
        h('span', { class: 'stats-avatar', text: a.web ? '' : (a.name.trim()[0] || '?').toUpperCase() }, a.web ? ico('user', 'ic-s') : null),
        h('div', { class: 'stats-agent-name' }, h('b', { text: label }), h('small', { text: sub })),
        h('b', { class: 'stats-agent-total', text: fmtN(a.total) })),
      h('div', { class: 'stats-spark', 'aria-hidden': 'true' }, ...bars(a.perDay, labels, 'tick')),
      h('div', { class: 'stats-chips' },
        a.api ? h('span', { class: 'badge', text: `API ${fmtN(a.api)}` }) : null,
        a.mcp ? h('span', { class: 'badge', text: `MCP ${fmtN(a.mcp)}` }) : null,
        a.errors ? h('span', { class: 'badge err', text: T('{n} erreur(s)', { n: fmtN(a.errors) }) }) : null,
        ...a.top.slice(0, 4).map(([k, n]) => h('span', { class: 'stats-act', text: `${k} · ${fmtN(n)}` }))));
    const rows = agents.map((a) => row(a, a.name, a.last ? T('Dernière requête {date}', { date: fmtDate(a.last) }) : ''));
    if (web) rows.push(row(web, T('Toi, depuis l\'appli'), T('Les pages et actions de l\'appli comptent aussi comme des requêtes')));
    agentsBox.classList.toggle('first', first); first = false;
    agentsBox.replaceChildren(...(rows.length ? rows : [h('p', { class: 'empty', text: T('Aucune requête sur cette période. Dès qu\'un agent utilise l\'API ou le MCP, il apparaît ici.') })]));
  };
  load();
  // rafraîchi toutes les 15 s tant que la rubrique est affichée
  const timer = setInterval(() => { if (!document.contains(agentsBox)) return clearInterval(timer); if (!document.hidden) load(); }, 15000);
  return [
    h('div', { class: 'field' }, h('label', { text: T('Période') }), h('div', { class: 'lang-picker', role: 'radiogroup', 'aria-label': T('Période') }, periods)),
    cols, activity, latCard.el, aiCard.el, sankey.el, tokens.el,
    h('h2', { text: T('Par agent') }),
    note(T('Chaque agent est reconnu par le nom de son jeton API ou de sa connexion MCP. Le contenu des requêtes n\'est jamais gardé.')),
    agentsBox, reset];
}

// L'icône qui tourne pendant que l'IA réfléchit (gardée sur l'appareil)
function thinkIconPicker() {
  const cur = () => localStorage.getItem('abm-think-icon') || 'auto';
  const box = h('div', { class: 'think-icons', role: 'radiogroup', 'aria-label': T('Icône de réflexion de l\'IA') });
  const draw = () => box.replaceChildren(...Object.entries(loaderNames()).map(([k, label]) => {
    const kind = k === 'auto' ? themeLoader() : k;
    const on = cur() === k;
    return h('button', { type: 'button', role: 'radio', class: `think-icon-opt${on ? ' on' : ''}`, 'aria-checked': String(on), 'data-think-icon': k, onclick: () => {
      if (k === 'auto') localStorage.removeItem('abm-think-icon'); else localStorage.setItem('abm-think-icon', k);
      draw();
    } }, h('span', { class: 'think-icon-demo' }, loader(kind)), h('span', { text: label }));
  }));
  draw();
  return box;
}
// ---------- réglages ----------
function themeGrid() {
  const themes = h('div', { class: 'themes' }, THEMES.map((t) => {
    const card = h('button', { class: `theme-card${document.documentElement.dataset.theme === t.id ? ' on' : ''}`, type: 'button', 'data-theme-id': t.id, 'aria-pressed': String(document.documentElement.dataset.theme === t.id), onclick: () => {
      setThemeSmooth(t.id); themes.querySelectorAll('.theme-card').forEach((x) => { x.classList.toggle('on', x === card); x.setAttribute('aria-pressed', String(x === card)); });
    } },
    // une mini page peinte avec les vraies variables du thème (data-theme marche sur n'importe quel élément)
    h('div', { class: 'preview', 'data-theme': t.id, 'aria-hidden': 'true' }, h('div', { class: 'pv-side' }, h('i'), h('i', { class: 'on' }), h('i')), h('div', { class: 'pv-main' },
      h('span', { class: 'pv-title', text: 'Aa' }), h('span', { class: 'pv-line', style: { width: '90%' } }), h('span', { class: 'pv-line', style: { width: '60%' } }),
      h('span', { class: 'pv-row' }, h('span', { class: 'pv-btn' }), h('span', { class: 'pv-btn alt' }), h('span', { class: 'pv-dot' })))),
    h('div', { class: 'name' }, T(t.name), h('small', { text: T(t.desc) })));
    return card;
  }));
  return themes;
}
// Réglages rangés en rubriques, elles-mêmes groupées (v0.13.2) : menu à gauche sur ordinateur,
// liste façon téléphone sur mobile, avec une recherche.
const SETTINGS_GROUPS = [
  ['moi', () => T('Toi')],
  ['ia', () => T('Intelligence artificielle')],
  ['base', () => T('Ta base')],
  ['serveur', () => T('Serveur')],
  ['aide', () => T('Aide')],
];
const SETTINGS = [
  { id: 'apparence', group: 'moi', icon: 'palette', title: () => T('Apparence'), desc: () => T('Thème, couleurs, texte, animations et langue'), keys: () => 'thème couleur accent sombre clair langue icône police taille densité arrondi animations info-bulles étincelles' },
  { id: 'profil', group: 'moi', icon: 'user', title: () => T('Mon profil'), desc: () => T('Ton avatar, ton nom et ce que l\'IA doit savoir de toi'), keys: () => 'avatar photo tête nom bio pronoms métier ville site ia' },
  { id: 'son', group: 'moi', icon: 'volume', title: () => T('Son'), desc: () => T('Bruitages des boutons, volume et ambiance'), keys: () => 'son bruitages bruit clic volume muet sons ambiance doux rétro' },
  { id: 'editeur', group: 'moi', icon: 'pen', title: () => T('Éditeur'), desc: () => T('Comment s\'ouvrent et s\'écrivent tes notes'), keys: () => 'markdown visuel lecture modification aperçu' },
  { id: 'securite', group: 'moi', icon: 'lock', title: () => T('Sécurité'), desc: () => T('Mot de passe et appareils connectés'), keys: () => 'mot de passe appareils déconnecter code' },
  { id: 'plus', group: 'ia', icon: 'sparkles', title: () => T('IA et chatbot'), desc: () => T('Fournisseur, chatbot, ce que l\'IA sait de toi, résumés'), keys: () => 'ollama openai openrouter elephantpool opencode modèle clé recherche web tavily prédiction chatbot résumés automatiques profil pour l\'ia ton tutoiement emojis assistant de code' },
  { id: 'agents', group: 'ia', icon: 'bolt', title: () => T('Agents IA'), desc: () => T('MCP, jetons API et captures d\'écran'), keys: () => 'mcp jeton api claude chatgpt captures' },
  { id: 'memoire', group: 'base', icon: 'books', title: () => T('Mémoire'), desc: () => T('Structure de départ et chiffres de ta base'), keys: () => 'dossiers notes espace' },
  { id: 'partages', group: 'base', owner: true, icon: 'link', title: () => T('Partages'), desc: () => T('Liens envoyés à d\'autres personnes'), keys: () => 'lien partage' },
  { id: 'entre-comptes', group: 'base', multi: true, icon: 'users', title: () => T('Entre comptes'), desc: () => T('Documents partagés avec un autre compte du serveur'), keys: () => 'partage compte avec moi' },
  { id: 'comptes', group: 'serveur', owner: true, icon: 'users', title: () => T('Comptes'), desc: () => T('Inviter des personnes, limite d\'espace, accès à l\'IA'), keys: () => 'utilisateurs invitation quota go' },
  { id: 'internet', group: 'serveur', owner: true, icon: 'globe', title: () => T('Accès depuis Internet'), desc: () => T('Tunnel Cloudflare'), keys: () => 'cloudflare tunnel domaine' },
  { id: 'stats', group: 'serveur', owner: true, icon: 'grid', title: () => T('Stats'), desc: () => T('Agents, temps de réponse (ms), vitesse de l\'IA et avis'), keys: () => 'statistiques tokens tok/s vitesse avis commentaires millisecondes ms latence temps de réponse' },
  { id: 'apropos', group: 'aide', icon: 'info', title: () => T('À propos'), desc: () => T('Version, mises à jour et aide'), keys: () => 'version mise à jour visite guidée' },
];
async function showSettings(sub = '') {
  const was = state.route === 'settings';
  state.route = 'settings'; setNav('settings');
  const LIST = SETTINGS.filter((x) => (!x.owner || isOwner()) && (!x.multi || state.me?.multi));
  const found = LIST.find((x) => x.id === sub);
  if (sub && !found) return go('/settings', { replace: true });
  // téléphone sans rubrique : la liste des rubriques ; ordinateur : la première rubrique
  const listOnly = !found && isMobile();
  const sec = found || LIST[0];
  document.title = `${listOnly ? T('Réglages') : sec.title()} · ${T('Mémoire')}`;
  // v0.17.5 : on reste dans les réglages : seule la rubrique change (le menu ne se recharge pas)
  const layout = was && !listOnly ? els.main.querySelector('.settings-layout:not(.list-only)') : null;
  if (layout) return swapSettings(layout, sec);
  renderRightPanel();
  const link = (x) => h('a', {
    href: `/settings/${x.id}`, class: `settings-link${!listOnly && x.id === sec.id ? ' on' : ''}`, 'data-section': x.id,
    'aria-current': !listOnly && x.id === sec.id ? 'page' : null,
    onclick: (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go(`/settings/${x.id}`); },
  }, h('span', { class: 'settings-ico' }, ico(x.icon)), h('span', { class: 'settings-txt' }, h('b', { text: x.title() }), h('small', { text: x.desc() })),
  ico('chevron-right', 'ic-s settings-chev'));
  const groups = SETTINGS_GROUPS.map(([g, label]) => ({ g, label, items: LIST.filter((x) => x.group === g) })).filter((x) => x.items.length);
  const groupEls = groups.map(({ g, label, items }) => h('div', { class: 'settings-group', 'data-settings-group': g, role: 'group', 'aria-label': label() },
    h('div', { class: 'settings-group-title', text: label() }), ...items.map(link)));
  // recherche dans les réglages : filtre les rubriques par nom, description et mots-clés
  const noMatch = h('p', { class: 'settings-nomatch muted', hidden: true, text: T('Aucun réglage ne correspond.') });
  const find = h('input', { class: 'input settings-find', type: 'search', placeholder: T('Chercher un réglage…'), 'aria-label': T('Chercher un réglage'), autocomplete: 'off', 'data-settings-find': '' });
  const norm = (t) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  find.addEventListener('input', () => {
    const q = norm(find.value.trim());
    let any = false;
    groups.forEach(({ items }, k) => {
      let shown = 0;
      items.forEach((x) => {
        const hit = !q || norm(`${x.title()} ${x.desc()} ${x.keys?.() || ''}`).includes(q);
        groupEls[k].querySelector(`[data-section="${x.id}"]`).hidden = !hit;
        if (hit) shown++;
      });
      groupEls[k].hidden = !shown;
      if (shown) any = true;
    });
    noMatch.hidden = any;
  });
  find.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const first = groupEls.flatMap((g) => [...g.querySelectorAll('.settings-link')]).find((a) => !a.hidden);
    if (first) { e.preventDefault(); go(`/settings/${first.dataset.section}`); }
  });
  const nav = h('nav', { class: `settings-nav${listOnly ? ' as-list' : ''}`, 'aria-label': T('Rubriques des réglages') }, find, ...groupEls, noMatch);
  const crumbs = h('div', { class: 'crumbs' });
  if (listOnly) crumbs.append(h('b', { text: T('Réglages') }));
  else crumbs.append(h('a', { href: '/settings', class: 'crumb-dir', onclick: (e) => { e.preventDefault(); go('/settings'); } }, T('Réglages')), ico('chevron-right', 'ic-s'), h('b', { text: sec.title() }));
  const back = !listOnly ? iconBtn('arrow-left', T('Tous les réglages'), () => go('/settings'), { class: 'icon-btn only-mobile settings-back' }) : null;
  const body = listOnly ? null : h('section', { class: 'doc settings', 'data-settings': sec.id, 'aria-labelledby': 'settings-title' },
    h('h1', { id: 'settings-title', text: sec.title() }),
    h('p', { class: 'settings-desc', text: sec.desc() }),
    ...settingsSection(sec.id));
  setView(topbar(back, crumbs), h('div', { class: 'view' }, h('div', { class: `settings-layout${listOnly ? ' list-only' : ''}` }, nav, body)));
  if (body) body.classList.add('sec-in');
  if (!listOnly) requestAnimationFrame(() => settingsPill(nav, false));
}
// La pastille du menu glisse jusqu'à la rubrique choisie.
function settingsPill(nav, anim = true) {
  const on = nav.querySelector('.settings-link.on');
  let pill = nav.querySelector('.settings-pill');
  if (!on) { pill?.remove(); nav.classList.remove('has-pill'); return; }
  if (!pill) { pill = h('span', { class: 'settings-pill', 'aria-hidden': 'true' }); nav.prepend(pill); anim = false; }
  nav.classList.add('has-pill');
  const nr = nav.getBoundingClientRect(); const r = on.getBoundingClientRect();
  if (!anim) pill.style.transition = 'none';
  pill.style.left = `${r.left - nr.left}px`; pill.style.right = 'auto'; pill.style.width = `${r.width}px`;
  pill.style.height = `${r.height}px`;
  pill.style.transform = `translateY(${r.top - nr.top + nav.scrollTop}px)`;
  if (!anim) { void pill.offsetWidth; pill.style.transition = ''; }
}
function swapSettings(layout, sec) {
  const nav = layout.querySelector('.settings-nav');
  nav.querySelectorAll('.settings-link').forEach((a) => {
    const on = a.dataset.section === sec.id;
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  settingsPill(nav, true);
  const crumbB = els.main.querySelector('.topbar .crumbs > b');
  if (crumbB) crumbB.textContent = sec.title();
  const old = layout.querySelector('section.settings');
  const body = h('section', { class: 'doc settings sec-in', 'data-settings': sec.id, 'aria-labelledby': 'settings-title' },
    h('h1', { id: 'settings-title', text: sec.title() }),
    h('p', { class: 'settings-desc', text: sec.desc() }),
    ...settingsSection(sec.id));
  if (old) old.replaceWith(body); else layout.append(body);
  const view = layout.closest('.view');
  if (view) view.scrollTo({ top: 0, behavior: calm() ? 'auto' : 'smooth' });
}
function settingsSection(id) {
  const origin = location.origin;
  const note = (text) => h('p', { class: 'empty', style: { padding: 0 }, text });
  // un choix parmi plusieurs, en pastilles (même style que la langue)
  const choice = (label, key, def, opts, after = () => {}) => {
    const cur = () => LS.get(key, def);
    const chips = opts.map((o) => h('button', { type: 'button', role: 'radio', class: 'lang-chip', 'data-value': String(o.value), onclick: () => { LS.set(key, o.value); sync(); after(o.value); toast(T('Réglage enregistré')); } }, o.label));
    const sync = () => chips.forEach((c, i) => { const on = opts[i].value === cur(); c.classList.toggle('on', on); c.setAttribute('aria-checked', String(on)); });
    sync();
    return h('div', { class: 'field' }, h('label', { text: label }), h('div', { class: 'lang-picker', role: 'radiogroup', 'aria-label': label }, chips));
  };
  if (id === 'profil') return profileSection({ me: state.me, onSaved: (avatar) => { state.me.avatar = avatar; refreshMyAvatar(); } });
  if (id === 'apparence') return appearanceSection({ themeGrid, thinkIconPicker, langPicker, setTheme: setThemeSmooth });
  // v0.17.8 : Réglages › Son
  if (id === 'son') {
    const p = soundPrefs();
    const PACK_LABEL = { doux: [T('Doux'), T('petits clics feutrés')], retro: [T('Rétro'), T('bips 8-bit de jeu vidéo')] };
    const SOUND_LABEL = { tick: T('Clic'), open: T('Ouvrir'), close: T('Fermer'), toggle: T('Interrupteur'), send: T('Envoyer'), success: T('Réussi'), error: T('Erreur'), delete: T('Supprimer') };
    const packs = h('div', { class: 'sound-packs', role: 'radiogroup', 'aria-label': T('Ambiance'), 'data-sound-packs': '' });
    const drawPacks = () => packs.replaceChildren(...PACKS.map((k) => h('button', { type: 'button', role: 'radio', class: `sound-pack${soundPrefs().pack === k ? ' on' : ''}`, 'aria-checked': String(soundPrefs().pack === k), 'data-sound-pack': k, 'data-sound': 'none',
      onclick: () => { setSoundPrefs({ pack: k }); drawPacks(); playSound('success', { force: true }); } }, h('b', { text: PACK_LABEL[k][0] }), h('small', { text: PACK_LABEL[k][1] }))));
    drawPacks();
    const vol = h('input', { type: 'range', min: '0', max: '100', step: '5', value: String(Math.round(p.vol * 100)), class: 'sound-vol', 'aria-label': T('Volume'), 'data-sound-volume': '' });
    const volOut = h('output', { text: `${vol.value} %` });
    vol.addEventListener('input', () => { volOut.textContent = `${vol.value} %`; setSoundPrefs({ vol: Number(vol.value) / 100 }); });
    vol.addEventListener('change', () => playSound('tick', { force: true }));
    return [
      h('h2', { text: T('Bruitages') }),
      toggleRow({ label: T('Sons de l\'interface'), hint: T('Un petit son sur chaque bouton, interrupteur, menu, envoi de message et erreur.'), checked: p.on, attrs: { 'data-sound-on': '' }, onchange: (v) => { setSoundPrefs({ on: v }); if (v) playSound('toggle', { force: true }); } }),
      h('div', { class: 'field sound-vol-field' }, h('label', { text: T('Volume') }), h('div', { class: 'sound-vol-row' }, vol, volOut)),
      h('h2', { text: T('Ambiance') }), packs,
      h('h2', { text: T('Écouter') }),
      h('div', { class: 'sound-tests', 'data-sound-tests': '' }, ...SOUNDS.map((k) => h('button', { type: 'button', class: 'btn small', 'data-sound': 'none', 'data-sound-test': k, onclick: () => playSound(k, { force: true }) }, ico('volume', 'ic-s'), SOUND_LABEL[k]))),
      note(T('Ces choix sont retenus sur cet appareil.')),
    ];
  }
  if (id === 'editeur') return [
    choice(T('Quand j\'ouvre une note'), 'abm-mode', 'read', [{ value: 'read', label: T('Lecture') }, { value: 'edit', label: T('Modification') }]),
    choice(T('Éditeur de notes'), 'abm-editor', 'visual', [{ value: 'visual', label: T('Visuel (titres, tableaux…)') }, { value: 'markdown', label: T('Markdown brut') }]),
    choice(T('Aperçu à côté du Markdown brut (ordinateur)'), 'abm-split', false, [{ value: false, label: T('Non') }, { value: true, label: T('Oui') }]),
    note(T('Ces choix sont retenus sur cet appareil. Tu peux toujours changer d\'éditeur depuis la barre d\'outils d\'une note.')),
  ];
  // v0.17.8 : rubrique réorganisée : fournisseur → chatbot → ce que l'IA sait de toi → résumés → prédiction de code.
  // L'avis sur l'IA se donne maintenant sous chaque réponse (👍 / 👎 puis une note de 0 à 10).
  if (id === 'plus') {
    const part = (key, icon, title, ...kids) => h('section', { class: 'ia-part', id: `ia-${key}`, 'data-ia-part': key },
      h('h2', { class: 'ia-part-h' }, h('span', { class: 'ap-cat-ic' }, ico(icon, 'ic-s')), title), ...kids);
    const parts = [
      ['fournisseur', 'gears', T('Fournisseur d\'IA'), ...(isOwner() ? [note(T('Le même fournisseur sert au chatbot, à l\'assistant de code, aux résumés et à la prédiction de code.')), codeAiPanel()] : [note(T('Le fournisseur d\'IA est réglé par le propriétaire du serveur.'))])],
      ['chatbot', 'message', T('Chatbot et assistant de code'),
        note(T('L\'écran Assistant (bouton ✨ ou Ctrl+J) : tes discussions rangées dans des dossiers, et l\'IA peut lire un dossier ou une note de ta base. Dans un fichier de code, l\'assistant lit le dossier, cherche sur le web si besoin et modifie juste les lignes qu\'il faut.')),
        isOwner() ? chatAiPanel({ onOpen: () => go('/chat') }) : state.me?.ai === false ? note(T('Le propriétaire ne t\'a pas donné accès à l\'IA.')) : h('button', { class: 'btn', type: 'button', onclick: () => go('/chat') }, ico('sparkles'), T('Ouvrir l\'assistant'))],
      ...(isOwner() ? [['mcp', 'link', T('Outils MCP'), mcpServersPanel()]] : []),
      ['toi', 'user', T('Ce que l\'IA sait de toi'), ...aiProfileSection(state.me || {})],
      ['resumes', 'paper', T('Résumés automatiques'), note(T('Choisis des dossiers : l\'IA écrit un petit résumé de chaque note, affiché en carte en haut de la note, et le refait quand la note change.')), autoSummaryPanel({ state, modal, folderPicker })],
      ['prediction', 'code', T('Prédiction de code'),
        choice(T('Moteur de prédiction (sur cet appareil)'), 'abm-code-engine', 'both', [
          { value: 'both', label: T('Les deux (mots du fichier + IA)') },
          { value: 'ai', label: T('IA seulement') },
          { value: 'local', label: T('Sans IA') },
          { value: 'off', label: T('Désactivée') },
        ]),
        note(T('Dans les fichiers de code : Tab accepte la suggestion grisée, Ctrl+→ (⌘+→ sur Mac) un seul mot, Échap l\'ignore. Sur mobile, touche « Accepter ».'))],
    ];
    const nav = h('nav', { class: 'ia-toc', 'aria-label': T('Sections'), 'data-ia-toc': '' }, ...parts.map(([key, icon, title]) => h('a', { href: `#ia-${key}`, class: 'chip', 'data-ia-jump': key, onclick: (e) => { e.preventDefault(); document.getElementById(`ia-${key}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, ico(icon, 'ic-s'), title)));
    return [nav, ...parts.map(([key, icon, title, ...kids]) => part(key, icon, title, ...kids))];
  }
  if (id === 'comptes') return [h('h2', { text: T('Plusieurs comptes') }), membersPanel({ modal })];
  if (id === 'memoire') {
    const stats = h('div', { class: 'settings-stats', 'aria-live': 'polite' });
    api('GET', '/api/v1/status').then((st) => {
      stats.replaceChildren(...[[st.notes, T('notes')], [st.files, T('fichiers')], [st.links, T('liens')]].map(([n, l]) => h('div', {}, h('b', { text: String(n ?? 0) }), h('small', { text: l }))));
      // espace utilisé (et limite fixée par le propriétaire pour un compte invité)
      if (st.quota) stats.append(h('div', { class: 'quota-stat' }, h('b', { text: fmtSpace(st.used) }), h('small', { text: T('sur {max}', { max: fmtSpace(st.quota) }) }),
        h('progress', { max: String(st.quota), value: String(Math.min(st.used, st.quota)), 'aria-label': T('Espace utilisé') })));
      else if (st.used != null) stats.append(h('div', {}, h('b', { text: fmtSpace(st.used) }), h('small', { text: T('utilisés') })));
    }).catch(() => {});
    const tplPicker = templatePicker('agent');
    return [stats,
      h('h2', { text: T('Structure de la mémoire') }),
      note(T('Ajoute les dossiers et notes de départ d\'une structure. Rien n\'est remplacé ni supprimé.')),
      tplPicker.el,
      h('button', { class: 'btn', type: 'button', onclick: async (e) => {
        const b = e.currentTarget;
        b.disabled = true;
        try { await applyTemplate(tplPicker.value()); await loadIndex(); renderTree(); } catch (ex) { toast(T(ex.message), { err: true }); } finally { b.disabled = false; }
      } }, ico('folder'), T('Ajouter cette structure')),
      note(T('Tes notes sont de simples fichiers .md dans ton dossier de données : tu peux les sauvegarder ou les ouvrir avec n\'importe quel éditeur.')),
      h('h2', { text: T('Corbeille') }),
      note(T('Ce que tu supprimes reste {n} jours dans la corbeille avant de disparaître.', { n: state.trashDays || 30 })),
      h('button', { class: 'btn', type: 'button', onclick: () => go('/trash') }, ico('trash'), T('Ouvrir la corbeille'))];
  }
  if (id === 'stats') return statsSection();
  if (id === 'internet') return [h('h2', { text: T('Accès depuis Internet (Cloudflare)') }), remotePanel()];
  if (id === 'agents') {
    const tokensBox = h('div', {});
    const secretBox = h('div', {});
    const loadTokens = async () => {
      let list = [];
      try { list = (await api('GET', '/api/v1/tokens')).tokens; } catch (e) { return handleAuthError(e); }
      tokensBox.replaceChildren(...(list.length ? list.map((t) => h('div', { class: 'token-row' },
        ico('bolt'), h('div', { class: 'meta' }, h('b', { text: t.name }), h('small', { text: `${t.prefix || 'abm_'}… · ${T('créé le {date}', { date: fmtDate(t.createdAt) })}${t.lastUsedAt ? ` · ${T('utilisé le {date}', { date: fmtDate(t.lastUsedAt) })}` : ''}` })),
        t.via === 'oauth' ? h('span', { class: 'badge', text: T('connecté'), title: T('Ajouté par la page de validation (OAuth)') }) : null,
        state.me?.multi ? h('span', { class: 'badge', text: t.base === 'shared' ? T('Partagé') : T('Ma base') }) : null,
        h('span', { class: 'badge', text: t.scope === 'read' ? T('lecture') : T('écriture') }),
        iconBtn('trash', T('Révoquer {name}', { name: t.name }), () => modal(T('Révoquer ce jeton ?'), (close) => [
          h('p', { text: T('L\'agent « {name} » n\'aura plus accès.', { name: t.name }) }),
          h('div', { class: 'actions' }, h('button', { class: 'btn ghost', onclick: close }, T('Annuler')),
            holdToConfirm({ label: T('Révoquer'), done: T('Révoqué'), cls: 'btn primary', run: async () => { await api('DELETE', `/api/v1/tokens/${encodeURIComponent(t.id)}`); setTimeout(close, 450); loadTokens(); toast(T('Jeton révoqué')); } })),
        ])))) : [h('div', { class: 'empty', text: T('Aucun jeton. Crée-en un par agent (Claude, ChatGPT, Open WebUI…).') })]));
    };
    const showSecret = (t) => {
      const copy = (txt) => () => { navigator.clipboard?.writeText(txt).then(() => toast(T('Copié'))); };
      const mcpUrl = `${origin}/mcp`;
      const snippetJson = JSON.stringify({ mcpServers: { 'agent-base-memory': { type: 'http', url: mcpUrl, headers: { Authorization: `Bearer ${t.token}` } } } }, null, 2);
      const snip = (title, text) => h('div', { class: 'snippet' }, h('div', { style: { display: 'flex', alignItems: 'center' } }, h('b', { style: { flex: 1, fontSize: '13.5px' }, text: title }), iconBtn('copy', T('Copier'), copy(text))), h('pre', { text }));
      secretBox.replaceChildren(h('div', { class: 'secret-box' },
        h('b', { text: T('Jeton « {name} » créé. Copie-le maintenant : il ne sera plus affiché.', { name: t.name }) }),
        h('code', { text: t.token }),
        h('button', { class: 'btn primary', onclick: copy(t.token) }, ico('copy'), T('Copier le jeton')),
        h('div', { style: { height: '12px' } }),
        snip(T('Adresse MCP (avec en-tête Authorization: Bearer)'), mcpUrl),
        snip(T('Adresse MCP avec le jeton dedans (claude.ai, clients sans en-têtes)'), `${origin}/mcp/${t.token}`),
        snip(T('Config JSON (Claude Code, Cursor…)'), snippetJson),
        snip(T('Test rapide de l\'API'), `curl -H "Authorization: Bearer ${t.token}" ${origin}/api/v1/notes`)));
    };
    const nameIn = h('input', { class: 'input', placeholder: T('Nom de l\'agent (ex : claude)'), 'aria-label': T('Nom du jeton'), maxlength: '60' });
    const scopeSel = h('select', { class: 'input', 'aria-label': T('Droits'), style: { maxWidth: '170px' } }, h('option', { value: 'write' }, T('Lecture + écriture')), h('option', { value: 'read' }, T('Lecture seule')));
    // plusieurs comptes : le jeton vise ma base ou l'espace partagé
    const baseSel = state.me?.multi ? h('select', { class: 'input', 'aria-label': T('Base'), style: { maxWidth: '150px' } }, h('option', { value: 'me' }, T('Ma base')), h('option', { value: 'shared' }, T('Partagé'))) : null;
    const createForm = h('form', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' } }, h('div', { style: { flex: '1 1 200px' } }, nameIn), scopeSel, baseSel, h('button', { class: 'btn primary', type: 'submit' }, ico('plus'), T('Créer')));
    createForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      try { const t = await api('POST', '/api/v1/tokens', { body: { name: nameIn.value.trim(), scope: scopeSel.value, base: baseSel?.value || 'me' } }); nameIn.value = ''; showSecret(t); loadTokens(); } catch (ex) { toast(T(ex.message), { err: true }); }
    });
    loadTokens();
    return [
      h('h2', { text: T('Connexion MCP') }),
      note(T('Chaque agent a son propre jeton : tu vois qui a écrit quoi dans l\'historique, et tu peux en couper un sans toucher aux autres.')),
      h('div', { class: 'snippet mcp-easy' },
        h('div', { style: { display: 'flex', alignItems: 'center' } }, h('b', { style: { flex: 1, fontSize: '13.5px' }, text: T('Le plus simple : colle cette adresse dans ton client MCP') }), iconBtn('copy', T('Copier l\'adresse MCP'), () => { navigator.clipboard?.writeText(`${origin}/mcp`).then(() => toast(T('Copié'))); })),
        h('pre', { text: `${origin}/mcp` }),
        h('small', { text: T('Une page de validation s\'ouvre, tu te connectes et tu cliques Autoriser : pas de jeton à copier. Sinon, crée un jeton ci-dessous.') })),
      h('h2', { text: T('Jetons API') }),
      createForm, secretBox, tokensBox,
      h('p', {}, h('a', { href: '/api/v1/openapi.json', target: '_blank', rel: 'noopener' }, T('Documentation OpenAPI de l\'API'))),
      h('h2', { text: T('Captures d\'écran') }), renderPanel(),
    ];
  }
  if (id === 'partages') return sharesSection({ modal, handleAuthError, openPath });
  if (id === 'entre-comptes') return grantsSection({ handleAuthError, openPath });
  if (id === 'securite') {
    const pw = { cur: h('input', { class: 'input', type: 'password', autocomplete: 'current-password', id: 'pw-cur' }), nw: h('input', { class: 'input', type: 'password', autocomplete: 'new-password', id: 'pw-new', minlength: '10' }), code: null };
    const pwCode = otpField({ id: 'pw-code' });
    pw.code = pwCode.input;
    const pwErr = errBox();
    const pwForm = h('form', { style: { maxWidth: '420px' } }, pwErr,
      h('div', { class: 'field' }, h('label', { for: 'pw-cur', text: T('Mot de passe actuel') }), passwordField(pw.cur)),
      h('div', { class: 'field' }, h('label', { for: 'pw-new', text: T('Nouveau mot de passe') }), passwordField(pw.nw), passwordStrength(pw.nw, { min: 10 })),
      h('div', { class: 'field' }, h('label', { for: 'pw-code', text: T('Code à 6 chiffres') }), pwCode),
      h('button', { class: 'btn', type: 'submit' }, ico('password'), T('Changer le mot de passe')));
    pwForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await pwCode.verify(api('POST', '/api/auth/password', { body: { currentPassword: pw.cur.value, newPassword: pw.nw.value, code: pw.code.value.trim() } })); toast(T('Mot de passe changé')); pwForm.reset(); pwErr.classList.add('hidden'); } catch (ex) { showErr(pwErr, ex); }
    });
    return [h('h2', { text: T('Mot de passe') }), pwForm,
      h('h2', { text: T('Appareils connectés') }),
      note(T('« Déconnecter tous les appareils » ferme aussi la session de cet appareil.')),
      h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
        h('button', { class: 'btn', onclick: logout }, ico('logout'), T('Se déconnecter')),
        holdToConfirm({ label: T('Déconnecter tous les appareils'), done: T('Déconnecté'), icon: 'logout', cls: 'btn danger', run: async () => { await api('POST', '/api/auth/logout-all'); setTimeout(() => { location.href = '/'; }, 500); } }))];
  }
  return [
    h('h2', { text: T('Version') }), versionBox(),
    h('h2', { text: T('Raccourcis clavier') }),
    note(T('Les touches s\'enfoncent quand tu tapes le raccourci. Clique sur une ligne pour le lancer.')),
    h('div', { class: 'shortcuts', 'data-shortcuts': '' },
      ...SHORTCUTS().filter((x) => !x.when).map((x) => liveKbd(x))),
    h('h2', { text: T('Aide') }),
    h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
      h('button', { class: 'btn', onclick: () => { go('/'); setTimeout(() => startTour({ force: true, me: state.me, go, newNote: () => newNoteModal() }), 300); } }, ico('compass'), T('Revoir la visite guidée')),
      h('a', { class: 'btn', href: 'https://github.com/gigi74168/agent-base-memory#readme', target: '_blank', rel: 'noopener' }, ico('books'), T('Documentation'))),
    h('h2', { text: T('À propos') }),
    note(T('Agent Base Memory. Icônes Papicons (MIT), police SN Pro (OFL). Tes notes sont de simples fichiers .md dans ton dossier de données.')),
  ];
}
// État des captures d'écran des agents (service « rendu » facultatif) avec un bouton pour tester.
function renderPanel() {
  const line = h('p', { class: 'render-line', 'aria-live': 'polite' });
  const help = h('div', {});
  const btn = h('button', { class: 'btn', type: 'button' }, ico('camera'), T('Tester'));
  const show = (r) => {
    const ok = r.enabled && r.reachable !== false;
    line.replaceChildren(h('span', { class: `badge ${ok && r.reachable ? 'ok' : (r.enabled && r.reachable === false) ? 'err' : ''}`, text: !r.enabled ? T('désactivées') : r.reachable === false ? T('ne répond pas') : r.reachable ? T('prêtes') : T('activées') }), ' ',
      h('span', { text: !r.enabled ? T('Les agents ne peuvent pas encore faire de captures de tes notes et diapos.') : r.reachable === false ? T('Le navigateur de rendu ne répond pas : vérifie que le conteneur « rendu » tourne.') : T('Les agents peuvent faire des captures de tes notes et diapos (outil screenshot du MCP).') }));
    help.replaceChildren(...(r.enabled ? [] : [h('div', { class: 'snippet' }, h('b', { style: { fontSize: '13.5px' }, text: T('Pour les activer, dans le fichier .env puis docker compose up -d :') }), h('pre', { text: 'COMPOSE_PROFILES=captures\nRENDER_URL=http://rendu:9222' }))]));
  };
  const load = (check) => api('GET', `/api/v1/render${check ? '?check=1' : ''}`).then(show).catch(() => show({ enabled: false }));
  btn.addEventListener('click', async () => { btn.disabled = true; try { await load(true); } finally { btn.disabled = false; } });
  load(false);
  return h('div', { class: 'render-box' }, line, help, h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, btn,
    h('a', { class: 'btn ghost', href: 'https://github.com/gigi74168/agent-base-memory/blob/main/docs/captures.md', target: '_blank', rel: 'noopener' }, ico('external-link'), T('Guide des captures'))));
}
function versionBox() {
  const line = h('p', { class: 'version-line' });
  const btn = h('button', { class: 'btn', type: 'button' }, ico('download'), T('Chercher une mise à jour'));
  const show = (v) => {
    if (!v) { line.textContent = ''; return; }
    const parts = [T('Version {v}', { v: v.version })];
    if (!v.enabled) parts.push(T('recherche de mise à jour désactivée (UPDATE_CHECK=false)'));
    else if (v.updateAvailable) parts.push(T('la {v} est disponible', { v: v.latest }));
    else if (v.error) parts.push(T('impossible de vérifier pour l’instant'));
    else if (v.checkedAt) parts.push(T('à jour'));
    line.replaceChildren(h('span', { text: parts.join(' · ') }));
    if (v.updateAvailable) line.append(' ', h('button', { class: 'btn small', type: 'button', onclick: () => updateModal(v) }, T('Comment mettre à jour')));
    btn.hidden = !v.enabled || !isOwner();
  };
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try { const v = await api('POST', '/api/v1/version/check'); state.version = v; show(v); if (v.updateAvailable) { LS.set('abm-update-dismissed', ''); showUpdateBanner(v); } } catch (ex) { toast(T(ex.message), { err: true }); } finally { btn.disabled = false; }
  });
  if (state.version) show(state.version); else api('GET', '/api/v1/version').then((v) => { state.version = v; show(v); }).catch(() => {});
  return h('div', { class: 'version-box' }, line, btn);
}
async function logout() {
  await api('POST', '/api/auth/logout').catch(() => {});
  clearInterval(state.poll); state.es?.close();
  location.href = '/';
}

// ---------- raccourcis clavier ----------
// les raccourcis de l'appli : Réglages › À propos, et la feuille qui s'ouvre en maintenant Ctrl (⌘ sur Mac)
function SHORTCUTS() {
  return [
    { keys: ['mod', 'k'], label: T('Rechercher'), run: () => palette() },
    { keys: ['mod', 'n'], label: T('Nouvelle note'), run: () => newNoteModal() },
    { keys: ['mod', 'j'], label: T('Assistant IA'), run: () => assistant() },
    { keys: ['mod', 'shift', 'o'], label: T('Nouveau chat'), run: () => go('/chat/new') },
    { keys: ['mod', 'g'], label: T('Vue graphe'), run: () => go('/graph') },
    { keys: ['mod', 'b'], label: T('Afficher/masquer les fichiers'), run: () => toggleLeft() },
    { keys: ['mod', 'shift', 'e'], label: T('Explorateur de fichiers'), run: () => go('/browse') },
    { keys: ['mod', 'e'], label: T('Lecture ou modification de la note'), run: () => { if (state.current) toggleMode(); }, when: () => Boolean(state.current) },
    { keys: ['mod', 's'], label: T('Enregistrer tout de suite'), run: () => saveNow(), when: () => Boolean(state.current) },
  ];
}
installShortcutSheet(() => (els.app && document.body.contains(els.app) ? SHORTCUTS() : []));

document.addEventListener('keydown', (e) => {
  if (!els.app || !document.body.contains(els.app)) return;
  const mod = e.ctrlKey || e.metaKey;
  if (!mod || e.defaultPrevented) return;
  const k = e.key.toLowerCase();
  if (k === 'o' && e.shiftKey) { e.preventDefault(); go('/chat/new'); }
  else if (k === 'k' || k === 'o' || k === 'p') { e.preventDefault(); palette(); }
  else if (k === 'n' && !e.shiftKey) { e.preventDefault(); newNoteModal(); }
  else if (k === 'e' && e.shiftKey) { e.preventDefault(); go('/browse'); }
  else if (k === 'e' && state.current) { e.preventDefault(); toggleMode(); }
  else if (k === 's' && state.file?.view?.saver) { e.preventDefault(); state.file.view.saver.save(); }
  else if (k === 'g') { e.preventDefault(); go('/graph'); }
  else if (k === 'j') { e.preventDefault(); assistant(); }
  else if (k === 'b' && !document.activeElement?.classList.contains('editor') && !document.activeElement?.closest?.('.file-editor, .slides-editor, .docx-app')) { e.preventDefault(); toggleLeft(); }
  else if (k === 's') e.preventDefault();
});

// une fois les scripts différés chargés
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
export { splitFrontmatter };
