// Intro : présente les options de l'appli, après l'installation (et depuis Réglages › À propos › « Revoir la visite guidée »).
// Une carte d'accueil, puis chaque étape éclaire un élément visible de l'écran
// (barre de gauche sur ordinateur, barre du bas sur téléphone), puis une carte de fin.
import { T } from './i18n.js';
import { h, ico, LS, trapFocus } from './ui.js';
import { avatarEl } from './avatar.js';

const STEPS = [
  { target: null, icon: 'butterfly', hero: true, title: () => T('Bienvenue dans ta mémoire'), text: () => T('Je te montre les options en 30 secondes. Flèches du clavier pour avancer, Échap pour fermer.') },
  { target: 'files', icon: 'folder', title: () => T('Tes fichiers'), text: () => T('Tes notes et tes dossiers. Ce sont de vrais fichiers .md sur ton serveur : rien n\'est enfermé.') },
  { target: 'new', icon: 'plus', title: () => T('Créer'), text: () => T('Une note, un document, un tableur, une présentation, un tableau de projet ou une page web. Tu peux aussi glisser des fichiers.') },
  { target: 'search', icon: 'search', title: () => T('Chercher'), text: () => T('Cherche dans toutes tes notes et tes fichiers. Sur ordinateur : Ctrl+K.') },
  { target: 'graph', icon: 'compass', title: () => T('Graphe'), text: () => T('La carte de tes notes : chaque lien [[…]] devient un trait.') },
  { target: 'ai', icon: 'sparkles', title: () => T('Assistant IA'), text: () => T('Il lit tes notes, réfléchit à voix haute et lance lui-même plusieurs recherches web avant de répondre. Il peut aussi créer des documents, des tableurs ou des diapos.') },
  { target: 'profile', icon: 'user', title: () => T('Ton profil'), text: () => T('Ton avatar animé ou ta photo, et quelques infos sur toi (métier, ville, ce que l\'IA doit savoir) que le chat utilise pour mieux te répondre.') },
  { target: 'settings', icon: 'gears', title: () => T('Réglages'), text: () => T('Thème, couleur, taille du texte, animations, langue, comptes et jetons pour tes agents IA. Ton avis sur l\'IA se donne dans Réglages › IA et chatbot.') },
  { target: null, icon: 'check-circle', pick: true, title: () => T('C\'est parti !'), text: () => T('Par quoi tu veux commencer ? (tu peux aussi juste fermer)') },
];

// la carte de fin propose un premier pas, comme un petit questionnaire
const FIRST = () => [
  { id: 'note', icon: 'pen', label: T('Écrire une note'), hint: T('une page vide, prête à remplir'), to: null, run: 'newNote' },
  { id: 'chat', icon: 'sparkles', label: T('Parler à l\'IA'), hint: T('elle lit tes notes et cherche sur le web'), to: '/chat/new' },
  { id: 'agent', icon: 'bolt', label: T('Brancher un agent'), hint: T('Claude, ChatGPT… par l\'adresse /mcp'), to: '/settings/agents' },
  { id: 'look', icon: 'palette', label: T('Personnaliser l\'appli'), hint: T('thème, couleur, texte, animations'), to: '/settings/apparence' },
];

const visible = (el) => {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
};
const findTarget = (name) => [...document.querySelectorAll(`[data-tour="${name}"]`)].find(visible) || null;

