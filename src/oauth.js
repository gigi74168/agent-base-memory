// Connexion MCP par OAuth 2.1, comme Home Assistant : on colle juste https://ton-domaine/mcp dans le client,
// une page de l'appli s'ouvre (connexion mot de passe + code à 6 chiffres), on valide, et le client reçoit son jeton.
// Spécification MCP « Authorization » (2025-06-18) : métadonnées RFC 9728 et RFC 8414, inscription RFC 7591, PKCE S256.
import crypto from 'node:crypto';
import express from 'express';
import { RateLimiter, FORBIDDEN_NAMES } from './auth.js';
import { langOf, tr } from './i18n.js';
import { BARRE, DEFAULT_THEME } from './themes.js';

const CODE_TTL = 5 * 60 * 1000;
const REQUEST_TTL = 15 * 60 * 1000;
const sha256url = (s) => crypto.createHash('sha256').update(s).digest('base64url');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Adresse publique de l'appli (PUBLIC_URL, sinon l'hôte et le protocole de la requête, X-Forwarded-Proto compris).
export function baseUrl(req, config) {
  if (config.publicUrl) return config.publicUrl;
  // X-Forwarded-Host n'est pris que s'il vient d'un proxy de confiance (Express l'a alors retenu dans req.hostname).
  const xf = (req.get('x-forwarded-host') || '').split(',')[0].trim();
  const host = xf && req.hostname === xf.replace(/:\d+$/, '') ? xf : req.get('host');
  return `${req.protocol}://${host}`;
}

// Adresse de retour acceptée : https, http seulement en local, ou schéma d'appli (cursor://, vscode://…).
export function validRedirect(uri) {
  let u;
  try { u = new URL(uri); } catch { return false; }
  if (u.hash) return false;
  if (u.protocol === 'https:') return true;
  if (u.protocol === 'http:') return ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  return /^[a-z][a-z0-9+.-]*:$/.test(u.protocol) && !['javascript:', 'data:', 'file:', 'blob:', 'vbscript:', 'about:'].includes(u.protocol);
}

const ALLOWED_SCOPES = ['read', 'write'];
const pickScope = (s) => (String(s || '').split(/\s+/).includes('write') || !s ? 'write' : (String(s).split(/\s+/).includes('read') ? 'read' : 'write'));

function page({ title, body, formAction, lang = 'fr' }) {
  const csp = `default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'${formAction ? ' ' + formAction : ''}`;
  const html = `<!doctype html>
<html lang="${lang}" data-theme="${DEFAULT_THEME}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="${BARRE}">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>${esc(title)} · Agent Base Memory</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/css/themes.css">
<link rel="stylesheet" href="/css/app.css">
<link rel="stylesheet" href="/css/contrast.css">
<script src="/js/theme-boot.js"></script>
</head>
<body>
<div id="root"><div class="auth-screen">${body}</div></div>
</body>
</html>`;
  return { html, csp };
}

function sendPage(res, status, opts) {
  const { html, csp } = page(opts);
  res.status(status).set({ 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': csp, 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' }).send(html);
}

function errorPage(res, status, message) {
  const lang = langOf(res.req);
  const t = (s) => tr(lang, s);
  sendPage(res, status, {
    lang,
    title: t('Connexion impossible'),
    body: `<div class="auth-card oauth-card"><img class="auth-logo" src="/img/logo.svg" alt=""><h1>${esc(t('Connexion impossible'))}</h1><p class="sub">${esc(t(message))}</p><a class="btn" href="/">${esc(t("Retour à l'appli"))}</a></div>`,
  });
}

// L'origine à autoriser dans form-action, pour que le navigateur suive la redirection vers le client.
function redirectOrigin(uri) {
  const u = new URL(uri);
  return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : u.protocol;
}

