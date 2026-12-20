// Chatbot IA et assistant de code : prépare la conversation envoyée au fournisseur d'IA.
// - mode « notes » : l'IA répond à partir des notes trouvées dans la base (avec leurs titres en sources).
//   On peut lui donner des dossiers et des notes à lire en priorité (context.folders / context.notes).
// - mode « code » : l'IA travaille sur le dossier du fichier ouvert. Elle voit le fichier (ou la sélection),
//   la liste des fichiers du dossier et une partie de leur contenu ; elle peut demander à lire un fichier
//   (lignes « @read chemin ») et proposer de modifier ou créer plusieurs fichiers d'un coup
//   (un bloc de code par fichier, avec « file=chemin »). L'appli applique chaque bloc en un clic.
import { badRequest } from './errors.js';
import { cleanRelPath, dirName, fileKind, TEXT_KINDS } from './paths.js';

const MAX_HISTORY = 20; // messages gardés de la conversation
const MAX_MSG = 20_000; // caractères par message
const MAX_LAST = 200_000; // le message envoyé, avec ses fichiers joints (3 × 60 000 au plus)
const MAX_NOTE = 3500; // caractères par note envoyée à l'IA
const MAX_PINNED = 8_000; // caractères par note donnée à lire
const MAX_NOTES = 6;
const MAX_FILE = 60_000; // caractères du fichier de code envoyés
const MAX_EXTRA = 24_000; // caractères des autres fichiers du dossier (assistant de code)
const MAX_LIST = 200; // fichiers listés
const MAX_READ = 20_000; // caractères par fichier lu à la demande de l'IA
export const MAX_READ_ROUNDS = 3;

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

// v0.17.8 : images jointes au dernier message (4 au plus, 4 Mo chacune en data URL)
const IMG_URL = /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/;
function imagesOf(m) {
  const list = (Array.isArray(m.images) ? m.images : []).filter((u) => typeof u === 'string' && u.length < 4_000_000 && IMG_URL.test(u)).slice(0, 4);
  return list.length ? { images: list } : {};
}

function cleanMessages(messages) {
  if (!Array.isArray(messages) || !messages.length) throw badRequest('Écris un message.', 'empty_chat');
  const list = messages
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-MAX_HISTORY)
    // le dernier message peut porter des fichiers joints (v0.12) : il a plus de place
    .map((m, i, all) => ({ role: m.role, content: m.content.slice(0, i === all.length - 1 ? MAX_LAST : MAX_MSG), ...(i === all.length - 1 ? imagesOf(m) : {}) }));
  if (!list.length || list[list.length - 1].role !== 'user') throw badRequest('Écris un message.', 'empty_chat');
  return list;
}

const safePath = (p) => { try { return cleanRelPath(p); } catch { return null; } };
const cleanFolders = (v) => (Array.isArray(v) ? v : []).map((f) => (f === '' ? '' : safePath(f))).filter((f) => f != null).slice(0, 10);
const inFolders = (p, folders) => !folders.length || folders.some((f) => !f || p === f || p.startsWith(`${f}/`));

// Notes les plus proches de la question : chaque mot-clé cherché séparément, scores additionnés.
// folders : ne garder que les notes de ces dossiers (et compléter avec les plus récentes du dossier).
export async function findNotes(store, question, { current = null, limit = MAX_NOTES, folders = [], exclude = new Set() } = {}) {
  const scores = new Map();
  for (const w of keywords(question)) {
    const hits = await store.search(w, { limit: 25 }).catch(() => []);
    for (const h of hits) if (inFolders(h.path, folders) && !exclude.has(h.path)) scores.set(h.path, (scores.get(h.path) || 0) + h.score);
  }
  let ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]).map(([p]) => p);
  // la note ouverte passe en premier
  if (current && /\.md$/i.test(current) && !folders.length && !exclude.has(current)) ranked = [current, ...ranked.filter((p) => p !== current)];
  if (folders.length && ranked.length < limit) {
    const recent = [];
    for (const f of folders) recent.push(...(await store.list({ folder: f || null }).catch(() => [])));
    recent.sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)));
    for (const n of recent) if (!ranked.includes(n.path) && !exclude.has(n.path)) ranked.push(n.path);
  }
  const notes = [];
  for (const p of ranked.slice(0, limit)) {
    try {
      const n = await store.get(p);
      notes.push({ path: n.path, title: n.title, content: String(n.content || '').slice(0, MAX_NOTE) });
    } catch { /* supprimée entre-temps */ }
  }
  return notes;
}

