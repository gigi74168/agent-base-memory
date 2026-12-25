// Les mots qui arrivent dans une réponse de l'IA apparaissent en fondu (flous et teintés, puis nets).
// La réponse est redessinée à chaque morceau reçu : on retient quand chaque partie du texte est arrivée,
// et un mot encore en train d'apparaître reprend son animation là où elle en était.
import { calm } from './fx.js'; // v0.20 : suit aussi le réglage « Animations : aucune »
const DURATION = 900; // ms : durée de l'apparition d'un mot
const STAGGER = 28; // ms entre deux mots d'un même morceau
const seen = new WeakMap(); // message → [{ to, t }] : longueur du texte affiché à l'instant t

// body : le bloc qui vient d'être rempli ; m : le message (sert de clé) ; live : réponse en cours
export function revealWords(body, m, live) {
  if (!live && !seen.has(m)) return; // réponse ancienne : rien à animer
  if (calm()) return;
  const now = performance.now();
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest('pre, .katex, svg') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const nodes = [];
  let total = 0;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) { nodes.push([n, total]); total += n.data.length; }
  let marks = seen.get(m);
  if (!marks) { marks = []; seen.set(m, marks); }
  const prev = marks.length ? marks[marks.length - 1].to : 0;
  // à la fin, les derniers mots finissent leur apparition (on n'ajoute plus rien)
  if (live && total > prev) marks.push({ from: prev, to: total, t: now });
  // on oublie les morceaux déjà apparus
  while (marks.length > 1 && now - marks[0].t > DURATION + 1500) marks.shift();
  const active = marks.filter((k) => now - k.t < DURATION + 1500);
  if (!active.length) { if (!live) seen.delete(m); return; }
  const startAt = active[0].from;
  const count = new Map(); // mots déjà vus dans chaque morceau
  for (const [node, at] of nodes) {
    const end = at + node.data.length;
    if (end <= startAt) continue;
    const parts = node.data.split(/(\s+)/);
    const frag = document.createDocumentFragment();
    let pos = at;
    for (const p of parts) {
      if (!p) continue;
      const k = /\S/.test(p) ? active.find((x) => pos >= x.from && pos < x.to) : null;
      if (!k) { frag.append(p); pos += p.length; continue; }
      const idx = count.get(k) || 0;
      count.set(k, idx + 1);
      const delay = idx * STAGGER - (now - k.t);
      const s = document.createElement('span');
      s.className = 'ai-w';
      s.style.animationDelay = `${Math.round(Math.min(delay, 600))}ms`;
      s.textContent = p;
      frag.append(s);
      pos += p.length;
    }
    node.replaceWith(frag);
  }
}