export function oauthRouter({ auth, config }) {
  const r = express.Router();
  const pending = new Map(); // demandes en attente de validation (id -> paramètres)
  const codes = new Map(); // codes d'autorisation (hash -> données)
  const registerLimiter = new RateLimiter({ max: 30, windowMs: 15 * 60 * 1000 });
  const tokenLimiter = new RateLimiter({ max: 60, windowMs: 15 * 60 * 1000 });
  const sweep = () => {
    const now = Date.now();
    for (const [k, v] of pending) if (v.expires < now) pending.delete(k);
    for (const [k, v] of codes) if (v.expires < now) codes.delete(k);
  };

  const cors = (_req, res, next) => {
    res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, MCP-Protocol-Version', 'Cache-Control': 'no-store' });
    next();
  };
  const oerr = (res, status, error, description) => res.status(status).json({ error, error_description: description });

  // ---------- métadonnées (découverte automatique) ----------
  const protectedResource = (req, res) => {
    const base = baseUrl(req, config);
    res.json({ resource: `${base}/mcp`, authorization_servers: [base], scopes_supported: ALLOWED_SCOPES, bearer_methods_supported: ['header'], resource_name: 'Agent Base Memory' });
  };
  const authServer = (req, res) => {
    const base = baseUrl(req, config);
    res.json({
      issuer: base,
      authorization_endpoint: `${base}/oauth/authorize`,
      token_endpoint: `${base}/oauth/token`,
      registration_endpoint: `${base}/oauth/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: ALLOWED_SCOPES,
    });
  };
  r.options(/^\/(\.well-known|oauth)\//, cors, (_req, res) => res.sendStatus(204));
  r.get(['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'], cors, protectedResource);
  r.get(['/.well-known/oauth-authorization-server', '/.well-known/oauth-authorization-server/mcp', '/.well-known/openid-configuration'], cors, authServer);

  // ---------- inscription automatique du client ----------
  r.post('/oauth/register', cors, express.json({ limit: '20kb' }), async (req, res, next) => {
    try {
      registerLimiter.check(`ip:${req.ip}`);
      registerLimiter.fail(`ip:${req.ip}`);
      const b = req.body || {};
      const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris.filter((u) => typeof u === 'string') : [];
      if (!uris.length || uris.length > 10 || !uris.every(validRedirect)) return oerr(res, 400, 'invalid_redirect_uri', 'Adresse de retour invalide (https, http://localhost ou schéma d\'appli).');
      const method = b.token_endpoint_auth_method || 'none';
      if (method !== 'none') return oerr(res, 400, 'invalid_client_metadata', 'Seuls les clients publics (PKCE, sans secret) sont acceptés.');
      const name = String(b.client_name || 'Client MCP').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60) || 'Client MCP';
      if (FORBIDDEN_NAMES.has(name.toLowerCase())) return oerr(res, 400, 'invalid_client_metadata', 'Nom de client réservé.');
      const c = await auth.registerClient({ clientName: name, redirectUris: uris });
      res.status(201).json({
        client_id: c.client_id, client_id_issued_at: Math.floor(Date.parse(c.created_at) / 1000), client_name: c.client_name,
        redirect_uris: c.redirect_uris, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none',
      });
    } catch (e) {
      if (e.status === 429) return oerr(res.set('Retry-After', String(e.retryAfter || 60)), 429, 'too_many_requests', e.message);
      next(e);
    }
  });

  // ---------- page de validation ----------
  r.get('/oauth/authorize', (req, res) => {
    sweep();
    const q = req.query;
    const client = typeof q.client_id === 'string' ? auth.getClient(q.client_id) : null;
    if (!client) return errorPage(res, 400, 'Ce client MCP n\'est pas reconnu. Supprime le connecteur et ajoute-le à nouveau.');
    const redirectUri = typeof q.redirect_uri === 'string' ? q.redirect_uri : (client.redirect_uris.length === 1 ? client.redirect_uris[0] : '');
    if (!client.redirect_uris.includes(redirectUri)) return errorPage(res, 400, 'Adresse de retour inconnue pour ce client.');
    // À partir d'ici, les erreurs repartent vers le client.
    const back = (params) => {
      const u = new URL(redirectUri);
      for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
      return res.redirect(302, u.toString());
    };
    if (q.response_type !== 'code') return back({ error: 'unsupported_response_type', state: q.state });
    if (typeof q.code_challenge !== 'string' || !/^[A-Za-z0-9_-]{43,128}$/.test(q.code_challenge) || q.code_challenge_method !== 'S256') {
      return back({ error: 'invalid_request', error_description: 'PKCE (S256) obligatoire.', state: q.state });
    }
    if (!auth.isConfigured()) return errorPage(res, 409, 'Crée d\'abord ton compte dans l\'appli.');
    // Pas connecté : on passe par la page de connexion (mot de passe + code), puis on revient ici.
    if (req.principal?.kind !== 'session') {
      return res.redirect(302, `/login?next=${encodeURIComponent(req.originalUrl)}`);
    }
    const id = crypto.randomBytes(16).toString('base64url');
    const scope = pickScope(q.scope);
    pending.set(id, { clientId: client.client_id, redirectUri, state: typeof q.state === 'string' ? q.state : null, challenge: q.code_challenge, scope, resource: typeof q.resource === 'string' ? q.resource : null, expires: Date.now() + REQUEST_TTL });
    const csrf = auth.sign(`consent:${id}:${req.cookieSession}`);
    const host = (() => { try { const u = new URL(redirectUri); return u.protocol.startsWith('http') ? u.host : u.protocol.replace(':', ''); } catch { return ''; } })();
    const lang = langOf(req);
    const t = (x, v) => esc(tr(lang, x, v));
    sendPage(res, 200, {
      lang,
      title: tr(lang, "Autoriser l'accès"),
      formAction: redirectOrigin(redirectUri),
      body: `<form class="auth-card oauth-card" method="post" action="/oauth/authorize">
<img class="auth-logo" src="/img/logo.svg" alt="">
<h1>${t('Autoriser {name} ?', { name: client.client_name })}</h1>
<p class="sub">${t('Cet agent pourra utiliser ta mémoire par MCP. Il apparaîtra dans Réglages, Agents IA, où tu peux le couper à tout moment.')}</p>
<div class="field"><label for="scope">${t('Accès')}</label>
<select class="input" id="scope" name="scope">
<option value="write"${scope === 'write' ? ' selected' : ''}>${t('Lire et écrire des notes')}</option>
<option value="read"${scope === 'read' ? ' selected' : ''}>${t('Lire seulement')}</option>
</select></div>
<p class="oauth-dest">${t('Retour vers')} <b>${esc(host)}</b></p>
<input type="hidden" name="request_id" value="${esc(id)}">
<input type="hidden" name="csrf" value="${esc(csrf)}">
<div class="oauth-actions">
<button class="btn" type="submit" name="decision" value="deny">${t('Refuser')}</button>
<button class="btn primary" type="submit" name="decision" value="allow">${t('Autoriser')}</button>
</div>
</form>`,
    });
  });

  r.post('/oauth/authorize', express.urlencoded({ extended: false, limit: '10kb' }), async (req, res, next) => {
    try {
      sweep();
      const b = req.body || {};
      const p = typeof b.request_id === 'string' ? pending.get(b.request_id) : null;
      if (!p) return errorPage(res, 400, 'Demande expirée. Relance la connexion depuis ton client MCP.');
      if (req.principal?.kind !== 'session') return errorPage(res, 401, 'Session expirée. Relance la connexion depuis ton client MCP.');
      const expected = auth.sign(`consent:${b.request_id}:${req.cookieSession}`);
      if (typeof b.csrf !== 'string' || b.csrf.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(b.csrf), Buffer.from(expected))) {
        return errorPage(res, 403, 'Requête refusée (protection CSRF).');
      }
      pending.delete(b.request_id);
      const u = new URL(p.redirectUri);
      if (p.state != null) u.searchParams.set('state', p.state);
      if (b.decision !== 'allow') {
        u.searchParams.set('error', 'access_denied');
        return res.redirect(302, u.toString());
      }
      const code = crypto.randomBytes(32).toString('base64url');
      const scope = ALLOWED_SCOPES.includes(b.scope) ? b.scope : p.scope;
      codes.set(sha256url(code), { clientId: p.clientId, redirectUri: p.redirectUri, challenge: p.challenge, scope, user: req.principal.user || 'owner', expires: Date.now() + CODE_TTL });
      u.searchParams.set('code', code);
      u.searchParams.set('iss', baseUrl(req, config));
      res.redirect(302, u.toString());
    } catch (e) { next(e); }
  });

  // ---------- échange du code contre le jeton ----------
  r.post('/oauth/token', cors, express.urlencoded({ extended: false, limit: '10kb' }), express.json({ limit: '10kb' }), async (req, res, next) => {
    try {
      sweep();
      try { tokenLimiter.check(`ip:${req.ip}`); } catch (e) { return oerr(res.set('Retry-After', String(e.retryAfter || 60)), 429, 'too_many_requests', e.message); }
      const b = req.body || {};
      if (b.grant_type === 'authorization_code') {
        const key = typeof b.code === 'string' ? sha256url(b.code) : '';
        const c = codes.get(key);
        codes.delete(key); // un code ne sert qu'une fois
        const fail = (d) => { tokenLimiter.fail(`ip:${req.ip}`); return oerr(res, 400, 'invalid_grant', d); };
        if (!c || c.expires < Date.now()) return fail('Code invalide ou expiré.');
        if (b.client_id && b.client_id !== c.clientId) return fail('Client différent.');
        if (b.redirect_uri && b.redirect_uri !== c.redirectUri) return fail('Adresse de retour différente.');
        if (typeof b.code_verifier !== 'string' || !/^[A-Za-z0-9._~-]{43,128}$/.test(b.code_verifier) || sha256url(b.code_verifier) !== c.challenge) return fail('Vérification PKCE ratée.');
        const t = await auth.issueOAuthToken({ clientId: c.clientId, scope: c.scope, user: c.user });
        return res.json({ access_token: t.access, token_type: 'Bearer', scope: t.scope, refresh_token: t.refresh });
      }
      if (b.grant_type === 'refresh_token') {
        const t = await auth.refreshOAuthToken({ clientId: b.client_id, refreshToken: b.refresh_token });
        if (!t) { tokenLimiter.fail(`ip:${req.ip}`); return oerr(res, 400, 'invalid_grant', 'Jeton de renouvellement invalide (accès coupé ?).'); }
        return res.json({ access_token: t.access, token_type: 'Bearer', scope: t.scope, refresh_token: t.refresh });
      }
      return oerr(res, 400, 'unsupported_grant_type', 'authorization_code ou refresh_token.');
    } catch (e) {
      if (e.code === 'invalid_client') return oerr(res, 400, 'invalid_grant', e.message);
      next(e);
    }
  });

  return r;
}
