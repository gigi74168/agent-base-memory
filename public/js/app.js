// Agent Base Memory : interface web (sans framework).
import { T, LANG } from './i18n.js';
import { renderOnboarding, onboardingPending, langPicker, templatePicker, applyTemplate, remotePanel } from './onboarding.js';
import { startTour } from './tour.js';
import { api, ApiError, enc, notes as notesApi, files as filesApi } from './api.js';
import { kindOf, KINDS, TEXT_KINDS, join as joinPath } from './editors/common.js';
import { renderMarkdown, makeResolver, toggleTask, splitFrontmatter } from './md.js';

// ---------- petits outils ----------
import { $, ico, h, iconBtn, debounce, isMobile, fmtDate, fmtSize, LS, toast, downloadBlob, passwordField } from './ui.js';
import { popover, contextMenu } from './editors/common.js';
const stripMd = (p) => p.replace(/\.md$/i, '');
const isSlides = (p) => /\.slides\.md$/i.test(p);
const displayName = (p) => p.split('/').pop().replace(/\.slides\.md$/i, '').replace(/\.md$/i, '');
export { toast };

// ---------- thèmes ----------
export const THEMES = [
  { id: 'obsidian', name: 'Obsidian', c: ['#0d0b11', '#121016', '#a78bfa', '#e8e4f0'] },
  { id: 'paul', name: 'Paul', c: ['#0d0d0d', '#141414', '#ff9500', '#f5f5f7'] },
  { id: 'basique', name: 'Basique', c: ['#f4f5f7', '#ffffff', '#3b6ef5', '#1d1f24'] },
  { id: 'oled', name: 'OLED', c: ['#000000', '#000000', '#e5e5e5', '#d4d4d4'] },
  { id: 'github', name: 'GitHub', c: ['#010409', '#0d1117', '#2f81f7', '#e6edf3'] },
  { id: 'galet', name: 'Galet', c: ['#161816', '#1b1d1b', '#a3c498', '#e7e9e3'] },
];
function setTheme(id) {
  document.documentElement.dataset.theme = id;
  try { localStorage.setItem('abm-theme', id); } catch { /* rien */ }
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  $('meta[name="theme-color"]')?.setAttribute('content', bg || '#121016');
  if (state.graph) refreshGraphColors();
}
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

async function route() {
  closeDrawers();
  const p = decodeURIComponent(location.pathname);
  if (state.current?.dirty) await saveNow();
  if (state.file) { const f = state.file; state.file = null; await f.view?.destroy(); }
  if (p.startsWith('/note/')) return openNote(p.slice(6));
  state.current = null;
  if (p.startsWith('/file/')) return openFile(p.slice(6));
  if (p === '/graph') return showGraph();
  if (p === '/search') return showSearch(new URLSearchParams(location.search));
  if (p === '/settings') return showSettings();
  return showHome();
}

// ---------- démarrage ----------
async function boot() {
  // page de rendu pour les captures d'écran des agents : seulement le contenu
  if (location.pathname === '/render') return (await import('./render.js')).renderPage();
  setTheme(document.documentElement.dataset.theme || 'obsidian');
  let st;
  try { st = await api('GET', '/api/auth/status'); } catch { st = null; }
  if (!st) return renderFatal();
  if (!st.configured) return renderOnboarding(onboardingCtx({ notes: st.notes || 0 }));
  if (!st.loggedIn) return renderLogin();
  if (onboardingPending()) return renderOnboarding(onboardingCtx({ resumeRemote: true }));
  await startApp();
}
function onboardingCtx(extra) {
  return { THEMES, setTheme, themeGrid, startApp, startTour: () => startTour({ force: true }), ...extra };
}
function renderFatal() {
  $('#root').replaceChildren(h('div', { class: 'auth-screen' }, h('div', { class: 'auth-card' },
    h('h1', { text: T('Serveur injoignable') }), h('p', { class: 'sub', text: T('Vérifie que le conteneur tourne, puis recharge la page.') }),
    h('button', { class: 'btn primary', onclick: () => location.reload() }, T('Réessayer')))));
}

// ---------- installation (1re fois) ----------
function authShell(...kids) {
  const card = h('form', { class: 'auth-card', autocomplete: 'on' }, h('img', { class: 'auth-logo', src: '/img/logo.svg', alt: '' }), ...kids);
  $('#root').replaceChildren(h('div', { class: 'auth-screen' }, card));
  return card;
}
function errBox() { return h('div', { class: 'msg err hidden', role: 'alert' }); }
function showErr(box, e) { box.textContent = T(e?.message || String(e)); box.classList.remove('hidden'); box.style.animation = 'none'; void box.offsetWidth; box.style.animation = ''; }

