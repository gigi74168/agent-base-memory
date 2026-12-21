// Routes du partage par lien.
// - /api/v1/shares : le propriétaire crée, modifie, débloque et supprime ses liens (session du propriétaire).
// - /api/share/:id/... : la personne qui a le lien (après son nom et le code PIN) lit, et modifie si le lien le permet.
//   Elle ne voit que le fichier ou le dossier partagé, avec des chemins relatifs : jamais le reste de la mémoire.
import path from 'node:path';
import express from 'express';
import { requireScope } from './api.js';
import { SHARE_COOKIE_PREFIX } from './shares.js';
import { badRequest, notFound, HttpError } from './errors.js';
import { liveStream } from './live.js';
import { fileKind, TEXT_KINDS, RASTER_IMAGE_TYPES } from './paths.js';

const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* cookie malformé ignoré */ }
  }
  return out;
}

export function sharesOwnerRouter({ shares }) {
  const r = express.Router();
  r.use(requireScope('admin'));
  r.get('/', (_req, res) => res.json({ shares: shares.list() }));
  r.post('/', express.json({ limit: '10kb' }), ah(async (req, res) => res.status(201).json(await shares.create(req.body || {}))));
  r.patch('/:id', express.json({ limit: '10kb' }), ah(async (req, res) => res.json(await shares.update(req.params.id, req.body || {}))));
  r.delete('/:id', ah(async (req, res) => res.json(await shares.remove(req.params.id))));
  return r;
}

