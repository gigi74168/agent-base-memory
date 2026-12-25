// API REST v1 : /api/v1/... (jeton d'agent en Bearer ou session du navigateur).
import express from 'express';
import { badRequest, HttpError } from './errors.js';
import { serverUsage } from './llamacpp.js';
import { openapi } from './openapi.js';
import { templateList, buildTemplate, LANGS } from './templates.js';
import { tunnelAvailable } from './tunnel.js';
import { liveStream } from './live.js';
import path from 'node:path';
import { search as searchWeb, diagnose, favicon } from './websearch.js';
import { checkSearxng } from './searxng.js';
import { assertServiceUrl } from './web-guard.js';
import { WebSession, webLines, webRoom } from './web-tools.js';
import { ContextFit, SteadyTools, ADDED } from './context-fit.js';
import { REMEMBER_TOOL, REMEMBER_HINT } from './memory-tool.js';
import { buildConversation, usedSources, readRequest, readReply, MAX_READ_ROUNDS, editConversation, cleanEdit, relatedNotes, summaryConversation, parseSummary, linkText, EFFORT, effortOf, makeHint, COMPACT_SYSTEM, READ_TOOL, ASK_TOOL, ARTIFACT_TOOL, askBlock, artifactBlock, INTERACTIVE_HINT, toolList } from './assistant.js';
import { ChatStore } from './chats.js';
import { APP_DIR } from './store.js';
import { AutoSummary, AUTO_BATCH, stripAuto, withAuto, autoHash } from './autosum.js';
import { baseKey } from './bases.js';
import { PROVIDERS } from './codeai.js';
import { CodeAgent } from './code-tools.js';
import { DraftPreviews, DRAFT_FRAME, DRAFT_HEADERS, draftShell } from './draft-preview.js';

const NO_ANSWER = { fr: 'Je n\'ai pas réussi à conclure avec ces recherches. Repose ta question plus précisément, ou passe l\'effort sur « Poussé ».', en: 'I could not reach an answer with these searches. Ask a more precise question, or raise the effort.' };

const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function requireScope(scope) {
  return (req, _res, next) => {
    const p = req.principal;
    if (!p) return next(new HttpError(401, 'unauthorized', 'Authentification requise (jeton Bearer ou session).'));
    if (scope === 'write' && p.scope === 'read') return next(new HttpError(403, 'forbidden', 'Ce jeton est en lecture seule.'));
    if (scope === 'admin' && p.scope !== 'admin') return next(new HttpError(403, 'forbidden', 'Réservé à la session du propriétaire.'));
    // session : une personne connectée dans l'appli (propriétaire ou invitée), pas un agent
    if (scope === 'session' && p.kind !== 'session') return next(new HttpError(403, 'forbidden', 'Réservé à une session de l\'appli.'));
    next();
  };
}

// Dans l'espace partagé (ou pour une personne invitée), on garde le nom de qui a modifié.
const authorOf = (req) => {
  const p = req.principal;
  if (p?.kind === 'token') return p.name;
  return p && (p.role === 'member' || req.baseKey === 'shared') ? p.name : 'web';
};

// Le chemin de la note est tout ce qui suit /notes/ (peut contenir des /).
const pathParam = (req) => {
  const p = req.params[0];
  if (!p) throw badRequest('Chemin de note manquant');
  return p;
};