function renderLogin() {
  const err = errBox();
  const userIn = h('input', { class: 'input', id: 'username', name: 'username', required: true, autocomplete: 'username', autocapitalize: 'none' });
  const passIn = h('input', { class: 'input', id: 'password', name: 'password', type: 'password', required: true, autocomplete: 'current-password' });
  const code = h('input', { class: 'input code-input', id: 'code', name: 'code', inputmode: 'numeric', pattern: '[0-9]{6}', maxlength: '6', autocomplete: 'one-time-code', required: true, placeholder: '000000' });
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
    h('div', { class: 'field' }, h('label', { for: 'code', text: T('Code à 6 chiffres') }), code),
    h('label', { class: 'remember-row', for: 'remember' }, remember, h('span', { text: T('Rester connecté') })),
    btn,
  );
  userIn.focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    btn.disabled = true;
    try {
      await api('POST', '/api/auth/login', { body: { username: userIn.value.trim(), password: passIn.value, code: code.value.trim(), remember: remember.checked } });
      try { localStorage.setItem('abm.remember', remember.checked ? '1' : '0'); } catch {}
      // Connexion demandée par un client MCP (OAuth) : on retourne sur sa page de validation.
      const next = new URLSearchParams(location.search).get('next');
      if (next && /^\/oauth\/authorize\?/.test(next)) { location.replace(next); return; }
      await startApp();
    } catch (ex) { showErr(err, ex); code.value = ''; } finally { btn.disabled = false; }
  });
}

// ---------- coquille de l'appli ----------
let els = {};
async function startApp() {
  if (['/login', '/setup'].includes(location.pathname)) history.replaceState({}, '', '/');
  const left = h('aside', { class: 'sidebar left', 'aria-label': T('Fichiers'), 'data-tour': 'files' },
    h('div', { class: 'side-head' }, h('h2', { text: T('Fichiers') }),
      iconBtn('plus', T('Nouveau…'), (e) => newMenu(e.currentTarget), { 'data-tour': 'new' }),
      iconBtn('upload', T('Importer des fichiers'), () => importFiles()),
      iconBtn('gears', T('Réglages'), () => { closeDrawers(); go('/settings'); }, { class: 'icon-btn only-mobile' }),
      iconBtn('cross', T('Fermer'), () => closeDrawers(), { class: 'icon-btn only-mobile' })),
    h('div', { class: 'side-body' }, h('ul', { class: 'tree', id: 'tree', role: 'tree' })));
  const right = h('aside', { class: 'sidebar right', 'aria-label': T('Liens') },
    h('div', { class: 'side-head' }, h('h2', { text: T('Liens') }), iconBtn('cross', T('Fermer le panneau'), () => (els.app.classList.contains('right-open') ? closeDrawers() : toggleRight()))),
    h('div', { class: 'side-body', id: 'right-body' }));
  const main = h('main', { class: 'main', id: 'main' });
  const ribbon = h('nav', { class: 'ribbon', 'aria-label': T('Menu') },
    h('img', { class: 'logo', src: '/img/logo.svg', alt: T('Accueil'), style: { cursor: 'pointer' }, onclick: () => go('/') }),
    iconBtn('sidebar', T('Afficher/masquer les fichiers (Ctrl+B)'), () => toggleLeft()),
    iconBtn('search', T('Rechercher (Ctrl+K)'), () => palette(), { 'data-tour': 'search' }),
    iconBtn('compass', T('Vue graphe (Ctrl+G)'), () => go('/graph'), { 'data-nav': 'graph', 'data-tour': 'graph' }),
    iconBtn('plus', T('Nouveau… (Ctrl+N : note)'), (e) => newMenu(e.currentTarget)),
    h('div', { class: 'spacer' }),
    iconBtn('palette', T('Changer de thème'), () => cycleTheme()),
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
  installSwipe(app);
  installContextMenus();
  try { await loadIndex(); } catch (e) { return handleAuthError(e); }
  const st = await api('GET', '/api/v1/status').catch(() => null);
  state.revision = st?.revision ?? null;
  clearInterval(state.poll);
  state.poll = setInterval(pollStatus, 5000);
  route();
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
  setTheme(next.id);
  toast(T('Thème {name}', { name: next.name }));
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
  if (e instanceof ApiError && e.status === 401) { clearInterval(state.poll); renderLogin(); return true; }
  toast(T(e.message || 'Erreur'), { err: true });
  return false;
}

async function pollStatus() {
  if (document.hidden) return;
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
      if (fresh.version !== c.version) {
        if (c.mode === 'edit' && document.activeElement?.classList.contains('editor')) {
          showConflict(fresh, T('Cette note a été modifiée ailleurs (agent ou disque).'));
        } else { c.data = fresh; c.content = fresh.content; c.version = fresh.version; renderNoteBody(); renderRightPanel(); }
      }
    } catch (e) { if (e.status === 404) { toast(T('La note a été supprimée ou déplacée.')); go('/'); } }
  } else if (state.route === 'graph') loadGraphData();
  else if (state.route === 'home') showHome();
}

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
      const b = h('button', { class: `tree-item${n.path === activePath ? ' active' : ''}${n.isFile ? ' is-file' : ''}`, type: 'button', role: 'treeitem', 'data-path': n.path, 'data-ctx-path': n.path, 'data-kind': k, title: n.path, onclick: () => openPath(n.path) },
        ico(KINDS[k]?.icon || 'paper', 'ic-s'), h('span', { text: n.isFile ? n.name : displayName(n.path) }));
      items.push(h('li', {}, b));
    }
    return items;
  };
  const items = make(buildTree());
  els.tree.replaceChildren(...(items.length ? items : [h('li', { class: 'empty', text: T('Aucune note pour l\'instant.') })]));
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
    iconBtn('menu', T('Fichiers'), () => toggleLeft(), { class: 'icon-btn' }), ...kids);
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

