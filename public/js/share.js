// Page d'un lien partagé (/s/<id>) : la personne donne son nom et le code PIN,
// puis voit (et peut modifier, si le lien le permet) un fichier ou un dossier. Mises à jour en direct.
// Même page pour un document partagé par un autre compte du serveur (/g/<id>) : la session de l'appli suffit.
import { T, LOCALE } from './i18n.js';
import { api } from './api.js';
import { $, h, ico, iconBtn, debounce, isMobile, toast, promptBox } from './ui.js';
import { renderMarkdown, makeResolver, toggleTask } from './md.js';

const ID = decodeURIComponent(location.pathname.split('/')[2] || '');
const GRANT = location.pathname.startsWith('/g/');
const base = GRANT ? `/api/v1/grants/${encodeURIComponent(ID)}` : `/api/share/${encodeURIComponent(ID)}`;
const IMG = /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i;
const TEXT = new Set(['text', 'sheet', 'board', 'code', 'document']);
const S = { info: null, items: [], cur: null, resolve: () => null, es: null };
const q = (o) => new URLSearchParams(o).toString();
const raw = (path, extra = {}) => `${base}/raw?${q({ path, ...extra })}`;
const label = (p) => p.split('/').pop().replace(/\.slides\.md$/i, '').replace(/\.md$/i, '');

function shell(...kids) {
  const card = h('form', { class: 'auth-card', autocomplete: 'off' }, h('img', { class: 'auth-logo', src: '/img/logo.svg', alt: '' }), ...kids);
  $('#root').replaceChildren(h('div', { class: 'auth-screen' }, card));
  return card;
}

async function boot() {
  try { S.info = await api('GET', `${base}/info`); } catch (e) {
    if (GRANT && e.status === 401) { location.href = '/login'; return; }
    if (GRANT) shell(h('h1', { text: T('Document introuvable') }), h('p', { class: 'sub', text: T('Ce document n\'est pas (ou plus) partagé avec toi.') }), h('a', { class: 'btn primary', href: '/' }, T('Retour à ma base')));
    else if (e.code === 'share_expired') shell(h('h1', { text: T('Lien expiré') }), h('p', { class: 'sub', text: T('Ce lien de partage a expiré. Demande un nouveau lien à la personne qui l\'a partagé.') }));
    else shell(h('h1', { text: T('Lien introuvable') }), h('p', { class: 'sub', text: T('Ce lien de partage n\'existe pas ou a été supprimé.') }));
    return void e;
  }
  document.title = `${S.info.name} · ${T('Partage')}`;
  if (!S.info.me) return renderLogin();
  return startShare();
}

function renderLogin() {
  const { info } = S;
  const err = h('div', { class: 'msg err hidden', role: 'alert' });
  const name = h('input', { class: 'input', id: 'share-name', name: 'name', required: true, maxlength: '40', autocomplete: 'name', autocapitalize: 'words', value: localStorage.getItem('abm-share-name') || '' });
  const pin = h('input', { class: 'input code-input', id: 'share-pin', name: 'pin', required: true, inputmode: 'numeric', pattern: '[0-9]{4}', maxlength: '4', autocomplete: 'off', placeholder: '0000' });
  pin.addEventListener('input', () => { pin.value = pin.value.replace(/\D/g, '').slice(0, 4); });
  const btn = h('button', { class: 'btn primary', type: 'submit', style: { width: '100%' } }, T('Ouvrir'));
  const form = shell(
    h('h1', { text: info.name }),
    h('p', { class: 'sub', text: info.type === 'folder'
      ? (info.mode === 'edit' ? T('On t\'a partagé ce dossier : tu peux le lire et le modifier.') : T('On t\'a partagé ce dossier en lecture.'))
      : (info.mode === 'edit' ? T('On t\'a partagé ce fichier : tu peux le lire et le modifier.') : T('On t\'a partagé ce fichier en lecture.')) }),
    err,
    info.expiresAt ? h('p', { class: 'muted share-until', text: T('Lien valable jusqu\'au {date}', { date: new Date(info.expiresAt).toLocaleString(LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) }) }) : null,
    info.locked ? h('div', { class: 'msg err', role: 'alert', text: T('Ce lien est bloqué après trop de codes faux. Demande à la personne qui l\'a partagé de le débloquer.') }) : null,
    h('div', { class: 'field' }, h('label', { for: 'share-name', text: T('Ton nom') }), name),
    h('div', { class: 'field' }, h('label', { for: 'share-pin', text: T('Code PIN (4 chiffres)') }), pin),
    btn);
  (name.value ? pin : name).focus();
  if (info.locked) btn.disabled = true;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    let locked = false;
    btn.disabled = true; err.classList.add('hidden');
    try {
      await api('POST', `${base}/login`, { body: { name: name.value.trim(), pin: pin.value } });
      try { localStorage.setItem('abm-share-name', name.value.trim()); } catch { /* rien */ }
      S.info = await api('GET', `${base}/info`);
      await startShare();
    } catch (ex) {
      err.textContent = ex.code === 'bad_pin' && ex.body?.left != null
        ? T('Code PIN faux. Encore {n} essai(s) avant le blocage du lien.', { n: ex.body.left })
        : T(ex.message);
      err.classList.remove('hidden');
      pin.value = ''; pin.focus();
      locked = ex.code === 'share_locked' || ex.code === 'share_expired';
    } finally { btn.disabled = locked; }
  });
}