// Lit une note ou un fichier texte pour l'IA (null s'il n'existe pas ou ne se lit pas comme du texte).
export async function readForAI(store, input, max = MAX_READ) {
  const p = safePath(String(input || '').trim().replace(/^["'`]+|["'`]+$/g, '').replace(/^\/+/, ''));
  if (!p) return null;
  try {
    if (/\.md$/i.test(p)) {
      const n = await store.get(p);
      const text = String(n.content || '');
      return { path: n.path, title: n.title, content: text.slice(0, max), cut: text.length > max };
    }
    if (!TEXT_KINDS.has(fileKind(p))) return null;
    const f = await store.readText(p);
    return { path: f.path, title: f.name, content: f.content.slice(0, max), cut: f.content.length > max };
  } catch { return null; }
}

// L'IA a-t-elle seulement demandé à lire des fichiers ? (lignes « @read chemin », rien d'autre)
export function readRequest(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  const paths = [];
  for (const line of t.split('\n')) {
    const l = line.trim();
    if (!l) continue;
    const m = l.match(/^@read\s+(.+)$/i);
    if (!m) return null;
    paths.push(m[1].trim());
  }
  return paths.length ? paths.slice(0, 6) : null;
}

// Contenu des fichiers demandés, renvoyé à l'IA comme un message de l'utilisateur.
export async function readReply(store, paths, { lines = false } = {}) {
  const parts = [];
  const read = [];
  for (const p of paths) {
    const f = await readForAI(store, p);
    if (!f) { parts.push(`### ${p}\n(not found or not a text file)`); continue; }
    read.push(f.path);
    parts.push(`### ${f.path}${f.cut ? ' (cut)' : ''}\n\`\`\`\n${lines ? numbered(f.content) : f.content}\n\`\`\``);
  }
  return { read, message: `Here are the files you asked for:\n\n${parts.join('\n\n')}\n\nNow answer my previous request. Do not ask to read the same files again.` };
}

// Outil de recherche web, ajouté au message système quand la recherche web est prête.
// L'IA s'en sert comme d'un outil, autant de fois qu'elle veut (mode agentique) : elle cherche,
// lit les résultats, cherche encore avec d'autres mots si besoin, puis répond. Seul garde-fou :
// un plafond par réponse (tours et recherches), pour ne pas tourner en rond.
export const MAX_SEARCH_ROUNDS = 8;
export const searchTool = (lines = 3, total = 0) => [
  'You have a web search tool, and you can use it as many times as you need' + (total ? ` (up to ${total} searches for this answer)` : '') + '.',
  'Work like an agent: think, call web_search, read the results, think again, search again if something is missing, then answer.',
  'When the web_search function is offered to you, call it (queries: short keywords, one subject each).',
  `If you need facts you are not sure about (a person, a recent event, a place, a price, a figure) and the question has no web search block, or its results do not answer, reply ONLY with one line per search: @search keywords (nothing else, at most ${lines} lines, short keywords, one subject per line, names exactly as the user wrote them), and you will get the results.`,
  'After reading results, you may search again with other keywords (@search) if facts are still missing, outdated or contradictory; when you have enough, answer.',
  'Never search the whole question as one sentence. Never repeat a search you already did. Never make up facts about real people.',
].join(' ');
export const SEARCH_TOOL = searchTool(3);

// Les mêmes outils, au format « function calling » (v0.17.5) : le modèle les appelle lui-même,
// sans écrire de ligne @search / @read (repli sur ces lignes si le fournisseur refuse les outils).
export const WEB_TOOL = {
  type: 'function',
  function: {
    name: 'web_search',
    description: 'Search the web. Use it for facts you are not sure about (people, recent events, places, prices, figures). You can call it several times: search, read the results, then search again with other keywords if facts are missing or contradictory.',
    parameters: { type: 'object', properties: { queries: { type: 'array', items: { type: 'string' }, description: 'Short keyword searches, one subject each (1 to 3).' } }, required: ['queries'] },
  },
};
export const READ_TOOL = {
  type: 'function',
  function: {
    name: 'read_file',
    description: 'Read files of the user\'s base (notes .md, code, csv…) by path, when a listed file may help.',
    parameters: { type: 'object', properties: { paths: { type: 'array', items: { type: 'string' }, description: 'Paths of the files to read (1 to 6).' } }, required: ['paths'] },
  },
};
// v0.17.6 : l'IA peut poser un questionnaire à choix (quand elle hésite) et montrer une mini page web
// (statistiques, graphique, petite appli) dans le chat. Ces deux outils terminent la réponse.
export const ASK_TOOL = {
  type: 'function',
  function: {
    name: 'ask_user',
    description: 'Ask the user 1 to 4 multiple-choice questions when the request is ambiguous or you need their preference before you can answer well. They see a clickable questionnaire and their answers come back as their next message. Write at most one short sentence before calling it; it ends your answer.',
    parameters: { type: 'object', properties: {
      title: { type: 'string', description: 'Short title of the questionnaire.' },
      questions: { type: 'array', items: { type: 'object', properties: {
        question: { type: 'string' }, options: { type: 'array', items: { type: 'string' }, description: '2 to 6 short choices.' }, multiple: { type: 'boolean', description: 'true if several choices can be picked.' },
      }, required: ['question', 'options'] } },
    }, required: ['questions'] },
  },
};
export const ARTIFACT_TOOL = {
  type: 'function',
  function: {
    name: 'show_artifact',
    description: 'Show the user a small self-contained web page right inside the chat: statistics, a chart, a table, a timeline, a calculator, a mini app or game. Give ONE complete HTML document with its CSS and JavaScript inline (https libraries from a CDN are fine, no local files). Write your short explanation before calling it; it ends your answer.',
    parameters: { type: 'object', properties: { title: { type: 'string', description: 'Short title shown above the page.' }, html: { type: 'string', description: 'The complete HTML document.' } }, required: ['html'] },
  },
};
const fenceFor = (body) => '`'.repeat(Math.max(3, ...[...String(body).matchAll(/`{3,}/g)].map((m) => m[0].length + 1)));
// Appel ask_user → bloc ```questionnaire (JSON) que l'appli affiche en questionnaire cliquable ; null si vide.
export function askBlock(args) {
  const qs = (Array.isArray(args?.questions) ? args.questions : args?.question ? [args] : []).slice(0, 4).map((q) => ({
    q: String(q?.question ?? q?.q ?? '').trim().slice(0, 200),
    options: (Array.isArray(q?.options) ? q.options : []).map((o) => String(typeof o === 'object' ? o?.label ?? '' : o).trim().slice(0, 120)).filter(Boolean).slice(0, 6),
    ...(q?.multiple === true || q?.multi === true ? { multi: true } : {}),
  })).filter((q) => q.q && q.options.length >= 2);
  if (!qs.length) return null;
  const json = JSON.stringify({ ...(args?.title ? { title: String(args.title).trim().slice(0, 120) } : {}), questions: qs }, null, 1);
  return `\n\n\`\`\`questionnaire\n${json}\n\`\`\`\n`;
}
// Appel show_artifact → bloc ```artifact title="…" affiché dans un cadre isolé ; null si vide.
export function artifactBlock(args) {
  const html = String(args?.html ?? args?.content ?? '').trim();
  if (!html) return null;
  const title = String(args?.title || 'Page').replace(/["\n`]/g, ' ').trim().slice(0, 80) || 'Page';
  const f = fenceFor(html);
  return `\n\n${f}artifact title="${title}"\n${html.slice(0, 200000)}\n${f}\n`;
}
export const INTERACTIVE_HINT = 'If the request is ambiguous and a choice from the user would really change your answer, you can ask them with a clickable questionnaire (tool ask_user, or a ```questionnaire block holding JSON like {"title": "...", "questions": [{"q": "...", "options": ["...", "..."], "multi": false}]}); then stop and wait. To show statistics, a chart, a table, a timeline or a small interactive page right in the chat without creating a file, use the tool show_artifact, or write ONE ```artifact title="..." block holding a complete HTML page (inline CSS and JS).';

// Arguments d'un appel d'outil → liste de textes propres (« queries » ou « query », « paths » ou « path »).
export function toolList(args, ...keys) {
  for (const k of keys) {
    const v = args?.[k];
    if (Array.isArray(v)) return v.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().slice(0, 200));
    if (typeof v === 'string' && v.trim()) return [v.trim().slice(0, 200)];
  }
  return [];
}

// Effort choisi dans la barre de saisie : « Rapide » répond vite (une recherche au plus),
// « Poussé » cherche partout (base + web, plusieurs fois) et lit plus de fichiers avant de répondre.
export const EFFORT = {
  // « Rapide » (le choix par défaut) : l'IA peut aussi relancer ses recherches, mais moins (4 tours, 8 recherches)
  low: { reads: 1, searches: 4, maxQueries: 8, planMax: 2, lines: 3, notes: 4, prompt: 'Effort: quick. Give a short, direct answer (a few sentences or a short list). Use what is already shown; ask to read a file or to search the web only when you need it, then answer.' },
  // « Normal » : l'IA relance ses recherches autant qu'il faut (8 tours, 20 recherches au plus)
  medium: { reads: MAX_READ_ROUNDS, searches: MAX_SEARCH_ROUNDS, maxQueries: 20, planMax: 3, lines: 3, notes: MAX_NOTES, prompt: '' },
  // « Poussé » : jusqu'à 50 recherches en tout, que l'IA choisit elle-même (6 d'un coup au plus)
  high: { reads: 5, searches: 20, maxQueries: 50, planMax: 6, lines: 6, notes: 10, alwaysWeb: true, prompt: 'Effort: thorough. Look everywhere before answering: use the notes shown, ask to read (@read) every listed file that may help. You may search the web as many times as you need (up to 50 searches in total): you choose each search yourself, so for a complex question search each part separately (each option, each figure, each person or party), then search again with other keywords (@search) whenever facts are missing, outdated or contradictory. Cross-check what you find, then give a complete, well-organised answer with figures, that says where each fact comes from.' },
};
export const effortOf = (v) => (v === 'low' || v === 'high' ? v : 'medium');
// Ce que l'utilisateur veut créer (menu « + » de la barre de saisie).
const MAKE = {
  note: 'a note (.md)', slides: 'a presentation (.slides.md)', document: 'a rich document (.html)', sheet: 'a spreadsheet (.csv)', board: 'a project board (.board.json)',
  code: 'code: a web page or small app (ONE complete .html file with its CSS and JavaScript inside, like an artifact; it runs live in the app), or a code file in the language asked (.js, .py, …)',
};
export const makeHint = (k) => (MAKE[k] ? `The user picked "${MAKE[k]}" in the menu: create it with a file= block, unless the message clearly asks for something else.` : '');

const NOTES_SYSTEM = [
  'You are the assistant of a personal knowledge base made of Markdown notes.',
  'Answer in the language of the user\'s last message, in a friendly and concise way, using Markdown. In French, use the informal « tu ».',
  'Use the notes below when they are relevant. When you use a note, cite it with its title in double brackets, like [[Title]].',
  'Some questions end with a web search block added by the app: those results are not notes. Cite them only with their number, like [1], never with double brackets.',
  'If the notes do not contain the answer, say so plainly and answer from general knowledge, making clear it does not come from the notes.',
  'Never invent the content of a note.',
  'If you need the full text of a note or file from the list below that is not shown, reply ONLY with one line per file: @read path/to/file (nothing else), and you will get it.',
  'When the user asks you to create a note, a presentation, a document, a spreadsheet, a web page or code, say in one sentence what you made, then write its COMPLETE content in a fenced code block whose opening line is the language followed by file=<path>, for example:\n```markdown file=Cours/Résumé.md\n...\n```\n',
  'Use .md for a note; .slides.md for a presentation (Markdown, one slide per block separated by a line with only ---, a title per slide); .html for a rich document (one complete page with its styles inside); .csv for a spreadsheet (comma-separated, first line = column names); .board.json for a project board / kanban (JSON: {"title": "...", "columns": [{"name": "Backlog", "cards": [{"title": "...", "priority": "low|medium|high|urgent", "area": "...", "project": "...", "people": ["..."], "notes": "..."}]}, {"name": "À faire", "cards": []}, {"name": "En cours", "cards": []}, {"name": "À vérifier", "cards": []}, {"name": "Fait", "cards": []}]}), written in a ```json file=... block; for a web page, a small app, a game or a visual (like an artifact), ONE complete .html file (```html file=...) with its CSS and JavaScript inside, no other local file (https libraries are fine), it runs live in the app; for other code, its usual extension (.js, .py, .sh, …).',
  'Choose a clear file name and a sensible folder (the chosen folder if there is one). The user then clicks Create to save it in their base. Do not use file= for anything else.',
].join(' ');

// v0.17.8 : un vrai agent de code. Il voit les fichiers avec leurs numéros de ligne, peut ne changer
// que quelques lignes (lines=A-B, after=N), chercher sur le web (doc d'une API, message d'erreur…) et
// lire d'autres fichiers avant de répondre.
const CODE_SYSTEM = [
  'You are an expert software engineer working as a coding agent inside the code editor of the user\'s workspace (a self-hosted knowledge base where code files live next to Markdown notes).',
  'The user works on the file shown below, inside the folder "{folder}". Files are shown with line numbers ("  12 | code"): the numbers are NOT part of the code.',
  'Answer in the language of the user\'s last message, briefly and precisely, using Markdown.',
  '',
  'How you work:',
  '1. Understand the request and the code first. If a file you need is not shown, read it (tool read_file, or a reply made ONLY of lines "@read path/to/file").',
  '{web}',
  '2. Find the real cause before changing anything. Do not invent functions, options or files that do not exist.',
  '3. Make the smallest change that fully solves the problem; keep the existing style, indentation, names and comments.',
  '4. Say in one or two sentences what you change and why, then give the edits. After the edits, mention anything the user must check or run.',
  '',
  'How to give edits (the editor shows each one with Apply and a diff):',
  '- Change some lines of an existing file: a fenced block whose opening line is the language, file=<path> and lines=<first>-<last> (line numbers of the version shown). Its content REPLACES exactly those lines, so include every line of that range that must stay. Example:\n```js file={example_open} lines=12-15\n...new lines 12 to 15...\n```',
  '- Insert new lines without removing any: after=<line> instead of lines= (after=0 inserts at the very top).',
  '- Delete lines: lines=<first>-<last> with an empty block.',
  '- Several edits in one file are fine: always use the line numbers of the version shown, never renumber, and never let two edits overlap.',
  '- New file, or a change touching most of a file: file=<path> without lines=, holding the COMPLETE file (no "..." and no "rest unchanged").',
  '- Never copy the line numbers or the " | " into the code. Always give the full path in file=, written like the paths below.',
  '{selection}',
  'If the user only asks a question, answer without edits unless code helps. Never delete files.',
].join('\n');
const CODE_WEB = '   You can search the web (tool web_search, or a reply made ONLY of lines "@search keywords") for library docs, API changes, error messages or versions you are not sure about; then answer with what you found.';

// Fichier avec ses numéros de ligne, pour que l'IA puisse viser des lignes précises.
export function numbered(text, start = 1) {
  const lines = String(text ?? '').replace(/\n$/, '').split('\n');
  const w = String(start + lines.length - 1).length;
  return lines.map((l, i) => `${String(start + i).padStart(Math.max(w, 3))} | ${l}`).join('\n');
}

// Construit la conversation complète (avec les notes ou le dossier) et la liste des sources.
export async function buildConversation(store, { messages, mode = 'notes', context = {}, effort = 'medium', notes: useNotes = true, web = false } = {}) {
  const list = cleanMessages(messages);
  const lastUser = list.filter((m) => m.role === 'user').slice(-2).map((m) => m.content).join(' ');
  if (mode === 'code') return codeConversation(store, list, lastUser, context, { web });

  const folders = cleanFolders(context.folders);
  const pinnedPaths = (Array.isArray(context.notes) ? context.notes : []).slice(0, 4);
  const pinned = [];
  for (const p of pinnedPaths) { const n = await readForAI(store, p, MAX_PINNED); if (n) pinned.push(n); }
  const exclude = new Set(pinned.map((n) => n.path));
  // interrupteur « Mes notes » coupé : pas de recherche dans les notes (sauf celles jointes exprès)
  const notes = useNotes ? await findNotes(store, lastUser, { current: context.path || null, folders, exclude, limit: Math.max(folders.length ? 8 : 0, EFFORT[effortOf(effort)].notes) }) : [];
  const all = [...pinned, ...notes];
  const ctx = all.length
    ? all.map((n) => `### [[${n.title}]] (${n.path})\n${n.content}`).join('\n\n---\n\n')
    : (useNotes ? '(no matching note found)' : '(the user turned off the search in their notes for this message: answer without their notes, do not say you looked in them)');
  let extra = '';
  if (folders.length) {
    const shown = new Set(all.map((n) => n.path));
    const others = [];
    for (const f of folders) {
      for (const n of await store.list({ folder: f || null }).catch(() => [])) if (!shown.has(n.path)) others.push(n.path);
      for (const x of await store.listFiles({ folder: f || null }).catch(() => [])) if (TEXT_KINDS.has(x.kind)) others.push(x.path);
    }
    const names = folders.map((f) => (f ? `"${f}"` : 'the whole base')).join(', ');
    const inside = all.map((n) => `- ${n.path} (shown above)`);
    extra = `\n\nIMPORTANT: the user chose the folder(s) ${names} for this conversation. When they say "this folder", "ce dossier", "here" or "my notes", they mean ${names}: never ask which folder. Answer from its files: the notes above come from it${others.length ? `, and these other files are there too (use @read to open the ones you need):\n${[...new Set(others)].slice(0, MAX_LIST).map((p) => `- ${p}`).join('\n')}` : '.'}${inside.length ? `\nFiles shown above:\n${inside.join('\n')}` : `\n(The folder has no note${others.length ? ' shown' : ''}.)`}`;
  }
  return {
    messages: [{ role: 'system', content: `${NOTES_SYSTEM}\n\nNotes:\n\n${ctx}${extra}` }, ...list],
    sources: all.map((n) => ({ path: n.path, title: n.title })),
    pinned: pinned.map((n) => n.path),
    target: null,
  };
}

async function codeConversation(store, list, lastUser, context, { web = false } = {}) {
  const filePath = safePath(context.path) || 'sans-titre.txt';
  const language = String(context.language || '').slice(0, 40);
  const content = typeof context.content === 'string' ? context.content : '';
  const sel = typeof context.selection === 'string' && context.selection.trim() ? context.selection.slice(0, MAX_FILE) : '';
  const folder = context.folder === '' ? '' : (safePath(context.folder) ?? dirName(filePath));
  if (!sel && content.length > MAX_FILE) throw badRequest('Fichier trop long pour l\'assistant : sélectionne la partie à modifier.', 'too_large');

  // les fichiers du dossier (code, texte, notes), sans le fichier ouvert
  const files = [];
  for (const f of await store.listFiles({ folder: folder || null }).catch(() => [])) if (TEXT_KINDS.has(f.kind)) files.push({ path: f.path, size: f.size });
  for (const n of await store.list({ folder: folder || null }).catch(() => [])) files.push({ path: n.path, size: n.size });
  files.sort((a, b) => a.path.localeCompare(b.path));
  const listed = files.filter((f) => f.path !== filePath).slice(0, MAX_LIST);

  // d'autres fichiers à montrer : ceux nommés dans la demande, puis les petits du même dossier
  const said = norm(lastUser);
  // v0.17.8 : fichiers ajoutés exprès au contexte par l'utilisateur (bouton « + » de l'assistant)
  const pinned = new Set((Array.isArray(context.files) ? context.files : []).filter((x) => typeof x === 'string').slice(0, 8));
  const named = listed.filter((f) => pinned.has(f.path) || said.includes(norm(f.path.split('/').pop())));
  const near = listed.filter((f) => dirName(f.path) === dirName(filePath) && !named.includes(f)).sort((a, b) => a.size - b.size);
  let budget = MAX_EXTRA;
  const shown = [];
  for (const f of [...named, ...near]) {
    if (budget < 400) break;
    const r = await readForAI(store, f.path, Math.min(budget, 12_000));
    if (!r || (r.cut && !named.includes(f))) continue;
    shown.push(r);
    budget -= r.content.length;
  }

  const selLines = sel && Number.isInteger(context.selFrom) && Number.isInteger(context.selTo) && context.selFrom > 0 && context.selTo >= context.selFrom
    ? ` (lines ${context.selFrom}-${context.selTo})` : '';
  const selRule = sel
    ? `The user selected part of the open file${selLines}: their request is about that part. A code block WITHOUT file= replaces only that selection; prefer file=…  lines=… edits.`
    : 'A code block without file= replaces the whole open file: prefer file=… lines=… edits for small changes.';
  let ctx = `Workspace folder: ${folder || '(root of the base)'}\nOpen file: ${filePath}${language ? ` (${language})` : ''}, ${content.split('\n').length} lines\n\n`;
  if (sel) ctx += `Selected part of the open file${selLines}:\n\`\`\`\n${sel}\n\`\`\`\n\nWhole open file:\n\`\`\`\n${numbered(content.slice(0, MAX_FILE))}\n\`\`\``;
  else ctx += `\`\`\`\n${numbered(content)}\n\`\`\``;
  if (listed.length) ctx += `\n\nOther files in the folder:\n${listed.map((f) => `- ${f.path}`).join('\n')}`;
  if (shown.length) ctx += `\n\n${shown.map((f) => `### ${f.path}${f.cut ? ' (cut: read it whole before editing)' : ''}\n\`\`\`\n${numbered(f.content)}\n\`\`\``).join('\n\n')}`;
  const how = context.mode === 'plan'
    ? '\n\nMode PLAN: first give a short numbered plan of the change (files, functions, lines) and ask the user to confirm. Give the edits only once the user has approved a plan.'
    : context.mode === 'ask' ? '\n\nMode QUESTION: answer and explain; do not give file edits (code examples are fine without file=).' : '';
  const system = (CODE_SYSTEM + how).replaceAll('{folder}', folder || '/').replace('{example_open}', filePath).replace('{selection}', selRule).replace('{web}', web ? CODE_WEB : '');
  return {
    messages: [{ role: 'system', content: `${system}\n\n${ctx}` }, ...list],
    sources: shown.map((f) => ({ path: f.path, title: f.title })),
    target: sel ? 'selection' : 'file',
    folder,
  };
}

// ---------- éditeur IA : l'IA réécrit le passage sélectionné d'une note ----------
// L'IA ne voit que la sélection, un peu de texte autour (pour le ton et le contexte) et la consigne.
const MAX_EDIT = 12_000; // caractères de la sélection
const MAX_AROUND = 1_500; // caractères avant et après
const MAX_INSTRUCTION = 500;
const EDIT_SYSTEM = `You edit one passage of a Markdown note, side by side with its author.
Return ONLY the new version of the passage: no preamble, no explanation, no quotes, no code fence around it.
Keep the Markdown (headings, lists, **bold**, [[wiki links]], #tags) unless asked otherwise.
Write in the same language as the passage unless asked to translate.
If the instruction asks to continue, return only the new text that follows the passage.`;

export function editConversation({ text, instruction, before = '', after = '', title = '' } = {}) {
  const sel = typeof text === 'string' ? text : '';
  const ask = typeof instruction === 'string' ? instruction.trim().slice(0, MAX_INSTRUCTION) : '';
  if (!sel.trim()) throw badRequest('Sélectionne un passage.', 'empty_selection');
  if (sel.length > MAX_EDIT) throw badRequest('Passage trop long : sélectionne moins de texte.', 'selection_too_long');
  if (!ask) throw badRequest('Dis à l\'IA quoi faire.', 'empty_instruction');
  const str = (v) => (typeof v === 'string' ? v : '');
  const parts = [
    title ? `Note: ${str(title).slice(0, 200)}` : '',
    str(before) ? `Text before the passage (do not repeat it):\n"""\n${str(before).slice(-MAX_AROUND)}\n"""` : '',
    `Passage:\n"""\n${sel}\n"""`,
    str(after) ? `Text after the passage (do not repeat it):\n"""\n${str(after).slice(0, MAX_AROUND)}\n"""` : '',
    `Instruction: ${ask}`,
  ].filter(Boolean);
  return [{ role: 'system', content: EDIT_SYSTEM }, { role: 'user', content: parts.join('\n\n') }];
}

// Ce que renvoie l'IA, sans l'emballage qu'elle ajoute parfois (bloc de code, guillemets).
export function cleanEdit(raw) {
  let t = String(raw ?? '').replace(/\r\n/g, '\n');
  const fence = t.trim().match(/^(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n?\1\s*$/);
  if (fence) t = fence[2];
  t = t.replace(/^\s*"""\n?/, '').replace(/\n?"""\s*$/, '');
  return t.replace(/^\n+/, '').replace(/\s+$/, '');
}

// Notes vraiment utilisées dans la réponse : citées ([[Titre]] ou titre écrit en toutes lettres),
// lues à la demande de l'IA (@read) ou choisies par l'utilisateur. Les autres ne sont pas montrées.
const fold = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’`´]/g, "'").toLowerCase().replace(/\s+/g, ' ').trim();
export function usedSources(answer, sources = [], { read = [], pinned = [] } = {}) {
  const text = fold(answer);
  const links = new Set([...String(answer || '').matchAll(/\[\[([^\]|#]+)/g)].map((m) => fold(m[1])));
  const keep = new Set([...read, ...pinned]);
  return sources.filter((s) => {
    if (keep.has(s.path)) return true;
    const title = fold(s.title);
    const name = fold(String(s.path).split('/').pop().replace(/\.[^.]+$/, ''));
    if (links.has(title) || links.has(name)) return true;
    return (title.length >= 8 && text.includes(title)) || (name.length >= 10 && text.includes(name));
  });
}

// ---------- résumé d'une note et liens proposés (v0.15) ----------
// 1) relatedNotes : notes proches, trouvées sans IA (mots les plus fréquents de la note, cherchés un par un).
//    Les notes déjà reliées (dans un sens ou dans l'autre) sont laissées de côté. Sert aussi à l'outil MCP suggest_links.
// 2) summaryConversation : l'IA résume la note et choisit, dans cette liste, les notes vraiment liées.
// 3) parseSummary : le résumé et les liens retenus (uniquement des notes de la liste : l'IA ne peut pas en inventer).
const MAX_SUM_NOTE = 12_000; // caractères de la note envoyés à l'IA
const MAX_CANDIDATE = 300; // caractères d'extrait par note proposée
export const MAX_RELATED = 12;

// Texte d'une note sans ce qui gêne le décompte des mots (frontmatter, code, liens d'images, adresses).
const plain = (md) => String(md || '')
  .replace(/^---\n[\s\S]*?\n---\n?/, '')
  .replace(/```[\s\S]*?```/g, ' ')
  .replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, ' ')
  .replace(/https?:\/\/\S+/g, ' ');

// Mots les plus parlants d'un texte : ceux du titre d'abord, puis les plus fréquents (4 lettres au moins).
export function topWords(title, text, max = 10) {
  const count = new Map();
  const first = new Map();
  for (const raw of plain(text).split(/[^\p{L}\p{N}_-]+/u)) {
    const w = raw.replace(/^-+|-+$/g, '');
    const n = norm(w);
    if (w.length < 4 || STOP.has(n) || /^\d+$/.test(n)) continue;
    count.set(n, (count.get(n) || 0) + 1);
    if (!first.has(n)) first.set(n, w);
  }
  const fromTitle = keywords(title, 4).filter((w) => !/^\d+$/.test(w));
  const seen = new Set(fromTitle.map(norm));
  const byCount = [...count.entries()].filter(([n, c]) => c >= 2 && !seen.has(n)).sort((a, b) => b[1] - a[1]).map(([n]) => first.get(n));
  return [...fromTitle, ...byCount].slice(0, max);
}

// Notes proches d'une note, sans IA. Renvoie [{ path, title, score, words, snippet }], la plus proche d'abord.
export async function relatedNotes(store, input, { limit = MAX_RELATED } = {}) {
  const note = await store.get(input);
  const skip = new Set([note.path, ...(note.links || []), ...(note.backlinks || [])]);
  const words = topWords(note.title, `${(note.tags || []).join(' ')}\n${note.content}`);
  const found = new Map();
  for (const w of words) {
    const hits = (await store.search(w, { limit: 50 }).catch(() => [])).filter((x) => !skip.has(x.path));
    if (!hits.length) continue;
    // un mot présent dans beaucoup de notes compte moins
    const weight = 1 / Math.sqrt(hits.length);
    for (const x of hits) {
      const cur = found.get(x.path) || { path: x.path, title: x.title, score: 0, words: [], snippet: x.snippet || '' };
      cur.score += Math.min(x.score, 30) * weight;
      cur.words.push(w);
      found.set(x.path, cur);
    }
  }
  // une seule petite rencontre (un mot, une fois) ne suffit pas
  return [...found.values()]
    .filter((x) => x.words.length >= 2 || x.score >= 6)
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, Math.max(1, Math.min(limit, 30)))
    .map((x) => ({ ...x, score: Math.round(x.score * 10) / 10 }));
}

const SUMMARY_SYSTEM = `You help the user organise a personal knowledge base of Markdown notes.
You get one note, then a numbered list of other notes of the base that may be related to it.
Write in the language of the note. In French, use the informal « tu » if you address the user.
Reply in exactly this format, with nothing before or after:
1. A short summary of the note: 2 to 4 sentences (or a short bullet list if the note is a list), plain Markdown, no heading, no preamble like "This note".
2. A line with only: LINKS:
3. One line per note of the list that is truly related to this one (at most 5, best first): the note's number, a | sign, then one short sentence (under 15 words) saying what links them. For example:
3 | Same project, this note lists its tasks.
Leave out notes that only share a common word. If none is truly related, write nothing after LINKS:.
Never invent a note that is not in the list.`;

export function summaryConversation(note, candidates = []) {
  if (!note || !String(note.content || '').trim()) throw badRequest('La note est vide : rien à résumer.', 'empty_note');
  const text = String(note.content);
  const list = candidates.length
    ? candidates.map((c, i) => `${i + 1}. [[${c.title}]] (${c.path})${c.snippet ? `\n   ${String(c.snippet).slice(0, MAX_CANDIDATE)}` : ''}`).join('\n')
    : '(no other note found)';
  const user = [
    `Note: [[${note.title}]] (${note.path})`,
    `"""\n${text.slice(0, MAX_SUM_NOTE)}${text.length > MAX_SUM_NOTE ? '\n(…cut)' : ''}\n"""`,
    `Other notes of the base:\n${list}`,
  ].join('\n\n');
  return [{ role: 'system', content: SUMMARY_SYSTEM }, { role: 'user', content: user }];
}

// Réponse de l'IA → { summary, links: [{ path, title, why }] }. Les notes hors de la liste sont ignorées.
export function parseSummary(raw, candidates = []) {
  let t = String(raw ?? '').replace(/\r\n/g, '\n');
  const fence = t.trim().match(/^(`{3,})[^\n]*\n([\s\S]*?)\n?\1\s*$/);
  if (fence) t = fence[2];
  const m = t.match(/^[ \t>*#_]*(?:\d\.\s*)?\**\s*(?:LINKS|LIENS)\s*\**\s*:?\**[ \t]*$/im);
  const summary = (m ? t.slice(0, m.index) : t).replace(/^\s*(?:1\.\s*)?(?:\*\*)?(?:summary|résumé)(?:\*\*)?\s*:\s*/i, '').trim();
  const links = [];
  if (m) {
    const byTitle = new Map(candidates.map((c) => [fold(c.title), c]));
    for (const line of t.slice(m.index + m[0].length).split('\n')) {
      const l = line.replace(/^\s*[-*•]\s*/, '').trim();
      if (!l) continue;
      const parts = l.split('|');
      const head = parts[0].trim();
      const why = parts.slice(1).join('|').trim().replace(/^["“«]\s*|\s*["”»]$/g, '');
      const num = head.match(/^\[?(\d{1,2})\]?\.?$/);
      const title = head.match(/\[\[([^\]|#]+)/);
      const c = num ? candidates[Number(num[1]) - 1] : title ? byTitle.get(fold(title[1])) : null;
      if (!c || links.some((x) => x.path === c.path)) continue;
      links.push({ path: c.path, title: c.title, why: why.slice(0, 200) });
      if (links.length >= 5) break;
    }
  }
  return { summary, links };
}

// Lien à écrire dans la note : [[nom-du-fichier]] (les liens se résolvent par nom de fichier),
// le chemin entier si un autre fichier porte le même nom, et « |Titre » si le titre est différent.
export function linkText(store, c) {
  const p = String(c.path).replace(/\.md$/i, '');
  const name = p.split('/').pop();
  const target = store?.resolveLink?.(name, '') === c.path ? name : p;
  const title = String(c.title || '').trim();
  return `[[${target}${title && title !== name && !/[[\]|#]/.test(title) ? `|${title}` : ''}]]`;
}