function showHome() {
  state.route = 'home'; setNav('home'); document.title = 'Agent Base Memory';
  renderRightPanel();
  const recent = [...state.notes, ...state.files.filter((f) => f.kind !== 'image').map((f) => ({ ...f, title: f.name, isFile: true }))].sort((a, b) => b.mtime.localeCompare(a.mtime)).slice(0, 8);
  const body = h('div', { class: 'doc stagger' },
    h('div', { class: 'home-hero' }, h('img', { src: '/img/logo.svg', alt: '' }), h('h1', { text: T('Ta mémoire') }), h('p', { text: T('Les notes que toi et tes agents partagez.') })),
    h('div', { class: 'stats' },
      h('div', { class: 'stat' }, h('b', { text: state.notes.length }), h('span', { text: T('notes') })),
      h('div', { class: 'stat' }, h('b', { text: state.files.filter((f) => f.kind !== 'image').length }), h('span', { text: T('fichiers') })),
      h('div', { class: 'stat' }, h('b', { text: state.images.length }), h('span', { text: T('images') })),
      h('div', { class: 'stat' }, h('b', { text: state.tags.length }), h('span', { text: T('tags') }))),
    h('div', { class: 'search-box', style: { marginBottom: '22px' } }, ico('search'),
      h('input', { class: 'input', placeholder: T('Rechercher dans les notes…'), type: 'search', onkeydown: (e) => { if (e.key === 'Enter' && e.target.value.trim()) go(`/search?q=${encodeURIComponent(e.target.value.trim())}`); } })),
    recent.length ? h('h3', { text: T('Modifiées récemment') }) : h('div', { class: 'empty' }, T('Commence par créer une note, ou demande à un agent d\'en écrire une.')),
    h('div', { class: 'grid-cards' }, recent.map((n) => h('button', { class: 'result', type: 'button', 'data-ctx-path': n.path, onclick: () => openPath(n.path) },
      h('b', {}, ico(KINDS[n.isFile ? n.kind : (isSlides(n.path) ? 'slides' : 'note')]?.icon || 'paper', 'ic-s'), ` ${n.title}`), h('div', { class: 'path', text: `${n.folder || T('racine')} · ${fmtDate(n.mtime)}` })))),
    state.tags.length ? h('h3', { text: T('Tags') }) : null,
    state.tags.length ? h('div', { class: 'chips', style: { padding: 0 } }, state.tags.slice(0, 40).map((t) => h('button', { class: 'chip', onclick: () => go(`/search?tag=${encodeURIComponent(t.tag)}`) }, `#${t.tag} · ${t.count}`))) : null,
    h('div', { class: 'new-row' },
      h('button', { class: 'btn primary', onclick: () => newNoteModal() }, ico('plus'), T('Nouvelle note')),
      ...['document', 'sheet', 'slides', 'code'].map((k) => h('button', { class: 'btn', onclick: () => newFileModal(k) }, ico(KINDS[k].icon, 'ic-s'), KINDS[k].label)),
      h('button', { class: 'btn ghost', onclick: () => importFiles() }, ico('upload', 'ic-s'), T('Importer'))));
  setView(topbar(h('div', { class: 'crumbs' }, h('b', { text: T('Accueil') })),
    iconBtn('gears', T('Réglages'), () => go('/settings'), { class: 'icon-btn only-mobile', 'data-nav': 'settings' })), h('div', { class: 'view' }, body));
}

// ---------- note ----------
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
  setView(topbar(crumbs, saveState, modeBtn, linksBtn, more), h('div', { class: 'view', id: 'note-view' }));
  renderNoteBody();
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
  const ta = h('textarea', { class: 'editor', spellcheck: 'true', 'aria-label': T('Contenu de la note'), autocapitalize: 'sentences' });
  ta.value = c.content;
  const preview = h('div', { class: 'preview-pane' });
  const updatePreview = debounce(() => { preview.replaceChildren(h('div', { class: 'doc' }, renderedDoc(ta.value, c.path))); }, 250);
  const split = LS.get('abm-split', false) && !isMobile();
  const wrap = h('div', { class: 'editor-wrap' }, editorToolbar(ta, () => { LS.set('abm-split', !LS.get('abm-split', false)); renderNoteBody(); }), ta);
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

