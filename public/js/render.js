// Page de rendu pour les captures d'écran demandées par les agents (/render?path=…&diapo=N).
// Elle n'affiche que le contenu, sans menus, puis pose data-render="ok" (ou "erreur") sur <html>.
import { api, notes as notesApi, files as filesApi } from './api.js';
import { renderMarkdown, makeResolver } from './md.js';
import { h } from './ui.js';
import { kindOf } from './editors/common.js';
import { splitSlides, renderSlide, isHiddenSlide, fitSlide } from './editors/slides.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const THEMES = ['studio', 'studio-clair', 'studio-sombre', 'obsidian', 'paul', 'paul-clair', 'paul-sombre', 'basique', 'oled', 'github', 'galet'];

async function imagesLoaded(root) {
  const imgs = [...root.querySelectorAll('img')].filter((i) => !i.complete);
  await Promise.race([Promise.all(imgs.map((i) => new Promise((r) => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); }))), sleep(8000)]);
}

async function framesDrawn(root) {
  const end = Date.now() + 8000;
  while (Date.now() < end && [...root.querySelectorAll('.slide.html-slide')].some((s) => s.dataset.drawn !== '1')) await sleep(100);
  if (root.querySelector('.slide.html-slide')) await sleep(900); // laisse les scripts et animations de la diapo se lancer
}

export async function renderPage() {
  const html = document.documentElement;
  const q = new URLSearchParams(location.search);
  const path = (q.get('path') || '').replace(/^\/+/, '');
  const diapo = q.get('diapo') ? Number(q.get('diapo')) : null;
  const theme = q.get('theme');
  if (THEMES.includes(theme)) html.dataset.theme = theme;
  html.classList.add('render-mode');
  const root = document.getElementById('root');
  try {
    if (!path) throw new Error('Chemin manquant.');
    const [n, imgs, fls] = await Promise.all([
      notesApi.list(), api('GET', '/api/v1/images').then((r) => r.images), filesApi.list().catch(() => []),
    ]);
    const resolve = makeResolver(n.map((x) => x.path), [...new Set([...imgs.map((x) => x.path), ...fls.map((x) => x.path)])]);
    if (/\.md$/i.test(path)) {
      const data = await notesApi.get(path).catch((e) => { throw new Error(e.status === 404 ? `Note introuvable : ${path}` : e.message); });
      if (/\.slides\.md$/i.test(path)) {
        const all = splitSlides(data.content).slides;
        let list;
        if (diapo) {
          if (!all[diapo - 1]) throw new Error(`Diapo ${diapo} introuvable : la présentation en a ${all.length}.`);
          list = [all[diapo - 1]];
        } else list = all.filter((md) => !isHiddenSlide(md));
        const wrap = h('div', { class: diapo ? 'render-slide' : 'render-deck' });
        for (const md of list) {
          const slide = renderSlide(md, { path: data.path, resolve });
          slide.querySelectorAll('iframe').forEach((f) => { f.loading = 'eager'; });
          wrap.append(slide);
        }
        if (diapo) wrap.dataset.renderTarget = '';
        root.replaceChildren(wrap);
        await imagesLoaded(wrap);
        wrap.querySelectorAll('.slide').forEach((s) => fitSlide(s));
        await framesDrawn(wrap);
      } else {
        const { fragment } = renderMarkdown(data.content, { path: data.path, resolve });
        const doc = h('article', { class: 'md render-doc' }, fragment);
        root.replaceChildren(doc);
        await imagesLoaded(doc);
      }
    } else {
      const meta = fls.find((f) => f.path === path) || imgs.find((f) => f.path === path);
      if (!meta) throw new Error(`Fichier introuvable : ${path}`);
      const kind = kindOf(path);
      const mount = h('div', { class: 'render-file' });
      root.replaceChildren(mount);
      if (kind === 'image') mount.append(h('img', { src: `/files/${path.split('/').map(encodeURIComponent).join('/')}`, alt: '' }));
      else {
        const { openFileView } = await import('./editors/index.js');
        await openFileView(mount, { path, kind, size: meta.size, setState() {}, prompt: async () => null, onCopy() {} });
      }
      await imagesLoaded(mount);
      await sleep(kind === 'model' ? 2500 : 1200);
    }
    await document.fonts?.ready;
    html.dataset.render = 'ok';
  } catch (e) {
    html.dataset.renderError = e?.message || String(e);
    html.dataset.render = 'erreur';
  }
}