export function sharePublicRouter({ shares, store, config }) {
  const r = express.Router();
  r.use((_req, res, next) => { res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' }); next(); });
  // anti-CSRF, comme pour la session du propriétaire : toute écriture porte l'en-tête X-ABM
  r.use((req, _res, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('X-ABM') !== '1') return next(new HttpError(403, 'csrf', 'Requête refusée (protection CSRF).'));
    next();
  });

  const cookieName = (id) => `${SHARE_COOKIE_PREFIX}${id}`;
  const secure = (req) => (config.cookieSecure === 'auto' ? req.secure : /^(1|true|yes)$/i.test(config.cookieSecure));
  const visitor = (req) => shares.verify(req.params.id, parseCookies(req.get('Cookie'))[cookieName(req.params.id)]);
  const need = (req, _res, next) => {
    const v = visitor(req);
    if (!v) return next(new HttpError(401, 'share_login', 'Donne ton nom et le code PIN pour ouvrir ce partage.'));
    const id = v.share.id;
    req.visitor = { ...v, store, stillAllowed: () => !!shares.verify(id, parseCookies(req.get('Cookie'))[cookieName(id)]) };
    next();
  };
  const canEdit = (req, _res, next) => (req.visitor.share.mode === 'edit' ? next() : next(new HttpError(403, 'read_only', 'Ce partage est en lecture seule.')));

  r.get('/:id/info', (req, res) => {
    const info = shares.info(req.params.id);
    const v = visitor(req);
    res.json({ ...info, me: v ? v.name : null });
  });

  r.post('/:id/login', express.json({ limit: '4kb' }), ah(async (req, res) => {
    const out = await shares.login(req.params.id, req.body || {}, req.ip);
    res.cookie(cookieName(req.params.id), out.token, { httpOnly: true, sameSite: 'lax', secure: secure(req), path: '/', expires: out.expires });
    res.json({ ok: true, name: out.name, ...shares.info(req.params.id) });
  }));

  r.post('/:id/logout', (req, res) => { res.clearCookie(cookieName(req.params.id), { path: '/' }); res.json({ ok: true }); });

  docRoutes(r, { shares, need, canEdit, author: (req) => `${req.visitor.name} (partage)` });

  return r;
}

// Routes d'un document partagé, communes au partage par lien et au partage entre comptes.
// need() pose req.visitor = { share, name, store, stillAllowed } ; share = { type, path, mode }.
// Les chemins vus de l'extérieur sont relatifs au partage : jamais le reste de la base.
export function docRoutes(r, { shares, need, canEdit, author }) {
  const relParam = (req) => {
    const p = typeof req.query.path === 'string' ? req.query.path : '';
    if (req.visitor.share.type === 'folder' && !p) throw badRequest('Chemin manquant', 'invalid_path');
    return p;
  };

  r.get('/:id/items', need, ah(async (req, res) => res.json({ items: await shares.items(req.visitor.share, req.visitor.store) })));

  // Une note (.md) du partage
  r.get('/:id/note', need, ah(async (req, res) => {
    const { share: s, store } = req.visitor;
    const vp = shares.toVault(s, relParam(req));
    await store.ensureFresh();
    if (!store.notes.has(vp)) throw notFound('Note introuvable', 'note_not_found');
    const n = await store.get(vp);
    res.json({ path: shares.toShare(s, vp), title: n.title, content: n.content, version: n.version, mtime: n.mtime });
  }));

  r.put('/:id/note', need, canEdit, express.json({ limit: '6mb' }), ah(async (req, res) => {
    const { share: s, store } = req.visitor;
    let rel = relParam(req);
    if (s.type === 'folder' && !shares.isNotePath(rel)) rel += '.md';
    const vp = shares.toVault(s, rel);
    await store.ensureFresh();
    // un lien vers un fichier ne permet pas d'en créer d'autres
    if (s.type === 'file' && !store.notes.has(vp)) throw notFound('Note introuvable', 'note_not_found');
    const out = await store.write(vp, String(req.body?.content ?? ''), { mode: s.type === 'file' ? 'update' : 'upsert', expectedVersion: req.body?.expected_version || null, author: author(req) });
    res.json({ path: shares.toShare(s, vp), version: out.version, created: out.created });
  }));

  // Fichier texte (txt, csv, html, code)
  r.get('/:id/text', need, ah(async (req, res) => {
    const { share: s, store } = req.visitor;
    const vp = shares.toVault(s, relParam(req));
    const f = await store.readText(vp);
    res.json({ path: shares.toShare(s, vp), kind: f.kind, content: f.content, version: f.version, mtime: f.mtime });
  }));

  r.put('/:id/text', need, canEdit, express.json({ limit: '6mb' }), ah(async (req, res) => {
    const { share: s, store } = req.visitor;
    const vp = shares.toVault(s, relParam(req));
    await store.ensureFresh();
    if (!store.files.has(vp)) throw notFound('Fichier introuvable', 'file_not_found');
    if (!TEXT_KINDS.has(fileKind(vp))) throw badRequest('Ce fichier ne se modifie pas ici.', 'not_text');
    const out = await store.writeText(vp, String(req.body?.content ?? ''), { mode: 'update', expectedVersion: req.body?.expected_version || null, author: author(req) });
    res.json({ path: shares.toShare(s, vp), version: out.version });
  }));

  // Fichier brut (images, PDF, téléchargement).
  // ?note=…&link=… : image écrite dans une note du partage, résolue ici (elle peut être rangée hors du partage,
  // dans le dossier des pièces jointes) ; servie seulement si la note la cite.
  r.get('/:id/raw', need, ah(async (req, res) => {
    const { share: s, store } = req.visitor;
    const raw = typeof req.query.path === 'string' ? req.query.path : '';
    let vp;
    if (typeof req.query.link === 'string') {
      const noteVp = shares.toVault(s, typeof req.query.note === 'string' ? req.query.note : '');
      await store.ensureFresh();
      const meta = store.notes.get(noteVp);
      if (!meta) throw notFound('Note introuvable', 'note_not_found');
      const link = req.query.link.replace(/^\.\//, '');
      vp = store.resolveLink(link, noteVp);
      if (!vp || !store.files.has(vp)) throw notFound('Fichier introuvable', 'file_not_found');
      if (!RASTER_IMAGE_TYPES[path.posix.extname(vp).toLowerCase()]) throw notFound('Fichier introuvable', 'file_not_found');
      const embedded = (meta.rawLinks || []).some((l) => l.embed === true && store.resolveLink(l.target, noteVp) === vp);
      if (!embedded) throw notFound('Fichier introuvable', 'file_not_found');
      if (shares.toShare(s, vp) == null) {
        const allowed = Array.isArray(s.attachments) ? s.attachments : [];
        if (!allowed.includes(vp)) throw notFound('Fichier introuvable', 'file_not_found');
      }
    } else {
      vp = shares.toVault(s, raw);
    }
    const f = await store.readFile(vp);
    res.set({
      'Content-Type': f.type,
      'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
      'Cache-Control': 'private, max-age=60',
      ...(req.query.download ? { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(vp.split('/').pop())}` } : {}),
    });
    res.sendFile(f.abs);
  }));

  // Modifications en direct, limitées au partage
  r.get('/:id/events', need, (req, res) => {
    const { share: s, store, stillAllowed } = req.visitor;
    liveStream(req, res, store, {
      map: (c) => { const rel = shares.toShare(s, c.path); return rel == null ? null : { ...c, path: rel }; },
      author: (a) => (typeof a === 'string' && a.endsWith(' (partage)') ? a.slice(0, -10) : null),
      stillAllowed,
    });
  });

}