function editorToolbar(ta, toggleSplit) {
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
  const tb = (label, title, fn, extra = {}) => h('button', { class: 'icon-btn', type: 'button', title, 'aria-label': title, onmousedown: (e) => e.preventDefault(), onclick: fn, ...extra }, label);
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
      menuItem('clock', T('Historique des versions'), () => { close(); historyModal(c.path); }),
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
  const close = () => { overlay.remove(); box.remove(); document.removeEventListener('keydown', onKey, true); prevFocus?.focus?.({ preventScroll: true }); };
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  overlay.addEventListener('click', close);
  document.addEventListener('keydown', onKey, true);
  if (title) box.append(h('h3', { text: title }));
  box.append(...[build(close)].flat().filter(Boolean));
  document.body.append(overlay, box);
  setTimeout(() => box.querySelector('input:not([type=hidden]), button.primary, button')?.focus(), 30);
  return close;
}
function formModal(title, fields, submitLabel, onSubmit, { danger = false } = {}) {
  modal(title, (close) => {
    const err = errBox();
    const inputs = fields.map((f) => h('input', { class: 'input', id: `f-${f.name}`, name: f.name, value: f.value || '', placeholder: f.placeholder || '', list: f.list || null, autocomplete: 'off', autocapitalize: 'off' }));
    const btn = h('button', { class: `btn ${danger ? 'danger' : 'primary'}`, type: 'submit' }, submitLabel);
    const form = h('form', {},
      err,
      fields.map((f, i) => h('div', { class: 'field' }, f.label ? h('label', { for: `f-${f.name}`, text: f.label }) : null, inputs[i])),
      fields.find((f) => f.list) ? h('datalist', { id: 'dl-folders' }, state.folders.map((x) => h('option', { value: x }))) : null,
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, T('Annuler')), btn));
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); btn.disabled = true;
      try { await onSubmit(Object.fromEntries(fields.map((f, i) => [f.name, inputs[i].value.trim()]))); close(); } catch (ex) { showErr(err, ex); } finally { btn.disabled = false; }
    });
    return form;
  });
}

