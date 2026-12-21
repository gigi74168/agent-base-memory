// Routes du partage entre comptes (/api/v1/grants).
// - GET /people, GET /, POST /, PATCH /:id, DELETE /:id : partager un document de sa base, voir ses partages.
// - /:id/info, /:id/note, /:id/text, /:id/raw, /:id/events… : ouvrir un document partagé avec soi
//   (session de l'appli ou jeton d'agent du compte), mêmes routes que le partage par lien.
import express from 'express';
import { requireScope } from './api.js';
import { docRoutes } from './share-api.js';
import { HttpError } from './errors.js';

const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const me = (req) => req.principal.user || 'owner';

export function grantsRouter({ grants, shares }) {
  const r = express.Router();
  r.use(requireScope('read'));
  r.use((req, _res, next) => {
    if (req.principal.base === 'shared') {
      return next(new HttpError(403, 'forbidden', 'Non disponible depuis un jeton limité à l\'espace partagé.'));
    }
    next();
  });
  r.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  const json = express.json({ limit: '10kb' });

  r.get('/people', (req, res) => res.json({ people: grants.people(me(req)) }));
  r.get('/', ah(async (req, res) => res.json(await grants.list(me(req), { path: typeof req.query.path === 'string' ? req.query.path : null }))));
  r.post('/', requireScope('session'), json, ah(async (req, res) => res.status(201).json(await grants.create(me(req), req.baseKey, req.body || {}))));
  r.patch('/:id', requireScope('session'), json, ah(async (req, res) => res.json(await grants.update(me(req), req.params.id, req.body || {}))));
  r.delete('/:id', requireScope('session'), ah(async (req, res) => res.json(await grants.remove(me(req), req.params.id))));

  // ---------- ouvrir un document partagé avec soi ----------
  const need = ah(async (req, _res, next) => {
    const user = me(req);
    const { grant, store, share } = await grants.access(user, req.params.id);
    req.grant = grant;
    req.visitor = { share, name: req.principal.name, store, stillAllowed: () => grants.stillAllowed(user, grant.id, share.mode) };
    next();
  });
  // un jeton d'agent en lecture seule ne modifie pas, même si le partage le permet
  const canEdit = (req, _res, next) => {
    if (req.visitor.share.mode !== 'edit') return next(new HttpError(403, 'read_only', 'Ce document t\'est partagé en lecture seule.'));
    if (req.principal.scope === 'read') return next(new HttpError(403, 'forbidden', 'Ce jeton est en lecture seule.'));
    next();
  };

  r.get('/:id/info', need, ah(async (req, res) => {
    const g = req.grant;
    if (req.principal.kind === 'session') await grants.opened(g);
    const v = await grants.view(g, me(req));
    res.json({ type: 'file', grant: true, mode: g.mode, name: v.name, kind: v.kind, missing: v.missing, from: v.from, me: req.principal.name, expiresAt: null, locked: false });
  }));

  docRoutes(r, { shares, need, canEdit, author: (req) => `${req.visitor.name} (partage)` });
  return r;
}
