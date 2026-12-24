// API REST v1 : /api/v1/... (jeton d'agent en Bearer ou session du navigateur).
import express from 'express';
import { badRequest, HttpError } from './errors.js';
import { openapi } from './openapi.js';
import { templateList, buildTemplate, LANGS } from './templates.js';
import { tunnelAvailable } from './tunnel.js';
import { liveStream } from './live.js';
import path from 'node:path';
import { search as searchWeb, searchMany, webContext, usedWeb, webQuery, planQueries, parsePlan, planMessages, searchRequest, diagnose, favicon } from './websearch.js';
import { buildConversation, usedSources, readRequest, readReply, MAX_READ_ROUNDS, editConversation, cleanEdit, relatedNotes, summaryConversation, parseSummary, linkText, searchTool, EFFORT, effortOf, makeHint, WEB_TOOL, READ_TOOL, ASK_TOOL, ARTIFACT_TOOL, askBlock, artifactBlock, INTERACTIVE_HINT, toolList } from './assistant.js';
import { ChatStore } from './chats.js';
import { APP_DIR } from './store.js';
import { AutoSummary, AUTO_BATCH, stripAuto, withAuto, autoHash } from './autosum.js';
import { baseKey } from './bases.js';
import { PROVIDERS } from './codeai.js';
import { CodeAgent } from './code-tools.js';
import { DraftPreviews, DRAFT_FRAME, DRAFT_HEADERS, draftShell } from './draft-preview.js';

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