export function apiRouter({ store, auth, config, tunnel, updates, renderer = null, codeAI = null, bases = null, stats = null, grants = null, mcpClients = null }) {
  const r = express.Router();

  // Version installée et dernière version publiée (bandeau « mise à jour disponible »).
  r.get('/version', requireScope('read'), (_req, res) => res.json(updates.status()));
  r.post('/version/check', requireScope('admin'), ah(async (_req, res) => res.json(await updates.check())));
  const read = requireScope('read');
  const write = requireScope('write');

  r.get('/openapi.json', (req, res) => res.json(openapi(config.publicUrl || `${req.protocol}://${req.get('host')}`)));

  // Capture d'écran du rendu (PNG), si le service « rendu » est configuré.
  r.get('/screenshot', read, ah(async (req, res) => {
    if (!renderer || req.principal.kind === 'render') throw new HttpError(503, 'render_unavailable', 'Captures d\'écran indisponibles.');
    const q = req.query;
    if (!q.path) throw badRequest('Paramètre « path » manquant.');
    const shot = await renderer.screenshot({
      path: String(q.path), slide: q.slide ? Number(q.slide) : null, device: q.device ? String(q.device) : undefined,
      width: q.width ? Number(q.width) : null, fullPage: !/^(0|false|non)$/i.test(String(q.full_page ?? '')), theme: q.theme ? String(q.theme) : null,
      as: { user: req.principal.user || 'owner', base: req.baseKey === 'shared' ? 'shared' : 'me' },
    });
    res.type('png').set('Cache-Control', 'no-store').send(shot.png);
  }));
  // ?check=1 : vérifie aussi que le navigateur de rendu répond (bouton « Tester » des Réglages)
  r.get('/render', read, ah(async (req, res) => {
    if (!renderer) return res.json({ enabled: false });
    res.json(/^(1|true|oui)$/i.test(String(req.query.check ?? '')) ? await renderer.check() : renderer.status());
  }));

  // Modifications en direct (notes et fichiers) pour les autres appareils ouverts
  r.get('/events', read, (req, res) => liveStream(req, res, req.store));

  r.get('/status', read, ah(async (req, res) => res.json({ ok: true, ...(await req.store.stats()) })));

  r.get('/notes', read, ah(async (req, res) => {
    res.json({ notes: await req.store.list({ folder: req.query.folder ?? null, tag: req.query.tag ?? null }) });
  }));

  r.post('/notes', write, express.json({ limit: '6mb' }), ah(async (req, res) => {
    const { path, content = '', overwrite = false } = req.body || {};
    const out = await req.store.write(path, content, { mode: overwrite ? 'upsert' : 'create', author: authorOf(req) });
    res.status(out.created ? 201 : 200).json(out);
  }));

  // routes à suffixe avant la route générique
  r.get('/notes/*/backlinks', read, ah(async (req, res) => res.json({ backlinks: await req.store.backlinks(req.params[0]) })));
  // notes proches, pas encore reliées (sans IA : mots les plus fréquents de la note)
  r.get('/notes/*/related', read, ah(async (req, res) => res.json({ related: (await relatedNotes(req.store, req.params[0], { limit: Number(req.query.limit) || undefined })).map((x) => ({ ...x, link: linkText(req.store, x) })) })));
  r.get('/notes/*/history', read, ah(async (req, res) => res.json({ history: await req.store.history(req.params[0]) })));
  // v0.20 : une version passée (contenu, différences) et sa remise en place
  r.get('/history/version', read, ah(async (req, res) => res.json(await req.store.versionText(String(req.query.path || ''), String(req.query.hash || '')))));
  r.get('/history/diff', read, ah(async (req, res) => res.json(await req.store.versionDiff(String(req.query.path || ''), String(req.query.hash || '')))));
  r.post('/history/restore', write, express.json(), ah(async (req, res) => {
    const { path, hash } = req.body || {};
    const expectedVersion = req.body?.expectedVersion ?? req.body?.expected_version ?? null;
    res.json(await req.store.restoreVersion(String(path || ''), String(hash || ''), { expectedVersion, author: req.principal?.name || 'web' }));
  }));

  r.get('/notes/*', read, ah(async (req, res) => {
    const note = await req.store.get(pathParam(req));
    res.set('ETag', `"${note.version}"`);
    if (req.accepts(['application/json', 'text/markdown']) === 'text/markdown' && !req.accepts('application/json')) {
      return res.type('text/markdown; charset=utf-8').send(note.content);
    }
    res.json(note);
  }));

  r.put('/notes/*', write, express.json({ limit: '6mb' }), express.text({ type: ['text/*'], limit: '6mb' }), ah(async (req, res) => {
    const isText = typeof req.body === 'string';
    const content = isText ? req.body : req.body?.content;
    const ifMatch = (req.get('If-Match') || '').replace(/^W\//, '').replace(/"/g, '') || null;
    const expectedVersion = (!isText && req.body?.expected_version) || ifMatch;
    // v0.20 : un agent (jeton) qui remplace une note existante doit donner sa version (ou overwrite=true exprès)
    const requireVersion = req.principal?.kind === 'token' && !(req.body?.overwrite === true || req.query.overwrite === 'true');
    const out = await req.store.write(pathParam(req), content, { mode: 'upsert', expectedVersion, requireVersion, author: authorOf(req) });
    res.status(out.created ? 201 : 200).set('ETag', `"${out.version}"`).json(out);
  }));

  r.post('/notes/*/append', write, express.json({ limit: '6mb' }), express.text({ type: ['text/*'], limit: '6mb' }), ah(async (req, res) => {
    const text = typeof req.body === 'string' ? req.body : req.body?.content;
    res.json(await req.store.append(req.params[0], text, { author: authorOf(req), heading: req.body?.heading }));
  }));

  r.post('/notes/*/move', write, express.json(), ah(async (req, res) => {
    res.json(await req.store.move(req.params[0], req.body?.to, { author: authorOf(req), updateLinks: req.body?.update_links !== false }));
  }));


  r.delete('/notes/*', write, ah(async (req, res) => {
    const ifMatch = (req.get('If-Match') || '').replace(/"/g, '') || null;
    res.json(await req.store.remove(pathParam(req), { author: authorOf(req), expectedVersion: ifMatch }));
  }));

  r.get('/search', read, ah(async (req, res) => {
    res.json({ results: await req.store.search(req.query.q, { limit: Number(req.query.limit) || 20, tag: req.query.tag, folder: req.query.folder }) });
  }));

  r.get('/graph', read, ah(async (req, res) => {
    res.json(await req.store.graph({
      center: req.query.center || null,
      depth: Number(req.query.depth) || 2,
      includeUnresolved: req.query.unresolved !== 'false',
      includeTags: req.query.tags === 'true',
    }));
  }));

  r.get('/tags', read, ah(async (req, res) => res.json({ tags: await req.store.tags() })));
  r.get('/folders', read, ah(async (req, res) => res.json({ folders: await req.store.folders() })));
  r.post('/folders', write, express.json(), ah(async (req, res) => res.status(201).json(await req.store.createFolder(req.body?.path))));
  r.delete('/folders/*', write, ah(async (req, res) => res.json(await req.store.removeFolder(pathParam(req), { author: authorOf(req), all: /^(1|true)$/.test(String(req.query.all || '')) }))));

  // Corbeille : lister et restaurer (agents compris) ; supprimer pour de bon = seulement toi, depuis l'appli.
  r.get('/trash', read, ah(async (req, res) => res.json({ items: await req.store.trashList(), days: config.trashDays })));
  r.post('/trash/:id/restore', write, ah(async (req, res) => res.json(await req.store.trashRestore(req.params.id, { author: authorOf(req) }))));
  r.delete('/trash/:id', requireScope('session'), ah(async (req, res) => res.json(await req.store.trashDelete(req.params.id))));
  r.delete('/trash', requireScope('session'), ah(async (req, res) => res.json(await req.store.trashEmpty())));
  r.get('/images', read, ah(async (req, res) => res.json({ images: await req.store.listImages() })));

  // Upload d'image : corps brut (Content-Type image/*) ou JSON { filename, data_base64 }.
  r.post('/images', write,
    express.raw({ type: ['image/*', 'application/octet-stream'], limit: `${config.maxImageMb}mb` }),
    express.json({ limit: `${Math.ceil(config.maxImageMb * 1.4) + 1}mb` }),
    ah(async (req, res) => {
      let data, filename, mimeType;
      if (Buffer.isBuffer(req.body)) {
        data = req.body;
        filename = req.query.filename || safeDecode(req.get('X-Filename')) || 'image';
        mimeType = req.get('Content-Type');
      } else if (req.body?.data_base64) {
        data = Buffer.from(String(req.body.data_base64).replace(/^data:[^;]+;base64,/, ''), 'base64');
        filename = req.body.filename || 'image';
        mimeType = req.body.mime_type;
      } else throw badRequest('Envoie l\'image en corps brut (Content-Type: image/png…) ou en JSON { filename, data_base64 }.');
      // insert_into : note, présentation (.slides.md, avec slide = n° de diapo) ou document .html
      const target = req.query.insert_into || (Buffer.isBuffer(req.body) ? null : req.body?.insert_into) || null;
      const slideRaw = req.query.slide ?? (Buffer.isBuffer(req.body) ? null : req.body?.slide);
      const caption = req.query.caption || (Buffer.isBuffer(req.body) ? null : req.body?.caption) || '';
      const forNote = req.query.note || (Buffer.isBuffer(req.body) ? null : req.body?.note_path) || (target && !/\.html?$/i.test(target) ? target : null);
      const out = await req.store.saveImage({ filename, data, mimeType, notePath: forNote, author: authorOf(req) });
      out.html = `<img src="${out.url}" alt="">`;
      if (target) out.inserted = await req.store.insertImage(out, target, { slide: slideRaw == null || slideRaw === '' ? null : Number(slideRaw), caption, author: authorOf(req) });
      res.status(201).json(out);
    }));

  // ---------- fichiers : documents (.html), tableurs (.csv), code, texte, Office ----------
  r.get('/files', read, ah(async (req, res) => res.json({ files: await req.store.listFiles({ kind: req.query.kind || null, folder: req.query.folder ?? null }) })));
  r.get('/files/*/history', read, ah(async (req, res) => res.json({ history: await req.store.history(req.params[0]) })));
  r.get('/files/*', read, ah(async (req, res) => {
    const f = await req.store.readText(pathParam(req));
    res.set('ETag', `"${f.version}"`).json(f);
  }));
  r.put('/files/*', write, express.json({ limit: '6mb' }), express.text({ type: ['text/*', 'application/xml', 'application/javascript'], limit: '6mb' }), ah(async (req, res) => {
    const isText = typeof req.body === 'string';
    const content = isText ? req.body : req.body?.content;
    const ifMatch = (req.get('If-Match') || '').replace(/^W\//, '').replace(/"/g, '') || null;
    const requireVersion = req.principal?.kind === 'token' && !(req.body?.overwrite === true || req.query.overwrite === 'true');
    const out = await req.store.writeText(pathParam(req), content, { expectedVersion: (!isText && req.body?.expected_version) || ifMatch, requireVersion, author: authorOf(req) });
    res.status(out.created ? 201 : 200).set('ETag', `"${out.version}"`).json(out);
  }));
  r.post('/files', write,
    express.raw({ type: (req) => !/^application\/json/i.test(req.headers['content-type'] || ''), limit: `${config.maxFileMb}mb` }),
    express.json({ limit: `${Math.ceil(config.maxFileMb * 1.4) + 1}mb` }),
    ah(async (req, res) => {
      let data, filePath;
      if (Buffer.isBuffer(req.body)) {
        data = req.body;
        filePath = req.query.path || safeDecode(req.get('X-Path'));
      } else if (req.get('Content-Length') === '0' && (req.query.path || req.get('X-Path'))) {
        // corps vide (nouveau fichier de code vide) : certains navigateurs n'envoient rien du tout
        data = Buffer.alloc(0);
        filePath = req.query.path || safeDecode(req.get('X-Path'));
      } else if (req.body?.data_base64) {
        data = Buffer.from(String(req.body.data_base64).replace(/^data:[^;]+;base64,/, ''), 'base64');
        filePath = req.body.path;
      } else throw badRequest('Envoie le fichier en corps brut avec ?path=dossier/nom.ext, ou en JSON { path, data_base64 }.');
      if (!filePath) throw badRequest('Chemin du fichier manquant (?path=dossier/nom.ext)');
      const overwrite = req.query.overwrite === 'true' || req.body?.overwrite === true;
      res.status(201).json(await req.store.saveFile({ path: filePath, data, overwrite, author: authorOf(req) }));
    }));
  r.post('/files/*/move', write, express.json(), ah(async (req, res) => res.json(await req.store.moveFile(req.params[0], req.body?.to, { author: authorOf(req) }))));
  r.delete('/files/*', write, ah(async (req, res) => res.json(await req.store.removeFile(pathParam(req), { author: authorOf(req) }))));

  // ---------- jetons (réservé au propriétaire connecté dans le navigateur) ----------
  // ---------- modèles de structure de la mémoire (propriétaire seulement) ----------
  r.get('/templates', requireScope('session'), (_req, res) => res.json({ templates: templateList() }));
  r.post('/templates/:id/apply', requireScope('session'), express.json(), ah(async (req, res) => {
    const lang = LANGS.includes(req.body?.lang) ? req.body.lang : 'fr';
    const today = /^\d{4}-\d{2}-\d{2}$/.test(req.body?.today || '') ? req.body.today : new Date().toISOString().slice(0, 10);
    const tpl = buildTemplate(req.params.id, lang, today);
    if (!tpl) throw new HttpError(404, 'template_not_found', 'Modèle inconnu');
    res.json(await req.store.applyTemplate(tpl, { author: authorOf(req), name: req.params.id }));
  }));

  // ---------- prédiction de code par IA (propriétaire seulement ; la clé n'est jamais renvoyée) ----------
  if (codeAI) {
    const owner = requireScope('admin');
    const session = requireScope('session');
    const small = express.json({ limit: '20kb' });
    const TOOL_BUDGET_MS = Number(process.env.ABM_AI_TOOL_BUDGET_MS) || 10 * 60_000;
    // une personne invitée n'a l'IA que si le propriétaire le lui permet (réglage par compte)
    const aiOk = (req) => auth.aiAllowed(req.principal.user);
    const langOf = (req) => String(req.get('Accept-Language') || 'fr').slice(0, 2).toLowerCase();
    const needAi = (req, _res, next) => (aiOk(req) ? next() : next(new HttpError(403, 'ai_denied', 'Le propriétaire ne t\'a pas donné accès à l\'IA.')));
    // les personnes invitées voient seulement si c'est prêt (pas l'adresse du fournisseur)
    r.get('/code-ai', session, (req, res) => {
      const st = codeAI.status();
      if (req.principal.role === 'owner') return res.json(st);
      const ok = aiOk(req);
      res.json({ enabled: ok && st.enabled, ready: ok && st.ready, chatEnabled: ok && st.chatEnabled, chatReady: ok && st.chatReady, provider: st.provider, model: st.model, managed: true, aiDenied: !ok });
    });
    r.put('/code-ai', owner, small, ah(async (req, res) => res.json(await codeAI.update(req.body || {}))));
    r.post('/code-ai/models', owner, small, ah(async (req, res) => res.json(await codeAI.models(req.body || {}))));
    r.post('/code-ai/test', owner, small, ah(async (req, res) => res.json(await codeAI.test(req.body || {}))));
    // v0.20 : serveurs MCP dont les outils sont donnés à l'IA du chat (propriétaire seulement)
    r.get('/code-ai/mcp', owner, (_req, res) => res.json({ servers: mcpClients ? mcpClients.list() : [] }));
    r.put('/code-ai/mcp', owner, express.json({ limit: '64kb' }), ah(async (req, res) => { if (!mcpClients) throw new HttpError(503, 'mcp_off', 'Client MCP indisponible.'); res.json(await mcpClients.update(req.body || {})); }));
    r.post('/code-ai/mcp/:id/test', owner, ah(async (req, res) => { if (!mcpClients) throw new HttpError(503, 'mcp_off', 'Client MCP indisponible.'); res.json(await mcpClients.test(req.params.id).catch((e) => { throw new HttpError(502, 'mcp_unreachable', `Serveur MCP injoignable : ${e.message}`, { expose: true }); })); }));
    // v0.18.5 : ce que le serveur llama.cpp dit de lui-même (carte des Réglages, propriétaire seulement)
    r.post('/code-ai/server', owner, small, ah(async (req, res) => res.json(await codeAI.serverInfo(req.body || {}))));
    // mode routeur : charger un modèle d'avance, ou libérer la mémoire ({ target, load })
    r.post('/code-ai/server/model', owner, small, ah(async (req, res) => res.json(await codeAI.serverModel(req.body || {}))));
    // essaie le moteur de recherche web (celui du formulaire, ou celui enregistré)
    r.post('/code-ai/web-test', owner, small, ah(async (req, res) => {
      const engine = (req.body?.engine ?? codeAI.settings.webEngine) === 'keenable' ? 'keenable' : '';
      const url = engine ? '' : String(req.body?.url ?? codeAI.settings.webUrl ?? '').trim().replace(/\/+$/, '');
      const draftKey = typeof req.body?.keenableKey === 'string' ? req.body.keenableKey.trim().slice(0, 300) : ''; // pas encore enregistrée
      const draftTavily = typeof req.body?.webKey === 'string' ? req.body.webKey.trim().slice(0, 300) : ''; // v0.20 : clé Tavily du formulaire
      const opts = { lang: langOf(req), engine, key: draftTavily || codeAI.settings.webKey || '', keenableKey: draftKey || codeAI.settings.keenableKey || '' };
      if (url && !/^https?:\/\/[^\s]+$/i.test(url)) throw new HttpError(400, 'bad_url', 'Adresse invalide : elle doit commencer par http:// ou https://.');
      if (url) await assertServiceUrl(url);
      const t0 = Date.now();
      // un SearXNG : ses moteurs, ceux en panne, et quoi changer s'il refuse (searxng.js)
      if (url) return res.json({ ok: true, ...await checkSearxng(url, { lang: langOf(req) }), ms: Date.now() - t0 });
      // moteur intégré : on dit aussi quel moteur répond depuis ce serveur
      const [found, engines] = await Promise.all([
        searchWeb('', 'Wikipedia', opts).catch(() => []),
        diagnose(opts),
      ]);
      if (!found.length) throw new HttpError(502, 'web_unreachable', 'La recherche web ne répond pas (DuckDuckGo et Wikipédia injoignables).', { expose: true });
      res.json({ ok: true, count: found.length, first: found[0]?.title || '', ms: Date.now() - t0, engines });
    }));
    r.post('/code-ai/complete', session, needAi, express.json({ limit: '1mb' }), ah(async (req, res) => {
      // si l'éditeur annule (tu continues de taper), on annule aussi la demande au fournisseur
      const ctrl = new AbortController();
      res.on('close', () => { if (!res.writableFinished) ctrl.abort(); });
      const b = req.body || {};
      res.json(await codeAI.complete({ prefix: b.prefix, suffix: b.suffix, file: b.file, language: b.language }, { signal: ctrl.signal }));
    }));

    // ---------- chatbot IA et assistant de code ----------
    // Ce que l'interface a besoin de savoir (sans réglage sensible).
    // v0.17.8 : les modèles du fournisseur, pour le menu « modèle » de la barre de saisie
    r.get('/ai/models', session, needAi, ah(async (req, res) => {
      const st = codeAI.status();
      const states = st.chatReady && req.principal.role === 'owner' ? await codeAI.modelStates() : {};
      res.json({ models: st.chatReady ? await codeAI.chatModels() : [], current: st.chatModel || st.model || '', provider: st.provider, ...(Object.keys(states).length ? { states } : {}) });
    }));
    // v0.18.5 : la taille du contexte donnée par le fournisseur, pour la jauge (rien d'autre)
    r.get('/ai/context', session, needAi, ah(async (req, res) => {
      if (!codeAI.status().chatReady) return res.json({ max: null, train: null, state: null });
      const want = String(req.query.model || '').trim();
      res.json(await codeAI.contextInfo(want && (await codeAI.chatModels()).includes(want) ? want : ''));
    }));
    r.get('/ai', session, (req, res) => {
      const st = codeAI.status();
      if (!aiOk(req)) return res.json({ chat: false, complete: false, denied: true });
      res.json({ chat: st.chatReady, complete: st.ready, web: st.webReady, model: st.chatModel || st.model, provider: st.provider });
    });
    // Petit logo d'un site trouvé par la recherche web (pris par le serveur, jamais par le navigateur).
    r.get('/ai/favicon', session, ah(async (req, res) => {
      const ic = await favicon(String(req.query.host || ''));
      if (!ic) return res.status(404).set('Cache-Control', 'private, max-age=86400').end();
      res.set({ 'Content-Type': ic.type, 'Cache-Control': 'private, max-age=604800', 'X-Content-Type-Options': 'nosniff' }).send(ic.data);
    }));
    // v0.18.5 : aperçu que l'assistant de code regarde (voir draft-preview.js). Le navigateur renvoie son rapport ici.
    const previews = new DraftPreviews({ renderer });
    r.get('/ai/preview-frame', session, (_req, res) => res.set(DRAFT_HEADERS).send(DRAFT_FRAME));
    r.post('/ai/preview/:id', session, needAi, express.json({ limit: '200kb' }), (req, res) => {
      if (!previews.answer(req.params.id, { user: req.principal.user, session: req.cookieSession, body: req.body })) throw new HttpError(404, 'no_preview', 'Cet aperçu n\'est plus attendu.');
      res.json({ ok: true });
    });
    // pour le service de rendu seulement : pas de session, un jeton d'une minute et de quelques lectures
    r.get('/ai/draft/:token', (req, res) => {
      const d = previews.takeDraft(req.params.token);
      if (!d) return res.status(404).end();
      const shell = draftShell(req.params.token, d.html);
      res.set(shell.headers).send(shell.html);
    });
    r.get('/ai/draft/:token/page', (req, res) => {
      if (!previews.takeDraft(req.params.token)) return res.status(404).end();
      res.set(DRAFT_HEADERS).send(DRAFT_FRAME);
    });
    // Réponse en flux : une ligne JSON par morceau ({ type: 'meta' | 'delta' | 'done' | 'error' }).
    r.post('/ai/chat', session, needAi, express.json({ limit: '2mb' }), ah(async (req, res) => {
      const b = req.body || {};
      const mode = b.mode === 'code' ? 'code' : 'notes';
      if (!codeAI.status().chatReady) throw new HttpError(409, 'chat_off', 'Le chatbot IA n\'est pas activé.');
      const effort = effortOf(b.effort);
      // v0.17.8 : modèle choisi dans la barre de saisie, seulement parmi ceux du fournisseur
      const model = typeof b.model === 'string' && b.model.trim() && (await codeAI.chatModels()).includes(b.model.trim()) ? b.model.trim() : '';
      const eff = EFFORT[effort];
      // v0.17.8 : l'assistant de code a lui aussi accès au web (doc, messages d'erreur…), sauf si on le coupe
      const codeWeb = mode === 'code' && b.context?.web !== false && Boolean(codeAI.status().webReady);
      // le vrai contexte du modèle, s'il le donne : un gros fichier est alors montré en partie
      const ctx = mode === 'code' ? await codeAI.contextInfo(model).then((i) => i.max, () => null) : null;
      // v0.20 : chat rangé dans un projet : ses consignes et ses lectures s'ajoutent
      const cstore = mode === 'notes' ? chats(req) : null;
      const project = cstore && typeof b.project === 'string' && b.project ? await cstore.project(b.project).catch(() => null) : null;
      const context = { ...(b.context || {}) };
      if (project?.context) {
        context.folders = [...new Set([...(context.folders || []), ...project.context.folders])].slice(0, 10);
        context.notes = [...new Set([...(context.notes || []), ...project.context.notes])].slice(0, 10);
      }
      const conv = await buildConversation(req.store, { tokens: ctx, messages: b.messages, mode, context, effort, notes: b.notes !== false, web: codeWeb, preview: b.context?.preview === true });
      const about = mode === 'notes' && auth?.profilePrompt ? auth.profilePrompt(req.principal?.user) : '';
      const memory = cstore && b.memory !== false ? await cstore.memory().catch(() => []) : [];
      const remembered = memory.length ? `What you remember about the user from earlier chats (they can see and edit this list):\n${memory.slice(-60).map((x) => `- ${x.text}`).join('\n')}` : '';
      const projectNote = project?.instructions ? `Instructions for this project ("${String(b.project).slice(0, 60)}"), follow them:\n${project.instructions}` : '';
      const extra = [mode === 'notes' ? eff.prompt : '', mode === 'notes' ? makeHint(b.make) : '', mode === 'notes' ? INTERACTIVE_HINT : '', about, remembered, projectNote, cstore && b.memory !== false ? REMEMBER_HINT : ''].filter(Boolean).join('\n\n');
      if (extra) conv.messages[0] = { ...conv.messages[0], content: `${conv.messages[0].content}\n\n${extra}` };
      const ctrl = new AbortController();
      res.on('close', () => { if (!res.writableFinished) ctrl.abort(); });
      res.status(200).set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      res.flushHeaders?.();
      const send = (o) => { if (!res.writableEnded) res.write(`${JSON.stringify(o)}\n`); };
      send({ type: 'meta', sources: conv.sources, target: conv.target, folder: conv.folder, model: model || codeAI.status().chatModel || codeAI.status().model, effort });
      try {
        // Outils web (chercher, ouvrir une page) : tout est dans web-tools.js
        const webOk = mode === 'notes' ? Boolean(codeAI.status().webReady) : codeWeb;
        // le texte du web s'adapte au contexte réel du modèle (inconnu : les plafonds de l'effort)
        const room = webOk ? webRoom((await Promise.race([codeAI.contextInfo(model), new Promise((ok) => { setTimeout(ok, 1500).unref(); })]).catch(() => null))?.max, conv.messages, codeAI.settings.chatMaxTokens) : Infinity;
        const web = webOk ? new WebSession({ eff, settings: codeAI.settings, lang: langOf(req), signal: ctrl.signal, send, messages: b.messages, room }) : null;
        if (web) {
          conv.messages[0] = { ...conv.messages[0], content: `${conv.messages[0].content}\n\n${web.prompt({ date: mode === 'code' })}` };
          // bouton Web ou effort « Poussé » : une première vague de recherches, ajoutée après la question
          const found = b.web || eff.alwaysWeb ? await web.first((m, o) => codeAI.chat(m, { model, ...o })) : '';
          const i = conv.messages.findLastIndex((m) => m.role === 'user');
          if (found && i > 0) conv.messages[i] = { ...conv.messages[i], content: conv.messages[i].content + found, [ADDED]: found };
        }
        // assistant de code : copie de travail en mémoire et ses outils (code-tools.js)
        const code = mode === 'code' ? new CodeAgent({ store: req.store, context: b.context || {}, conv, codeAI, model, previews, user: req.principal.user, session: req.cookieSession, send, signal: ctrl.signal, ctx }) : null;
        // L'IA peut demander à lire des fichiers (« @read chemin ») ; ses demandes web passent par web.
        const msgs = [...conv.messages];
        const seenCalls = new Map();
        let outside = Boolean(web?.results?.length) || b.webBefore === true; // v0.20 : du contenu venu du web est déjà dans la conversation
        const started = Date.now();
        // v0.20 : outils des serveurs MCP branchés par le propriétaire (pour son compte seulement)
        const mcp = mode === 'notes' && mcpClients && req.principal?.role === 'owner' ? await mcpClients.session({ signal: ctrl.signal }).catch(() => null) : null;
        let out;
        let text = '';
        const readPaths = [];
        let reads = 0;
        let nudged = 0;
        const total = { out: 0, genMs: 0, ms: 0, estimated: false };
        // outils natifs (v0.17.5) : le modèle appelle web_search / read_file lui-même ; s'il ne sait
        // pas (le fournisseur refuse les outils), on garde les lignes « @search » / « @read »
        const toolsFor = () => {
          const list = [];
          if (web) list.push(...web.tools());
          if (code) list.push(...code.tools());
          else if (reads < eff.reads) list.push(READ_TOOL);
          if (mode === 'notes') list.push(ASK_TOOL, ARTIFACT_TOOL);
          if (cstore && b.memory !== false) list.push(REMEMBER_TOOL);
          if (mcp) list.push(...mcp.tools);
          return list.length ? list : null;
        };
        // la conversation tient dans le vrai contexte du modèle, et son début ne bouge pas (context-fit.js)
        const fit = new ContextFit({ codeAI, model, signal: ctrl.signal });
        const steady = new SteadyTools();
        for (let round = 0; ; round++) {
          text = '';
          const last = round >= eff.reads + (web?.rounds || 0) + (code?.rounds || 0);
          const tools = last ? null : steady.next(toolsFor());
          await fit.before(msgs, tools);
          const call = () => (code || codeAI).chat(msgs, { model, signal: ctrl.signal, tools, retryThink: round === 0 && req.body?.retryThink === true, onThink: (t) => send({ type: 'think', text: t }), onProgress: (p) => send({ type: 'prompt', ...p }), onDelta: (t) => { text += t; send({ type: 'delta', text: t }); } });
          try { out = await call(); } catch (e) {
            // « trop long » malgré l'estimation : on raccourcit avec les chiffres du serveur, une fois
            if (text || !(await fit.refused(e, msgs, tools))) throw e;
            out = await call();
          }
          fit.measured(msgs, tools, out.usage);
          if (out.usage) { total.out += out.usage.out; total.genMs += out.usage.genMs; total.ms += out.usage.ms; total.estimated ||= out.usage.estimated; }
          // v0.17.6 : réponse coupée par la limite de tokens → on demande la suite (2 fois au plus),
          // qui arrive à la suite du texte déjà affiché
          for (let more = 0; more < 2 && !ctrl.signal.aborted && (out.truncated || (out.usage?.ctxFull && text && !out.toolCalls?.length && await fit.room(msgs, tools))); more++) {
            const next = await codeAI.chat([...msgs, { role: 'assistant', content: text }, { role: 'user', content: 'Your answer was cut off by the length limit. Continue exactly where you stopped, without repeating anything and without any preamble.' }],
              { model, signal: ctrl.signal, think: false, onDelta: (t) => { text += t; send({ type: 'delta', text: t }); } }).catch((e) => { if (e.code === 'ai_context') return null; throw e; });
            if (!next) { out = { ...out, truncated: false, usage: { ...out.usage, ctxFull: true } }; break; } // plus de place pour la suite
            if (next.usage) { total.out += next.usage.out; total.genMs += next.usage.genMs; total.ms += next.usage.ms; total.estimated ||= next.usage.estimated; }
            out = { ...next, thinkInfo: out.thinkInfo, toolCalls: [] };
          }
          // v0.17.6 : questionnaire ou mini page web : le bloc s'ajoute à la réponse, qui s'arrête là
          const shown = (out.toolCalls || []).map((c) => (c.name === 'ask_user' ? askBlock(c.args) : c.name === 'show_artifact' ? artifactBlock(c.args) : null)).filter(Boolean);
          if (shown.length) {
            for (const blk of shown.slice(0, 2)) { text += blk; send({ type: 'delta', text: blk }); }
            break;
          }
          if (out.toolCalls?.length && !last) {
            // ce que le modèle a écrit avant d'appeler ses outils n'est pas la réponse
            send({ type: 'search', queries: [], tool: true, said: text.trim().slice(0, 2000) || undefined });
            const calls = out.toolCalls.slice(0, code ? 12 : 4);
            msgs.push(codeAI.toolTurn(text, calls, out.thought));
            steady.called(calls.map((c) => c.name));
            for (const call of calls) {
              let content = '';
              // v0.20 : garde-fous de la boucle d'outils : même appel répété, temps total, erreur d'un outil
              const sig = `${call.name}:${JSON.stringify(call.args || {})}`;
              seenCalls.set(sig, (seenCalls.get(sig) || 0) + 1);
              if (seenCalls.get(sig) > 2) { msgs.push(codeAI.toolResult(call, 'You already called this tool with the same arguments twice. Do not call it again: answer with what you have.')); continue; }
              if (Date.now() - started > TOOL_BUDGET_MS) { msgs.push(codeAI.toolResult(call, 'Time budget for tools is used up: answer now with what you have.')); continue; }
              try {
              if (call.name === 'remember' && cstore) {
                const fact = String(call.args?.fact || '').trim();
                // v0.20 : après une page web ou un outil MCP, rien n'est retenu (une page piégée ne s'écrit pas
                // dans la mémoire de tous les chats suivants)
                if (outside) content = 'Not saved: after reading web pages or external tools, memory is off for this answer. Tell the user what you would remember; they can add it themselves.';
                else {
                  if (fact) { await cstore.remember(fact); send({ type: 'remember', fact: fact.slice(0, 400) }); }
                  content = fact ? 'Saved to memory.' : 'Give the fact to remember.';
                }
              } else if (mcp?.handles(call.name)) {
                outside = true;
                send({ type: 'search', queries: [], tool: true, said: undefined });
                content = await mcp.call(call.name, call.args || {}, ctrl.signal);
              } else
              if (code?.has(call.name)) content = await code.run(call);
              else if (web?.handles(call.name)) {
                outside = true;
                content = await web.call(call);
              } else if (call.name === 'read_file') {
                const want = toolList(call.args, 'paths', 'path').slice(0, 6);
                if (reads >= eff.reads || !want.length) content = want.length ? 'Read limit reached: answer now.' : 'Give at least one path.';
                else {
                  reads++;
                  const rep = await readReply(req.store, want, { lines: mode === 'code' });
                  readPaths.push(...rep.read);
                  send({ type: 'read', paths: want, read: rep.read, tool: true });
                  content = rep.message;
                }
              } else content = `Unknown tool: ${call.name}.`;
              } catch (e) {
                if (ctrl.signal.aborted) throw e;
                content = `Tool error: ${String(e?.message || e).slice(0, 300)}`;
              }
              msgs.push(codeAI.toolResult(call, content));
            }
            code?.afterTools(msgs);
            continue;
          }
          // modèle sans outils : lignes « @search … » et « @open … »
          const ask = last ? null : web?.lines(text);
          if (ask) {
            send({ type: 'search', queries: ask.queries, said: ask.said || undefined });
            msgs.push({ role: 'assistant', content: text }, { role: 'user', content: await ask.reply() });
            continue;
          }
          // plafond atteint et il redemande encore : ces lignes ne sont pas une réponse, on le lui dit une fois
          if (web && webLines(text) && nudged < 2) {
            send({ type: 'reset' });
            if (nudged++) { text = NO_ANSWER[langOf(req)] || NO_ANSWER.en; send({ type: 'delta', text }); break; }
            msgs.push({ role: 'assistant', content: text }, { role: 'user', content: 'Plus de recherche ni de page pour cette réponse. Réponds maintenant à ma question avec ce que tu as trouvé, sans ligne @search ni @open, et dis ce qui manque.' });
            continue;
          }
          if (last) break;
          const want = reads < eff.reads ? readRequest(text) : null;
          if (!want) {
            // l'IA a fini : ce qu'elle a changé est vérifié ; s'il y a une erreur, elle corrige
            const fix = code ? await code.review(text) : null;
            if (!fix) break;
            send({ type: 'search', queries: [], tool: true });
            msgs.push({ role: 'assistant', content: text }, ...fix);
            code.afterTools(msgs);
            continue;
          }
          reads++;
          const rep = code ? await code.readLines(want) : await readReply(req.store, want);
          readPaths.push(...rep.read);
          send({ type: 'read', paths: want, read: rep.read });
          msgs.push({ role: 'assistant', content: text }, { role: 'user', content: rep.message });
        }
        if (code) text = await code.finish(text);
        const used = mode === 'notes' ? usedSources(text, conv.sources, { read: readPaths, pinned: conv.pinned }) : conv.sources;
        // serverUsage : valeurs du serveur (lecture du prompt, cache, contexte occupé) au dernier appel
        const usage = { ...serverUsage(out.usage && { ...out.usage, ctxTemp: fit.passing(msgs, out.usage), trimmed: fit.trimmed + (code?.trimmed || 0) }), tokens: total.out, ms: total.ms, genMs: total.genMs, tps: out.usage?.out === total.out ? out.usage.tps : total.genMs ? Math.round((total.out / total.genMs) * 10000) / 10 : 0, estimated: total.estimated };
        send({ type: 'done', ms: out.ms, model: out.model, provider: out.provider, usage, sources: used, web: web ? web.used(text) : [], think: out.thinkInfo, ...(outside ? { outside: true } : {}) });
      } catch (e) {
        if (e.code !== 'aborted') send({ type: 'error', error: e.code || 'error', message: e.expose || e.status < 500 ? e.message : 'Erreur interne', detail: e.expose && e.detail ? String(e.detail).slice(0, 300) : undefined });
      }
      res.end();
    }));

    // v0.17.6 : résumés automatiques en bas des notes des dossiers choisis
    // v0.17.8 : tout part tout de suite en tâche de fond (plus d'attente de 30 min), et une note
    // modifiée est refaite quelques secondes après.
    const autoSums = new WeakMap();
    const summarizeAuto = async (note) => {
      const o = await codeAI.chat(summaryConversation({ ...note, content: stripAuto(note.content) }, []), { think: false, maxTokens: 900 });
      let { summary } = parseSummary(o.text, []);
      if (!summary && o.thought) summary = o.thought.trim().split('\n\n').pop();
      return summary;
    };
    const chatReady = () => Boolean(codeAI.status().chatReady);
    const autoOf = (store) => {
      if (!autoSums.has(store)) {
        const a = new AutoSummary(store);
        a.watch(summarizeAuto, chatReady);
        autoSums.set(store, a);
      }
      return autoSums.get(store);
    };
    const autoState = async (a) => {
      const cfg = await a.get();
      return { ...cfg, pending: cfg.folders.length ? (await a.pending(cfg.folders)).length : 0, job: a.status(), chatReady: chatReady() };
    };
    r.get('/ai/auto-summary', session, needAi, ah(async (req, res) => res.json(await autoState(autoOf(req.store)))));
    r.put('/ai/auto-summary', session, needAi, requireScope('write'), small, ah(async (req, res) => {
      const a = autoOf(req.store);
      const cfg = await a.set(req.body || {});
      // activé (ou nouveau dossier) : on lance tout de suite toutes les notes en attente
      if (cfg.enabled && cfg.folders.length && chatReady() && req.body?.start !== false) a.start(summarizeAuto);
      res.json(await autoState(a));
    }));
    r.post('/ai/auto-summary/run', session, needAi, requireScope('write'), small, ah(async (req, res) => {
      if (!chatReady()) throw new HttpError(409, 'chat_off', 'Le chatbot IA n\'est pas activé.');
      const a = autoOf(req.store);
      // par défaut : tâche de fond sur toutes les notes ; wait: true attend un lot (API, tests)
      if (req.body?.wait !== true) { a.start(summarizeAuto); return res.json(await autoState(a)); }
      if (a.running) await a.running.catch(() => {});
      const limit = Math.max(1, Math.min(Number(req.body?.limit) || AUTO_BATCH, 50));
      res.json(await a.run(summarizeAuto, { limit, author: 'IA (résumé auto)' }));
    }));

    // v0.17.6 : « Compacter » une discussion : l'IA résume les anciens messages (sans réfléchir).
    r.post('/ai/compact', session, needAi, express.json({ limit: '2mb' }), ah(async (req, res) => {
      if (!codeAI.status().chatReady) throw new HttpError(409, 'chat_off', 'Le chatbot IA n\'est pas activé.');
      const list = (Array.isArray(req.body?.messages) ? req.body.messages : [])
        .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string').slice(-200);
      if (list.length < 2) throw badRequest('Pas assez de messages à résumer.', 'too_short');
      const convo = list.map((m) => `${m.role === 'user' ? 'USER' : 'ASSISTANT'}: ${m.content.slice(0, 8000)}`).join('\n\n').slice(-120000);
      const out = await codeAI.chat([
        { role: 'system', content: COMPACT_SYSTEM },
        { role: 'user', content: convo },
      ], { think: false, maxTokens: 1200 });
      const summary = String(out.text || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
      if (!summary) throw new HttpError(502, 'ai_empty', 'L\'IA n\'a rien répondu. Réessaie, ou change de modèle.', { expose: true });
      res.json({ summary: summary.slice(0, 6000), model: out.model, messages: list.length });
    }));

    // Note d'une réponse de l'IA (👍 / 👎 + commentaire) : comptée dans Réglages › Stats.
    r.post('/ai/rating', session, needAi, express.json({ limit: '20kb' }), ah(async (req, res) => {
      const b = req.body || {};
      if (b.rating != null && b.rating !== 'up' && b.rating !== 'down') throw badRequest('Note attendue : up, down ou null.', 'bad_rating');
      if (typeof b.id !== 'string' || !/^[\w:.-]{1,120}$/.test(b.id)) throw badRequest('Réponse à noter manquante.', 'bad_rating');
      const id = `${req.principal.user || 'owner'}:${b.id}`;
      const provider = b.provider == null ? '' : String(b.provider).trim();
      if (provider && !Object.hasOwn(PROVIDERS, provider)) throw badRequest('Fournisseur inconnu.', 'bad_provider');
      const entry = stats ? stats.aiRate({ id, rating: b.rating ?? null, comment: typeof b.comment === 'string' ? b.comment : '', provider, model: b.model, who: req.principal.name }) : null;
      res.json({ ok: true, rating: entry?.rating || null, comment: entry?.comment || '' });
    }));

    // Éditeur IA : réécrit le passage sélectionné d'une note (réponse en flux, comme le chat).
    r.post('/ai/edit', session, needAi, express.json({ limit: '200kb' }), ah(async (req, res) => {
      if (!codeAI.status().chatReady) throw new HttpError(409, 'chat_off', 'Le chatbot IA n\'est pas activé.');
      const messages = editConversation(req.body || {});
      const ctrl = new AbortController();
      res.on('close', () => { if (!res.writableFinished) ctrl.abort(); });
      res.status(200).set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      res.flushHeaders?.();
      const send = (o) => { if (!res.writableEnded) res.write(`${JSON.stringify(o)}\n`); };
      send({ type: 'meta', model: codeAI.status().chatModel || codeAI.status().model });
      try {
        let text = '';
        const out = await codeAI.chat(messages, { signal: ctrl.signal, onDelta: (t) => { text += t; send({ type: 'delta', text: t }); } });
        send({ type: 'done', ms: out.ms, model: out.model, provider: out.provider, usage: out.usage ? { tokens: out.usage.out, ms: out.usage.ms, genMs: out.usage.genMs, tps: out.usage.tps, estimated: out.usage.estimated } : undefined, text: cleanEdit(text) });
      } catch (e) {
        if (e.code !== 'aborted') send({ type: 'error', error: e.code || 'error', message: e.expose || e.status < 500 ? e.message : 'Erreur interne', detail: e.expose && e.detail ? String(e.detail).slice(0, 300) : undefined });
      }
      res.end();
    }));

    // Résumé d'une note par l'IA et liens proposés vers d'autres notes (en flux : le résumé arrive mot à mot).
    // Les notes proposées viennent de relatedNotes (sans IA) ; l'IA choisit celles qui sont vraiment liées.
    r.post('/ai/summary', session, needAi, small, ah(async (req, res) => {
      if (!codeAI.status().chatReady) throw new HttpError(409, 'chat_off', 'Le chatbot IA n\'est pas activé.');
      if (typeof req.body?.path !== 'string' || !req.body.path.trim()) throw badRequest('Note manquante.', 'missing_path');
      const note = await req.store.get(req.body.path);
      const candidates = await relatedNotes(req.store, note.path);
      const messages = summaryConversation({ ...note, content: stripAuto(note.content) }, candidates);
      const ctrl = new AbortController();
      res.on('close', () => { if (!res.writableFinished) ctrl.abort(); });
      res.status(200).set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      res.flushHeaders?.();
      const send = (o) => { if (!res.writableEnded) res.write(`${JSON.stringify(o)}\n`); };
      send({ type: 'meta', model: codeAI.status().chatModel || codeAI.status().model, candidates: candidates.length });
      try {
        let text = '';
        let out = await codeAI.chat(messages, { signal: ctrl.signal, think: false, maxTokens: 900, onDelta: (t) => { text += t; send({ type: 'delta', text: t }); } });
        // v0.17.6 : un modèle qui réfléchit quand même (ou qui est coupé) répondait « (rien) » :
        // on relance une fois avec plus de place, et l'appli efface ce qui était arrivé
        if (!parseSummary(text, candidates).summary && !ctrl.signal.aborted) {
          send({ type: 'reset' });
          text = '';
          out = await codeAI.chat(messages, { signal: ctrl.signal, think: false, maxTokens: 4000, onDelta: (t) => { text += t; send({ type: 'delta', text: t }); } });
          if (out.truncated && !parseSummary(text, candidates).summary && out.thought) text = out.thought.trim().split('\n\n').pop();
        }
        const { summary, links } = parseSummary(text, candidates);
        if (!summary) throw new HttpError(502, 'ai_empty', 'L\'IA n\'a rien répondu. Essaie un autre modèle, ou coupe sa réflexion dans Réglages › IA et chatbot.', { expose: true });
        // v0.17.8 : save: true → le résumé est aussi écrit dans la note (la carte « Résumé IA » en haut),
        // sauf si la note a changé pendant que l'IA écrivait
        let saved = false;
        if (req.body?.save === true && req.principal?.scope !== 'read') {
          const fresh = await req.store.get(note.path).catch(() => null);
          if (fresh && autoHash(fresh.content) === autoHash(note.content)) {
            await req.store.write(note.path, withAuto(fresh.content, summary), { mode: 'update', expectedVersion: fresh.version, author: 'IA (résumé)' }).then(() => { saved = true; }).catch(() => {});
          }
        }
        send({ type: 'done', saved, ms: out.ms, model: out.model, provider: out.provider, usage: out.usage ? { tokens: out.usage.out, ms: out.usage.ms, genMs: out.usage.genMs, tps: out.usage.tps, estimated: out.usage.estimated } : undefined, summary, links: links.map((l) => ({ ...l, link: linkText(req.store, l) })) });
      } catch (e) {
        if (e.code !== 'aborted') send({ type: 'error', error: e.code || 'error', message: e.expose || e.status < 500 ? e.message : 'Erreur interne', detail: e.expose && e.detail ? String(e.detail).slice(0, 300) : undefined });
      }
      res.end();
    }));

    // ---------- discussions gardées (chaque compte a les siennes, rangées en dossiers) ----------
    const chatStores = new Map();
    const chats = (req) => {
      const key = baseKey(req.principal.user, 'me');
      if (!chatStores.has(key)) {
        const root = bases ? bases.rootOf(key) : config.dataDir;
        chatStores.set(key, new ChatStore(path.join(root, APP_DIR, 'chats')));
      }
      return chatStores.get(key);
    };
    const chatJson = express.json({ limit: '16mb' }); // v0.12 : fichiers joints gardés dans la discussion
    r.get('/chats', session, needAi, ah(async (req, res) => res.json(await chats(req).list())));
    // v0.18.6 : chercher dans les titres et le texte des chats
    r.get('/chats/search', session, needAi, ah(async (req, res) => res.json({ results: await chats(req).search(req.query.q) })));
    r.post('/chats', session, needAi, chatJson, ah(async (req, res) => res.status(201).json(await chats(req).create(req.body || {}))));
    r.post('/chat-folders', session, needAi, small, ah(async (req, res) => res.status(201).json(await chats(req).addFolder(req.body?.name))));
    r.put('/chat-folders', session, needAi, small, ah(async (req, res) => res.json(await chats(req).renameFolder(req.body?.from, req.body?.to ?? null))));
    // v0.20 : projets (consignes et lectures d'un dossier de chats), mémoire de l'IA, export et import
    r.get('/chat-projects', session, needAi, ah(async (req, res) => res.json({ projects: await chats(req).projects() })));
    r.put('/chat-projects/:name', session, needAi, express.json({ limit: '64kb' }), ah(async (req, res) => res.json(await chats(req).setProject(req.params.name, req.body || {}))));
    r.get('/chat-memory', session, needAi, ah(async (req, res) => res.json({ memory: await chats(req).memory() })));
    r.post('/chat-memory', session, needAi, small, ah(async (req, res) => res.status(201).json(await chats(req).remember(req.body?.text, { by: 'user' }))));
    r.delete('/chat-memory/:id', session, needAi, ah(async (req, res) => res.json(await chats(req).forget(req.params.id))));
    r.post('/chats/import', session, needAi, express.json({ limit: '64mb' }), ah(async (req, res) => res.status(201).json(await chats(req).importChats(req.body))));
    r.get('/chats/:id/export', session, needAi, ah(async (req, res) => {
      const out = await chats(req).exportChat(req.params.id, req.query.format === 'json' ? 'json' : 'md');
      res.set({ 'Content-Type': out.type, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(out.name)}` }).send(out.body);
    }));
    r.get('/chats/:id', session, needAi, ah(async (req, res) => res.json(await chats(req).get(req.params.id))));
    r.patch('/chats/:id', session, needAi, chatJson, ah(async (req, res) => res.json(await chats(req).update(req.params.id, req.body || {}))));
    r.delete('/chats/:id', session, needAi, ah(async (req, res) => res.json(await chats(req).remove(req.params.id))));
  }

  // ---------- tunnel Cloudflare (propriétaire seulement ; le jeton n'est jamais renvoyé) ----------
  r.get('/tunnel', requireScope('admin'), (_req, res) => res.json({ ...tunnel.status(), available: tunnelAvailable(tunnel.bin) }));
  r.put('/tunnel', requireScope('admin'), express.json({ limit: '10kb' }), ah(async (req, res) => res.json(await tunnel.setToken(req.body?.token))));
  r.delete('/tunnel', requireScope('admin'), ah(async (_req, res) => res.json(await tunnel.clear())));

  // chaque compte gère ses propres jetons d'agents
  const session = requireScope('session');
  r.get('/tokens', session, (req, res) => res.json({ tokens: auth.listTokens(req.principal.user) }));
  r.post('/tokens', session, express.json(), ah(async (req, res) => {
    const b = req.body || {};
    res.status(201).json(await auth.createToken({ name: b.name, scope: b.scope, base: b.base || 'me', user: req.principal.user }));
  }));
  r.delete('/tokens/:id', session, ah(async (req, res) => res.json(await auth.revokeToken(req.params.id, req.principal.user))));

  // ---------- plusieurs comptes (propriétaire seulement) ----------
  const admin = requireScope('admin');
  // avec l'espace utilisé par chacun (sa base, sans la corbeille ni ouvrir le NoteStore)
  const withUsage = async (m) => {
    if (!bases || !m.active) return { ...m, usedBytes: 0 };
    return { ...m, usedBytes: await bases.diskUsage(`u:${m.id}`) };
  };
  const sharedUsage = async () => ({ quotaBytes: auth.sharedQuota(), usedBytes: bases ? await bases.diskUsage('shared') : 0 });
  r.get('/members', admin, ah(async (_req, res) => res.json({ members: await Promise.all(auth.listMembers().map(withUsage)), shared: await sharedUsage() })));
  r.put('/shared-quota', admin, express.json({ limit: '10kb' }), ah(async (req, res) => { await auth.setSharedQuota(req.body?.quotaGb); res.json(await sharedUsage()); }));
  r.post('/members', admin, express.json({ limit: '10kb' }), ah(async (req, res) => res.status(201).json(await auth.inviteMember(req.body || {}))));
  r.put('/members/:id', admin, express.json({ limit: '10kb' }), ah(async (req, res) => res.json(await withUsage(await auth.updateMember(req.params.id, req.body || {})))));
  r.post('/members/:id/reset', admin, ah(async (req, res) => res.json(await auth.resetMember(req.params.id))));
  r.delete('/members/:id', admin, ah(async (req, res) => {
    const out = await auth.removeMember(req.params.id);
    if (grants) await grants.removeUser(req.params.id);
    bases?.evict(`u:${req.params.id}`, { now: true });
    res.json(out);
  }));

  r.use((_req, _res, next) => next(new HttpError(404, 'not_found', 'Route API inconnue. Voir /api/v1/openapi.json')));
  return r;
}

function safeDecode(v) {
  if (!v) return null;
  try { return decodeURIComponent(v); } catch { return v; }
}