// ---------- page du partage ----------
async function startShare() {
  const { info } = S;
  const canEdit = info.mode === 'edit';
  const top = h('header', { class: 'share-top' },
    GRANT ? h('a', { href: '/', title: T('Retour à ma base') }, h('img', { class: 'share-logo', src: '/img/logo.svg', alt: T('Retour à ma base') })) : h('img', { class: 'share-logo', src: '/img/logo.svg', alt: '' }),
    h('div', { class: 'share-title' }, h('b', { text: info.name }),
      h('small', {}, h('span', { class: `badge${canEdit ? '' : ' muted'}`, 'data-share-mode': info.mode, text: canEdit ? T('Tu peux modifier') : T('Lecture seule') }),
        ' ', h('span', { class: 'share-me', text: GRANT ? T('Partagé par {name}', { name: info.from }) : T('Connecté : {name}', { name: info.me }) }))),
    h('span', { class: 'live-dot', id: 'live-dot', title: T('Mises à jour en direct') }),
    GRANT ? iconBtn('arrow-left', T('Retour à ma base'), () => { location.href = '/'; })
      : iconBtn('logout', T('Quitter'), async () => { await api('POST', `${base}/logout`).catch(() => {}); location.reload(); }));
  const side = h('nav', { class: 'share-side', 'aria-label': T('Fichiers partagés') });
  const main = h('main', { class: 'share-main', id: 'share-main' });
  const layout = h('div', { class: `share-layout ${info.type}` }, info.type === 'folder' ? side : null, main);
  $('#root').replaceChildren(h('div', { class: 'share-app' }, top, layout));
  S.side = side; S.main = main; S.layout = layout;
  await loadItems();
  if (info.type === 'file') openItem(S.items[0]?.path ?? '');
  else if (!isMobile() && S.items.find((i) => i.kind === 'note')) openItem(S.items.find((i) => i.kind === 'note').path);
  else showList();
  startLive();
}

async function loadItems() {
  try { S.items = (await api('GET', `${base}/items`)).items; } catch (e) { if (e.status === 401) return location.reload(); throw e; }
  const notes = S.items.filter((i) => /\.md$/i.test(i.path)).map((i) => i.path);
  const files = S.items.filter((i) => !/\.md$/i.test(i.path)).map((i) => i.path);
  const rel = makeResolver(notes, files);
  // une image citée mais rangée hors du partage : le serveur la résout à partir de la note
  S.resolve = (target, from) => rel(target, from) || (IMG.test(target.trim()) ? `~link~${target.trim()}` : null);
  if (S.info.type === 'folder') drawSide();
}

