// Ce que l'écran de chat et l'assistant de code partagent : la réponse de l'IA en flux,
// les blocs de code « file=chemin » d'une réponse et un petit calcul de différences ligne à ligne.
import { T } from './i18n.js';
import { h } from './ui.js';
import { codeBlocks, stripNumbers, applyLineEdits as applyEdits } from './line-edits.js';

// Envoie la discussion et lit la réponse morceau par morceau.
// on.meta({ sources, target, folder }), on.delta(text), on.read({ paths, read }) : l'IA a lu des fichiers,
// le texte reçu jusque-là (la demande de lecture) est à oublier.
// on.web({ query } puis { results, error }) : recherche web en cours, puis ses résultats.
export function streamChat({ mode = 'notes', context = {}, messages, web = false, notes, effort, make, model, project, webBefore, signal, on = {} }) {
  return streamLines('/api/v1/ai/chat', { mode, context, messages, web: web || undefined, notes: notes === false ? false : undefined, effort: effort || undefined, make: make || undefined, model: model || undefined, project: project || undefined, webBefore: webBefore || undefined }, { signal, on });
}

// Éditeur IA : réécrit un passage. on.delta(text) ; renvoie le texte final nettoyé par le serveur.
export async function streamEdit({ text, instruction, before, after, title, signal, on = {} }) {
  let final = null;
  await streamLines('/api/v1/ai/edit', { text, instruction, before, after, title }, { signal, on: { ...on, done: (o) => { final = o.text; } } });
  return final;
}

export async function streamLines(url, body, { signal, on = {} }) {
  const res = await fetch(url, {
    method: 'POST', credentials: 'same-origin', signal,
    headers: { 'Content-Type': 'application/json', 'X-ABM': '1' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw Object.assign(new Error(j.message || T('Erreur {status}', { status: res.status })), { code: j.error, detail: j.detail, status: res.status });
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  // v0.20 : une ligne abîmée est ignorée (au lieu de couper la réponse), et le dernier morceau sans
  // retour à la ligne est lu aussi
  const handle = (line) => {
    if (!line) return;
    let o;
    try { o = JSON.parse(line); } catch { return; }
    if (o.type === 'meta') on.meta?.(o);
    else if (o.type === 'delta') on.delta?.(o.text);
    else if (o.type === 'think') on.think?.(o.text);
    else if (o.type === 'read') on.read?.(o);
    else if (o.type === 'web') on.web?.(o);
    else if (o.type === 'search') on.search?.(o);
    else if (o.type === 'done') on.done?.(o);
    else if (o.type === 'error') throw Object.assign(new Error(o.message), { code: o.error, detail: o.detail });
    else if (typeof o.type === 'string' && typeof on[o.type] === 'function') on[o.type](o);
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) { buf += dec.decode(); handle(buf.trim()); break; }
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      handle(line);
    }
  }
}

// Blocs « file=chemin lines=12-18 » d'une réponse et leur application : voir line-edits.js (partagé avec le serveur)
export { codeBlocks, stripNumbers };
export function applyLineEdits(text, edits, done = []) {
  try { return applyEdits(text, edits, done); } catch (e) {
    if (e.code !== 'lines_gone') throw e;
    throw new Error(T('Les lignes {from}-{to} n\'existent plus dans le fichier.', e.range));
  }
}

// Différences ligne à ligne (plus longue sous-suite commune). Pour les gros fichiers, un simple décompte.
export function lineDiff(before, after) {
  const a = String(before ?? '').replace(/\n$/, '').split('\n');
  const b = String(after ?? '').replace(/\n$/, '').split('\n');
  if (before == null || before === '') return { plus: after ? b.length : 0, minus: 0, ops: b.map((t) => ['+', t]) };
  if (a.length * b.length > 4_000_000) {
    const sa = new Set(a); const sb = new Set(b);
    return { plus: b.filter((x) => !sa.has(x)).length, minus: a.filter((x) => !sb.has(x)).length, ops: null };
  }
  const n = a.length, m = b.length;
  const w = m + 1;
  const L = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i * w + j] = a[i] === b[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
  const ops = [];
  let i = 0, j = 0, plus = 0, minus = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { ops.push([' ', a[i]]); i++; j++; }
    else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) { ops.push(['-', a[i++]]); minus++; }
    else { ops.push(['+', b[j++]]); plus++; }
  }
  while (i < n) { ops.push(['-', a[i++]]); minus++; }
  while (j < m) { ops.push(['+', b[j++]]); plus++; }
  return { plus, minus, ops };
}

// Vue des changements : lignes ajoutées et retirées, avec 2 lignes autour ; le reste est replié.
export function diffView(diff) {
  const box = h('div', { class: 'ai-diff', role: 'region', 'aria-label': T('Changements') });
  if (!diff.ops) { box.append(h('p', { class: 'muted', text: T('Fichier trop long pour montrer les changements.') })); return box; }
  const keep = new Set();
  diff.ops.forEach(([k], i) => { if (k !== ' ') for (let d = -2; d <= 2; d++) keep.add(i + d); });
  let skipped = 0;
  const flush = () => { if (skipped) { box.append(h('div', { class: 'ai-diff-skip', text: T('… {n} lignes sans changement', { n: skipped }) })); skipped = 0; } };
  diff.ops.forEach(([k, t], i) => {
    if (!keep.has(i)) { skipped++; return; }
    flush();
    box.append(h('div', { class: `ai-diff-line${k === '+' ? ' add' : k === '-' ? ' del' : ''}` }, h('span', { class: 'ai-diff-sign', text: k }), h('span', { text: t || ' ' })));
  });
  flush();
  return box;
}
