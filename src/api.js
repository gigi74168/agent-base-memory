// API REST v1 : /api/v1/... (jeton d'agent en Bearer ou session du navigateur).
import express from 'express';
import { badRequest, HttpError } from './errors.js';
import { openapi } from './openapi.js';
import { templateList, buildTemplate, LANGS } from './templates.js';
import { tunnelAvailable } from './tunnel.js';
import { liveStream } from './live.js';
import { buildConversation } from './assistant.js';

const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function requireScope(scope) {
  return (req, _res, next) => {
    const p = req.principal;
    if (!p) return next(new HttpError(401, 'unauthorized', 'Authentification requise (jeton Bearer ou session).'));
    if (scope === 'write' && p.scope === 'read') return next(new HttpError(403, 'forbidden', 'Ce jeton est en lecture seule.'));
    if (scope === 'admin' && p.scope !== 'admin') return next(new HttpError(403, 'forbidden', 'Réservé à la session du propriétaire.'));
    next();
  };
}

const authorOf = (req) => (req.principal?.kind === 'token' ? req.principal.name : 'web');

// Le chemin de la note est tout ce qui suit /notes/ (peut contenir des /).
const pathParam = (req) => {
  const p = req.params[0];
  if (!p) throw badRequest('Chemin de note manquant');
  return p;
};