export function apiRouter({ store, auth, config, tunnel, updates, renderer = null, codeAI = null, bases = null, stats = null, grants = null }) {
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
    const out = await req.store.write(pathParam(req), content, { mode: 'upsert', expectedVersion, author: authorOf(req) });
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
    const out = await req.store.writeText(pathParam(req), content, { expectedVersion: (!isText && req.body?.expected_version) || ifMatch, author: authorOf(req) });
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
    // essaie le SearXNG (adresse du formulaire ou celle enregistrée)
    r.post('/code-ai/web-test', owner, small, ah(async (req, res) => {
      const url = String(req.body?.url ?? codeAI.settings.webUrl ?? '').trim().replace(/\/+$/, '');
      if (url && !/^https?:\/\/[^\s]+$/i.test(url)) throw new HttpError(400, 'bad_url', 'Adresse invalide : elle doit commencer par http:// ou https://.');
      const t0 = Date.now();
      // moteur intégré : on dit aussi quel moteur répond depuis ce serveur
      const [found, engines] = await Promise.all([
        searchWeb(url, 'Wikipedia', { lang: langOf(req), key: codeAI.settings.webKey || '' }).catch((e) => { if (url) throw e; return []; }),
        url ? null : diagnose({ lang: langOf(req), key: codeAI.settings.webKey || '' }),
      ]);
      if (!url && !found.length) throw new HttpError(502, 'web_unreachable', 'La recherche web ne répond pas (DuckDuckGo et Wikipédia injoignables).', { expose: true });
      res.json({ ok: true, count: found.length, first: found[0]?.title || '', ms: Date.now() - t0, engines: engines || undefined });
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
      res.json({ models: st.chatReady ? await codeAI.chatModels() : [], current: st.chatModel || st.model || '', provider: st.provider });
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
      const conv = await buildConversation(req.store, { messages: b.messages, mode, context: b.context || {}, effort, notes: b.notes !== false, web: codeWeb, preview: b.context?.preview === true });
      const about = mode === 'notes' && auth?.profilePrompt ? auth.profilePrompt(req.principal?.user) : '';
      const extra = [mode === 'notes' ? eff.prompt : '', mode === 'notes' ? makeHint(b.make) : '', mode === 'notes' ? INTERACTIVE_HINT : '', about].filter(Boolean).join('\n');
      if (extra) conv.messages[0] = { ...conv.messages[0], content: `${conv.messages[0].content}\n\n${extra}` };
      const ctrl = new AbortController();
      res.on('close', () => { if (!res.writableFinished) ctrl.abort(); });
      res.status(200).set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      res.flushHeaders?.();
      const send = (o) => { if (!res.writableEnded) res.write(`${JSON.stringify(o)}\n`); };
      send({ type: 'meta', sources: conv.sources, target: conv.target, folder: conv.folder, model: model || codeAI.status().chatModel || codeAI.status().model, effort });
      try {
        // Outil « recherche web » : l'IA choisit ses mots-clés (un par sujet), l'appli cherche,
        // et l'IA peut relancer elle-même une recherche pendant sa réponse (« @search … »).
        let web = [];
        const seenUrls = new Set();
        const webOk = mode === 'notes' ? Boolean(codeAI.status().webReady) : codeWeb;
        const lang = langOf(req);
        const addToLastUser = (list, extra) => {
          for (let i = list.length - 1; i > 0; i--) {
            if (list[i].role !== 'user') continue;
            list[i] = { ...list[i], content: list[i].content + extra };
            return;
          }
        };
        // nombre de recherches encore permises pour cette réponse (50 en « Poussé »)
        let left = eff.maxQueries;
        const asked = new Set(); // recherches déjà faites pour cette réponse
        const runSearch = async (queries) => {
          send({ type: 'web', query: queries.join(' · '), queries });
          let found = [];
          let failed = '';
          try { found = await searchMany(codeAI.settings.webUrl, queries, { signal: ctrl.signal, lang, key: codeAI.settings.webKey || '', from: web.length + 1, seen: seenUrls, maxQueries: queries.length, max: Math.min(24, Math.max(8, queries.length * 3)) }); } catch (e) {
            if (e.code === 'aborted') throw e;
            failed = e.message; // la réponse continue sans le web
          }
          web = [...web, ...found];
          send({ type: 'web', queries, results: web.map(({ title, url, snippet, n, q }) => ({ title, url, snippet, n, q })), found: found.length, error: failed || undefined });
          return { found, failed };
        };
        if (webOk) {
          // l'IA a un outil de recherche : on le lui dit dans le message système
          conv.messages[0] = { ...conv.messages[0], content: `${conv.messages[0].content}\n\n${searchTool(eff.lines, eff.maxQueries)}` };
        }
        if ((b.web || eff.alwaysWeb) && webOk) {
          const q = [...(Array.isArray(b.messages) ? b.messages : [])].reverse().find((m) => m?.role === 'user')?.content || '';
          // 1) l'IA choisit quoi chercher (réponse courte, 15 s au plus) ; sinon on découpe la question
          let queries = [];
          const pc = new AbortController();
          const stopPlan = () => pc.abort();
          ctrl.signal.addEventListener('abort', stopPlan, { once: true });
          const timer = setTimeout(stopPlan, 15000);
          try { queries = parsePlan((await codeAI.chat(planMessages(webQuery(q), eff.planMax), { model, signal: pc.signal, maxTokens: 40 * eff.planMax + 60, think: false })).text, eff.planMax); } catch (e) {
            if (ctrl.signal.aborted) throw e;
          } finally { clearTimeout(timer); ctrl.signal.removeEventListener('abort', stopPlan); }
          const split = planQueries(q);
          // plusieurs noms propres (« Emmanuel Macron et Loïc Hervé ») : une recherche chacun, même si le modèle les a collés
          const names = split.length > 1 && split.every((x) => /^[A-ZÀ-Ý0-9]/u.test(x));
          if (!queries.length || (names && split.length > queries.length)) queries = split;
          if (!queries.length) queries = [webQuery(q)];
          // 2) une recherche par sujet, en même temps
          queries = queries.slice(0, eff.planMax);
          left -= queries.length;
          for (const x of queries) asked.add(x.toLowerCase());
          const { found, failed } = await runSearch(queries);
          addToLastUser(conv.messages, webContext(found, queries.join(' · '), { failed }));
        }
        // assistant de code : copie de travail en mémoire et ses outils (code-tools.js)
        const code = mode === 'code' ? new CodeAgent({ store: req.store, context: b.context || {}, conv, codeAI, model, previews, user: req.principal.user, session: req.cookieSession, send, signal: ctrl.signal }) : null;
        // L'IA peut demander à lire des fichiers (« @read chemin ») ou à chercher sur le web (« @search … »).
        const msgs = [...conv.messages];
        let out;
        let text = '';
        const readPaths = [];
        let searches = 0;
        let repeats = 0;
        let reads = 0;
        const total = { out: 0, genMs: 0, ms: 0, estimated: false };
        // outils natifs (v0.17.5) : le modèle appelle web_search / read_file lui-même ; s'il ne sait
        // pas (le fournisseur refuse les outils), on garde les lignes « @search » / « @read »
        const toolsFor = () => {
          const list = [];
          if (webOk && searches < eff.searches && left > 0) list.push(WEB_TOOL);
          if (code) list.push(...code.tools());
          else if (reads < eff.reads) list.push(READ_TOOL);
          if (mode === 'notes') list.push(ASK_TOOL, ARTIFACT_TOOL);
          return list.length ? list : null;
        };
        for (let round = 0; ; round++) {
          text = '';
          const last = round >= eff.reads + eff.searches + (code?.rounds || 0);
          out = await (code || codeAI).chat(msgs, { model, signal: ctrl.signal, tools: last ? null : toolsFor(), retryThink: round === 0 && req.body?.retryThink === true, onThink: (t) => send({ type: 'think', text: t }), onDelta: (t) => { text += t; send({ type: 'delta', text: t }); } });
          if (out.usage) { total.out += out.usage.out; total.genMs += out.usage.genMs; total.ms += out.usage.ms; total.estimated ||= out.usage.estimated; }
          // v0.17.6 : réponse coupée par la limite de tokens → on demande la suite (2 fois au plus),
          // qui arrive à la suite du texte déjà affiché
          for (let more = 0; out.truncated && more < 2 && !ctrl.signal.aborted; more++) {
            const next = await codeAI.chat([...msgs, { role: 'assistant', content: text }, { role: 'user', content: 'Your answer was cut off by the length limit. Continue exactly where you stopped, without repeating anything and without any preamble.' }],
              { model, signal: ctrl.signal, think: false, onDelta: (t) => { text += t; send({ type: 'delta', text: t }); } });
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
            msgs.push(codeAI.toolTurn(text, calls));
            for (const call of calls) {
              let content = '';
              if (code?.has(call.name)) content = await code.run(call);
              else if (call.name === 'web_search' && webOk) {
                const want = [...new Set(toolList(call.args, 'queries', 'query', 'q'))].slice(0, Math.max(1, Math.min(eff.lines, left)));
                const fresh = want.filter((q) => !asked.has(q.toLowerCase()));
                if (searches >= eff.searches || left <= 0) content = 'Search limit reached for this answer: answer now with what you have.';
                else if (!want.length) content = 'Give at least one query.';
                else if (!fresh.length) { content = 'You already did this search: its results are above. Answer now, or search something else.'; if (++repeats >= 2) searches = eff.searches; } else {
                  searches++; repeats = 0;
                  for (const q of fresh) asked.add(q.toLowerCase());
                  left -= fresh.length;
                  const { found, failed } = await runSearch(fresh);
                  content = `${webContext(found, fresh.join(' · '), { failed }).trim()}\n\n${left > 0 && searches < eff.searches ? `You may search again (${left} searches left) if facts are still missing; otherwise answer.` : 'No searches left: answer now.'}`;
                }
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
              msgs.push(codeAI.toolResult(call, content));
            }
            code?.afterTools(msgs);
            continue;
          }
          if (last) break;
          const ask = webOk && searches < eff.searches && left > 0 ? searchRequest(text, Math.min(eff.lines, left)) : null;
          if (ask) {
            searches++;
            send({ type: 'search', queries: ask });
            // mode agentique : une recherche déjà faite n'est pas refaite ; un modèle qui tourne
            // en rond (2 fois de suite la même chose) n'a plus droit à l'outil pour cette réponse
            const fresh = ask.filter((q) => !asked.has(q.toLowerCase()));
            if (!fresh.length) {
              if (++repeats >= 2) searches = eff.searches;
              msgs.push({ role: 'assistant', content: text }, { role: 'user', content: 'Tu as déjà fait cette recherche : ses résultats sont plus haut. Réponds maintenant à ma question précédente, sans @search.' });
              continue;
            }
            repeats = 0;
            for (const q of fresh) asked.add(q.toLowerCase());
            left -= fresh.length;
            const { found, failed } = await runSearch(fresh);
            // mode agentique : tant qu'il reste des recherches, l'IA peut en relancer
            const next = left > 0 && searches < eff.searches
              ? `\nSi des faits manquent encore, tu peux relancer des recherches avec d'autres mots-clés (@search, ${left} au plus) ; sinon réponds maintenant à ma question précédente.`
              : '\nRéponds maintenant à ma question précédente.';
            msgs.push({ role: 'assistant', content: text }, { role: 'user', content: `Résultats de ta recherche.${webContext(found, fresh.join(' · '), { failed })}${next}` });
            continue;
          }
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
          const rep = await readReply(req.store, want, { lines: mode === 'code' });
          readPaths.push(...rep.read);
          send({ type: 'read', paths: want, read: rep.read });
          msgs.push({ role: 'assistant', content: text }, { role: 'user', content: rep.message });
        }
        if (code) text = code.finish(text);
        const used = mode === 'notes' ? usedSources(text, conv.sources, { read: readPaths, pinned: conv.pinned }) : conv.sources;
        const usage = { tokens: total.out, ms: total.ms, genMs: total.genMs, tps: total.genMs ? Math.round((total.out / total.genMs) * 10000) / 10 : 0, estimated: total.estimated };
        send({ type: 'done', ms: out.ms, model: out.model, provider: out.provider, usage, sources: used, web: usedWeb(text, web), think: out.thinkInfo });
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
        { role: 'system', content: 'You compress chat histories. Write a compact summary of the conversation below so it can continue later without the full text: the user\'s goals, facts and figures given, decisions, files or notes mentioned, preferences, and open questions. Use short Markdown bullet points, in the language of the conversation, 250 words at most. No preamble.' },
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
    r.post('/chats', session, needAi, chatJson, ah(async (req, res) => res.status(201).json(await chats(req).create(req.body || {}))));
    r.post('/chat-folders', session, needAi, small, ah(async (req, res) => res.status(201).json(await chats(req).addFolder(req.body?.name))));
    r.put('/chat-folders', session, needAi, small, ah(async (req, res) => res.json(await chats(req).renameFolder(req.body?.from, req.body?.to ?? null))));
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
    bases?.evict(`u:${req.params.id}`);
    res.json(out);
  }));

  r.use((_req, _res, next) => next(new HttpError(404, 'not_found', 'Route API inconnue. Voir /api/v1/openapi.json')));
  return r;
}

function safeDecode(v) {
  if (!v) return null;
  try { return decodeURIComponent(v); } catch { return v; }
}
