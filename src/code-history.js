// Assistant de code : ce que l'IA sait des échanges d'avant, et la place que tout ça prend.
// - codeHistory : les anciennes réponses disent ce que l'utilisateur a appliqué ou non, sans recopier des
//   blocs dont les lignes ne sont plus justes (le fichier montré en haut est toujours la version actuelle) ;
// - fileView : un fichier trop long pour le contexte est montré en partie (début, sélection, plan) ;
// - compact : pendant une longue réponse, les lectures dépassées sont retirées quand la place manque.
import { codeBlocks } from '../public/js/line-edits.js';

const DEFAULT_ROOM = 240_000; // caractères, si le contexte du modèle est inconnu
const CHARS_PER_TOKEN = 3; // du code, prudent
// Place pour toute la conversation, en caractères. ctx : contexte réel du modèle (tokens) ou null.
export const roomFor = (ctx) => (ctx > 0 ? Math.min(600_000, Math.max(9_000, Math.round((ctx - Math.min(2500, ctx * 0.25)) * CHARS_PER_TOKEN))) : DEFAULT_ROOM);

const whereOf = (b) => (b.range ? (b.range.after != null ? ` after line ${b.range.after}` : ` lines ${b.range.from}-${b.range.to}`) : '');
// messages : ceux du navigateur ; un message de l'IA peut porter « applied » (numéros de ses blocs appliqués).
export function codeHistory(messages) {
  if (!Array.isArray(messages)) return messages;
  const lastAi = messages.findLastIndex((m) => m?.role === 'assistant');
  const out = [];
  messages.forEach((m, i) => {
    if (!m || typeof m.content !== 'string') { out.push(m); return; }
    let text = m.content;
    if (m.role === 'assistant') {
      const known = Array.isArray(m.applied);
      const list = codeBlocks(text).map((b, k) => ({ ...b, k }));
      for (const b of list.reverse()) {
        const done = known && m.applied.includes(b.k);
        if (!b.path && !b.range && !b.edits && !b.refused && !done) continue; // un simple exemple de code
        const what = b.path || b.range || b.edits || b.refused ? `${b.path || 'the open file'}${whereOf(b)}` : 'the selected lines';
        const state = done ? 'APPLIED by the user' : b.refused ? 'could not be applied' : known ? 'NOT applied by the user' : 'maybe not applied: look at the current file';
        const keep = i === lastAi && !done && !b.refused;
        const f = '`'.repeat(Math.max(3, ...[...b.code.matchAll(/`{3,}/g)].map((x) => x[0].length + 1)));
        text = `${text.slice(0, b.at)}[Your edit of ${what}: ${state}${keep ? '. It was:' : ''}]${keep ? `\n${f}${b.lang}\n${b.code}\n${f}` : ''}${text.slice(b.end)}`;
      }
    }
    const prev = out[out.length - 1];
    // une réponse en erreur laisse deux demandes de suite : beaucoup de modèles locaux exigent l'alternance
    if (prev?.role === m.role && typeof prev.content === 'string' && !prev.images && !m.images) prev.content = `${prev.content}\n\n${text}`;
    else out.push({ ...m, content: text });
  });
  return out;
}

const DEF = /^\s*(?:export\s+|default\s+|async\s+|public\s+|private\s+|static\s+)*(?:function|class|def|interface|type|struct|fn|func|enum|module|const\s+\w+\s*=\s*(?:async\s*)?(?:\(|function|\w+\s*=>))|^#{1,4}\s|^\s*<(?:head|body|header|nav|main|section|article|footer|script|style|form|template)\b|^\s*@media\b|^[\w.#:\-[\]="', >]{2,80}\{\s*$/;
const num = (l, n) => `${String(n).padStart(3)} | ${l}`;
// → { text (numéroté), cut }. keep : { from, to } lignes à montrer en priorité (la sélection).
export function fileView(content, { max = Infinity, keep = null } = {}) {
  const lines = String(content ?? '').replace(/\n$/, '').split('\n');
  const all = lines.map((l, i) => num(l, i + 1));
  if (all.reduce((n, l) => n + l.length + 1, 0) <= max) return { text: all.join('\n'), cut: false };
  const show = new Set();
  let left = max * 0.8;
  const add = (i) => { if (i < 0 || i >= lines.length || show.has(i)) return true; left -= Math.min(all[i].length, 400) + 1; if (left < 0) return false; show.add(i); return true; };
  if (keep) {
    for (let i = keep.from - 1; i < keep.to; i++) if (!add(i)) break;
    for (let d = 1; d <= 60; d++) if (!add(keep.from - 1 - d) || !add(keep.to - 1 + d)) break;
  }
  for (let i = 0; i < lines.length; i++) if (!add(i)) break;
  const out = []; let hole = false; let plan = max * 0.2;
  lines.forEach((l, i) => {
    if (show.has(i)) { out.push(all[i].slice(0, 400)); hole = false; return; }
    if (DEF.test(l) && plan > 0) { const s = num(l.slice(0, 120), i + 1); plan -= s.length + 1; out.push(s); hole = false; return; }
    if (!hole) { out.push('    | (lines not shown)'); hole = true; }
  });
  return { text: out.join('\n'), cut: true };
}

const GONE = '(old result removed to save room: call read_file again if you need it)';
const size = (m) => (typeof m.content === 'string' ? m.content.length : 0) + (m.tool_calls ? JSON.stringify(m.tool_calls).length : 0);
// Retire d'abord les lectures d'un fichier relu ou modifié depuis, puis les plus vieux résultats.
// On ne touche à rien tant que ça tient : changer un vieux message oblige un serveur local à tout relire.
export function compact(msgs, room) {
  let total = msgs.reduce((n, m) => n + size(m), 0);
  if (total <= room * 0.9) return 0;
  const results = msgs.map((m, i) => ({ m, i })).filter(({ m }) => m.role === 'tool' && m.content.length > 400);
  const fileOf = (m) => /^(?:### |Edited |Rewrote |Created )(\S.*?)(?: \(|\.| It )/.exec(m.content)?.[1];
  const seen = new Set(); const old = [];
  for (const x of [...results].reverse()) { const f = fileOf(x.m); if (f && seen.has(f)) old.push(x); else if (f) seen.add(f); }
  let n = 0;
  for (const x of [...old.reverse(), ...results]) {
    if (total <= room * 0.6) break;
    if (x.m.content === GONE || results.indexOf(x) >= results.length - 2) continue;
    total -= x.m.content.length - GONE.length;
    x.m.content = GONE;
    n++;
  }
  return n;
}
