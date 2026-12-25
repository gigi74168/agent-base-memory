// Résumé d'une note par l'IA et liens proposés (panneau de droite, v0.15).
// Un bouton « Résumer et proposer des liens » : l'IA écrit un résumé (en direct), puis propose des notes
// proches qui ne sont pas encore reliées, chacune avec une phrase qui dit pourquoi.
// « Relier » ajoute le lien dans la section « Voir aussi » de la note ; « Ajouter en haut » met le résumé
// en citation sous le titre. Le résultat reste affiché tant que la page est ouverte (même note).
import { T } from './i18n.js';
import { h, ico } from './ui.js';
import { api } from './api.js';
import { renderMarkdown, autoSummaryOf } from './md.js';
import { streamLines } from './ai-stream.js';

let ready = null;
const aiReady = () => (ready ||= api('GET', '/api/v1/ai').then((s) => Boolean(s.chat)).catch(() => false));
const results = new Map(); // chemin de la note → { status, text, summary, links, linked:Set, error, ctrl }
const views = new Map(); // chemin de la note → dessin du panneau affiché (le panneau est refait à chaque mise à jour)

const dots = () => h('span', { class: 'ai-dots small', 'aria-hidden': 'true' },
  ...Array.from({ length: 9 }, (_, i) => h('i', { style: { '--d': (i % 3) + Math.floor(i / 3) } })));

