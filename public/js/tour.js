// Visite guidée après l'installation (et depuis Réglages → « Revoir la visite »).
// Chaque étape éclaire un élément visible de l'écran (barre de gauche sur ordinateur, barre du bas sur téléphone).
import { T } from './i18n.js';
import { h, LS } from './ui.js';

const STEPS = [
  { target: 'files', title: () => T('Tes notes'), text: () => T('Tes notes et tes dossiers. Ce sont de vrais fichiers .md dans le dossier de données de ton serveur.') },
  { target: 'new', title: () => T('Créer'), text: () => T('Une note, un dossier, un document, un tableur ou une présentation. Tu peux aussi glisser des fichiers.') },
  { target: 'search', title: () => T('Chercher'), text: () => T('Cherche dans toutes tes notes. Sur ordinateur : Ctrl+K.') },
  { target: 'graph', title: () => T('Graphe'), text: () => T('La carte de tes notes : chaque lien [[…]] devient un trait.') },
  { target: 'settings', title: () => T('Réglages'), text: () => T('Thème, langue, structure de la mémoire, accès depuis Internet et jetons pour tes agents IA.') },
  { target: null, title: () => T('C\'est parti !'), text: () => T('Pour brancher Claude ou un autre agent, va dans Réglages → Agents IA et colle l\'adresse /mcp dans ton client.') },
];

const visible = (el) => {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
};
const findTarget = (name) => [...document.querySelectorAll(`[data-tour="${name}"]`)].find(visible) || null;

export function startTour({ force = false } = {}) {
  if (!force && LS.get('abm-tour-done', false)) return;
  document.querySelector('.tour')?.remove();
  const steps = STEPS.filter((s) => !s.target || findTarget(s.target));
  let i = 0;
  const spot = h('div', { class: 'tour-spot' });
  const title = h('b', { id: 'tour-title' });
  const text = h('p', { id: 'tour-text' });
  const count = h('small', { class: 'tour-count' });
  const nextBtn = h('button', { class: 'btn primary', type: 'button', onclick: () => go(i + 1) });
  const skipBtn = h('button', { class: 'btn ghost', type: 'button', onclick: () => end() }, T('Tout passer'));
  const bubble = h('div', { class: 'tour-bubble', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'tour-title', 'aria-describedby': 'tour-text' },
    count, title, text, h('div', { class: 'tour-actions' }, skipBtn, nextBtn));
  const layer = h('div', { class: 'tour' }, spot, bubble);
  document.body.append(layer);

  const place = () => {
    const s = steps[i];
    const el = s.target ? findTarget(s.target) : null;
    const vw = innerWidth; const vh = innerHeight;
    if (!el) {
      layer.classList.add('center');
      spot.style.cssText = `left:${vw / 2}px;top:${vh / 2}px;width:0;height:0`;
      bubble.style.cssText = '';
      return;
    }
    layer.classList.remove('center');
    const r = el.getBoundingClientRect();
    const pad = 6;
    spot.style.cssText = `left:${r.left - pad}px;top:${r.top - pad}px;width:${r.width + pad * 2}px;height:${r.height + pad * 2}px`;
    const bw = Math.min(320, vw - 24);
    const bh = bubble.offsetHeight || 160;
    let left = r.left + r.width / 2 - bw / 2;
    if (r.right + 16 + bw < vw && r.width < 80 && r.left < vw / 3) left = r.right + 16; // barre de gauche : à droite de l'icône
    left = Math.max(12, Math.min(left, vw - bw - 12));
    let top = r.bottom + 14;
    if (left > r.right) top = Math.max(12, r.top + r.height / 2 - bh / 2);
    else if (top + bh > vh - 12) top = r.top - bh - 14; // barre du bas : au-dessus
    top = Math.max(12, Math.min(top, vh - bh - 12));
    bubble.style.cssText = `left:${left}px;top:${top}px;width:${bw}px`;
  };
  const go = (n) => {
    if (n >= steps.length) return end();
    i = n;
    const s = steps[i];
    title.textContent = s.title();
    text.textContent = s.text();
    count.textContent = T('{n} sur {total}', { n: i + 1, total: steps.length });
    nextBtn.textContent = i === steps.length - 1 ? T('Terminer') : T('Suivant');
    skipBtn.hidden = i === steps.length - 1;
    place();
    requestAnimationFrame(place);
    nextBtn.focus();
  };
  const onKey = (e) => { if (e.key === 'Escape') end(); };
  const end = () => {
    LS.set('abm-tour-done', true);
    removeEventListener('resize', place);
    removeEventListener('keydown', onKey);
    layer.classList.add('out');
    setTimeout(() => layer.remove(), 200);
  };
  addEventListener('resize', place);
  addEventListener('keydown', onKey);
  go(0);
}