function drawSide() {
  const { side, info } = S;
  const groups = new Map();
  for (const it of S.items) {
    const dir = it.path.includes('/') ? it.path.slice(0, it.path.lastIndexOf('/')) : '';
    if (!groups.has(dir)) groups.set(dir, []);
    groups.get(dir).push(it);
  }
  const list = h('div', { class: 'share-list-items', role: 'list' });
  for (const [dir, items] of [...groups].sort((a, b) => a[0].localeCompare(b[0], 'fr'))) {
    if (dir) list.append(h('div', { class: 'share-dir' }, ico('folder', 'ic-s'), h('span', { text: dir })));
    for (const it of items) {
      list.append(h('button', {
        class: `share-item${S.cur?.path === it.path ? ' on' : ''}`, type: 'button', role: 'listitem', 'data-path': it.path,
        style: { paddingLeft: `${12 + (dir ? dir.split('/').length * 12 : 0)}px` },
        onclick: () => openItem(it.path),
      }, ico(it.kind === 'note' || it.kind === 'slides' ? 'paper' : IMG.test(it.path) ? 'gallery' : 'archive', 'ic-s'), h('span', { text: label(it.path) })));
    }
  }
  if (!S.items.length) list.append(h('p', { class: 'empty', text: T('Ce dossier est vide.') }));
  side.replaceChildren(
    h('div', { class: 'share-side-head' }, h('b', { text: T('Fichiers') }),
      info.mode === 'edit' ? h('button', { class: 'btn small', type: 'button', id: 'share-new', onclick: newNote }, ico('plus', 'ic-s'), T('Nouvelle note')) : null),
    list);
}

function showList() {
  S.cur = null;
  S.layout.classList.remove('reading');
  S.main.replaceChildren(h('div', { class: 'doc' }, h('p', { class: 'muted', text: S.items.length ? T('Choisis un fichier.') : T('Ce dossier est vide.') })));
  drawSide();
}

function backBar() {
  if (S.info.type !== 'folder') return null;
  return h('button', { class: 'btn ghost small share-back', type: 'button', onclick: () => showList() }, ico('arrow-left', 'ic-s'), T('Fichiers'));
}

async function openItem(path) {
  if (S.cur?.dirty) await S.cur.save?.();
  const it = S.items.find((i) => i.path === path) || { path, kind: /\.md$/i.test(path) ? 'note' : 'file' };
  S.cur = { path: it.path, kind: it.kind, mode: S.cur?.path === it.path ? S.cur.mode : 'read', save: saveCurrent };
  S.layout.classList.add('reading');
  if (S.info.type === 'folder') drawSide();
  await loadCurrent();
}

async function loadCurrent() {
  const c = S.cur; if (!c) return;
  const qs = q({ path: c.path });
  try {
    if (/\.md$/i.test(c.path)) {
      const n = await api('GET', `${base}/note?${qs}`);
      Object.assign(c, { type: 'note', content: n.content, version: n.version, title: n.title, mtime: n.mtime });
    } else if (TEXT.has(c.kind)) {
      const f = await api('GET', `${base}/text?${qs}`);
      Object.assign(c, { type: 'text', content: f.content, version: f.version, mtime: f.mtime, textKind: f.kind });
    } else c.type = 'binary';
  } catch (e) {
    if (e.status === 401) return location.reload();
    S.main.replaceChildren(h('div', { class: 'doc' }, backBar(), h('p', { class: 'msg err', text: T(e.message) })));
    return;
  }
  document.title = `${label(c.path)} · ${T('Partage')}`;
  drawCurrent();
}

function header(c) {
  const canEdit = S.info.mode === 'edit' && c.type !== 'binary' && !/\.html?$/i.test(c.path);
  return h('div', { class: 'share-doc-head' },
    backBar(),
    h('b', { class: 'share-doc-name', text: label(c.path) }),
    h('span', { class: 'save-state', id: 'save-state', 'aria-live': 'polite' }),
    canEdit ? h('button', { class: 'btn small', type: 'button', id: 'share-mode', onclick: async () => { if (c.dirty) await c.save(); c.mode = c.mode === 'edit' ? 'read' : 'edit'; drawCurrent(); } },
      ico(c.mode === 'edit' ? 'eye' : 'pen', 'ic-s'), c.mode === 'edit' ? T('Lecture') : T('Modifier')) : null,
    iconBtn('download', T('Télécharger'), () => { location.href = raw(c.path, { download: 1 }); }));
}

