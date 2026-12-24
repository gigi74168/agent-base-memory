// Aperçu que l'assistant de code regarde pendant qu'il travaille (v0.18.5).
// Le serveur envoie la page (copie de travail, pas encore enregistrée) ; on l'affiche dans deux cadres isolés,
// taille ordinateur et téléphone : bac à sable sans allow-same-origin, donc sans accès à l'appli, à ta session
// ni à tes notes. Une sonde glissée dans la page envoie son rapport, qu'on renvoie au serveur pour l'IA.
// L'utilisateur voit la même chose que l'IA, au-dessus de la zone de message.
import { T } from './i18n.js';
import { h, ico } from './ui.js';
import { api } from './api.js';

const DEVICES = [{ id: 'desktop', w: 1280, h: 800 }, { id: 'phone', w: 390, h: 844 }];
const WAIT_MS = 10_000; // une page qui ne répond pas après ça est bloquée
const nameOf = (p) => String(p || '').split('/').pop();

export function previewDock() {
  const title = h('b', { text: '' });
  const badge = h('span', { class: 'badge', 'data-ai-look-badge': '' });
  const note = h('p', { class: 'ai-look-note', 'data-ai-look-note': '' });
  const stage = h('div', { class: 'ai-look-stage' });
  const fold = h('button', { class: 'icon-btn small', type: 'button', 'aria-expanded': 'true', title: T('Replier l\'aperçu'), 'aria-label': T('Replier l\'aperçu'), 'data-ai-look-fold': '' }, ico('chevron-down', 'ic-s'));
  const el = h('section', { class: 'ai-look', hidden: true, 'aria-label': T('Aperçu que l\'IA regarde'), 'data-ai-look': '' },
    h('header', { class: 'ai-look-head' }, ico('eye', 'ic-s'), title, badge, fold,
      h('button', { class: 'icon-btn small', type: 'button', title: T('Fermer l\'aperçu'), 'aria-label': T('Fermer l\'aperçu'), onclick: () => clear() }, ico('cross', 'ic-s'))),
    stage, note);
  const setFold = (on) => { el.classList.toggle('folded', on); fold.setAttribute('aria-expanded', String(!on)); };
  fold.onclick = () => setFold(!el.classList.contains('folded'));
  let round = 0; // la dernière page demandée gagne
  let stops = [];
  const stop = () => { for (const f of stops) f(); stops = []; };

  function setBadge(text, kind = '') { badge.className = `badge${kind ? ` ${kind}` : ''}`; badge.textContent = text; }

  // Un appareil : cadre à la vraie taille, réduit à la place disponible.
  function device(d, html) {
    const frame = h('iframe', { title: `${T('Aperçu de la page')} (${d.id === 'phone' ? T('Téléphone') : T('Ordinateur')})`, sandbox: 'allow-scripts', referrerpolicy: 'no-referrer', scrolling: 'yes', tabindex: '-1' });
    Object.assign(frame.style, { width: `${d.w}px`, height: `${d.h}px` });
    const screen = h('div', { class: 'ai-look-screen', style: { aspectRatio: `${d.w} / ${d.h}` } }, frame);
    const big = h('button', { class: 'ai-look-zoom', type: 'button', 'aria-pressed': 'false', 'data-ai-look-zoom': d.id }, h('span', { text: d.id === 'phone' ? T('Téléphone') : T('Ordinateur') }));
    big.onclick = () => {
      const on = stage.dataset.only !== d.id;
      if (on) stage.dataset.only = d.id; else delete stage.dataset.only;
      stage.querySelectorAll('[data-ai-look-zoom]').forEach((b) => b.setAttribute('aria-pressed', String(on && b === big)));
    };
    const fit = new ResizeObserver(() => { if (screen.clientWidth) frame.style.transform = `scale(${screen.clientWidth / d.w})`; });
    fit.observe(screen);
    const report = new Promise((resolve) => {
      const end = (v) => { clearTimeout(timer); removeEventListener('message', got); resolve(v); };
      // seul ce cadre peut répondre ; ce qu'il dit reste une donnée, le serveur la borne et la nettoie
      const got = (e) => {
        if (e.source !== frame.contentWindow || !e.data) return;
        if (e.data.abm === 'ready') frame.contentWindow.postMessage({ abm: 'draft', html }, '*');
        else if (e.data.abm === 'report') end(e.data.report);
      };
      const timer = setTimeout(() => end(null), WAIT_MS);
      stops.push(() => { fit.disconnect(); end(null); });
      addEventListener('message', got);
    });
    frame.src = '/api/v1/ai/preview-frame';
    return { el: h('figure', { class: 'ai-look-dev', 'data-dev': d.id, style: { flexGrow: String(d.w / d.h) } }, screen, big), report };
  }

  // Affiche la page et renvoie le rapport au serveur.
  async function run(o) {
    stop();
    const me = ++round;
    el.hidden = false;
    setFold(false);
    delete stage.dataset.only;
    title.textContent = nameOf(o.path);
    title.title = o.path;
    setBadge(T('L\'IA regarde…'));
    note.textContent = '';
    const devs = DEVICES.map((d) => device(d, String(o.html || '')));
    stage.replaceChildren(...devs.map((d) => d.el));
    const [desktop, phone] = await Promise.all(devs.map((d) => d.report));
    if (me !== round) return;
    const small = (r) => { try { return JSON.stringify(r).length < 90_000 ? r : null; } catch { return null; } };
    await api('POST', `/api/v1/ai/preview/${encodeURIComponent(o.id)}`, { body: { desktop: small(desktop), phone: small(phone) } }).catch(() => {});
  }

  // Ce que l'IA a reçu : dit franchement, image ou rapport.
  function result(o) {
    if (o.refused) { note.textContent = T('Ce modèle refuse les images : il continue avec le rapport écrit.'); return; }
    if (o.failed) { setBadge(T('Aperçu manqué'), 'err'); note.textContent = T('L\'aperçu n\'a pas répondu à temps : l\'IA continue sans l\'avoir vu.'); return; }
    if (el.hidden) { title.textContent = nameOf(o.path); }
    if (o.errors) setBadge(o.errors === 1 ? T('1 erreur trouvée') : T('{n} erreurs trouvées', { n: o.errors }), 'err');
    else if (o.issues) setBadge(o.issues === 1 ? T('1 point à voir') : T('{n} points à voir', { n: o.issues }));
    else setBadge(T('Aucune erreur trouvée'), 'ok');
    note.textContent = o.images ? T('L\'IA a reçu {n} captures et un rapport écrit.', { n: o.images }) : T('L\'IA a reçu un rapport écrit (erreurs, textes, positions), pas une image.');
  }

  function clear() { stop(); round++; stage.replaceChildren(); el.hidden = true; }
  return { el, run, result, clear, stop: () => { if (badge.textContent === T('L\'IA regarde…')) setBadge(T('Arrêté')); stop(); round++; } };
}

