// v0.17.6 : Réglages › IA et chatbot › Résumés automatiques. On choisit des dossiers ; l'IA écrit
// un petit résumé en bas de chaque note de ces dossiers (et le refait quand la note change).
// L'appli lance un passage toute seule au démarrage (toutes les 30 min au plus), ou « Lancer maintenant ».
import { T, LOCALE } from './i18n.js';
import { api } from './api.js';
import { h, ico, toast } from './ui.js';
import { toggleRow } from './fx.js';

const EVERY = 30 * 60 * 1000;

export function autoSummaryPanel({ state, modal, folderPicker }) {
  const box = h('div', { class: 'autosum', 'data-autosum': '' }, h('p', { class: 'muted', text: T('Chargement…') }));
  let cfg = null;
  const save = async (patch) => {
    try { await api('PUT', '/api/v1/ai/auto-summary', { body: patch }); toast(T('Réglage enregistré')); } catch (e) { toast(T(e.message), { err: true }); }
    await load();
  };
  const load = async () => {
    try { cfg = await api('GET', '/api/v1/ai/auto-summary'); } catch (e) { box.replaceChildren(h('p', { class: 'muted', text: T(e.message) })); return; }
    draw();
  };
  const pick = () => modal(T('Quel dossier résumer ?'), (close) => {
    const picker = folderPicker({ folders: state.folders, value: '', label: T('Dossier à résumer') });
    const form = h('form', {}, picker.el,
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, T('Annuler')), h('button', { class: 'btn primary', type: 'submit' }, T('Ajouter ce dossier'))));
    form.addEventListener('pick', () => form.requestSubmit());
    form.addEventListener('submit', (e) => { e.preventDefault(); close(); save({ folders: [...new Set([...cfg.folders, picker.value()])] }); });
    return form;
  }, { cls: 'modal-picker' });
  let running = false;
  const run = async (btn) => {
    if (running) return;
    running = true; btn.disabled = true; btn.classList.add('busy');
    try {
      const r = await api('POST', '/api/v1/ai/auto-summary/run', { body: { limit: 10 } });
      localStorage.setItem('abm-autosum-at', String(Date.now()));
      toast(r.done.length ? T('Résumés écrits : {n}', { n: r.done.length }) : T('Rien à résumer pour l\'instant'), { ms: 4000 });
      if (r.errors?.length) toast(T('{n} notes n\'ont pas pu être résumées', { n: r.errors.length }), { err: true, ms: 5000 });
    } catch (e) { toast(T(e.message), { err: true }); }
    running = false; btn.disabled = false; btn.classList.remove('busy');
    load();
  };
  function draw() {
    const chips = cfg.folders.map((f) => h('span', { class: 'chip autosum-chip', 'data-autosum-folder': f }, ico('folder', 'ic-s'), h('span', { text: f || T('Toute la mémoire') }),
      h('button', { type: 'button', class: 'chip-x', 'aria-label': T('Ne plus résumer {name}', { name: f || T('Toute la mémoire') }), onclick: () => save({ folders: cfg.folders.filter((x) => x !== f) }) }, ico('cross', 'ic-s'))));
    const runBtn = h('button', { class: 'btn small', type: 'button', 'data-autosum-run': '', disabled: !cfg.folders.length }, ico('sparkles', 'ic-s'), T('Lancer maintenant'));
    runBtn.onclick = () => run(runBtn);
    box.replaceChildren(
      toggleRow({ label: T('Résumer automatiquement'), hint: T('Quand l\'appli est ouverte, toutes les 30 minutes au plus, 10 notes à la fois.'), checked: cfg.enabled, attrs: { 'data-autosum-on': '' }, onchange: (v) => save({ enabled: v }) }),
      h('div', { class: 'autosum-folders' }, ...chips,
        h('button', { class: 'btn ghost small', type: 'button', 'data-autosum-add': '', onclick: pick }, ico('plus', 'ic-s'), T('Ajouter un dossier'))),
      h('div', { class: 'autosum-status' },
        h('small', { class: 'muted', 'data-autosum-status': '', text: [
          cfg.folders.length ? T((cfg.pending || 0) === 1 ? '{n} note en attente' : '{n} notes en attente', { n: cfg.pending || 0 }) : T('Aucun dossier choisi'),
          cfg.done ? T('{n} résumés écrits', { n: cfg.done }) : '',
          cfg.lastRun ? T('dernier passage : {date}', { date: new Date(cfg.lastRun).toLocaleString(LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) }) : '',
        ].filter(Boolean).join(' · ') }),
        runBtn));
  }
  load();
  return box;
}

// Au démarrage de l'appli : un passage discret si c'est activé et que le dernier date de 30 min.
export async function autoSummaryTick() {
  if (Date.now() - Number(localStorage.getItem('abm-autosum-at') || 0) < EVERY) return;
  let cfg;
  try { cfg = await api('GET', '/api/v1/ai/auto-summary'); } catch { return; }
  if (!cfg.enabled || !cfg.folders.length || !cfg.pending) return;
  localStorage.setItem('abm-autosum-at', String(Date.now()));
  try {
    const r = await api('POST', '/api/v1/ai/auto-summary/run', { body: { limit: 10 } });
    if (r.done?.length) toast(T('Résumés automatiques : {n} notes résumées', { n: r.done.length }), { ms: 4000 });
  } catch { /* l'IA n'est pas joignable : on réessaiera plus tard */ }
}
