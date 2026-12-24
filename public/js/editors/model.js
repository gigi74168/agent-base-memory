// Aperçu des modèles 3D (.glb, .gltf, .obj, .stl, .3mf, .ply) : on tourne autour à la souris ou au doigt.
// La visionneuse (three.js) n'est chargée qu'à l'ouverture d'un modèle.
import { T } from '../i18n.js';
import { h, ico, fmtSize } from '../ui.js';
import { enc } from '../api.js';

let viewerP = null;
export const loadViewer = () => (viewerP ||= import('/vendor/viewer3d.js').catch((e) => { viewerP = null; throw e; }));

// le modèle prend l'accent du thème, sauf s'il est presque noir (Studio clair) : on ne verrait plus les faces
const tint = () => {
  const s = getComputedStyle(document.documentElement);
  const accent = s.getPropertyValue('--accent').trim();
  const [r, g, b] = (accent.match(/[\da-f]{2}/gi) || []).map((x) => parseInt(x, 16));
  return r + g + b < 180 ? s.getPropertyValue('--text-3').trim() : accent;
};
const fmt = (n) => (n >= 100 ? Math.round(n) : Number(n.toPrecision(3))).toLocaleString();

function mountViewer(stage, path, { autoRotate = true } = {}) {
  const ext = path.split('.').pop().toLowerCase();
  const status = h('div', { class: 'model-status' }, h('span', { class: 'spinner' }), h('span', { text: T('Chargement du modèle 3D…') }));
  stage.append(status);
  let viewer = null;
  let dead = false;
  const ready = loadViewer()
    .then(({ createViewer }) => {
      if (dead) return null;
      viewer = createViewer(stage, `/files/${enc(path)}`, ext, { color: tint(), autoRotate });
      return viewer.ready;
    })
    .then((info) => { status.remove(); stage.classList.add('ready'); return info; })
    .catch((e) => {
      status.replaceChildren(ico('alert-triangle', 'ic-s'), h('span', { text: T('Impossible d’afficher ce modèle ({msg}).', { msg: e?.message || T('format inattendu') }) }));
      status.classList.add('err');
      return null;
    });
  return { ready, get viewer() { return viewer; }, destroy() { dead = true; viewer?.destroy(); } };
}

export async function modelView(mount, { path, size }) {
  const stage = h('div', { class: 'model-stage', 'data-testid': 'model-stage' });
  const details = h('small', { class: 'model-details' }, [T('Modèle 3D'), size != null ? fmtSize(size) : ''].filter(Boolean).join(' · '));
  const hint = h('small', { class: 'model-hint', text: T('Glisse pour tourner, molette ou pincement pour zoomer.') });
  mount.replaceChildren(h('div', { class: 'model-view' }, stage, h('div', { class: 'model-foot' }, details, hint)));
  const m = mountViewer(stage, path);
  m.ready.then((info) => {
    if (!info) return;
    const bits = [T('Modèle 3D'), size != null ? fmtSize(size) : ''];
    if (info.triangles) bits.push(T('{n} triangles', { n: info.triangles.toLocaleString() }));
    if (info.size) bits.push(`${fmt(info.size.x)} × ${fmt(info.size.y)} × ${fmt(info.size.z)}`);
    details.textContent = bits.filter(Boolean).join(' · ');
  });
  const rotate = h('button', { class: 'btn ghost small on', type: 'button', 'aria-pressed': 'true', 'aria-label': T('Rotation'), title: T('Rotation'), onclick: () => {
    const v = m.viewer; if (!v) return;
    v.setAutoRotate(!v.autoRotate);
    rotate.classList.toggle('on', v.autoRotate);
    rotate.setAttribute('aria-pressed', String(v.autoRotate));
  } }, ico('clock', 'ic-s'), h('span', { text: T('Rotation') }));
  const reset = h('button', { class: 'btn ghost small', type: 'button', 'aria-label': T('Recentrer'), title: T('Recentrer'), onclick: () => m.viewer?.reset() }, ico('compass', 'ic-s'), h('span', { text: T('Recentrer') }));
  const dl = h('a', { class: 'btn ghost small', 'aria-label': T('Télécharger'), title: T('Télécharger'), href: `/files/${enc(path)}`, download: path.split('/').pop() }, ico('download', 'ic-s'), h('span', { text: T('Télécharger') }));
  return { toolbar: [rotate, reset, dl], destroy: () => m.destroy() };
}

// Modèle intégré dans une note avec ![[modele.glb]] : chargé seulement quand il devient visible.
// Les navigateurs limitent le nombre de vues 3D : on libère celles qui ne sont plus affichées.
const live = new Set();
function sweep() {
  for (const m of live) if (!m.el.isConnected) { m.destroy(); live.delete(m); }
}
export function embedModel(el, path) {
  const stage = h('div', { class: 'model-stage embed' });
  el.append(stage);
  const start = () => {
    sweep();
    const m = mountViewer(stage, path, { autoRotate: true });
    m.el = el;
    live.add(m);
  };
  if (!('IntersectionObserver' in window)) { start(); return; }
  const io = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) { io.disconnect(); start(); }
  }, { rootMargin: '200px' });
  io.observe(el);
}