// Étapes lisibles pour les outils de l'assistant de code. fixing : la dernière vue avait des erreurs.
export function toolStep(o, { fixing = false } = {}) {
  const name = nameOf(o.path);
  switch (o.name) {
    case 'edit_file': return o.ok === false ? T('Passage introuvable dans {name}, il réessaie', { name }) : fixing ? T('Corrige {name}', { name }) : T('Modifie {name}', { name });
    case 'write_file': return o.ok === false ? T('Code incomplet dans {name}, il recommence', { name }) : fixing ? T('Corrige {name}', { name }) : o.created ? T('Crée {name}', { name }) : T('Réécrit {name}', { name });
    case 'check_file': return o.problems === 1 ? T('Vérifie {name} : 1 problème', { name }) : o.problems ? T('Vérifie {name} : {n} problèmes', { name, n: o.problems }) : T('Vérifie {name}', { name });
    case 'search_files': return T('Cherche « {q} » dans le dossier', { q: o.query || '' });
    case 'list_files': return T('Regarde les fichiers du dossier');
    default: return '';
  }
}
export const lookStep = (o) => (o.steps?.length ? T('Essaie {name} : {steps}', { name: nameOf(o.path), steps: o.steps.join(', ').slice(0, 160) }) : T('Regarde l\'aperçu de {name}', { name: nameOf(o.path) }));
export function lookResult(o) {
  if (o.refused) return T('Images refusées : rapport écrit seulement');
  if (o.failed) return T('Pas de réponse de l\'aperçu');
  const what = o.errors ? (o.errors === 1 ? T('1 erreur trouvée') : T('{n} erreurs trouvées', { n: o.errors })) : o.issues ? (o.issues === 1 ? T('1 point à voir') : T('{n} points à voir', { n: o.issues })) : T('Aucune erreur trouvée');
  return `${what} · ${o.images ? T('captures et rapport') : T('rapport écrit')}`;
}