function currentFolder() {
  if (state.file) return state.file.path.includes('/') ? state.file.path.slice(0, state.file.path.lastIndexOf('/')) : '';
  return state.current?.data?.folder || '';
}
function newNoteModal(folder = null) {
  formModal(T('Nouvelle note'), [
    { name: 'title', label: T('Titre'), placeholder: T('Ma nouvelle note') },
    { name: 'folder', label: T('Dossier (vide = racine)'), value: folder ?? currentFolder(), list: 'dl-folders', placeholder: T('projets/idées') },
  ], T('Créer'), async ({ title, folder: f }) => {
    if (!title) throw new Error(T('Donne un titre à la note.'));
    await createNote(f ? `${f.replace(/\/+$/, '')}/${title}` : title, { title, edit: true });
  });
}
function newFolderModal() {
  formModal(T('Nouveau dossier'), [{ name: 'folder', label: T('Nom du dossier'), placeholder: 'projets/2027' }], T('Créer'), async ({ folder }) => {
    if (!folder) throw new Error(T('Donne un nom au dossier.'));
    // un dossier vide n'a pas d'existence dans les notes : on y crée une première note
    await createNote(`${folder.replace(/\/+$/, '')}/${T('Sans titre')}`, { title: T('Sans titre'), edit: true });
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
    h('p', { text: T('« {name} » sera supprimée. Si l\'historique Git est activé, tu peux encore la récupérer depuis le dossier.', { name: stripMd(path) }) }),
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost', onclick: close }, T('Annuler')),
      h('button', { class: 'btn primary', style: { background: 'var(--danger)' }, onclick: async () => {
        try {
          await notesApi.remove(path);
          const here = state.current?.path === path;
          if (here) state.current = null;
          await loadIndex(); close();
          if (here) go('/');
          toast(T('Note supprimée'));
        } catch (e) { toast(T(e.message), { err: true }); }
      } }, ico('trash'), T('Supprimer'))),
  ]);
}
async function historyModal(path, load = notesApi.history) {
  let hist = [];
  try { hist = await load(path); } catch (e) { return toast(T(e.message), { err: true }); }
  modal(T('Historique'), () => h('div', { class: 'palette-list' },
    hist.length ? hist.map((x) => h('div', { class: 'palette-item' }, ico('clock', 'ic-s'), h('span', { text: x.message || T('modification') }), h('small', { text: `${x.author || '?'} · ${fmtDate(x.date)}` })))
      : h('div', { class: 'empty', text: T('Pas d\'historique (Git désactivé ou note jamais modifiée).') })));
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
    h('p', { text: T('« {path} » sera supprimé. Si l\'historique Git est activé, tu peux encore le récupérer depuis le dossier.', { path }) }),
    h('div', { class: 'actions' }, h('button', { class: 'btn ghost', onclick: close }, T('Annuler')),
      h('button', { class: 'btn primary', style: { background: 'var(--danger)' }, onclick: async () => {
        try {
          if (state.file?.path === path) { state.file.view?.saver?.schedule.cancel(); if (state.file.view?.saver) state.file.view.saver.dirty = false; }
          await filesApi.remove(path); await loadIndex(); close();
          if (state.file?.path === path) go('/');
          toast(T('Fichier supprimé'));
        } catch (e) { toast(T(e.message), { err: true }); }
      } }, ico('trash'), T('Supprimer'))),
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
    { label: T('Télécharger'), icon: 'download', run: () => downloadPath(path) },
    isNote || TEXT_KINDS.has(kind) ? { label: T('Historique des versions'), icon: 'clock', run: () => historyModal(path, isNote ? notesApi.history : filesApi.history) } : null,
    isNote ? { label: T('Voir dans le graphe'), icon: 'compass', run: () => go(`/graph?center=${encodeURIComponent(path)}`) } : null,
    '-',
    { label: T('Supprimer'), icon: 'trash', danger: true, run: () => (isNote ? deleteNoteModal(path) : deleteFileModal(path)) },
  ];
}
function folderMenuItems(dir) {
  return [
    { label: T('Nouvelle note ici'), icon: 'paper', run: () => newNoteModal(dir) },
    { label: T('Nouveau document ici'), icon: KINDS.document.icon, run: () => newFileModal('document', dir) },
    { label: T('Nouveau tableur ici'), icon: KINDS.sheet.icon, run: () => newFileModal('sheet', dir) },
    { label: T('Nouvelle présentation ici'), icon: KINDS.slides.icon, run: () => newFileModal('slides', dir) },
    { label: T('Importer des fichiers ici'), icon: 'upload', run: () => importFiles(dir) },
    '-',
    { label: T('Copier le chemin du dossier'), icon: 'copy', run: () => { navigator.clipboard?.writeText(dir); toast(T('Chemin copié')); } },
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
    { label: T('Code ou texte'), icon: KINDS.code.icon, hint: '.js, .py, .txt…', run: () => newFileModal('code') },
    '-',
    { label: T('Dossier'), icon: 'folder', run: () => newFolderModal() },
    { label: T('Importer des fichiers'), icon: 'upload', hint: T('Word, Excel…'), run: () => importFiles() },
  ]);
}
function newFileModal(kind, folder = null) {
  const isCode = kind === 'code';
  formModal(`Nouveau : ${KINDS[kind].label.toLowerCase()}`, [
    { name: 'title', label: isCode ? T('Nom du fichier (avec l\'extension)') : T('Titre'), placeholder: isCode ? 'script.py' : `Mon ${kind === 'sheet' ? 'tableau' : kind === 'slides' ? 'diaporama' : 'document'}` },
    { name: 'folder', label: T('Dossier (vide = racine)'), value: folder ?? currentFolder(), list: 'dl-folders', placeholder: T('projets/idées') },
  ], T('Créer'), async ({ title, folder }) => {
    if (!title) throw new Error(T('Donne un nom.'));
    if (/[\\/]/.test(title)) throw new Error(T('Le nom ne doit pas contenir de / (utilise le champ Dossier).'));
    const { newDocumentHtml } = await import('./editors/doc.js');
    const { newSlidesMd } = await import('./editors/slides.js');
    let name = title, content = '';
    if (kind === 'document') { name = `${title}.html`; content = newDocumentHtml(title); }
    else if (kind === 'sheet') { name = `${title}.csv`; content = '﻿Colonne A;Colonne B;Colonne C\n'; }
    else if (kind === 'slides') { name = `${title}.slides.md`; content = newSlidesMd(title); }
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
function importFiles(folder = null) {
  const input = h('input', { type: 'file', multiple: true, class: 'hidden' });
  input.addEventListener('change', async () => {
    const list = [...input.files];
    input.remove();
    if (!list.length) return;
    const dest = folder ?? currentFolder();
    let last = null, ok = 0;
    toast(T('Import en cours ({n})…', { n: list.length }), { ms: 1500 });
    for (const f of list) {
      try {
        const target = joinPath(dest, f.name);
        if (/\.md$/i.test(f.name)) last = (await notesApi.create(target, await f.text())).path;
        else last = (await filesApi.upload(target, f)).path;
        ok++;
      } catch (e) { toast(`${f.name} : ${T(e.message)}`, { err: true, ms: 5000 }); }
    }
    await loadIndex();
    if (ok) { toast(T('Fichiers importés : {n}', { n: ok })); if (last) openPath(last); }
  });
  document.body.append(input);
  input.click();
}

// ---------- palette rapide (Ctrl+K) ----------
function palette() {
  const commands = [
    { label: T('Nouvelle note'), icon: 'plus', run: () => newNoteModal() },
    ...['document', 'sheet', 'slides', 'code'].map((k) => ({ label: `Nouveau : ${KINDS[k].label.toLowerCase()}`, icon: KINDS[k].icon, run: () => newFileModal(k) })),
    { label: T('Importer des fichiers'), icon: 'upload', run: () => importFiles() },
    { label: T('Vue graphe'), icon: 'compass', run: () => go('/graph') },
    { label: T('Recherche plein texte'), icon: 'search', run: () => go('/search') },
    { label: T('Réglages'), icon: 'gears', run: () => go('/settings') },
    ...THEMES.map((t) => ({ label: T('Thème : {name}', { name: t.name }), icon: 'palette', run: () => { setTheme(t.id); toast(T('Thème {name}', { name: t.name })); } })),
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
  if (!top) return cssVar('--accent') || '#a78bfa';
  let hsh = 0; for (const ch of top) hsh = (hsh * 31 + ch.charCodeAt(0)) >>> 0;
  const light = cssVar('--bg').startsWith('#f') || cssVar('--bg') === '#ffffff';
  return `hsl(${FOLDER_HUES[hsh % FOLDER_HUES.length]} 70% ${light ? 45 : 66}%)`;
}
function nodeColor(n) {
  if (n.type === 'missing') return cssVar('--text-3');
  if (n.type === 'tag') return cssVar('--warn') || '#e5a50a';
  return folderColor(n.folder);
}
function makeGraph(el, { onClick, labels = 'hover', small = false } = {}) {
  if (!window.ForceGraph) { el.append(h('div', { class: 'empty', text: T('Graphe indisponible.') })); return null; }
  let hover = null; const neighbors = new Map();
  const g = window.ForceGraph()(el)
    .backgroundColor('rgba(0,0,0,0)')
    .nodeId('id')
    .nodeRelSize(small ? 3 : 4)
    .nodeVal((n) => 1 + Math.sqrt(n.degree || 0) * (small ? 0.8 : 1.6))
    .linkColor(() => cssVar('--border'))
    .linkWidth((l) => (hover && (l.source.id === hover.id || l.target.id === hover.id) ? 2 : 1))
    .linkDirectionalParticles((l) => (hover && (l.source.id === hover.id || l.target.id === hover.id) ? 2 : 0))
    .linkDirectionalParticleWidth(2)
    .cooldownTicks(small ? 80 : 200)
    .d3VelocityDecay(0.3)
    .enableNodeDrag(!small)
    .onNodeHover((n) => { hover = n; el.style.cursor = n ? 'pointer' : ''; })
    .onNodeClick((n) => onClick?.(n))
    .nodeCanvasObject((n, ctx, scale) => {
      const r = Math.sqrt(1 + Math.sqrt(n.degree || 0) * (small ? 0.8 : 1.6)) * (small ? 3 : 4);
      const dim = hover && hover !== n && !(neighbors.get(hover.id)?.has(n.id));
      ctx.globalAlpha = dim ? 0.18 : 1;
      ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, 2 * Math.PI);
      ctx.fillStyle = n.center ? cssVar('--accent') : nodeColor(n);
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
    .nodePointerAreaPaint((n, color, ctx) => { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(n.x, n.y, 8, 0, 2 * Math.PI); ctx.fill(); });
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
function refreshGraphColors() { /* les couleurs sont lues à chaque image : rien à faire */ }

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

const graphOpts = { unresolved: LS.get('abm-g-unresolved', true), tags: LS.get('abm-g-tags', false), orphans: LS.get('abm-g-orphans', true), filter: '' };
async function showGraph() {
  state.route = 'graph'; setNav('graph'); document.title = T('Graphe · Mémoire');
  renderRightPanel();
  const center = new URLSearchParams(location.search).get('center');
  const el = h('div', { class: 'graph-view', id: 'graph' });
  const check = (key, label) => h('label', {}, h('input', { type: 'checkbox', checked: graphOpts[key], onchange: (e) => { graphOpts[key] = e.target.checked; LS.set(`abm-g-${key}`, e.target.checked); loadGraphData(); } }), label);
  const filter = h('input', { class: 'input', type: 'search', placeholder: T('Filtrer (titre, dossier, tag)…'), value: graphOpts.filter, oninput: debounce((e) => { graphOpts.filter = e.target.value; loadGraphData(); }, 200) });
  const tools = h('div', { class: `graph-tools${LS.get('abm-g-tools', !isMobile()) ? '' : ' hidden'}` }, filter, check('unresolved', T('Notes pas encore créées')), check('tags', T('Afficher les tags')), check('orphans', T('Notes sans lien')),
    h('button', { class: 'btn', onclick: () => state.graph?.zoomToFit(500, 40) }, T('Recentrer')));
  const toggleTools = iconBtn('filter', T('Filtres'), () => { tools.classList.toggle('hidden'); LS.set('abm-g-tools', !tools.classList.contains('hidden')); });
  setView(topbar(h('div', { class: 'crumbs' }, h('b', { text: center ? T('Graphe autour de {name}', { name: stripMd(center.split('/').pop()) }) : T('Graphe') })), toggleTools,
    center ? iconBtn('arrow-left', T('Tout le graphe'), () => go('/graph')) : null), el, tools, h('div', { class: 'graph-legend', id: 'graph-legend' }));
  state.graph = makeGraph(el, { onClick: (n) => { if (n.type === 'note') go(noteUrl(n.id)); else if (n.type === 'tag') go(`/search?tag=${encodeURIComponent(n.id.slice(4))}`); else if (n.type === 'missing') createNote(n.title).catch((e) => toast(T(e.message), { err: true })); } });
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
  if (first) g.onEngineStop(() => { if (!g.__fitted) { g.__fitted = true; g.zoomToFit(500, 50); } });
  const tops = [...new Set(nodes.filter((n) => n.type === 'note').map((n) => (n.folder || '').split('/')[0]))].slice(0, 8);
  const legend = $('#graph-legend');
  if (legend) legend.replaceChildren(h('div', { text: `${nodes.filter((n) => n.type === 'note').length} notes · ${links.length} liens` }),
    ...tops.map((t) => h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } }, h('i', { style: { width: '8px', height: '8px', borderRadius: '50%', background: folderColor(t), display: 'inline-block' } }), t || T('racine'))));
}

// ---------- réglages ----------
function themeGrid() {
  const themes = h('div', { class: 'themes' }, THEMES.map((t) => {
    const card = h('button', { class: `theme-card${document.documentElement.dataset.theme === t.id ? ' on' : ''}`, type: 'button', 'data-theme-id': t.id, 'aria-pressed': String(document.documentElement.dataset.theme === t.id), onclick: () => {
      setTheme(t.id); themes.querySelectorAll('.theme-card').forEach((x) => { x.classList.toggle('on', x === card); x.setAttribute('aria-pressed', String(x === card)); });
    } },
    h('div', { class: 'preview' }, h('i', { style: { background: t.c[0] } }), h('div', { class: 'pv-main', style: { background: t.c[1] } },
      h('b', { style: { background: t.c[3], width: '70%', opacity: '.85' } }), h('b', { style: { background: t.c[3], width: '45%', opacity: '.4' } }), h('b', { style: { background: t.c[2], width: '30%' } }))),
    h('div', { class: 'name', text: t.name }));
    return card;
  }));
  return themes;
}
async function showSettings() {
  state.route = 'settings'; setNav('settings'); document.title = T('Réglages · Mémoire');
  renderRightPanel();
  const themes = themeGrid();
  const tokensBox = h('div', {});
  const secretBox = h('div', {});
  const tplPicker = templatePicker('agent');
  const structureBox = h('div', {},
    h('p', { class: 'empty', style: { padding: 0 }, text: T('Ajoute les dossiers et notes de départ d\'une structure. Rien n\'est remplacé ni supprimé.') }),
    tplPicker.el,
    h('button', { class: 'btn', type: 'button', onclick: async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      try { await applyTemplate(tplPicker.value()); await loadIndex(); renderTree(); } catch (ex) { toast(T(ex.message), { err: true }); } finally { b.disabled = false; }
    } }, ico('folder'), T('Ajouter cette structure')));
  const origin = location.origin;
  const loadTokens = async () => {
    let list = [];
    try { list = (await api('GET', '/api/v1/tokens')).tokens; } catch (e) { return handleAuthError(e); }
    tokensBox.replaceChildren(...(list.length ? list.map((t) => h('div', { class: 'token-row' },
      ico('bolt'), h('div', { class: 'meta' }, h('b', { text: t.name }), h('small', { text: `${t.prefix || 'abm_'}… · ${T('créé le {date}', { date: fmtDate(t.createdAt) })}${t.lastUsedAt ? ` · ${T('utilisé le {date}', { date: fmtDate(t.lastUsedAt) })}` : ''}` })),
      t.via === 'oauth' ? h('span', { class: 'badge', text: T('connecté'), title: T('Ajouté par la page de validation (OAuth)') }) : null,
      h('span', { class: 'badge', text: t.scope === 'read' ? T('lecture') : T('écriture') }),
      iconBtn('trash', T('Révoquer {name}', { name: t.name }), () => modal(T('Révoquer ce jeton ?'), (close) => [
        h('p', { text: T('L\'agent « {name} » n\'aura plus accès.', { name: t.name }) }),
        h('div', { class: 'actions' }, h('button', { class: 'btn ghost', onclick: close }, T('Annuler')),
          h('button', { class: 'btn primary', style: { background: 'var(--danger)' }, onclick: async () => { await api('DELETE', `/api/v1/tokens/${encodeURIComponent(t.id)}`); close(); loadTokens(); toast(T('Jeton révoqué')); } }, T('Révoquer'))),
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
  const createForm = h('form', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' } }, h('div', { style: { flex: '1 1 200px' } }, nameIn), scopeSel, h('button', { class: 'btn primary', type: 'submit' }, ico('plus'), T('Créer')));
  createForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { const t = await api('POST', '/api/v1/tokens', { body: { name: nameIn.value.trim(), scope: scopeSel.value } }); nameIn.value = ''; showSecret(t); loadTokens(); } catch (ex) { toast(T(ex.message), { err: true }); }
  });
  const pw = { cur: h('input', { class: 'input', type: 'password', autocomplete: 'current-password', id: 'pw-cur' }), nw: h('input', { class: 'input', type: 'password', autocomplete: 'new-password', id: 'pw-new', minlength: '10' }), code: h('input', { class: 'input', inputmode: 'numeric', maxlength: '6', autocomplete: 'one-time-code', id: 'pw-code' }) };
  const pwErr = errBox();
  const pwForm = h('form', { style: { maxWidth: '420px' } }, pwErr,
    h('div', { class: 'field' }, h('label', { for: 'pw-cur', text: T('Mot de passe actuel') }), passwordField(pw.cur)),
    h('div', { class: 'field' }, h('label', { for: 'pw-new', text: T('Nouveau mot de passe') }), passwordField(pw.nw)),
    h('div', { class: 'field' }, h('label', { for: 'pw-code', text: T('Code à 6 chiffres') }), pw.code),
    h('button', { class: 'btn', type: 'submit' }, ico('password'), T('Changer le mot de passe')));
  pwForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api('POST', '/api/auth/password', { body: { currentPassword: pw.cur.value, newPassword: pw.nw.value, code: pw.code.value.trim() } }); toast(T('Mot de passe changé')); pwForm.reset(); pwErr.classList.add('hidden'); } catch (ex) { showErr(pwErr, ex); }
  });
  setView(topbar(h('div', { class: 'crumbs' }, h('b', { text: T('Réglages') }))),
    h('div', { class: 'view' }, h('div', { class: 'doc settings' },
      h('h2', { text: T('Thème') }), themes,
      h('h2', { text: T('Langue') }), langPicker(),
      h('h2', { text: T('Structure de la mémoire') }), structureBox,
      h('h2', { text: T('Accès depuis Internet (Cloudflare)') }), remotePanel(),
      h('h2', { text: T('Agents IA (jetons API et MCP)') }),
      h('p', { class: 'empty', style: { padding: 0 }, text: T('Chaque agent a son propre jeton : tu vois qui a écrit quoi dans l\'historique, et tu peux en couper un sans toucher aux autres.') }),
      h('div', { class: 'snippet mcp-easy' },
        h('div', { style: { display: 'flex', alignItems: 'center' } }, h('b', { style: { flex: 1, fontSize: '13.5px' }, text: T('Le plus simple : colle cette adresse dans ton client MCP') }), iconBtn('copy', T('Copier l\'adresse MCP'), () => { navigator.clipboard?.writeText(`${origin}/mcp`).then(() => toast(T('Copié'))); })),
        h('pre', { text: `${origin}/mcp` }),
        h('small', { text: T('Une page de validation s\'ouvre, tu te connectes et tu cliques Autoriser : pas de jeton à copier. Sinon, crée un jeton ci-dessous.') })),
      createForm, secretBox, tokensBox,
      h('p', {}, h('a', { href: '/api/v1/openapi.json', target: '_blank', rel: 'noopener' }, T('Documentation OpenAPI de l\'API'))),
      h('h2', { text: T('Sécurité') }), pwForm,
      h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '18px' } },
        h('button', { class: 'btn', onclick: logout }, ico('logout'), T('Se déconnecter')),
        h('button', { class: 'btn danger', onclick: async () => { await api('POST', '/api/auth/logout-all'); location.href = '/'; } }, T('Déconnecter tous les appareils'))),
      h('h2', { text: T('Aide') }),
      h('button', { class: 'btn', onclick: () => { go('/'); setTimeout(() => startTour({ force: true }), 300); } }, ico('compass'), T('Revoir la visite guidée')),
      h('h2', { text: T('À propos') }),
      versionBox(),
      h('p', { class: 'empty', style: { padding: 0 } }, T('Agent Base Memory. Icônes Papicons (MIT), police SN Pro (OFL). Tes notes sont de simples fichiers .md dans ton dossier de données.')))));
  loadTokens();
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
    btn.hidden = !v.enabled;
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
  clearInterval(state.poll);
  location.href = '/';
}

// ---------- raccourcis clavier ----------
document.addEventListener('keydown', (e) => {
  if (!els.app || !document.body.contains(els.app)) return;
  const mod = e.ctrlKey || e.metaKey;
  if (!mod || e.defaultPrevented) return;
  const k = e.key.toLowerCase();
  if (k === 'k' || k === 'o' || k === 'p') { e.preventDefault(); palette(); }
  else if (k === 'n' && !e.shiftKey) { e.preventDefault(); newNoteModal(); }
  else if (k === 'e' && state.current) { e.preventDefault(); toggleMode(); }
  else if (k === 's' && state.file?.view?.saver) { e.preventDefault(); state.file.view.saver.save(); }
  else if (k === 'g') { e.preventDefault(); go('/graph'); }
  else if (k === 'b' && !document.activeElement?.classList.contains('editor') && !document.activeElement?.closest?.('.file-editor, .slides-editor')) { e.preventDefault(); toggleLeft(); }
  else if (k === 's') e.preventDefault();
});

// une fois les scripts différés chargés
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
export { splitFrontmatter };