export function startTour({ force = false, me = null, go: nav = null, newNote = null } = {}) {
  if (!force && LS.get('abm-tour-done', false)) return;
  document.querySelector('.tour')?.remove();
  const steps = STEPS.filter((s) => !s.target || findTarget(s.target));
  let i = 0;
  const spot = h('div', { class: 'tour-spot' });
  const badge = h('span', { class: 'tour-icon' });
  const title = h('b', { id: 'tour-title' });
  const text = h('p', { id: 'tour-text' });
  const dots = h('div', { class: 'tour-dots', 'aria-hidden': 'true' }, ...steps.map(() => h('i')));
  const count = h('small', { class: 'tour-count' });
  const prevBtn = h('button', { class: 'icon-btn tour-prev', type: 'button', 'aria-label': T('Précédent'), title: T('Précédent'), onclick: () => go(i - 1) }, ico('chevron-left'));
  const nextBtn = h('button', { class: 'btn primary', type: 'button', onclick: () => go(i + 1) });
  const skipBtn = h('button', { class: 'btn ghost', type: 'button', onclick: () => end() }, T('Tout passer'));
  const hero = h('div', { class: 'tour-hero' });
  const bar = h('div', { class: 'tour-bar', 'aria-hidden': 'true' }, h('i'));
  const picks = h('div', { class: 'tour-picks', role: 'group', 'aria-label': T('Premier pas') });
  const bubble = h('div', { class: 'tour-bubble', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'tour-title', 'aria-describedby': 'tour-text' },
    bar, hero, h('div', { class: 'tour-head' }, badge, h('div', {}, count, title)), text, picks,
    h('div', { class: 'tour-foot' }, dots, h('div', { class: 'tour-actions' }, prevBtn, skipBtn, nextBtn)));
  const layer = h('div', { class: 'tour' }, spot, bubble);
  const prevFocus = document.activeElement;
  document.body.append(layer);
  const release = trapFocus(layer); // v0.20 : Tab reste dans la visite, le reste de la page est inerte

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
    const bw = Math.min(340, vw - 24);
    const bh = bubble.offsetHeight || 180;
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
    if (n < 0) return;
    if (n >= steps.length) return end();
    i = n;
    const s = steps[i];
    title.textContent = s.title();
    text.textContent = s.text();
    badge.replaceChildren(ico(s.icon));
    count.textContent = T('{n} sur {total}', { n: i + 1, total: steps.length });
    nextBtn.textContent = i === steps.length - 1 ? T('Terminer') : T('Suivant');
    skipBtn.hidden = i === steps.length - 1;
    prevBtn.hidden = i === 0;
    // la carte d'accueil montre l'avatar de la personne qui arrive
    hero.replaceChildren(...(s.hero ? [avatarEl({ name: me?.user || '', avatar: me?.avatar || null, size: 72, cls: 'av-in' })] : []));
    hero.hidden = !s.hero;
    bar.firstChild.style.transform = `scaleX(${(i + 1) / steps.length})`;
    picks.hidden = !s.pick || !nav;
    picks.replaceChildren(...(s.pick && nav ? FIRST().map((f, k) => h('button', {
      type: 'button', class: 'qn-o tour-pick', 'data-tour-pick': f.id, style: { animationDelay: `${k * 45}ms` },
      onclick: () => { end(); if (f.run === 'newNote') newNote?.(); else nav(f.to); },
    }, h('span', { class: 'qn-ico' }, ico(f.icon, 'ic-s')), h('div', { style: { flex: '1' } }, h('b', { text: f.label }), h('span', { text: f.hint })), ico('chevron-right', 'ic-s'))) : []));
    dots.querySelectorAll('i').forEach((d, k) => d.classList.toggle('on', k === i));
    bubble.classList.remove('swap'); void bubble.offsetWidth; bubble.classList.add('swap');
    place();
    requestAnimationFrame(place);
    nextBtn.focus();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') end();
    else if (e.key === 'ArrowRight') go(i + 1);
    else if (e.key === 'ArrowLeft') go(i - 1);
  };
  const end = () => {
    LS.set('abm-tour-done', true);
    removeEventListener('resize', place);
    removeEventListener('keydown', onKey);
    release();
    prevFocus?.focus?.({ preventScroll: true });
    layer.classList.add('out');
    setTimeout(() => layer.remove(), 200);
  };
  addEventListener('resize', place);
  addEventListener('keydown', onKey);
  go(0);
}
