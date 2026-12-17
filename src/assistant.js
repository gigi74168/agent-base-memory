// Chatbot IA et assistant de code : prépare la conversation envoyée au fournisseur d'IA.
// - mode « notes » : l'IA répond à partir des notes trouvées dans la base (avec leurs titres en sources).
// - mode « code » : l'IA voit le fichier ouvert (ou la sélection) et peut proposer une nouvelle version
//   dans un bloc de code, que l'éditeur applique en un clic.
import { badRequest } from './errors.js';

const MAX_HISTORY = 20; // messages gardés de la conversation
const MAX_MSG = 20_000; // caractères par message
const MAX_NOTE = 3500; // caractères par note envoyée à l'IA
const MAX_NOTES = 6;
const MAX_FILE = 60_000; // caractères du fichier de code envoyés

const STOP = new Set(`le la les un une des du de d l au aux et ou où en dans sur sous pour par avec sans ce cet cette ces mon ma mes ton ta tes son sa ses notre nos votre vos leur leurs je tu il elle on nous vous ils elles me te se y ne pas plus moins que qui quoi quel quelle quels quelles est sont été être avoir ai as a ont fait faire comment pourquoi quand combien
  the a an and or of to in on for with without is are was were be been what which who how why when where do does did i you he she it we they my your this that these those can could should would will est-ce c qu j s n m t veux peux dis donne moi toi alors aussi très tout tous toutes rien`.split(/\s+/));

const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export function keywords(text, max = 8) {
  const seen = new Set();
  const out = [];
  for (const raw of String(text || '').split(/[^\p{L}\p{N}#_-]+/u)) {
    const w = raw.replace(/^[#-]+|[-]+$/g, '');
    const n = norm(w);
    if (w.length < 3 || STOP.has(n) || seen.has(n)) continue;
    seen.add(n);
    out.push(w);
    if (out.length >= max) break;
  }
  return out;
}

function cleanMessages(messages) {
  if (!Array.isArray(messages) || !messages.length) throw badRequest('Écris un message.', 'empty_chat');
  const list = messages
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-MAX_HISTORY)
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_MSG) }));
  if (!list.length || list[list.length - 1].role !== 'user') throw badRequest('Écris un message.', 'empty_chat');
  return list;
}

// Notes les plus proches de la question : chaque mot-clé cherché séparément, scores additionnés.
export async function findNotes(store, question, { current = null, limit = MAX_NOTES } = {}) {
  const scores = new Map();
  for (const w of keywords(question)) {
    const hits = await store.search(w, { limit: 15 }).catch(() => []);
    for (const h of hits) scores.set(h.path, (scores.get(h.path) || 0) + h.score);
  }
  let ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]).map(([p]) => p);
  // la note ouverte passe en premier
  if (current && /\.md$/i.test(current)) ranked = [current, ...ranked.filter((p) => p !== current)];
  const notes = [];
  for (const p of ranked.slice(0, limit)) {
    try {
      const n = await store.get(p);
      notes.push({ path: n.path, title: n.title, content: String(n.content || '').slice(0, MAX_NOTE) });
    } catch { /* supprimée entre-temps */ }
  }
  return notes;
}

const NOTES_SYSTEM = [
  'You are the assistant of a personal knowledge base made of Markdown notes.',
  'Answer in the language of the user\'s last message, in a friendly and concise way, using Markdown.',
  'Use the notes below when they are relevant. When you use a note, cite it with its title in double brackets, like [[Title]].',
  'If the notes do not contain the answer, say so plainly and answer from general knowledge, making clear it does not come from the notes.',
  'Never invent the content of a note.',
].join(' ');

const CODE_SYSTEM = [
  'You are a coding assistant inside a code editor. The user works on the file shown below.',
  'Answer in the language of the user\'s last message, briefly, using Markdown.',
  'When the user asks you to write, change, fix or refactor code, first explain the change in one or two sentences,',
  'then give the COMPLETE new version of the {target} in ONE fenced code block (```), with nothing left out: no "..." and no "rest of the code unchanged".',
  'The editor replaces the {target} with that block when the user clicks Apply, so the block must contain only code.',
  'If the user only asks a question, answer without a code block unless code helps.',
].join(' ');

// Construit la conversation complète (avec les notes ou le fichier) et la liste des sources.
export async function buildConversation(store, { messages, mode = 'notes', context = {} } = {}) {
  const list = cleanMessages(messages);
  if (mode === 'code') {
    const file = String(context.path || 'sans-titre').split('/').pop().slice(0, 200);
    const language = String(context.language || '').slice(0, 40);
    const content = typeof context.content === 'string' ? context.content : '';
    const sel = typeof context.selection === 'string' && context.selection.trim() ? context.selection.slice(0, MAX_FILE) : '';
    const target = sel ? 'selected code' : 'file';
    let ctx;
    if (sel) {
      ctx = `File: ${file}${language ? ` (${language})` : ''}\n\nThe user selected this part of the file (your code block replaces only this selection):\n\`\`\`\n${sel}\n\`\`\`\n\nWhole file for context:\n\`\`\`\n${content.slice(0, MAX_FILE)}\n\`\`\``;
    } else {
      if (content.length > MAX_FILE) throw badRequest('Fichier trop long pour l\'assistant : sélectionne la partie à modifier.', 'too_large');
      ctx = `File: ${file}${language ? ` (${language})` : ''}\n\n\`\`\`\n${content}\n\`\`\``;
    }
    return {
      messages: [{ role: 'system', content: `${CODE_SYSTEM.replaceAll('{target}', target)}\n\n${ctx}` }, ...list],
      sources: [],
      target: sel ? 'selection' : 'file',
    };
  }
  const notes = await findNotes(store, list.filter((m) => m.role === 'user').slice(-2).map((m) => m.content).join(' '), { current: context.path || null });
  const ctx = notes.length
    ? notes.map((n) => `### [[${n.title}]] (${n.path})\n${n.content}`).join('\n\n---\n\n')
    : '(no matching note found)';
  return {
    messages: [{ role: 'system', content: `${NOTES_SYSTEM}\n\nNotes:\n\n${ctx}` }, ...list],
    sources: notes.map((n) => ({ path: n.path, title: n.title })),
    target: null,
  };
}