function drawCurrent() {
  const c = S.cur; const main = S.main;
  if (c.type === 'binary') {
    let body;
    if (IMG.test(c.path)) body = h('img', { class: 'share-img', src: raw(c.path), alt: label(c.path) });
    else if (/\.pdf$/i.test(c.path)) body = h('iframe', { class: 'share-frame', src: raw(c.path), title: label(c.path) });
    else body = h('p', {}, h('a', { class: 'btn primary', href: raw(c.path, { download: 1 }) }, ico('download'), T('Télécharger le fichier')));
    main.replaceChildren(h('div', { class: 'doc' }, header(c), body));
    return;
  }
  if (c.mode === 'edit') return drawEditor(c);
  let body;
  if (c.type === 'note') body = renderedNote(c);
  else if (/\.html?$/i.test(c.path)) body = h('iframe', { class: 'share-frame', src: raw(c.path), title: label(c.path), sandbox: 'allow-scripts' });
  else body = h('pre', { class: 'share-pre', text: c.content });
  const top = main.scrollTop;
  main.replaceChildren(h('div', { class: 'doc' }, header(c), body));
  main.scrollTop = top;
}

function renderedNote(c) {
  const { fragment } = renderMarkdown(c.content, { path: c.path, resolve: S.resolve });
  const doc = h('article', { class: 'md' });
  doc.append(fragment);
  doc.querySelectorAll('img[src^="/files/"]').forEach((img) => {
    const p = img.getAttribute('src').slice(7).split('/').map((x) => { try { return decodeURIComponent(x); } catch { return x; } }).join('/');
    img.src = p.startsWith('~link~') ? `${base}/raw?${q({ note: c.path, link: p.slice(6) })}` : raw(p);
  });
  doc.querySelectorAll('iframe.web-preview').forEach((f) => { const t = f.closest('figure')?.querySelector('a.wikilink')?.dataset.target; if (t) f.src = raw(t); });
  doc.querySelectorAll('.model-embed').forEach((m) => m.remove());
  doc.querySelectorAll('a.wikilink.missing, a.tag').forEach((a) => a.replaceWith(h('span', { class: 'muted', text: a.textContent })));
  doc.addEventListener('click', (e) => {
    const a = e.target.closest('a.wikilink[data-target]');
    if (!a) return;
    e.preventDefault();
    const t = a.dataset.target;
    if (t.startsWith('~link~')) return;
    if (S.items.some((i) => i.path === t)) openItem(t);
  });
  // cases à cocher : seulement si le lien permet de modifier
  const boxes = doc.querySelectorAll('input[type="checkbox"][data-task]');
  if (S.info.mode !== 'edit') boxes.forEach((b) => { b.disabled = true; });
  doc.addEventListener('change', (e) => {
    if (!e.target.matches('input[type="checkbox"][data-task]')) return;
    c.content = toggleTask(c.content, Number(e.target.dataset.task));
    c.dirty = true; c.save();
  });
  return doc;
}

function drawEditor(c) {
  const ta = h('textarea', { class: 'editor share-editor', spellcheck: 'true', 'aria-label': T('Contenu'), autocapitalize: 'sentences' });
  ta.value = c.content;
  S.main.replaceChildren(h('div', { class: 'doc share-edit' }, header(c), ta));
  const autosave = debounce(() => c.save(), 900);
  ta.addEventListener('input', () => { c.content = ta.value; c.dirty = true; setState(T('Modifié…')); autosave(); });
  if (!isMobile()) ta.focus({ preventScroll: true });
}

function setState(text, cls = '') { const el = $('#save-state'); if (el) { el.textContent = text; el.className = `save-state ${cls}`; } }

// Enregistre le fichier ouvert (avec sa version : on n'écrase pas une modification faite entre-temps)
async function saveCurrent() {
  const c = S.cur;
  if (!c || !c.dirty || c.saving) return;
  c.saving = true; setState(T('Enregistrement…'), 'saving');
  const content = c.content;
  try {
    const r = await api('PUT', `${base}/${c.type === 'note' ? 'note' : 'text'}?${q({ path: c.path })}`, { body: { content, expected_version: c.version } });
    c.version = r.version;
    c.dirty = c.content !== content;
    setState(c.dirty ? T('Modifié…') : T('Enregistré'));
    if (c.dirty) setTimeout(() => saveCurrent(), 300);
  } catch (e) {
    if (e.status === 409) {
      setState(T('Conflit'), 'err');
      conflictBox(c);
    } else if (e.status === 401) location.reload();
    else { setState(T('Erreur'), 'err'); toast(T('Pas enregistré : {msg}', { msg: T(e.message) }), { err: true }); }
  } finally { c.saving = false; }
}
function conflictBox(c) {
  if ($('.conflict')) return;
  const box = h('div', { class: 'conflict', role: 'alert' }, ico('alert-triangle'),
    h('span', { style: { flex: '1 1 200px' }, text: T('Quelqu\'un d\'autre a modifié ce fichier en même temps.') }),
    h('button', { class: 'btn', type: 'button', onclick: async () => { c.dirty = false; box.remove(); await loadCurrent(); } }, T('Prendre leur version')),
    h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      box.remove();
      const fresh = await api('GET', `${base}/${c.type === 'note' ? 'note' : 'text'}?${q({ path: c.path })}`).catch(() => null);
      if (fresh) c.version = fresh.version;
      saveCurrent();
    } }, T('Garder la mienne')));
  S.main.querySelector('.doc')?.prepend(box);
}