export function apiRouter({ store, auth, config, tunnel, updates, renderer = null, codeAI = null }) {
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
    });
    res.type('png').set('Cache-Control', 'no-store').send(shot.png);
  }));
  // ?check=1 : vérifie aussi que le navigateur de rendu répond (bouton « Tester » des Réglages)
  r.get('/render', read, ah(async (req, res) => {
    if (!renderer) return res.json({ enabled: false });
    res.json(/^(1|true|oui)$/i.test(String(req.query.check ?? '')) ? await renderer.check() : renderer.status());
  }));

  // Modifications en direct (notes et fichiers) pour les autres appareils ouverts
  r.get('/events', read, (req, res) => liveStream(req, res, store));

  r.get('/status', read, ah(async (_req, res) => res.json({ ok: true, ...(await store.stats()) })));

  r.get('/notes', read, ah(async (req, res) => {
    res.json({ notes: await store.list({ folder: req.query.folder ?? null, tag: req.query.tag ?? null }) });
  }));

  r.post('/notes', write, express.json({ limit: '6mb' }), ah(async (req, res) => {
    const { path, content = '', overwrite = false } = req.body || {};
    const out = await store.write(path, content, { mode: overwrite ? 'upsert' : 'create', author: authorOf(req) });
    res.status(out.created ? 201 : 200).json(out);
  }));

  // routes à suffixe avant la route générique
  r.get('/notes/*/backlinks', read, ah(async (req, res) => res.json({ backlinks: await store.backlinks(req.params[0]) })));
  r.get('/notes/*/history', read, ah(async (req, res) => res.json({ history: await store.history(req.params[0]) })));

  r.get('/notes/*', read, ah(async (req, res) => {
    const note = await store.get(pathParam(req));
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
    const out = await store.write(pathParam(req), content, { mode: 'upsert', expectedVersion, author: authorOf(req) });
    res.status(out.created ? 201 : 200).set('ETag', `"${out.version}"`).json(out);
  }));

  r.post('/notes/*/append', write, express.json({ limit: '6mb' }), express.text({ type: ['text/*'], limit: '6mb' }), ah(async (req, res) => {
    const text = typeof req.body === 'string' ? req.body : req.body?.content;
    res.json(await store.append(req.params[0], text, { author: authorOf(req), heading: req.body?.heading }));
  }));

  r.post('/notes/*/move', write, express.json(), ah(async (req, res) => {
    res.json(await store.move(req.params[0], req.body?.to, { author: authorOf(req), updateLinks: req.body?.update_links !== false }));
  }));


  r.delete('/notes/*', write, ah(async (req, res) => {
    const ifMatch = (req.get('If-Match') || '').replace(/"/g, '') || null;
    res.json(await store.remove(pathParam(req), { author: authorOf(req), expectedVersion: ifMatch }));
  }));

  r.get('/search', read, ah(async (req, res) => {
    res.json({ results: await store.search(req.query.q, { limit: Number(req.query.limit) || 20, tag: req.query.tag, folder: req.query.folder }) });
  }));

  r.get('/graph', read, ah(async (req, res) => {
    res.json(await store.graph({
      center: req.query.center || null,
      depth: Number(req.query.depth) || 2,
      includeUnresolved: req.query.unresolved !== 'false',
      includeTags: req.query.tags === 'true',
    }));
  }));

  r.get('/tags', read, ah(async (_req, res) => res.json({ tags: await store.tags() })));
  r.get('/folders', read, ah(async (_req, res) => res.json({ folders: await store.folders() })));
  r.post('/folders', write, express.json(), ah(async (req, res) => res.status(201).json(await store.createFolder(req.body?.path))));
  r.delete('/folders/*', write, ah(async (req, res) => res.json(await store.removeFolder(pathParam(req), { author: authorOf(req), all: /^(1|true)$/.test(String(req.query.all || '')) }))));

  // Corbeille : lister et restaurer (agents compris) ; supprimer pour de bon = seulement toi, depuis l'appli.
  r.get('/trash', read, ah(async (_req, res) => res.json({ items: await store.trashList(), days: config.trashDays })));
  r.post('/trash/:id/restore', write, ah(async (req, res) => res.json(await store.trashRestore(req.params.id, { author: authorOf(req) }))));
  r.delete('/trash/:id', requireScope('admin'), ah(async (req, res) => res.json(await store.trashDelete(req.params.id))));
  r.delete('/trash', requireScope('admin'), ah(async (_req, res) => res.json(await store.trashEmpty())));
  r.get('/images', read, ah(async (_req, res) => res.json({ images: await store.listImages() })));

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
      const out = await store.saveImage({ filename, data, mimeType, notePath: forNote, author: authorOf(req) });
      out.html = `<img src="${out.url}" alt="">`;
      if (target) out.inserted = await store.insertImage(out, target, { slide: slideRaw == null || slideRaw === '' ? null : Number(slideRaw), caption, author: authorOf(req) });
      res.status(201).json(out);
    }));

  // ---------- fichiers : documents (.html), tableurs (.csv), code, texte, Office ----------
  r.get('/files', read, ah(async (req, res) => res.json({ files: await store.listFiles({ kind: req.query.kind || null, folder: req.query.folder ?? null }) })));
  r.get('/files/*/history', read, ah(async (req, res) => res.json({ history: await store.history(req.params[0]) })));
  r.get('/files/*', read, ah(async (req, res) => {
    const f = await store.readText(pathParam(req));
    res.set('ETag', `"${f.version}"`).json(f);
  }));
  r.put('/files/*', write, express.json({ limit: '6mb' }), express.text({ type: ['text/*', 'application/xml', 'application/javascript'], limit: '6mb' }), ah(async (req, res) => {
    const isText = typeof req.body === 'string';
    const content = isText ? req.body : req.body?.content;
    const ifMatch = (req.get('If-Match') || '').replace(/^W\//, '').replace(/"/g, '') || null;
    const out = await store.writeText(pathParam(req), content, { expectedVersion: (!isText && req.body?.expected_version) || ifMatch, author: authorOf(req) });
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
      res.status(201).json(await store.saveFile({ path: filePath, data, overwrite, author: authorOf(req) }));
    }));
  r.post('/files/*/move', write, express.json(), ah(async (req, res) => res.json(await store.moveFile(req.params[0], req.body?.to, { author: authorOf(req) }))));
  r.delete('/files/*', write, ah(async (req, res) => res.json(await store.removeFile(pathParam(req), { author: authorOf(req) }))));

  // ---------- jetons (réservé au propriétaire connecté dans le navigateur) ----------
  // ---------- modèles de structure de la mémoire (propriétaire seulement) ----------
  r.get('/templates', requireScope('admin'), (_req, res) => res.json({ templates: templateList() }));
  r.post('/templates/:id/apply', requireScope('admin'), express.json(), ah(async (req, res) => {
    const lang = LANGS.includes(req.body?.lang) ? req.body.lang : 'fr';
    const today = /^\d{4}-\d{2}-\d{2}$/.test(req.body?.today || '') ? req.body.today : new Date().toISOString().slice(0, 10);
    const tpl = buildTemplate(req.params.id, lang, today);
    if (!tpl) throw new HttpError(404, 'template_not_found', 'Modèle inconnu');
    res.json(await store.applyTemplate(tpl, { author: authorOf(req), name: req.params.id }));
  }));

  // ---------- prédiction de code par IA (propriétaire seulement ; la clé n'est jamais renvoyée) ----------
  if (codeAI) {
    const owner = requireScope('admin');
    const small = express.json({ limit: '20kb' });
    r.get('/code-ai', owner, (_req, res) => res.json(codeAI.status()));
    r.put('/code-ai', owner, small, ah(async (req, res) => res.json(await codeAI.update(req.body || {}))));
    r.post('/code-ai/models', owner, small, ah(async (req, res) => res.json(await codeAI.models(req.body || {}))));
    r.post('/code-ai/test', owner, small, ah(async (req, res) => res.json(await codeAI.test(req.body || {}))));
    r.post('/code-ai/complete', owner, express.json({ limit: '1mb' }), ah(async (req, res) => {
      // si l'éditeur annule (tu continues de taper), on annule aussi la demande au fournisseur
      const ctrl = new AbortController();
      res.on('close', () => { if (!res.writableFinished) ctrl.abort(); });
      const b = req.body || {};
      res.json(await codeAI.complete({ prefix: b.prefix, suffix: b.suffix, file: b.file, language: b.language }, { signal: ctrl.signal }));
    }));

    // ---------- chatbot IA et assistant de code ----------
    // Ce que l'interface a besoin de savoir (sans réglage sensible).
    r.get('/ai', owner, (_req, res) => {
      const st = codeAI.status();
      res.json({ chat: st.chatReady, complete: st.ready, model: st.chatModel || st.model, provider: st.provider });
    });
    // Réponse en flux : une ligne JSON par morceau ({ type: 'meta' | 'delta' | 'done' | 'error' }).
    r.post('/ai/chat', owner, express.json({ limit: '2mb' }), ah(async (req, res) => {
      const b = req.body || {};
      const mode = b.mode === 'code' ? 'code' : 'notes';
      if (!codeAI.status().chatReady) throw new HttpError(409, 'chat_off', 'Le chatbot IA n\'est pas activé.');
      const conv = await buildConversation(store, { messages: b.messages, mode, context: b.context || {} });
      const ctrl = new AbortController();
      res.on('close', () => { if (!res.writableFinished) ctrl.abort(); });
      res.status(200).set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      res.flushHeaders?.();
      const send = (o) => { if (!res.writableEnded) res.write(`${JSON.stringify(o)}\n`); };
      send({ type: 'meta', sources: conv.sources, target: conv.target, model: codeAI.status().chatModel || codeAI.status().model });
      try {
        const out = await codeAI.chat(conv.messages, { signal: ctrl.signal, onDelta: (text) => send({ type: 'delta', text }) });
        send({ type: 'done', ms: out.ms, model: out.model });
      } catch (e) {
        if (e.code !== 'aborted') send({ type: 'error', error: e.code || 'error', message: e.expose || e.status < 500 ? e.message : 'Erreur interne', detail: e.expose && e.detail ? String(e.detail).slice(0, 300) : undefined });
      }
      res.end();
    }));
  }

  // ---------- tunnel Cloudflare (propriétaire seulement ; le jeton n'est jamais renvoyé) ----------
  r.get('/tunnel', requireScope('admin'), (_req, res) => res.json({ ...tunnel.status(), available: tunnelAvailable(tunnel.bin) }));
  r.put('/tunnel', requireScope('admin'), express.json({ limit: '10kb' }), ah(async (req, res) => res.json(await tunnel.setToken(req.body?.token))));
  r.delete('/tunnel', requireScope('admin'), ah(async (_req, res) => res.json(await tunnel.clear())));

  r.get('/tokens', requireScope('admin'), (_req, res) => res.json({ tokens: auth.listTokens() }));
  r.post('/tokens', requireScope('admin'), express.json(), ah(async (req, res) => res.status(201).json(await auth.createToken(req.body || {}))));
  r.delete('/tokens/:id', requireScope('admin'), ah(async (req, res) => res.json(await auth.revokeToken(req.params.id))));

  r.use((_req, _res, next) => next(new HttpError(404, 'not_found', 'Route API inconnue. Voir /api/v1/openapi.json')));
  return r;
}

function safeDecode(v) {
  if (!v) return null;
  try { return decodeURIComponent(v); } catch { return v; }
}
