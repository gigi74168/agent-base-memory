// Serveur MCP (Streamable HTTP, sans état) : les agents IA lisent, cherchent, écrivent et ajoutent des images.
import { VERSION } from './version.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { HttpError } from './errors.js';
import { relatedNotes, linkText } from './assistant.js';
import { ChunkedUploads } from './uploads.js';
import { normalizeBoard, parseBoard, boardText, addCard, moveCard, updateCard, deleteCard, emptyBoard, PRIORITIES, MAX_COLUMNS } from './board.js';
import { fileKind } from './paths.js';
import { THEMES, DEFAULT_THEME } from './themes.js';

const json = (obj) => ({ content: [{ type: 'text', text: JSON.stringify(obj, null, 2) }], structuredContent: obj });
const fail = (err) => ({ isError: true, content: [{ type: 'text', text: err instanceof HttpError ? `${err.code}: ${err.message}${err.currentVersion ? ` (version actuelle : ${err.currentVersion})` : ''}` : `Erreur : ${err.message}` }] });

function wrap(fn) {
  return async (args) => {
    try { return await fn(args); } catch (err) { return fail(err); }
  };
}

export function buildMcpServer(store, principal, { renderer = null, grants = null } = {}) {
  const canWrite = principal.scope === 'write' || principal.scope === 'admin';
  const canUseGrants = !!grants && principal?.base !== 'shared';
  const author = principal.name || 'agent';
  const uploads = new ChunkedUploads(store);
  const server = new McpServer(
    { name: 'agent-base-memory', title: 'Agent Base Memory', version: VERSION },
    {
      instructions: [
        'Base de connaissances partagée en Markdown (notes .md, liens [[Nom de note]], #tags, frontmatter YAML).',
        'Avant d\'écrire : cherche (search_notes) si une note existe déjà, et complète-la plutôt que d\'en créer une en double.',
        'Pour modifier une note : lis-la (read_note), puis write_note avec expected_version pour ne pas écraser le travail d\'un autre agent.',
        'Relie les sujets avec des [[liens]] : ils forment la carte des notes. suggest_links propose des notes proches pas encore reliées. Range tes notes dans des dossiers parlants.',
        'Les images : upload_image avec insert_into les place directement dans une note, une présentation (paramètre slide) ou un document .html.',
        'Autres fichiers : documents .html, tableurs .csv, code (list_files, read_file, write_file). Présentations : notes .slides.md, une diapo par bloc séparé par ---.',
        'Mise en forme d\'une diapo : commence son bloc par <!-- diapo: fond=#1e293b; couleur=#f8fafc; police=serif; taille=120%; align=centre; texte=clair; image=photo.jpg --> (fond accepte aussi un dégradé linear-gradient(...) ; police : sans, serif, mono, arrondie, manuscrite ; ajoute cachee pour la masquer pendant la présentation). Les notes de l\'orateur vont après une ligne « Note: ». Titre seul = diapo de titre ; ||| sépare deux colonnes. Le Markdown des diapos accepte le SVG et le HTML en ligne (<svg>…</svg>, <div style=…>).',
        'Diapo libre : un bloc qui commence par <!-- diapo: html --> contient une page HTML/CSS/JS complète (dessins SVG, animations, mises en page), affichée en 1280×720 dans un cadre isolé.',
        'Pour vérifier le rendu après avoir écrit une note, une présentation (paramètre slide), un document ou une page : outil screenshot (image PNG), si le service de rendu est activé.',
        'Les PDF déposés (upload_file) s\'ouvrent dans l\'appli : lecture, recherche, et l\'utilisateur peut y dessiner, écrire et réorganiser les pages.',
        'Pages web : écris une page .html complète (avec ses scripts et styles dedans) via write_file ; l\'appli l\'affiche en direct, isolée. Mets tout dans un seul fichier : les fichiers voisins (css, images) ne sont pas chargés, les ressources https le sont.',
        'Modèles 3D (.glb, .gltf, .obj, .stl, .3mf, .ply) et autres fichiers binaires (docx, xlsx, pptx, pdf) : upload_file en base64. Pour les montrer dans une note : ![[nom-du-fichier.glb]] ou ![[page.html]].',
        'Gros fichier (plus de ~200 Ko, trop lourd pour un seul appel) : upload_chunk, en morceaux de ~100 Ko. Le morceau 1 renvoie un upload_id à repasser avec les suivants ; le fichier est enregistré à l\'arrivée du dernier.',
        'Dossiers : list_folders pour voir l\'arborescence, create_folder pour en créer un, delete_folder pour en supprimer un (corbeille). Fichiers de tout type : move_file (renomme ou déplace, met à jour les [[liens]] si c\'est une note) et delete_file (corbeille).',
        'get_history donne les versions passées d\'une note ou d\'un fichier ; get_base_info donne la taille de la base, la place restante et la version de l\'appli.',
        'Tableaux de projet (kanban, fichiers .board.json) : write_board crée ou remplace un tableau (colonnes et tickets), add_board_card ajoute un ticket, move_board_card le change de colonne. read_file pour le lire.',
        'Au début d\'une tâche, si la note agents/Règles.md existe, lis-la : ce sont les règles de rangement de l\'utilisateur.',
        'Si write_note répond version_conflict, relis la note et refais ta modification. Pour ajouter une entrée, préfère append_to_note.',
        'À la fin d\'un travail utile, ajoute une ligne datée dans agents/Journal de <ton nom>.md (append_to_note).',
        'Ne mets jamais de mot de passe, jeton ou clé dans une note : d\'autres agents la lisent.',
        ...(canUseGrants ? ['Documents qu\'un autre compte du serveur a partagés avec ton utilisateur : list_shared_with_me, puis read_shared et write_shared (si le partage permet la modification) avec leur id.'] : []),
      ].join('\n'),
    },
  );

  const ro = { readOnlyHint: true, openWorldHint: false };

  server.registerTool('search_notes', {
    title: 'Chercher dans les notes',
    description: 'Recherche plein texte (titre, chemin, tags, contenu). Renvoie les notes les plus pertinentes avec un extrait.',
    inputSchema: { query: z.string().min(1).describe('Mots à chercher'), limit: z.number().int().min(1).max(100).optional(), tag: z.string().optional(), folder: z.string().optional() },
    annotations: ro,
  }, wrap(async ({ query, limit = 10, tag, folder }) => json({ results: await store.search(query, { limit, tag, folder }) })));

  server.registerTool('list_notes', {
    title: 'Lister les notes',
    description: 'Liste les notes (chemin, titre, tags, date). Filtre facultatif par dossier ou par tag.',
    inputSchema: { folder: z.string().optional(), tag: z.string().optional() },
    annotations: ro,
  }, wrap(async ({ folder, tag }) => {
    const notes = await store.list({ folder, tag });
    return json({ count: notes.length, notes: notes.slice(0, 500), truncated: notes.length > 500 });
  }));

  server.registerTool('read_note', {
    title: 'Lire une note',
    description: 'Renvoie le contenu Markdown d\'une note, sa version, ses liens sortants et ses rétroliens. Accepte un chemin (dossier/note.md) ou un nom de note.',
    inputSchema: { path: z.string().min(1) },
    annotations: ro,
  }, wrap(async ({ path }) => json(await store.get(path))));

  server.registerTool('get_backlinks', {
    title: 'Rétroliens d\'une note',
    description: 'Les notes qui pointent vers cette note, avec la ligne où le lien apparaît.',
    inputSchema: { path: z.string().min(1) },
    annotations: ro,
  }, wrap(async ({ path }) => json({ backlinks: await store.backlinks(path) })));

  server.registerTool('suggest_links', {
    title: 'Liens à proposer',
    description: 'Notes proches d\'une note qui ne sont pas encore reliées à elle (ni dans un sens ni dans l\'autre), trouvées par les mots les plus fréquents de la note. Chaque résultat donne les mots communs, un extrait et le lien prêt à écrire ("link", ex. [[Nom]]). Lis les notes proposées avant d\'ajouter un lien : ce sont des pistes, pas des certitudes.',
    inputSchema: { path: z.string().min(1), limit: z.number().int().min(1).max(30).optional() },
    annotations: ro,
  }, wrap(async ({ path, limit }) => json({ related: (await relatedNotes(store, path, { limit })).map((x) => ({ ...x, link: linkText(store, x) })) })));

  server.registerTool('get_graph', {
    title: 'Carte des notes',
    description: 'Graphe des notes et de leurs liens. Avec "center", renvoie seulement le voisinage de cette note (profondeur 1 à 5).',
    inputSchema: { center: z.string().optional(), depth: z.number().int().min(1).max(5).optional() },
    annotations: ro,
  }, wrap(async ({ center, depth = 1 }) => {
    const g = await store.graph({ center, depth, includeUnresolved: true });
    return json({ nodes: g.nodes.map(({ id, title, type, tags }) => ({ id, title, type, tags })), links: g.links });
  }));

  server.registerTool('list_tags', {
    title: 'Lister les tags', description: 'Tous les #tags utilisés, avec leur nombre de notes.', inputSchema: {}, annotations: ro,
  }, wrap(async () => json({ tags: await store.tags() })));

  server.registerTool('list_files', {
    title: 'Lister les fichiers',
    description: 'Liste les fichiers qui ne sont pas des notes : documents (.html), tableurs (.csv), code, texte, images, Word/Excel/PowerPoint, PDF. Champ kind : document (pages .html), sheet, code, text, board (tableau de projet), image, model (3D), docx, xlsx, pptx, pdf, office, other. Les présentations sont des notes qui finissent par .slides.md.',
    inputSchema: { kind: z.string().optional(), folder: z.string().optional() },
    annotations: ro,
  }, wrap(async ({ kind, folder }) => json({ files: await store.listFiles({ kind: kind || null, folder: folder ?? null }) })));

  server.registerTool('read_file', {
    title: 'Lire un fichier texte',
    description: 'Renvoie le contenu et la version d\'un document (.html), tableur (.csv/.tsv), fichier de code ou texte. Pour une note .md, utilise read_note.',
    inputSchema: { path: z.string().min(1) },
    annotations: ro,
  }, wrap(async ({ path }) => json(await store.readText(path))));

  server.registerTool('list_folders', {
    title: 'Lister les dossiers',
    description: 'Tous les dossiers de la base (chemins complets, triés), y compris les dossiers vides. Utile avant de ranger une note.',
    inputSchema: { under: z.string().optional().describe('Seulement les sous-dossiers de ce dossier') },
    annotations: ro,
  }, wrap(async ({ under }) => {
    const prefix = under ? `${String(under).replace(/^\/+|\/+$/g, '')}/` : '';
    const folders = (await store.folders()).filter((f) => !prefix || f.startsWith(prefix));
    return json({ count: folders.length, folders });
  }));

  server.registerTool('get_history', {
    title: 'Historique d\'une note ou d\'un fichier',
    description: 'Les dernières versions enregistrées d\'une note ou d\'un fichier texte (date, auteur, message), de la plus récente à la plus ancienne. Vide si l\'historique est coupé.',
    inputSchema: { path: z.string().min(1), limit: z.number().int().min(1).max(100).optional() },
    annotations: ro,
  }, wrap(async ({ path, limit = 20 }) => json({ path, versions: await store.history(path, limit) })));

  server.registerTool('read_version', {
    title: 'Lire une ancienne version',
    description: 'Le contenu d\'une note ou d\'un fichier texte à une version passée (hash donné par get_history). Avec diff=true : ce qui a changé entre cette version et aujourd\'hui.',
    inputSchema: { path: z.string().min(1), hash: z.string().regex(/^[0-9a-f]{7,40}$/i), diff: z.boolean().optional() },
    annotations: ro,
  }, wrap(async ({ path, hash, diff = false }) => json(diff ? await store.versionDiff(path, hash) : await store.versionText(path, hash))));

  server.registerTool('get_base_info', {
    title: 'Infos sur la base',
    description: 'Nombre de notes, de fichiers et de liens, place utilisée et limite éventuelle (octets), version de l\'appli, et tes droits (lecture ou écriture).',
    inputSchema: {},
    annotations: ro,
  }, wrap(async () => {
    const st = await store.stats();
    const folders = (await store.folders()).length;
    return json({ app: 'agent-base-memory', version: VERSION, ...st, folders, free: st.quota ? Math.max(0, st.quota - st.used) : null, you: { name: author, scope: principal.scope || 'read' } });
  }));

  server.registerTool('screenshot', {
    title: 'Voir le rendu (capture d\'écran)',
    description: 'Prend une capture d\'écran PNG du rendu d\'une note, d\'une présentation (une diapo avec slide, ou toutes à la suite), d\'un document .html, d\'un tableur, d\'un modèle 3D… pour vérifier à quoi ça ressemble après l\'avoir écrit. Nécessite le service facultatif « rendu » (navigateur sans écran) ; sinon, l\'erreur explique comment l\'activer.',
    inputSchema: {
      path: z.string().min(1).describe('ex : cours/oral.slides.md, documents/rapport.html, notes/idee.md'),
      slide: z.number().int().min(1).optional().describe('Présentation : numéro de la diapo (1 = la première). Sans lui, toutes les diapos visibles à la suite'),
      device: z.enum(['ordinateur', 'tablette', 'telephone']).optional().describe('Largeur d\'écran simulée (par défaut : ordinateur, 1280 px)'),
      width: z.number().int().min(320).max(2560).optional().describe('Largeur en pixels (remplace device)'),
      full_page: z.boolean().optional().describe('Toute la hauteur de la page (par défaut : oui). Non : seulement le premier écran'),
      // pas un z.enum : un agent qui demande un thème retiré (« studio », « paul »…) reçoit son remplaçant, pas une erreur
      theme: z.string().max(40).optional().describe(`Thème de l'appli pour la capture : ${THEMES.join(', ')} (par défaut : ${DEFAULT_THEME})`),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, wrap(async ({ path, slide, device, width, full_page, theme }) => {
    if (!renderer) throw new HttpError(503, 'render_unavailable', 'Captures d\'écran indisponibles.');
    const shot = await renderer.screenshot({ path, slide, device, width, fullPage: full_page !== false, theme, as: { user: principal?.user || 'owner', base: principal?.base || 'me' } });
    return { content: [
      { type: 'image', data: shot.png.toString('base64'), mimeType: 'image/png' },
      { type: 'text', text: `Rendu de ${path}${slide ? ` (diapo ${slide})` : ''} : ${shot.width}×${shot.height} px.` },
    ] };
  }));

  // ---------- documents partagés par un autre compte du serveur (0.16) ----------
  const me = principal.user || 'owner';
  const sharedDoc = async (id) => {
    const { grant, store: from } = await grants.access(me, id);
    await from.ensureFresh();
    return { grant, from };
  };
  if (canUseGrants) {
    server.registerTool('list_shared_with_me', {
      title: 'Documents partagés avec moi',
      description: 'Liste les documents qu\'un autre compte de ce serveur a partagés avec ton utilisateur : id, nom, qui partage, droit (read : lecture, edit : modification). Les lire avec read_shared.',
      inputSchema: {},
      annotations: ro,
    }, wrap(async () => json({ shared: (await grants.list(me)).in.map(({ id, name, kind, mode, from, missing }) => ({ id, name, kind, mode, from, missing })) })));

    server.registerTool('read_shared', {
      title: 'Lire un document partagé',
      description: 'Lit un document partagé avec ton utilisateur (id donné par list_shared_with_me) : contenu et version, à repasser à write_shared.',
      inputSchema: { id: z.string().min(1) },
      annotations: ro,
    }, wrap(async ({ id }) => {
      const { grant, from } = await sharedDoc(id);
      const name = grant.path.split('/').pop();
      if (from.notes.has(grant.path)) { const n = await from.get(grant.path); return json({ id, name, kind: 'note', mode: grant.mode, title: n.title, content: n.content, version: n.version }); }
      if (!from.files.has(grant.path)) throw new HttpError(404, 'file_not_found', 'Le document partagé a été supprimé par son propriétaire.');
      try { const f = await from.readText(grant.path); return json({ id, name, kind: f.kind, mode: grant.mode, content: f.content, version: f.version }); } catch (e) {
        if (e instanceof HttpError && e.status < 500) return json({ id, name, mode: grant.mode, binary: true, message: 'Fichier binaire : il s\'ouvre dans l\'appli, pas en texte.' });
        throw e;
      }
    }));
  }

  if (!canWrite) return server;

  server.registerTool('restore_version', {
    title: 'Remettre une ancienne version',
    description: 'Remet une note ou un fichier texte comme il était à une version passée (hash de get_history). Crée une nouvelle version : rien n\'est perdu. expected_version = la version actuelle (read_note).',
    inputSchema: { path: z.string().min(1), hash: z.string().regex(/^[0-9a-f]{7,40}$/i), expected_version: z.string().describe('Version actuelle, lue juste avant') },
    annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, wrap(async ({ path, hash, expected_version }) => json(await store.restoreVersion(path, hash, { expectedVersion: expected_version, author }))));


  if (canUseGrants) {
    server.registerTool('write_shared', {
      title: 'Modifier un document partagé',
      description: 'Remplace le contenu d\'une note ou d\'un fichier texte partagé avec ton utilisateur en modification. Passe expected_version (lu avec read_shared) pour ne pas écraser une modification faite entre-temps.',
      inputSchema: { id: z.string().min(1), content: z.string(), expected_version: z.string().optional(), overwrite: z.boolean().optional().describe('true pour remplacer exprès un fichier existant sans expected_version (déconseillé : tu peux écraser le travail d\'un autre)'), },
      annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false },
    }, wrap(async ({ id, content, expected_version, overwrite = false }) => {
      const { grant, from } = await sharedDoc(id);
      if (grant.mode !== 'edit') throw new HttpError(403, 'read_only', 'Ce document t\'est partagé en lecture seule.');
      const opts = { mode: 'update', expectedVersion: expected_version || null, requireVersion: !overwrite, author: `${principal.name || 'agent'} (partage)` };
      const kind = fileKind(grant.path);
      const out = kind === 'note' || kind === 'slides'
        ? await from.write(grant.path, content, opts)
        : await from.writeText(grant.path, content, opts);
      return json({ id, version: out.version });
    }));
  }

  server.registerTool('write_note', {
    title: 'Écrire une note',
    description: 'Crée ou remplace une note Markdown. Pour remplacer une note existante, expected_version (lu avec read_note) est obligatoire : si un autre agent l\'a changée entre-temps, l\'écriture est refusée au lieu d\'écraser. Pour changer seulement un passage, préfère edit_note.',
    inputSchema: {
      path: z.string().min(1).describe('ex : projets/homelab.md (dossiers créés au besoin)'),
      content: z.string().describe('Contenu Markdown complet'),
      expected_version: z.string().optional(),
      mode: z.enum(['upsert', 'create', 'update']).optional().describe('create : échoue si elle existe ; update : échoue si elle n\'existe pas'),
      overwrite: z.boolean().optional().describe('true pour remplacer exprès un fichier existant sans expected_version (déconseillé : tu peux écraser le travail d\'un autre)'),
    },
    annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, wrap(async ({ path, content, expected_version, mode = 'upsert', overwrite = false }) => json(await store.write(path, content, { mode, expectedVersion: expected_version, requireVersion: !overwrite, author }))));

  server.registerTool('append_to_note', {
    title: 'Ajouter à une note',
    description: 'Ajoute du texte à la fin d\'une note (la crée si besoin). Sans risque d\'écraser le reste : idéal pour un journal ou des agents qui écrivent en même temps.',
    inputSchema: { path: z.string().min(1), content: z.string().min(1), heading: z.string().optional().describe('Titre de section ajouté avant le texte') },
    annotations: { destructiveHint: false, openWorldHint: false },
  }, wrap(async ({ path, content, heading }) => json(await store.append(path, content, { author, heading }))));

  server.registerTool('move_note', {
    title: 'Déplacer / renommer une note',
    description: 'Déplace ou renomme une note et met à jour les [[liens]] qui pointaient vers elle.',
    inputSchema: { from: z.string().min(1), to: z.string().min(1), expected_version: z.string().optional().describe('Version lue avant : le déplacement est refusé si la note a changé') },
    annotations: { destructiveHint: false, openWorldHint: false },
  }, wrap(async ({ from, to, expected_version }) => json(await store.moveFile(from, to, { author, expectedVersion: expected_version }))));

  server.registerTool('delete_note', {
    title: 'Supprimer une note',
    description: 'Supprime une note : elle part dans la corbeille (récupérable avec restore_from_trash pendant 30 jours).',
    inputSchema: { path: z.string().min(1), expected_version: z.string().optional() },
    annotations: { destructiveHint: true, openWorldHint: false },
  }, wrap(async ({ path, expected_version }) => json(await store.remove(path, { author, expectedVersion: expected_version }))));

  server.registerTool('create_folder', {
    title: 'Créer un dossier',
    description: 'Crée un dossier (et ses parents). Sans effet s\'il existe déjà. Pas obligatoire avant write_note : les dossiers sont créés au besoin.',
    inputSchema: { path: z.string().min(1).describe('ex : projets/homelab') },
    annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, wrap(async ({ path }) => json(await store.createFolder(path))));

  server.registerTool('delete_folder', {
    title: 'Supprimer un dossier',
    description: 'Supprime un dossier. Vide : supprimé tout de suite. Plein : refusé, sauf avec all = true, et alors il part entier dans la corbeille (récupérable avec restore_from_trash).',
    inputSchema: { path: z.string().min(1), all: z.boolean().optional().describe('true pour mettre un dossier plein à la corbeille avec tout son contenu') },
    annotations: { destructiveHint: true, openWorldHint: false },
  }, wrap(async ({ path, all = false }) => json(await store.removeFolder(path, { author, all }))));

  server.registerTool('move_file', {
    title: 'Déplacer / renommer un fichier',
    description: 'Déplace ou renomme n\'importe quel fichier (document, tableur, code, PDF, image, modèle 3D, tableau). Pour une note ou une présentation, met aussi à jour les [[liens]]. Refusé si la destination existe.',
    inputSchema: { from: z.string().min(1), to: z.string().min(1), expected_version: z.string().optional().describe('Version lue avant : le déplacement est refusé si le fichier a changé') },
    annotations: { destructiveHint: false, openWorldHint: false },
  }, wrap(async ({ from, to, expected_version }) => json(await store.moveFile(from, to, { author, expectedVersion: expected_version }))));

  server.registerTool('delete_file', {
    title: 'Supprimer un fichier',
    description: 'Met n\'importe quel fichier à la corbeille (note, document, tableur, PDF, image…). Récupérable avec restore_from_trash pendant 30 jours.',
    inputSchema: { path: z.string().min(1), expected_version: z.string().optional().describe('Version lue avant : la suppression est refusée si le fichier a changé') },
    annotations: { destructiveHint: true, openWorldHint: false },
  }, wrap(async ({ path, expected_version }) => json(await store.removeFile(path, { author, expectedVersion: expected_version }))));

  server.registerTool('list_trash', {
    title: 'Voir la corbeille',
    description: 'Liste ce qui a été supprimé (notes, fichiers, dossiers), du plus récent au plus ancien, avec l\'id à donner à restore_from_trash.',
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, wrap(async () => json({ items: (await store.trashList()).map(({ id, path, type, kind, deletedAt, author, count }) => ({ id, path, type, kind, deletedAt, author, count })) })));

  server.registerTool('restore_from_trash', {
    title: 'Restaurer depuis la corbeille',
    description: 'Remet un élément de la corbeille à son ancien chemin (ou « nom (2) » si ce chemin est pris).',
    inputSchema: { id: z.string().min(1) },
    annotations: { destructiveHint: false, openWorldHint: false },
  }, wrap(async ({ id }) => json(await store.trashRestore(id, { author }))));

  server.registerTool('upload_image', {
    title: 'Ajouter une image',
    description: 'Enregistre une image (png, jpg, gif, webp, avif, svg) encodée en base64 dans le dossier des pièces jointes. Avec insert_into, la place directement dans une note, une présentation (.slides.md, à la diapo « slide », avant les notes de l\'orateur) ou un document .html. Sinon, renvoie le Markdown (champ "markdown") et le HTML (champ "html") à coller toi-même.',
    inputSchema: {
      filename: z.string().min(1).describe('ex : schema-reseau.png'),
      data_base64: z.string().min(1).describe('Contenu de l\'image en base64 (sans préfixe data:)'),
      mime_type: z.string().optional(),
      insert_into: z.string().optional().describe('Note .md, présentation .slides.md ou document .html où placer l\'image'),
      slide: z.number().int().min(1).optional().describe('Présentation : numéro de la diapo (1 = la première). Par défaut, la dernière'),
      caption: z.string().max(300).optional().describe('Texte de remplacement / légende de l\'image'),
      note_path: z.string().optional().describe('Note pour calculer un lien relatif (si tu colles le Markdown toi-même)'),
      append_to_note: z.boolean().optional().describe('Ancien réglage : ajoute l\'image à la fin de note_path (préfère insert_into)'),
    },
    annotations: { destructiveHint: false, openWorldHint: false },
  }, wrap(async ({ filename, data_base64, mime_type, insert_into, slide, caption, note_path, append_to_note }) => {
    const b64 = data_base64.replace(/^data:[^;]+;base64,/, '').replace(/\s/g, '');
    const data = Buffer.from(b64, 'base64');
    const target = insert_into || (append_to_note && note_path ? note_path : null);
    const forNote = note_path || (target && !/\.html?$/i.test(target) ? target : null);
    const img = await store.saveImage({ filename, data, mimeType: mime_type, notePath: forNote, author });
    img.html = `<img src="${img.url}" alt="">`;
    if (target) img.inserted = await store.insertImage(img, target, { slide, caption, author });
    return json(img);
  }));

  server.registerTool('write_file', {
    title: 'Écrire un fichier texte',
    description: 'Crée ou remplace un document (.html), un tableur (.csv, une ligne par rangée, formules Excel acceptées comme =SUM(A1:A3)), un fichier de code ou un .txt. Passe expected_version (lu avec read_file) pour ne pas écraser une modification. Pour une présentation, écris une note .slides.md avec write_note (diapos séparées par une ligne ---).',
    inputSchema: {
      path: z.string().min(1).describe('ex : documents/compte-rendu.html, tableurs/budget.csv, scripts/backup.sh'),
      content: z.string(),
      expected_version: z.string().optional(),
      mode: z.enum(['upsert', 'create']).optional(),
      overwrite: z.boolean().optional().describe('true pour remplacer exprès un fichier existant sans expected_version (déconseillé : tu peux écraser le travail d\'un autre)'),
    },
    annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, wrap(async ({ path, content, expected_version, mode = 'upsert', overwrite = false }) => json(await store.writeText(path, content, { mode, expectedVersion: expected_version, requireVersion: !overwrite, author }))));

  // v0.20 : modifier un passage sans renvoyer tout le fichier (moins de risque d'écraser, moins de tokens)
  const editText = async (kind, { path, old_text, new_text, replace_all = false, expected_version }) => {
    const cur = kind === 'note' ? await store.get(path) : await store.readText(path);
    if (expected_version && cur.version !== expected_version) throw new HttpError(409, 'conflict', 'Le fichier a changé depuis ta lecture : relis-le puis réessaie.', { currentVersion: cur.version });
    const text = String(cur.content ?? '');
    const n = old_text ? text.split(old_text).length - 1 : 0;
    if (!n) throw new HttpError(404, 'text_not_found', 'Passage introuvable : old_text doit être recopié à l\'identique (espaces et retours à la ligne compris).');
    if (n > 1 && !replace_all) throw new HttpError(409, 'ambiguous', `Ce passage apparaît ${n} fois : ajoute du contexte autour, ou passe replace_all: true.`);
    const next = replace_all ? text.split(old_text).join(new_text) : text.replace(old_text, () => new_text);
    const opts = { mode: 'update', expectedVersion: cur.version, author };
    const out = kind === 'note' ? await store.write(cur.path, next, opts) : await store.writeText(cur.path, next, opts);
    return json({ path: out.path, version: out.version, replaced: replace_all ? n : 1 });
  };
  const editSchema = {
    path: z.string().min(1).max(500),
    old_text: z.string().min(1).describe('Passage exact à remplacer (recopié tel quel)'),
    new_text: z.string().describe('Nouveau texte (vide pour supprimer le passage)'),
    replace_all: z.boolean().optional().describe('Remplacer toutes les occurrences'),
    expected_version: z.string().max(64).optional(),
  };
  server.registerTool('edit_note', {
    title: 'Modifier un passage d\'une note',
    description: 'Remplace un passage précis d\'une note (old_text → new_text) sans réécrire toute la note. Refusé si le passage est introuvable ou apparaît plusieurs fois (sauf replace_all).',
    inputSchema: editSchema,
    annotations: { destructiveHint: true, openWorldHint: false },
  }, wrap((a) => editText('note', a)));
  server.registerTool('edit_file', {
    title: 'Modifier un passage d\'un fichier texte',
    description: 'Comme edit_note, pour un document .html, un tableur .csv, un fichier de code ou un .txt.',
    inputSchema: editSchema,
    annotations: { destructiveHint: true, openWorldHint: false },
  }, wrap((a) => editText('file', a)));

  // ---------- tableaux de projet (kanban) ----------
  const cardSchema = z.object({
    title: z.string().min(1).max(300),
    priority: z.enum(PRIORITIES).optional().describe('low, medium, high ou urgent'),
    area: z.string().max(100).optional().describe('domaine ou étiquette courte, ex : Design, Backend'),
    project: z.string().max(100).optional(),
    people: z.array(z.string().max(100)).max(50).optional().describe('personnes sur le ticket'),
    notes: z.string().max(10_000).optional(),
  });
  const boardPath = (p) => (/\.board\.json$/i.test(p) ? p : `${String(p).replace(/\.json$/i, '')}.board.json`);
  const readBoard = async (p) => {
    const f = await store.readText(boardPath(p));
    return { file: f, board: normalizeBoard(parseBoard(f.content)) };
  };
  server.registerTool('write_board', {
    title: 'Créer ou remplacer un tableau de projet',
    description: 'Crée ou remplace un tableau de projet (kanban) .board.json : un titre, des colonnes (par défaut Backlog, À faire, En cours, À vérifier, Fait) et des tickets (titre, priorité, domaine, projet, personnes, notes). L\'utilisateur le voit et le modifie dans l\'appli (glisser-déposer). Passe expected_version pour ne pas écraser une modification.',
    inputSchema: {
      path: z.string().min(1).max(500).describe('ex : projets/Site web.board.json (.board.json ajouté si absent)'),
      title: z.string().max(200).optional(),
      columns: z.array(z.object({ name: z.string().min(1).max(100), cards: z.array(cardSchema).max(500).optional() })).max(MAX_COLUMNS).optional().describe('Laisse vide pour les 5 colonnes par défaut'),
      expected_version: z.string().max(64).optional(),
      overwrite: z.boolean().optional().describe('true pour remplacer exprès un fichier existant sans expected_version (déconseillé : tu peux écraser le travail d\'un autre)'),
    },
    annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, wrap(async ({ path, title, columns, expected_version, overwrite = false }) => {
    const board = columns?.length ? { title, columns } : emptyBoard(title);
    const r = await store.writeText(boardPath(path), boardText(board), { expectedVersion: expected_version, requireVersion: !overwrite, author });
    return json({ ...r, board: normalizeBoard(board) });
  }));
  server.registerTool('add_board_card', {
    title: 'Ajouter un ticket à un tableau de projet',
    description: 'Ajoute un ticket dans une colonne d\'un tableau .board.json (la première colonne si column est vide). Renvoie le ticket avec son identifiant (ex : T-12).',
    inputSchema: { path: z.string().min(1).max(500), column: z.string().max(100).optional().describe('nom ou id de la colonne, ex : À faire'), ...cardSchema.shape },
    annotations: { destructiveHint: false, openWorldHint: false },
  }, wrap(async ({ path, column, ...card }) => {
    const { file, board } = await readBoard(path);
    const r = addCard(board, { column, ...card });
    const out = await store.writeText(file.path, boardText(r.board), { expectedVersion: file.version, author });
    return json({ path: out.path, version: out.version, card: r.card });
  }));
  server.registerTool('move_board_card', {
    title: 'Déplacer un ticket',
    description: 'Change un ticket de colonne dans un tableau .board.json (par son id, ex : T-3, ou son titre exact). position : place dans la colonne, à partir de 0 (à la fin par défaut).',
    inputSchema: { path: z.string().min(1).max(500), card: z.string().min(1).max(300), column: z.string().min(1).max(100), position: z.number().int().min(0).max(5000).optional() },
    annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, wrap(async ({ path, card, column, position }) => {
    const { file, board } = await readBoard(path);
    const r = moveCard(board, { card, column, position });
    const out = await store.writeText(file.path, boardText(r.board), { expectedVersion: file.version, author });
    return json({ path: out.path, version: out.version, card: r.card, column: r.column });
  }));

  server.registerTool('update_board_card', {
    title: 'Modifier un ticket',
    description: 'Change les champs donnés d\'un ticket (titre, priorité, domaine, projet, personnes, notes) ; les autres restent. Le ticket est trouvé par son id (ex : T-3) ou son titre exact.',
    inputSchema: { path: z.string().min(1).max(500), card: z.string().min(1).max(300), ...cardSchema.partial().shape },
    annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, wrap(async ({ path, card, ...fields }) => {
    const { file, board } = await readBoard(path);
    const r = updateCard(board, { card, ...fields });
    const out = await store.writeText(file.path, boardText(r.board), { expectedVersion: file.version, author });
    return json({ path: out.path, version: out.version, card: r.card });
  }));
  server.registerTool('delete_board_card', {
    title: 'Supprimer un ticket',
    description: 'Retire un ticket d\'un tableau .board.json (par son id ou son titre exact). L\'ancienne version reste dans l\'historique (get_history).',
    inputSchema: { path: z.string().min(1).max(500), card: z.string().min(1).max(300) },
    annotations: { destructiveHint: true, openWorldHint: false },
  }, wrap(async ({ path, card }) => {
    const { file, board } = await readBoard(path);
    const r = deleteCard(board, { card });
    const out = await store.writeText(file.path, boardText(r.board), { expectedVersion: file.version, author });
    return json({ path: out.path, version: out.version, deleted: r.card.id, column: r.column });
  }));

  server.registerTool('upload_file', {
    title: 'Déposer un fichier',
    description: 'Dépose un fichier encodé en base64 dans la base : Word/Excel/PowerPoint, PDF, modèles 3D (glb, gltf, obj, stl, 3mf, ply)… Ne remplace jamais un fichier existant : ajoute (2), (3)… au nom. Pour l\'afficher dans une note : ![[nom-du-fichier]].',
    inputSchema: {
      path: z.string().min(1).max(500).describe('ex : documents/rapport.docx, 3d/support-camera.stl'),
      data_base64: z.string().min(1).max(36 * 1024 * 1024),
    },
    annotations: { destructiveHint: false, openWorldHint: false },
  }, wrap(async ({ path, data_base64 }) => {
    const data = Buffer.from(data_base64.replace(/^data:[^;]+;base64,/, '').replace(/\s/g, ''), 'base64');
    return json(await store.saveFile({ path, data, author }));
  }));

  server.registerTool('upload_chunk', {
    title: 'Envoyer un gros fichier en morceaux',
    description: 'Pour un fichier trop lourd pour un seul appel (page .html, note, tableur, PDF, modèle 3D…) : découpe le contenu en morceaux d\'environ 100 Ko et envoie-les un par un, dans l\'ordre ou non. Le morceau 1 (sans upload_id) renvoie upload_id : repasse-le avec les morceaux suivants, avec le même path et le même total_parts. Quand tous les morceaux sont arrivés, le fichier est enregistré (champ "saved") : en texte, il remplace le fichier existant comme write_file/write_note ; en base64, il est ajouté sans écraser, comme upload_file. Un envoi non fini est oublié au bout d\'une heure.',
    inputSchema: {
      path: z.string().min(1).max(500).describe('ex : pages/liquid-glass.html, notes/Gros compte rendu.md, 3d/piece.stl'),
      part: z.number().int().min(1).max(2000).describe('Numéro du morceau, à partir de 1'),
      total_parts: z.number().int().min(1).max(2000).describe('Nombre total de morceaux'),
      data: z.string().max(10 * 1024 * 1024).describe('Le morceau : texte brut, ou base64 si encoding = base64 (découpe le base64 complet, pas le fichier)'),
      encoding: z.enum(['text', 'base64']).optional().describe('text (par défaut) pour .html, .md, .csv, code ; base64 pour PDF, Office, 3D, images'),
      upload_id: z.string().max(64).optional().describe('Renvoyé par le morceau 1, obligatoire pour les suivants'),
      mode: z.enum(['upsert', 'create']).optional().describe('Texte seulement : create échoue si le fichier existe déjà'),
      expected_version: z.string().max(64).optional().describe('Texte seulement : version lue avant, pour ne pas écraser une modification'),
    },
    annotations: { destructiveHint: true, openWorldHint: false },
  }, wrap(async ({ path, part, total_parts, data, encoding = 'text', upload_id, mode = 'upsert', expected_version }) => json(
    await uploads.part({ uploadId: upload_id, path, part, totalParts: total_parts, data, encoding, mode, expectedVersion: expected_version, author }),
  )));

  return server;
}

// Gestionnaire Express : un serveur MCP neuf par requête (mode sans état, idéal derrière Cloudflare).
export function mcpHandler(store, opts = {}) {
  return async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).set('Allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'Méthode non autorisée : ce serveur MCP est sans état (POST uniquement).' }, id: null });
      return;
    }
    const server = buildMcpServer(req.store || store, req.principal, opts);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { transport.close().catch(() => {}); server.close().catch(() => {}); });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Erreur interne' }, id: null });
    }
  };
}
