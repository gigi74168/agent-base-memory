// Réglages › IA et chatbot › Fournisseur d'IA : carte d'état du serveur llama.cpp (llama-server).
// Tout vient du serveur (/health, /props, /v1/models, /slots, /metrics) : ce qu'il ne donne pas n'est
// pas affiché, et un point d'accès désactivé est dit clairement. Se rafraîchit tant que la carte est visible.
import { T, LOCALE } from './i18n.js';
import { api } from './api.js';
import { h, ico, toast } from './ui.js';

const EVERY = 5000;
const LIVE_MS = 5 * 60_000; // après 5 min sans y toucher, on arrête de demander
const nf = (n, d = 0) => new Intl.NumberFormat(LOCALE, { maximumFractionDigits: d }).format(n);
const short = (n) => new Intl.NumberFormat(LOCALE, { notation: 'compact', maximumFractionDigits: 1 }).format(n); // 7,6 Md
const bytes = (n) => (n >= 1e9 ? `${nf(n / 1e9, 1)} ${T('Go')}` : `${nf(n / 1e6)} ${T('Mo')}`);
const nameOf = (id) => String(id || '').split(/[\\/]/).pop();

const STATES = {
  ready: ['ok', () => T('prêt')],
  sleeping: ['ok', () => T('en veille')],
  loading: ['', () => T('chargement')],
  unloaded: ['', () => T('pas chargé')],
  auth: ['err', () => T('clé refusée')],
  unreachable: ['err', () => T('injoignable')],
  timeout: ['err', () => T('ne répond pas')],
  not_llama: ['err', () => T('pas un llama-server')],
};
const WHY = {
  sleeping: () => T('Le modèle est sorti de la mémoire après un moment sans demande : la prochaine le recharge.'),
  loading: () => T('Le serveur charge le modèle : la carte se met à jour toute seule.'),
  unloaded: () => T('Mode routeur : le modèle se charge à la première demande. Le contexte affiché est celui annoncé, le vrai vient après le chargement.'),
  auth: () => T('Le serveur demande une clé (--api-key) : colle-la dans « Clé API ».'),
  unreachable: () => T('Vérifie l\'adresse et que llama-server écoute hors de sa machine (--host 0.0.0.0). Dans Docker, localhost désigne le conteneur de l\'appli.'),
  timeout: () => T('Le serveur est joignable mais trop lent à répondre : réessaie dans un instant.'),
  not_llama: () => T('Cette adresse répond, mais pas comme llama-server. Pour une autre API compatible OpenAI, choisis « Autre ».'),
};
const MODEL_STATES = {
  loaded: () => T('chargé'), unloaded: () => T('pas chargé'), loading: () => T('chargement'), sleeping: () => T('en veille'),
  downloading: () => T('téléchargement'), downloaded: () => T('téléchargé'), failed: () => T('échec'),
};
export const modelState = (s) => MODEL_STATES[s]?.() || s || '';

const row = (label, ...val) => h('div', { class: 'llama-row' }, h('dt', { text: label }), h('dd', {}, ...val));
const cap = (on, label) => h('span', { class: `llama-cap${on ? ' on' : ''}`, 'data-cap': on ? 'yes' : 'no' }, ico(on ? 'check' : 'cross', 'ic-xs'), label);

