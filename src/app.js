// Assemble l'application : sécurité HTTP, auth, API REST, MCP, fichiers, interface web.
import express from 'express';
import { McpClients } from './mcp-client.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { NoteStore } from './store.js';
import { AuthStore, SESSION_COOKIE } from './auth.js';
import { GitHistory } from './git.js';
import { apiRouter, requireScope } from './api.js';
import { UpdateChecker } from './updates.js';
import { Renderer } from './render.js';
import { CodeAI } from './codeai.js';
import { mcpHandler } from './mcp.js';
import { oauthRouter, baseUrl } from './oauth.js';
import { HttpError } from './errors.js';
import { Tunnel } from './tunnel.js';
import { ShareStore } from './shares.js';
import { sharesOwnerRouter, sharePublicRouter } from './share-api.js';
import { APP_DIR } from './store.js';
import { StatsStore, apiAction, mcpActions, estimateTokens } from './stats.js';
import { Bases, BASE_COOKIE, SHARED } from './bases.js';
import { GrantStore } from './grants.js';
import { grantsRouter } from './grant-api.js';
import { SETUP_COOKIE } from './auth.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.resolve(here, '../public');
const NM = path.resolve(here, '../node_modules');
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

export async function createApp(config, { log = console, tunnel: tunnelOpts = {} } = {}) {
  const git = new GitHistory(config.dataDir, { enabled: config.git, log });
  const storeOpts = { attachmentsDir: config.attachmentsDir, maxImageBytes: config.maxImageMb * 1024 * 1024, maxFileBytes: config.maxFileMb * 1024 * 1024 };
  const store = new NoteStore(config.dataDir, { git, ...storeOpts, log });
  await store.init();
  await git.init();
  // une base par compte + l'espace partagé (ouverts à la demande)
  const bases = new Bases(config, { owner: store, ownerGit: git, storeOpts, log, quotaOf: (key) => (key.startsWith('u:') ? auth.quotaOf(key.slice(2)) : key === 'shared' ? auth.sharedQuota() : null) });
  const auth = await new AuthStore(config.dataDir, { setupToken: config.setupToken, sessionDays: config.sessionDays, log }).init();
  const stopAuthWatch = auth.watch();
  const shares = await new ShareStore(config.dataDir, { store, log }).init();
  const grants = await new GrantStore(config.dataDir, { bases, auth, log }).init();
  const tunnel = new Tunnel({ appDir: path.join(config.dataDir, APP_DIR), ...tunnelOpts });
  await tunnel.init();
  const renderer = new Renderer({ url: config.renderUrl, appUrl: config.renderAppUrl, auth, log });
  const updates = new UpdateChecker({ enabled: config.updateCheck, ...(config.updateUrl ? { url: config.updateUrl } : {}), log }).start();
  const stats = await new StatsStore(config.dataDir, { log }).init();
  const codeAI = await new CodeAI(config.dataDir, { log, env: config.codeAiEnv || {} }).init();
  const mcpClients = await new McpClients(path.join(config.dataDir, APP_DIR), { log }).init();
  codeAI.onUsage = (u) => stats.aiCall(u); // tok/s par fournisseur et modèle (Réglages › Stats)
  // commit régulier des changements faits directement dans le dossier de l'hôte
  const timer = setInterval(() => bases.each((b) => b.git.commitAll('Changements faits hors de l\'appli', 'hote')), 60000);
  timer.unref();
  // corbeille : vidée au bout de config.trashDays jours (au démarrage puis toutes les 6 h)
  const purge = () => bases.each((b) => b.store.trashEmpty({ olderThanDays: config.trashDays }).catch((e) => log.warn?.(`corbeille: ${e.message}`)));
  purge();
  const purgeTimer = setInterval(purge, 6 * 3600 * 1000);
  purgeTimer.unref();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  // En-têtes de sécurité (compatibles Cloudflare : pas de cache sur l'API et les pages privées)
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'X-Frame-Options': 'SAMEORIGIN',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Cross-Origin-Opener-Policy': 'same-origin',
    });
    if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  });

  app.get('/healthz', (_req, res) => res.set('Cache-Control', 'no-store').json({ ok: true }));

  // Qui fait la requête ? Jeton Bearer (agents) ou cookie de session (navigateur).
  app.use((req, _res, next) => {
    req.principal = null;
    const h = req.get('Authorization') || '';
    if (/^Bearer\s+/i.test(h)) {
      req.principal = auth.verifyToken(h.replace(/^Bearer\s+/i, '').trim());
      req.authVia = 'bearer';
    } else {
      const raw = parseCookies(req.get('Cookie'))[SESSION_COOKIE];
      const s = auth.verifySession(raw);
      if (s) { req.principal = s; req.authVia = 'cookie'; req.cookieSession = raw; }
    }
    next();
  });

  // Anti-CSRF : une requête qui modifie quelque chose avec le cookie doit porter l'en-tête X-ABM (impossible à forger depuis un autre site).
  // Les routes /oauth/ ont leur propre protection (jeton signé dans le formulaire de validation, PKCE).
  app.use((req, _res, next) => {
    if (req.authVia === 'cookie' && !req.path.startsWith('/oauth/') && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('X-ABM') !== '1') {
      return next(new HttpError(403, 'csrf', 'Requête refusée (protection CSRF).'));
    }
    next();
  });

  // Quelle base ? Celle du compte connecté, ou l'espace partagé (voir bases.js).
  app.use(ah(async (req, _res, next) => {
    if (req.principal) req.store = await bases.forReq(req, parseCookies(req.get('Cookie')));
    next();
  }));

  const setCookie = (req, res, session) => {
    const secure = config.cookieSecure === 'auto' ? req.secure : /^(1|true|yes)$/i.test(config.cookieSecure);
    // Sans « Rester connecté », pas de date d'expiration : le navigateur oublie le cookie en se fermant.
    res.cookie(SESSION_COOKIE, session.token, { httpOnly: true, sameSite: 'lax', secure, path: '/', ...(session.remember === false ? {} : { expires: session.expires }) });
  };

  // ---------- authentification du navigateur ----------
  const authR = express.Router();
  const authJson = express.json({ limit: '20kb' });
  const avatarJson = express.json({ limit: '300kb' }); // une photo d'avatar (200 Ko au plus, voir auth.js)
  authR.use((req, res, next) => (req.path === '/avatar' ? avatarJson : authJson)(req, res, next));
  authR.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  authR.get('/status', (req, res) => {
    const configured = auth.isConfigured();
    const session = req.principal?.kind === 'session';
    // avant la création du compte, l'assistant demande s'il y a déjà des notes (pour proposer de les garder)
    res.json({
      configured, loggedIn: session, user: session ? req.principal.name : null, ...(configured ? {} : { notes: store.notes.size }),
      // plusieurs comptes : rôle, et base ouverte (la sienne ou l'espace partagé)
      ...(session ? { role: req.principal.role, multi: auth.hasMembers() || req.principal.role === 'member', base: req.baseKey === SHARED ? SHARED : 'me', ai: auth.aiAllowed(req.principal.user), avatar: auth.avatarOf(req.principal.user), profile: auth.profileOf(req.principal.user) } : {}),
    });
  });
  // ---------- invitation d'une personne (lien envoyé par le propriétaire) ----------
  authR.get('/invite', (req, res) => res.json(auth.inviteInfo(String(req.query.token || ''))));
  authR.post('/invite', ah(async (req, res) => {
    const out = await auth.startInvite(req.body || {});
    const qr = await QRCode.toString(out.otpauth, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    res.json({ username: out.username, secret: out.secret, otpauth: out.otpauth, qrSvg: qr });
  }));
  authR.post('/invite/confirm', ah(async (req, res) => {
    const s = await auth.confirmInvite(req.body || {});
    setCookie(req, res, s);
    res.clearCookie(BASE_COOKIE, { path: '/' });
    res.json({ ok: true });
  }));
  authR.post('/setup', ah(async (req, res) => {
    const out = await auth.startSetup(req.body || {});
    const qr = await QRCode.toString(out.otpauth, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    const secure = config.cookieSecure === 'auto' ? req.secure : /^(1|true|yes)$/i.test(config.cookieSecure);
    res.cookie(SETUP_COOKIE, out.setupNonce, { httpOnly: true, sameSite: 'lax', secure, path: '/api/auth/setup', maxAge: 15 * 60 * 1000 });
    res.json({ secret: out.secret, otpauth: out.otpauth, qrSvg: qr });
  }));
  authR.post('/setup/confirm', ah(async (req, res) => {
    const cookies = parseCookies(req.get('Cookie'));
    const setupNonce = req.body?.setupNonce || cookies[SETUP_COOKIE] || '';
    const s = await auth.confirmSetup({ code: req.body?.code, setupNonce, ip: req.ip });
    setCookie(req, res, s);
    res.clearCookie(SETUP_COOKIE, { path: '/api/auth/setup' });
    res.json({ ok: true });
  }));
  authR.post('/login', ah(async (req, res) => {
    const s = await auth.login({ ...(req.body || {}), ip: req.ip });
    setCookie(req, res, s);
    res.json({ ok: true });
  }));
  authR.post('/logout', (req, res) => { res.clearCookie(SESSION_COOKIE, { path: '/' }); res.clearCookie(BASE_COOKIE, { path: '/' }); res.json({ ok: true }); });
  authR.post('/logout-all', requireScope('session'), ah(async (req, res) => { await auth.logoutEverywhere(req.principal.user); res.clearCookie(SESSION_COOKIE, { path: '/' }); res.json({ ok: true }); }));
  authR.put('/avatar', requireScope('session'), ah(async (req, res) => res.json({ avatar: await auth.setAvatar(req.principal.user, req.body?.avatar ?? null) })));
  authR.get('/profile', requireScope('session'), (req, res) => res.json({ profile: auth.profileOf(req.principal.user) }));
  authR.put('/profile', requireScope('session'), ah(async (req, res) => res.json({ profile: await auth.setProfile(req.principal.user, req.body?.profile ?? req.body) })));
  authR.post('/password', requireScope('session'), ah(async (req, res) => {
    const s = await auth.changePassword({ ...(req.body || {}), remember: req.principal?.remember !== false, user: req.principal.user });
    setCookie(req, res, s);
    res.json({ ok: true });
  }));
  app.use('/api/auth', authR);

  // ---------- API REST ----------
  // ---------- partage par lien ----------
  // le partage par lien ne concerne que la base du propriétaire
  app.use('/api/v1/shares', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (req.method !== 'GET' && req.baseKey && req.baseKey !== 'owner') return next(new HttpError(409, 'share_base', 'Le partage par lien marche seulement depuis ta propre base.'));
    next();
  }, sharesOwnerRouter({ shares }));
  app.use('/api/share', sharePublicRouter({ shares, store, config }));

  // compte chaque requête de l'API (qui, quoi, erreur ou pas) pour l'onglet Stats des réglages
  app.use('/api/v1', (req, res, next) => {
    const t0 = process.hrtime.bigint();
    res.on('finish', () => {
      try {
        const p = req.principal;
        if (!p || (req.method === 'GET' && /^\/api\/v1\/stats\b/.test(req.originalUrl))) return;
        const ms = Number(process.hrtime.bigint() - t0) / 1e6;
        stats.record({ who: p.name, kind: p.kind, via: 'api', action: apiAction(req), error: res.statusCode >= 400, ms, status: res.statusCode });
      } catch (e) { log.warn?.(`stats: ${e.message}`); }
    });
    next();
  });
  app.get('/api/v1/stats', requireScope('admin'), (req, res) => res.set('Cache-Control', 'no-store').json(stats.summary({ days: req.query.days })));
  app.get('/api/v1/stats/ai', requireScope('admin'), (req, res) => res.set('Cache-Control', 'no-store').json(stats.aiSummary({ days: req.query.days })));
  // avis sur l'appli : n'importe quelle session de l'appli peut en laisser un (pas un agent)
  app.post('/api/v1/feedback', requireScope('session'), express.json({ limit: '10kb' }), (req, res) => {
    const e = stats.feedback({ who: req.principal?.name, score: req.body?.score, comment: typeof req.body?.comment === 'string' ? req.body.comment : '' });
    if (!e) return res.status(400).json({ error: 'bad_score', message: 'Note attendue : un nombre entier de 0 à 10.' });
    res.json({ ok: true, ...e });
  });
  app.get('/api/v1/stats/latency', requireScope('admin'), (req, res) => res.set('Cache-Control', 'no-store').json(stats.latencySummary({ days: req.query.days, recent: req.query.recent })));
  app.get('/api/v1/stats/tokens', requireScope('admin'), (req, res) => res.set('Cache-Control', 'no-store').json(stats.tokenSummary()));
  app.delete('/api/v1/stats', requireScope('admin'), ah(async (_req, res) => res.json(await stats.reset())));
  // partage d'un document précis entre deux comptes du serveur
  app.use('/api/v1/grants', grantsRouter({ grants, shares }));
  app.use('/api/v1', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); }, apiRouter({ store, auth, config, tunnel, updates, renderer, codeAI, bases, stats, grants, mcpClients }));

  // ---------- connexion MCP par OAuth (page de validation) ----------
  app.use(oauthRouter({ auth, config }));

  // ---------- MCP ----------
  const mcp = mcpHandler(store, { renderer, grants });  // utilise req.store (base du jeton)
  // chaque appel MCP compte : l'action (nom de l'outil) et les « tokens » échangés
  // (mots découpés en morceaux de 3 caractères, demande + réponse), pour la carte Tokens des stats
  const countMcp = (req, res) => {
    if (req.method !== 'POST') return;
    const { name: who, kind } = req.principal;
    const actions = mcpActions(req.body);
    if (!actions.length) return;
    const t0 = process.hrtime.bigint();
    let output = 0;
    const take = (c) => { if (c != null && typeof c !== 'function') output += estimateTokens(Buffer.isBuffer(c) ? c.toString('utf8') : String(c)); };
    const write = res.write.bind(res);
    const end = res.end.bind(res);
    res.write = (c, ...a) => { take(c); return write(c, ...a); };
    res.end = (c, ...a) => { take(c); return end(c, ...a); };
    res.on('finish', () => {
      try {
        // temps de réponse du MCP : partagé entre les actions d'un lot
        const ms = Number(process.hrtime.bigint() - t0) / 1e6 / actions.length;
        for (const action of actions) stats.record({ who, kind, via: 'mcp', action, ms, status: res.statusCode, error: res.statusCode >= 400 });
        stats.tokens({ who, kind, input: estimateTokens(JSON.stringify(req.body ?? '')), output });
      } catch (e) { log.warn?.(`stats: ${e.message}`); }
    });
  };
  const mcpJson = express.json({ limit: `${Math.ceil(Math.max(config.maxImageMb, config.maxFileMb) * 1.4) + 2}mb` });
  app.all('/mcp', mcpJson, (req, res, next) => {
    if (!req.principal || req.principal.kind !== 'token') {
      // resource_metadata : le client MCP découvre tout seul la page de connexion (OAuth).
      res.set('WWW-Authenticate', `Bearer realm="agent-base-memory", resource_metadata="${baseUrl(req, config)}/.well-known/oauth-protected-resource/mcp"`);
      res.set('Access-Control-Expose-Headers', 'WWW-Authenticate');
      return next(new HttpError(401, 'unauthorized', 'Connexion requise : colle juste l\'adresse /mcp dans ton client (connexion par la page de validation), ou utilise un jeton Authorization: Bearer abm_...'));
    }
    countMcp(req, res);
    mcp(req, res);
  });
  // Variante avec le jeton dans l'URL, pour les clients MCP qui ne savent pas envoyer d'en-tête.
  app.all('/mcp/:token', mcpJson, ah(async (req, res, next) => {
    if (!config.mcpTokenInUrl) return next(new HttpError(404, 'not_found', 'Désactivé (MCP_TOKEN_IN_URL=false).'));
    const p = auth.verifyToken(req.params.token);
    if (!p) return next(new HttpError(401, 'unauthorized', 'Jeton invalide.'));
    req.principal = p;
    req.store = await bases.forReq(req, {});
    res.set('Referrer-Policy', 'no-referrer');
    countMcp(req, res);
    mcp(req, res);
  }));

  // ---------- fichiers du coffre (images, pièces jointes) ----------
  app.get('/files/*', requireScope('read'), ah(async (req, res) => {
    const f = await req.store.readFile(req.params[0], { allowMd: false });
    res.set({
      'Content-Type': f.type,
      // un SVG ou un HTML ouvert directement ne peut exécuter aucun script
      'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
      'Cache-Control': 'private, max-age=300',
    });
    res.sendFile(f.abs);
  }));

  // ---------- pages web (.html) affichées en direct ----------
  // La page tourne dans une origine « opaque » (bac à sable sans allow-same-origin) : ses scripts
  // ne peuvent lire ni tes cookies, ni l'API, ni tes autres notes. Elle peut charger des scripts et
  // polices depuis Internet (https), comme les pages faites par une IA.
  const VIEW_HEADERS = {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': [
      "default-src 'none'",
      "script-src 'unsafe-inline' 'unsafe-eval' https: blob: data:",
      "style-src 'unsafe-inline' https:",
      "img-src https: data: blob:",
      "font-src https: data:",
      "media-src https: data: blob:",
      "connect-src https:",
      "worker-src blob:",
      "frame-src https:",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'self'",
      'sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads allow-forms allow-pointer-lock',
    ].join('; '),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'private, no-cache',
  };
  const SLIDE_VIEW_HEADERS = {
    ...VIEW_HEADERS,
    'Content-Security-Policy': VIEW_HEADERS['Content-Security-Policy'].replace('connect-src https:', "connect-src 'none'"),
  };
  // Cadre vide pour les diapos « libres » (HTML/CSS/JS) : l'éditeur lui envoie le contenu par postMessage,
  // il l'affiche dans le même bac à sable que les pages web.
  const SLIDE_FRAME = '<!doctype html><html><head><meta charset="utf-8"></head><body><script>'
    + 'addEventListener("message",function(e){if(e.source!==parent||!e.data||e.data.type!=="abm-slide")return;'
    + 'document.open();document.write(String(e.data.html));document.close();},{once:true});'
    + 'parent.postMessage({type:"abm-slide-ready"},"*");</script></body></html>';
  app.get('/view-frame/slide', requireScope('read'), (_req, res) => res.set(SLIDE_VIEW_HEADERS).send(SLIDE_FRAME));
  app.get('/view/*', requireScope('read'), ah(async (req, res) => {
    const rel = req.params[0];
    if (!/\.html?$/i.test(rel)) throw new HttpError(404, 'not_found', 'Seules les pages .html s\'affichent ici. Les autres fichiers sont sous /files/.');
    const f = await req.store.readFile(rel);
    res.set(VIEW_HEADERS);
    res.sendFile(f.abs);
  }));

  // ---------- interface web ----------
  const vendor = {
    '/vendor/force-graph.min.js': `${NM}/force-graph/dist/force-graph.min.js`,
    '/vendor/marked.umd.js': `${NM}/marked/lib/marked.umd.js`,
    '/vendor/purify.min.js': `${NM}/dompurify/dist/purify.min.js`,
  };
  // L'interface n'a pas de numéro de version dans ses adresses : le navigateur (et Cloudflare)
  // doivent revérifier chaque fichier, sinon une mise à jour garde l'ancienne interface.
  // La revérification coûte une réponse 304 vide quand rien n'a changé.
  const REVALIDATE = 'no-cache';
  for (const [url, file] of Object.entries(vendor)) app.get(url, (_req, res) => res.set('Cache-Control', REVALIDATE).sendFile(file));
  app.use('/fonts', express.static(path.join(NM, '@fontsource-variable/sn-pro/files'), { maxAge: '30d', fallthrough: true }));
  app.use(express.static(PUBLIC, {
    index: false,
    setHeaders: (res) => res.set('Cache-Control', REVALIDATE),
  }));
  const CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self' data:; frame-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'";
  app.get(['/', '/note/*', '/file/*', '/graph', '/settings', '/settings/*', '/chat', '/chat/*', '/login', '/setup', '/invite', '/search', '/render', '/browse', '/browse/*', '/trash'], (_req, res) => {
    res.set({ 'Content-Security-Policy': CSP, 'Cache-Control': 'no-cache' }).sendFile(path.join(PUBLIC, 'index.html'));
  });

  // Page du partage par lien (pas de connexion du propriétaire : nom + code PIN)
  app.get('/s/:id', (_req, res) => {
    res.set({ 'Content-Security-Policy': CSP, 'Cache-Control': 'no-cache', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' }).sendFile(path.join(PUBLIC, 'share.html'));
  });

  // Document partagé par un autre compte du serveur : même page que le partage par lien, avec la session de l'appli
  app.get('/g/:id', (_req, res) => {
    res.set({ 'Content-Security-Policy': CSP, 'Cache-Control': 'no-cache' }).sendFile(path.join(PUBLIC, 'share.html'));
  });

  // ---------- erreurs ----------
  app.use((err, req, res, _next) => {
    const status = err.status || err.statusCode || 500;
    // expose : erreur d'un service extérieur (fournisseur d'IA…) dont le message aide l'utilisateur
    if (status >= 500 && !err.expose) log.error?.('[erreur]', err);
    if (err.retryAfter) res.set('Retry-After', String(err.retryAfter));
    const body = { error: err.code || (status === 400 ? 'bad_request' : 'error'), message: status >= 500 && !err.expose ? 'Erreur interne' : err.message };
    if (err.expose && err.detail) body.detail = String(err.detail).slice(0, 300);
    if (err.currentVersion !== undefined) body.currentVersion = err.currentVersion;
    if (err.left !== undefined) body.left = err.left;
    if (err.type === 'entity.too.large') { body.error = 'too_large'; body.message = 'Requête trop volumineuse.'; }
    if (err.type === 'entity.parse.failed') { body.error = 'bad_json'; body.message = 'JSON invalide.'; }
    res.status(status).json(body);
  });

  return { app, store, auth, shares, grants, git, tunnel, updates, renderer, stats, codeAI, bases, close: () => { clearInterval(timer); clearInterval(purgeTimer); stats.flushSync(); updates.stop(); stopAuthWatch(); tunnel.stop(); bases.close(); store.close(); } };
}
