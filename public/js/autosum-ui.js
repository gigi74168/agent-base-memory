// v0.17.6 : Réglages › IA et chatbot › Résumés automatiques. On choisit des dossiers ; l'IA écrit
// un petit résumé en bas de chaque note de ces dossiers (et le refait quand la note change).
// v0.17.8 : dès qu'on active, le serveur résume TOUTES les notes en tâche de fond (plus d'attente de
// 30 min), et refait une note quelques secondes après qu'on l'a modifiée. Ici on suit l'avancement en direct.
import { T, LOCALE } from './i18n.js';
import { api } from './api.js';
import { h, ico, toast } from './ui.js';
import { toggleRow } from './fx.js';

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
  let timer = 0;
  // un passage tourne : on relit l'état toutes les 1,5 s (barre de progression)
  const follow = () => {
    clearTimeout(timer);
    if (!cfg?.job?.running) return;
    timer = setTimeout(async () => {
      if (!box.isConnected) return;
      const was = cfg.job;
      await load();
      if (was.running && !cfg.job?.running) {
        const n = cfg.job.done || 0;
        toast(n ? T('Résumés écrits : {n}', { n }) : T('Rien à résumer pour l\'instant'), { ms: 4000 });
        if (cfg.job.errorCount) toast(T('{n} notes n\'ont pas pu être résumées', { n: cfg.job.errorCount }), { err: true, ms: 5000 });
      }
    }, 1500);
  };
  const run = async (btn) => {
    btn.disabled = true; btn.classList.add('busy');
    try { cfg = { ...cfg, ...(await api('POST', '/api/v1/ai/auto-summary/run', { body: {} })) }; } catch (e) { toast(T(e.message), { err: true }); }
    draw();
  };
  function draw() {
    const chips = cfg.folders.map((f) => h('span', { class: 'chip autosum-chip', 'data-autosum-folder': f }, ico('folder', 'ic-s'), h('span', { text: f || T('Toute la mémoire') }),
      h('button', { type: 'button', class: 'chip-x', 'aria-label': T('Ne plus résumer {name}', { name: f || T('Toute la mémoire') }), onclick: () => save({ folders: cfg.folders.filter((x) => x !== f) }) }, ico('cross', 'ic-s'))));
    const job = cfg.job || {};
    const runBtn = h('button', { class: `btn small${job.running ? ' busy' : ''}`, type: 'button', 'data-autosum-run': '', disabled: !cfg.folders.length || job.running }, ico('sparkles', 'ic-s'), job.running ? T('En cours…') : T('Tout résumer maintenant'));
    runBtn.onclick = () => run(runBtn);
    box.replaceChildren(
      toggleRow({ label: T('Résumer automatiquement'), hint: T('Toutes les notes des dossiers choisis sont résumées tout de suite, puis chaque note est refaite quelques secondes après une modification.'), checked: cfg.enabled, attrs: { 'data-autosum-on': '' }, onchange: (v) => save({ enabled: v }) }),
      cfg.chatReady === false ? h('p', { class: 'ai-ed-err', role: 'alert', 'data-autosum-off': '', text: T('Le chatbot IA n\'est pas activé : rien ne peut être résumé.') }) : '',
      h('div', { class: 'autosum-folders' }, ...chips,
        h('button', { class: 'btn ghost small', type: 'button', 'data-autosum-add': '', onclick: pick }, ico('plus', 'ic-s'), T('Ajouter un dossier'))),
      h('div', { class: 'autosum-status' },
        h('small', { class: 'muted', 'data-autosum-status': '', text: [
          cfg.folders.length ? T((cfg.pending || 0) === 1 ? '{n} note en attente' : '{n} notes en attente', { n: cfg.pending || 0 }) : T('Aucun dossier choisi'),
          cfg.done ? T('{n} résumés écrits', { n: cfg.done }) : '',
          cfg.lastRun ? T('dernier passage : {date}', { date: new Date(cfg.lastRun).toLocaleString(LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) }) : '',
        ].filter(Boolean).join(' · ') }),
        runBtn),
      job.running ? h('div', { class: 'autosum-progress', 'data-autosum-progress': '', role: 'status' },
        h('progress', { max: String(Math.max(1, job.total || 0)), value: String(job.done || 0), 'aria-label': T('Avancement des résumés') }),
        h('small', { class: 'muted', text: [T('{done} sur {total}', { done: job.done || 0, total: job.total || 0 }), job.current ? T('en cours : {name}', { name: job.current.split('/').pop().replace(/\.md$/i, '') }) : ''].filter(Boolean).join(' · ') })) : '',
      !job.running && job.errors?.length ? h('details', { class: 'autosum-errors', 'data-autosum-errors': '' },
        h('summary', { text: T('{n} notes n\'ont pas pu être résumées', { n: job.errorCount || job.errors.length }) }),
        ...job.errors.map((e) => h('div', { class: 'muted' }, h('b', { text: e.path ? `${e.path.split('/').pop()} : ` : '' }), h('span', { text: T(e.error) })))) : '',
      h('small', { class: 'muted autosum-min', text: T('Les notes très courtes (moins de 120 caractères) ne sont pas résumées. Le résumé s\'affiche en carte en haut de la note.') }));
    follow();
  }
  load();
  return box;
}

// Au démarrage de l'appli : si c'est activé et que des notes attendent (serveur redémarré, notes
// changées ailleurs), le serveur s'y remet tout de suite, en tâche de fond.
export async function autoSummaryWake() {
  let cfg;
  try { cfg = await api('GET', '/api/v1/ai/auto-summary'); } catch { return; }
  if (!cfg.enabled || !cfg.folders.length || !cfg.pending || cfg.job?.running || !cfg.chatReady) return;
  try { await api('POST', '/api/v1/ai/auto-summary/run', { body: {} }); } catch { /* l'IA n'est pas joignable */ }
}