// form() : les valeurs du formulaire (pas encore enregistrées) ; onInfo(info) après chaque lecture ;
// onPick(id) : un modèle du routeur est choisi.
export function llamaCard({ form, onInfo = () => {}, onPick = null }) {
  const badge = h('span', { class: 'badge', text: '…' });
  const title = h('b', { class: 'llama-name' });
  const body = h('div', { class: 'llama-body' });
  const btn = h('button', { class: 'btn ghost small', type: 'button', 'data-llama-refresh': '' }, ico('refresh', 'ic-s'), T('Actualiser'));
  const el = h('section', { class: 'llama-card', 'data-llama-card': '', 'aria-label': T('État du serveur llama.cpp') },
    h('header', { class: 'llama-head' }, badge, title, btn), body);
  let last = null; // dernière lecture complète (avec les moyennes de /metrics)
  let run = 0;
  let timer = null;
  let until = 0;

  // mode routeur : « Charger » d'avance (la 1re réponse n'attend pas), « Décharger » pour libérer la mémoire
  let acting = '';
  function actionOf(x) {
    const off = x.status === 'loaded' || x.status === 'sleeping';
    if (!off && x.status !== 'unloaded') return '';
    const b = h('button', { type: 'button', class: 'llama-act', 'data-llama-act': off ? 'unload' : 'load', disabled: Boolean(acting), text: off ? T('Décharger') : T('Charger'),
      'aria-label': off ? T('Décharger {name} de la mémoire', { name: nameOf(x.id) }) : T('Charger {name} en mémoire', { name: nameOf(x.id) }) });
    b.addEventListener('click', async () => {
      if (acting) return;
      acting = x.id;
      for (const o of el.querySelectorAll('.llama-act')) o.disabled = true;
      try { await api('POST', '/api/v1/code-ai/server/model', { body: { ...form(), target: x.id, load: !off } }); } catch (e) { toast([T(e.message), e.detail].filter(Boolean).join(' : '), { err: true }); } finally { acting = ''; load(false); }
    });
    return b;
  }

  function draw(i) {
    const [cls, label] = STATES[i.state] || STATES.unreachable;
    el.dataset.state = i.state;
    badge.className = `badge ${cls}`;
    badge.textContent = label();
    title.textContent = i.router && !i.model ? T('Mode routeur') : nameOf(i.model?.id) || 'llama.cpp';
    title.title = i.model?.id || '';
    const m = i.model;
    const rows = [];
    if (i.ctx) {
      rows.push(row(T('Contexte'), h('span', { 'data-llama-ctx': String(i.ctx), text: T('{n} tokens par discussion', { n: nf(i.ctx) }) }),
        i.ctxTrain ? h('small', { text: T('modèle entraîné sur {n}', { n: nf(i.ctxTrain) }) }) : ''));
    }
    const facts = m ? [m.quant, m.params ? T('{n} paramètres', { n: short(m.params) }) : '', m.size ? bytes(m.size) : ''].filter(Boolean) : [];
    if (facts.length) rows.push(row(T('Modèle'), h('span', { 'data-llama-facts': '', text: facts.join(' · ') })));
    if (i.slots) {
      rows.push(row(T('Slots'), h('span', { 'data-llama-slots': `${i.slots.busy ?? ''}/${i.slots.total}`, text: i.slots.busy === null ? nf(i.slots.total) : T('{busy} occupé(s) sur {total}', { busy: i.slots.busy, total: i.slots.total }) }),
        i.slots.list.length ? h('span', { class: 'llama-slots' }, ...i.slots.list.map((s) => {
          const pct = s.ctx && s.used ? Math.min(100, Math.round((s.used / s.ctx) * 100)) : 0;
          const tip = `${T('Slot {n}', { n: s.id })} : ${s.busy ? T('occupé') : T('libre')}${s.ctx && s.used !== null ? ` · ${nf(s.used)} / ${nf(s.ctx)} tokens` : ''}`;
          return h('i', { class: `llama-slot${s.busy ? ' busy' : ''}`, title: tip, role: 'img', 'aria-label': tip }, h('b', { style: { width: `${pct}%` } }));
        })) : ''));
    }
    const caps = [[i.vision, T('images')], [i.tools, T('outils')], [i.think, T('réflexion')]].filter(([v]) => v !== null);
    if (i.infill === false) caps.push([false, T('code avant et après le curseur')]);
    if (caps.length) rows.push(row(T('Sait faire'), h('span', { class: 'llama-caps' }, ...caps.map(([v, l]) => cap(v, l)))));
    const me = i.metrics;
    if (me && (me.genTps || me.promptTps)) {
      rows.push(row(T('Vitesse moyenne'), h('span', { 'data-llama-speed': '', text: [me.genTps ? T('{n} tok/s en écriture', { n: nf(me.genTps, 1) }) : '', me.promptTps ? T('{n} tok/s en lecture', { n: nf(me.promptTps, 1) }) : ''].filter(Boolean).join(' · ') }),
        h('small', { text: T('depuis le démarrage du serveur') })));
    }
    if (me?.deferred) rows.push(row(T('En attente'), T('{n} demande(s)', { n: me.deferred })));
    if (i.build) rows.push(row(T('Version'), h('span', { text: i.build })));
    const notes = [];
    if (WHY[i.state]) notes.push(WHY[i.state]());
    if (i.endpoints.props === 'off') notes.push(T('/props ne répond pas sur ce serveur : capacités inconnues, le reste marche.'));
    if (i.endpoints.slots === 'off') notes.push(T('/slots est désactivé (--no-slots) : l\'occupation n\'est pas visible.'));
    if (i.endpoints.metrics === 'off') notes.push(T('/metrics est désactivé : lance llama-server avec --metrics pour voir les vitesses moyennes.'));
    const wanted = form().model;
    if (!i.router && m?.id && wanted && ![m.id, m.file].includes(wanted)) notes.push(T('Le serveur n\'a qu\'un modèle : c\'est lui qui répond, quel que soit le nom enregistré.'));
    if (i.router && i.autoload === false) notes.push(T('Chargement à la demande coupé (--no-models-autoload) : charge le modèle côté serveur.'));
    const models = i.router && i.models.length ? h('div', { class: 'llama-models' },
      h('small', { text: i.maxLoaded ? T('Modèles du serveur ({max} chargés au plus)', { max: i.maxLoaded }) : T('Modèles du serveur') }),
      h('ul', {}, ...i.models.map((x) => {
        const st = x.failed ? 'failed' : x.status;
        const inside = [h('span', { class: 'llama-mname', text: nameOf(x.id) }), h('span', { class: `badge ${st === 'loaded' || st === 'sleeping' ? 'ok' : st === 'failed' ? 'err' : 'muted'}`, text: `${modelState(st)}${x.progress !== null ? ` ${x.progress} %` : ''}` })];
        const act = actionOf(x);
        return h('li', {}, onPick ? h('button', { type: 'button', class: x.id === m?.id ? 'on' : '', title: x.id, 'data-llama-model': x.id, 'data-status': st, 'aria-pressed': String(x.id === m?.id), onclick: () => onPick(x.id) }, ...inside) : h('span', { class: 'llama-mrow', 'data-llama-model': x.id, 'data-status': st }, ...inside), act);
      }))) : '';
    body.replaceChildren(rows.length ? h('dl', { class: 'llama-rows' }, ...rows) : '', models, ...notes.map((t) => h('p', { class: 'llama-note', text: t })));
  }

  async function load(light) {
    const mine = ++run;
    clearTimeout(timer);
    if (!light) { btn.disabled = true; until = Date.now() + LIVE_MS; }
    try {
      const i = await api('POST', '/api/v1/code-ai/server', { body: { ...form(), light } });
      if (mine !== run) return;
      // en direct, /metrics n'est pas relu : on garde ses dernières moyennes
      if (light && last && last.state === i.state && last.model?.id === i.model?.id) { i.metrics = last.metrics; if (i.endpoints.metrics === 'skipped') i.endpoints.metrics = last.endpoints.metrics; } else if (light && i.state === 'ready') { load(false); return; }
      last = i;
      draw(i);
      onInfo(i);
    } catch (e) {
      if (mine !== run) return;
      el.dataset.state = 'error';
      badge.className = 'badge err'; badge.textContent = T('erreur');
      title.textContent = 'llama.cpp';
      body.replaceChildren(h('p', { class: 'llama-note', text: T(e.message) }));
    } finally {
      if (mine === run) { btn.disabled = false; plan(); }
    }
  }
  function plan() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!el.isConnected || Date.now() > until) return;
      if (document.hidden || !el.getClientRects().length) { plan(); return; }
      load(true);
    }, EVERY);
  }
  btn.addEventListener('click', () => load(false));
  return { el, refresh: () => { last = null; load(false); }, stop: () => { run++; clearTimeout(timer); } };
}