async function newNote() {
  const name = await promptBox(T('Nom de la nouvelle note'));
  if (!name?.trim()) return;
  const clean = name.trim().replace(/[\\:*?"<>|]/g, '-').replace(/\.md$/i, '');
  const dir = S.cur?.path?.includes('/') ? S.cur.path.slice(0, S.cur.path.lastIndexOf('/') + 1) : '';
  try {
    const r = await api('PUT', `${base}/note?${q({ path: `${dir}${clean}.md` })}`, { body: { content: `# ${clean}\n\n`, expected_version: null } });
    await loadItems();
    S.cur = null;
    await openItem(r.path);
    S.cur.mode = 'edit'; drawCurrent();
  } catch (e) { toast(T(e.message), { err: true }); }
}

// ---------- direct ----------
function startLive() {
  if (!window.EventSource) return;
  S.es?.close();
  const es = new EventSource(`${base}/events`);
  S.es = es;
  const dot = () => $('#live-dot');
  es.addEventListener('hello', () => dot()?.classList.add('on'));
  es.onerror = () => {
    dot()?.classList.remove('on');
    // lien supprimé, bloqué ou code changé : on revient à l'écran du code
    api('GET', `${base}/info`).then((i) => { if (!i.me || (GRANT && i.mode !== S.info.mode)) location.reload(); }).catch(() => location.reload());
  };
  es.addEventListener('change', (ev) => {
    let data = {}; try { data = JSON.parse(ev.data); } catch { /* rien */ }
    pending.push(data);
    onChange();
  });
}
const pending = [];
const onChange = debounce(async () => {
  const batch = pending.splice(0);
  const changed = new Set(batch.flatMap((b) => (b.changes || []).map((x) => x.path)));
  const who = batch.map((b) => b.author).filter(Boolean).pop();
  const structure = batch.some((b) => (b.changes || []).some((x) => x.deleted || !S.items.some((i) => i.path === x.path)));
  if (structure) await loadItems().catch(() => {});
  const c = S.cur;
  if (!c || !changed.has(c.path)) return;
  if (!S.items.some((i) => i.path === c.path)) { toast(T('Ce fichier a été supprimé ou déplacé.')); return S.info.type === 'folder' ? showList() : location.reload(); }
  if (c.dirty || c.saving || c.type === 'binary') { if (c.type === 'binary') drawCurrent(); return; }
  const fresh = await api('GET', `${base}/${c.type === 'note' ? 'note' : 'text'}?${q({ path: c.path })}`).catch(() => null);
  if (!fresh || fresh.version === c.version || S.cur !== c || c.dirty) return;
  c.version = fresh.version;
  const ta = S.main.querySelector('textarea.share-editor');
  if (c.mode === 'edit' && ta) {
    const cur = ta.value; const text = fresh.content;
    let a = 0; const max = Math.min(cur.length, text.length);
    while (a < max && cur[a] === text[a]) a++;
    let b = 0;
    while (b < max - a && cur[cur.length - 1 - b] === text[text.length - 1 - b]) b++;
    ta.setRangeText(text.slice(a, text.length - b), a, cur.length - b, 'preserve');
    c.content = text;
  } else { c.content = fresh.content; drawCurrent(); }
  setState(who ? T('Modifié par {name}', { name: who }) : T('Mis à jour en direct'), 'live');
}, 150);

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
window.addEventListener('beforeunload', (e) => { if (S.cur?.dirty) { saveCurrent(); e.preventDefault(); } });
document.addEventListener('visibilitychange', () => { if (document.hidden && S.cur?.dirty) saveCurrent(); });