// Le résumé en cours d'écriture : seulement ce qui vient avant « LINKS: ».
// v0.20 : seulement une ligne qui ne contient que ce mot (comme le serveur) : « Liens utiles du projet » reste dans le résumé
const liveSummary = (t) => t.split(/^[ \t>*#_]*(?:\d\.\s*)?\**\s*(?:LINKS|LIENS)\s*\**\s*:?\**[ \t]*$/im)[0].trim();

// ---------- changements de la note (sans réseau : app.js enregistre) ----------
// Ajoute « - [[lien]] » dans la section « Voir aussi » (créée à la fin si elle n'existe pas).
export function addSeeAlso(content, link, heading = T('Voir aussi')) {
  const text = String(content || '');
  if (text.includes(link)) return text;
  const lines = text.split('\n');
  const esc = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const at = lines.findIndex((l) => new RegExp(`^#{2,3}\\s+(?:${esc}|Voir aussi|See also)\\s*$`, 'i').test(l));
  if (at === -1) return `${text.replace(/\s*$/, '')}\n\n## ${heading}\n\n- ${link}\n`;
  let end = lines.length;
  for (let i = at + 1; i < lines.length; i++) if (/^#{1,3}\s/.test(lines[i])) { end = i; break; }
  let last = end;
  while (last > at + 1 && !lines[last - 1].trim()) last--;
  lines.splice(last, 0, `${last === at + 1 ? '\n' : ''}- ${link}`);
  return lines.join('\n');
}

// Met le résumé en citation sous le titre (ou en haut, après le frontmatter).
export function addSummary(content, summary, label = T('Résumé')) {
  const text = String(content || '');
  const quote = `> **${label}** : ${summary.trim().split('\n').join('\n> ')}\n`;
  const fm = text.match(/^---\n[\s\S]*?\n---\n?/);
  let at = fm ? fm[0].length : 0;
  const rest = text.slice(at);
  const h1 = rest.match(/^\s*# .*\n?/);
  if (h1) at += h1[0].length;
  const before = text.slice(0, at);
  const after = text.slice(at).replace(/^\n+/, '');
  return `${before}${before && !before.endsWith('\n\n') && h1 ? '\n' : ''}${quote}\n${after}`;
}

// ---------- le panneau ----------
// note : { path, content } ; resolve : pour les liens du résumé ; onEdit(fn) : change le contenu de la note ;
// onOpen(path) : ouvre une note proposée. content() : le texte actuel de la note ; onSaved() : la note a été
// changée par le serveur (v0.17.8 : le résumé est écrit dans la note, en carte « Résumé IA » en haut).
export function noteAiSection({ path, resolve, onEdit, onOpen, content = () => '', onSaved = () => {} }) {
  const box = h('div', { class: 'panel-section note-ai', 'data-slot': 'note-ai', hidden: true });
  views.set(path, () => { if (box.isConnected) draw(); });
  aiReady().then((ok) => { if (ok) { box.hidden = false; draw(); } });
  const refresh = () => views.get(path)?.();

  function draw() {
    const r = results.get(path);
    const title = h('h3', {}, ico('sparkles', 'ic-s'), ` ${T('Résumé IA')}`);
    const auto = autoSummaryOf(content());
    if (!r && auto) {
      // v0.17.8 : le résumé déjà écrit dans la note (automatique ou fait ici) se voit aussi dans le panneau
      const sum = h('div', { class: 'note-ai-sum md', 'data-note-ai': 'summary', 'data-note-ai-auto': '' });
      sum.append(renderMarkdown(auto, { path, resolve }).fragment);
      box.replaceChildren(title, sum, h('button', { type: 'button', class: 'btn small note-ai-go', 'data-note-ai': 'run', 'data-sound': 'open', onclick: run },
        ico('refresh', 'ic-s'), T('Refaire et proposer des liens')));
      return;
    }
    if (!r) {
      box.replaceChildren(title, h('button', { type: 'button', class: 'btn small note-ai-go', 'data-note-ai': 'run', 'data-sound': 'open', onclick: run },
        ico('sparkles', 'ic-s'), T('Résumer et proposer des liens')));
      return;
    }
    if (r.status === 'busy') {
      box.replaceChildren(title,
        h('div', { class: 'note-ai-line' }, dots(), h('span', { class: 'ai-ed-status shimmer', text: r.text ? T('L\'IA écrit…') : T('L\'IA lit la note…') }), h('span', { class: 'grow' }),
          h('button', { type: 'button', class: 'btn ghost small', onclick: () => { r.ctrl?.abort(); results.delete(path); draw(); } }, T('Arrêter'))),
        r.text ? h('div', { class: 'note-ai-sum live', text: liveSummary(r.text) }) : null);
      return;
    }
    if (r.status === 'error') {
      box.replaceChildren(title, h('div', { class: 'ai-ed-err', role: 'alert', text: r.error }),
        h('button', { type: 'button', class: 'btn small', onclick: run }, T('Réessayer')));
      return;
    }
    const sum = h('div', { class: 'note-ai-sum md', 'data-note-ai': 'summary' });
    sum.append(renderMarkdown(r.summary || T('(rien)'), { path, resolve }).fragment);
    const links = r.links.length
      ? r.links.map((l) => {
        const done = r.linked.has(l.path);
        return h('div', { class: 'note-ai-link', 'data-note-ai-link': l.path },
          h('button', { type: 'button', class: 'link-card', onclick: () => onOpen(l.path) }, h('span', { text: l.title }), l.why ? h('small', { text: l.why }) : null),
          h('button', { type: 'button', class: `btn small${done ? ' ghost' : ''}`, disabled: done, 'data-note-ai': 'link', title: T('Ajouter {link} dans « Voir aussi »', { link: l.link }),
            onclick: () => { onEdit((c) => addSeeAlso(c, l.link)); r.linked.add(l.path); draw(); } },
          ico(done ? 'check' : 'link', 'ic-s'), done ? T('Relié') : T('Relier')));
      })
      : [h('div', { class: 'empty', text: T('Aucune autre note ne semble liée.') })];
    box.replaceChildren(title, sum,
      h('div', { class: 'note-ai-actions' },
        r.saved ? h('span', { class: 'badge ok', 'data-note-ai': 'saved', text: T('Écrit en haut de la note') })
          : h('button', { type: 'button', class: 'btn small', 'data-note-ai': 'insert', disabled: !r.summary || r.inserted, onclick: () => { onEdit((c) => addSummary(c, r.summary)); r.inserted = true; draw(); } },
            ico(r.inserted ? 'check' : 'plus', 'ic-s'), r.inserted ? T('Ajouté') : T('Ajouter en haut de la note')),
        h('button', { type: 'button', class: 'btn ghost small', title: T('Refaire'), 'aria-label': T('Refaire'), onclick: run }, ico('refresh', 'ic-s'))),
      h('h4', { class: 'note-ai-sub', text: `${T('Liens proposés')} · ${r.links.length}` }),
      ...links);
  }

  async function run() {
    results.get(path)?.ctrl?.abort();
    const ctrl = new AbortController();
    const r = { status: 'busy', text: '', summary: '', links: [], linked: new Set(), ctrl };
    results.set(path, r);
    draw();
    let last = 0;
    try {
      await streamLines('/api/v1/ai/summary', { path, save: true }, {
        signal: ctrl.signal,
        on: {
          delta: (t) => { r.text += t; if (Date.now() - last > 80) { last = Date.now(); refresh(); } },
          reset: () => { r.text = ''; refresh(); },
          done: (o) => { r.summary = o.summary || ''; r.links = o.links || []; r.saved = o.saved === true; },
        },
      });
      if (results.get(path) !== r) return;
      r.status = 'done';
      if (r.saved) onSaved();
    } catch (e) {
      if (ctrl.signal.aborted) return;
      r.status = 'error'; r.error = T(e.message || 'Erreur');
    }
    refresh();
  }

  return box;
}
