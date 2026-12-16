// Comptes, mot de passe + code TOTP à 6 chiffres, sessions du navigateur et jetons d'agents.
// Tout est stocké dans <données>/.agent-base-memory/auth.json (jamais versionné par Git).
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { generateSecret, verifyTotp, otpauthUri } from './totp.js';
import { HttpError, badRequest } from './errors.js';
import { APP_DIR } from './store.js';

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
export const TOKEN_PREFIX = 'abm_';
export const SESSION_COOKIE = 'abm_session';
const SHORT_SESSION_MS = 12 * 3600000;

function scryptAsync(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: 64 * 1024 * 1024 }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scryptAsync(password, salt);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  if (typeof stored !== 'string' || !stored.startsWith('scrypt$')) return false;
  const [, saltB64, keyB64] = stored.split('$');
  const key = await scryptAsync(String(password), Buffer.from(saltB64, 'base64'));
  const expected = Buffer.from(keyB64, 'base64');
  return key.length === expected.length && crypto.timingSafeEqual(key, expected);
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function validatePassword(pw) {
  if (typeof pw !== 'string' || pw.length < 10) throw badRequest('Mot de passe trop court : 10 caractères minimum.', 'weak_password');
  if (pw.length > 256) throw badRequest('Mot de passe trop long.', 'weak_password');
}

// Limiteur simple en mémoire : N essais par fenêtre et par clé (IP ou compte).
export class RateLimiter {
  constructor({ max = 8, windowMs = 15 * 60 * 1000 } = {}) {
    this.max = max; this.windowMs = windowMs; this.hits = new Map();
  }
  check(key) {
    const now = Date.now();
    const h = (this.hits.get(key) || []).filter((t) => now - t < this.windowMs);
    this.hits.set(key, h);
    if (h.length >= this.max) {
      const retry = Math.ceil((this.windowMs - (now - h[0])) / 1000);
      throw new HttpError(429, 'too_many_attempts', `Trop d'essais. Réessaie dans ${Math.ceil(retry / 60)} min.`, { retryAfter: retry });
    }
  }
  fail(key) { const h = this.hits.get(key) || []; h.push(Date.now()); this.hits.set(key, h); }
  reset(key) { this.hits.delete(key); }
}

export class AuthStore {
  constructor(root, { setupToken = null, sessionDays = 30, log = console } = {}) {
    this.file = path.join(root, APP_DIR, 'auth.json');
    this.sessionDays = sessionDays;
    this.log = log;
    this.data = null;
    this.setupToken = setupToken;
    this.pending = null; // configuration en cours (secret TOTP pas encore confirmé)
    this.loginLimiter = new RateLimiter({ max: 8, windowMs: 15 * 60 * 1000 });
    this.globalLimiter = new RateLimiter({ max: 60, windowMs: 15 * 60 * 1000 });
    this.saving = Promise.resolve();
  }

  async init() {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const raw = await fs.readFile(this.file, 'utf8').catch(() => null);
    this.data = raw ? JSON.parse(raw) : { version: 1, user: null, tokens: [], sessionSecret: null, sessionEpoch: 1 };
    if (!this.data.sessionSecret) { this.data.sessionSecret = crypto.randomBytes(32).toString('base64'); await this.save(); }
    this.data.tokens ||= [];
    this.data.oauthClients ||= [];
    if (!this.isConfigured() && !this.setupToken) this.setupToken = crypto.randomBytes(9).toString('base64url');
    this.diskMtime = await this.readMtime();
    return this;
  }

  async readMtime() {
    return (await fs.stat(this.file).catch(() => null))?.mtimeMs ?? 0;
  }

  // Relit auth.json s'il a été modifié par un autre processus (ex. « abm create-token » dans le conteneur).
  async reloadIfChanged() {
    await this.saving;
    const m = await this.readMtime();
    if (!m || m === this.diskMtime) return false;
    const raw = await fs.readFile(this.file, 'utf8').catch(() => null);
    if (!raw) return false;
    try {
      const d = JSON.parse(raw);
      d.tokens ||= [];
      d.oauthClients ||= [];
      if (!d.sessionSecret) return false;
      this.data = d;
      this.diskMtime = m;
      return true;
    } catch { return false; }
  }

  watch(intervalMs = 2000) {
    const t = setInterval(() => { this.reloadIfChanged().catch(() => {}); }, intervalMs);
    t.unref?.();
    return () => clearInterval(t);
  }

  save() {
    const job = this.saving.then(async () => {
      const tmp = this.file + '.tmp';
      await fs.writeFile(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
      await fs.rename(tmp, this.file);
      this.diskMtime = await this.readMtime();
    });
    this.saving = job.catch(() => {});
    return job;
  }

  isConfigured() { return Boolean(this.data?.user?.totpEnabled); }

  // ---------- première configuration ----------

  async startSetup({ username, password, setupToken }) {
    if (this.isConfigured()) throw new HttpError(409, 'already_configured', 'Le compte existe déjà.');
    if (!this.setupToken || typeof setupToken !== 'string' || setupToken.length !== this.setupToken.length
      || !crypto.timingSafeEqual(Buffer.from(setupToken), Buffer.from(this.setupToken))) {
      throw new HttpError(403, 'bad_setup_token', 'Code d\'installation incorrect (il est affiché dans les logs du conteneur).');
    }
    const u = String(username || '').trim();
    if (!/^[\p{L}\p{N}._@-]{2,64}$/u.test(u)) throw badRequest('Identifiant invalide (2 à 64 caractères, sans espace).', 'bad_username');
    validatePassword(password);
    const secret = generateSecret();
    this.pending = { username: u, passwordHash: await hashPassword(password), totpSecret: secret, expires: Date.now() + 15 * 60 * 1000 };
    return { secret, otpauth: otpauthUri({ secret, account: u, issuer: 'Agent Base Memory' }) };
  }

  async confirmSetup({ code }) {
    if (this.isConfigured()) throw new HttpError(409, 'already_configured', 'Le compte existe déjà.');
    if (!this.pending || this.pending.expires < Date.now()) throw badRequest('Configuration expirée, recommence.', 'setup_expired');
    const counter = verifyTotp(this.pending.totpSecret, code);
    if (counter == null) throw badRequest('Code à 6 chiffres incorrect. Vérifie l\'heure du téléphone.', 'bad_code');
    this.data.user = {
      username: this.pending.username, passwordHash: this.pending.passwordHash,
      totpSecret: this.pending.totpSecret, totpEnabled: true, lastTotpCounter: counter, createdAt: new Date().toISOString(),
    };
    this.pending = null;
    this.setupToken = null;
    await this.save();
    return this.issueSession();
  }

  // ---------- connexion ----------

  async login({ username, password, code, ip, remember = true }) {
    if (!this.isConfigured()) throw new HttpError(409, 'not_configured', 'Configure d\'abord le compte.');
    const key = `ip:${ip}`;
    this.loginLimiter.check(key);
    this.globalLimiter.check('all');
    const u = this.data.user;
    const okUser = typeof username === 'string' && username.trim().toLowerCase() === u.username.toLowerCase();
    const okPass = await verifyPassword(password ?? '', u.passwordHash);
    if (!okUser || !okPass) {
      this.loginLimiter.fail(key); this.globalLimiter.fail('all');
      throw new HttpError(401, 'bad_credentials', 'Identifiant ou mot de passe incorrect.');
    }
    const counter = verifyTotp(u.totpSecret, code, { lastCounter: u.lastTotpCounter ?? -1 });
    if (counter == null) {
      this.loginLimiter.fail(key); this.globalLimiter.fail('all');
      throw new HttpError(401, 'bad_code', 'Code à 6 chiffres incorrect ou déjà utilisé.');
    }
    u.lastTotpCounter = counter;
    u.lastLoginAt = new Date().toISOString();
    await this.save();
    this.loginLimiter.reset(key);
    return this.issueSession({ remember: remember !== false && remember !== 'false' && remember !== 0 });
  }

  // « Rester connecté » coché : cookie gardé SESSION_DAYS jours. Décoché : cookie de session
  // (oublié à la fermeture du navigateur), et de toute façon refusé après 12 h.
  issueSession({ remember = true } = {}) {
    const exp = Date.now() + (remember ? this.sessionDays * 86400000 : SHORT_SESSION_MS);
    const payload = Buffer.from(JSON.stringify({ u: this.data.user.username, e: exp, v: this.data.sessionEpoch, ...(remember ? {} : { r: 0 }) })).toString('base64url');
    const sig = crypto.createHmac('sha256', this.data.sessionSecret).update(payload).digest('base64url');
    return { token: `${payload}.${sig}`, expires: new Date(exp), remember };
  }

  // Session courte, en lecture seule, pour le navigateur sans écran qui fait les captures d'écran.
  issueRenderSession(ms = 120000) {
    const exp = Date.now() + ms;
    const payload = Buffer.from(JSON.stringify({ u: this.data.user.username, e: exp, v: this.data.sessionEpoch, r: 0, s: 'read' })).toString('base64url');
    const sig = crypto.createHmac('sha256', this.data.sessionSecret).update(payload).digest('base64url');
    return { token: `${payload}.${sig}`, expires: new Date(exp) };
  }

  verifySession(token) {
    if (!token || typeof token !== 'string' || !this.isConfigured()) return null;
    const [payload, sig] = token.split('.');
    if (!payload || !sig) return null;
    const expected = crypto.createHmac('sha256', this.data.sessionSecret).update(payload).digest('base64url');
    if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    try {
      const p = JSON.parse(Buffer.from(payload, 'base64url').toString());
      if (p.e < Date.now() || p.v !== this.data.sessionEpoch || p.u !== this.data.user.username) return null;
      // session de rendu (captures d'écran) : lecture seule, et pas une vraie session (ne peut ni valider OAuth ni changer de réglage)
      if (p.s === 'read') return { kind: 'render', name: p.u, scope: 'read' };
      return { kind: 'session', name: p.u, scope: 'admin', remember: p.r !== 0 };
    } catch { return null; }
  }

  async logoutEverywhere() {
    this.data.sessionEpoch = (this.data.sessionEpoch || 1) + 1;
    await this.save();
  }

  async changePassword({ currentPassword, newPassword, code, remember = true }) {
    const u = this.data.user;
    if (!(await verifyPassword(currentPassword ?? '', u.passwordHash))) throw new HttpError(401, 'bad_credentials', 'Mot de passe actuel incorrect.');
    const counter = verifyTotp(u.totpSecret, code, { lastCounter: u.lastTotpCounter ?? -1 });
    if (counter == null) throw new HttpError(401, 'bad_code', 'Code à 6 chiffres incorrect.');
    validatePassword(newPassword);
    u.passwordHash = await hashPassword(newPassword);
    u.lastTotpCounter = counter;
    this.data.sessionEpoch = (this.data.sessionEpoch || 1) + 1;
    await this.save();
    return this.issueSession({ remember });
  }

  // ---------- jetons d'agents ----------

  listTokens() {
    return this.data.tokens.map(({ hash, oauth, ...t }) => (oauth ? { ...t, via: 'oauth' } : t));
  }

  async createToken({ name, scope = 'write' }) {
    const n = String(name || '').trim();
    if (!n || n.length > 60) throw badRequest('Donne un nom au jeton (ex : claude, open-webui).', 'bad_name');
    if (!['read', 'write'].includes(scope)) throw badRequest('Portée : « read » ou « write ».', 'bad_scope');
    const secret = TOKEN_PREFIX + crypto.randomBytes(24).toString('base64url');
    const t = { id: crypto.randomBytes(6).toString('hex'), name: n, scope, prefix: secret.slice(0, 10), createdAt: new Date().toISOString(), lastUsedAt: null, hash: sha256(secret) };
    this.data.tokens.push(t);
    await this.save();
    const { hash, ...pub } = t;
    return { ...pub, token: secret };
  }

  async revokeToken(id) {
    const before = this.data.tokens.length;
    this.data.tokens = this.data.tokens.filter((t) => t.id !== id);
    if (this.data.tokens.length === before) throw new HttpError(404, 'not_found', 'Jeton introuvable.');
    await this.save();
    return { revoked: id };
  }

  verifyToken(secret) {
    if (typeof secret !== 'string' || !secret.startsWith(TOKEN_PREFIX)) return null;
    const h = sha256(secret);
    const t = this.data.tokens.find((x) => x.hash.length === h.length && crypto.timingSafeEqual(Buffer.from(x.hash), Buffer.from(h)));
    if (!t) return null;
    const now = Date.now();
    if (!t.lastUsedAt || now - Date.parse(t.lastUsedAt) > 60000) { t.lastUsedAt = new Date(now).toISOString(); this.save().catch(() => {}); }
    return { kind: 'token', id: t.id, name: t.name, scope: t.scope };
  }

  // ---------- connexion MCP par OAuth (page de validation) ----------

  // Inscription automatique d'un client MCP (RFC 7591). On garde au plus 100 clients.
  async registerClient({ clientName, redirectUris }) {
    const c = { client_id: 'abmc_' + crypto.randomBytes(12).toString('base64url'), client_name: clientName, redirect_uris: redirectUris, created_at: new Date().toISOString() };
    this.data.oauthClients.push(c);
    if (this.data.oauthClients.length > 100) {
      const used = new Set(this.data.tokens.filter((t) => t.oauth).map((t) => t.oauth.clientId));
      const i = this.data.oauthClients.findIndex((x) => !used.has(x.client_id));
      this.data.oauthClients.splice(i >= 0 ? i : 0, 1);
    }
    await this.save();
    return c;
  }

  getClient(id) { return this.data.oauthClients.find((c) => c.client_id === id) || null; }

  // Crée (ou renouvelle) le jeton d'agent d'un client OAuth : il apparaît dans Réglages > Agents IA.
  async issueOAuthToken({ clientId, scope }) {
    const client = this.getClient(clientId);
    if (!client) throw new HttpError(400, 'invalid_client', 'Client inconnu.');
    const access = TOKEN_PREFIX + crypto.randomBytes(24).toString('base64url');
    const refresh = 'abmr_' + crypto.randomBytes(32).toString('base64url');
    let t = this.data.tokens.find((x) => x.oauth?.clientId === clientId);
    if (!t) {
      t = { id: crypto.randomBytes(6).toString('hex'), name: String(client.client_name || 'Client MCP').slice(0, 60), createdAt: new Date().toISOString(), lastUsedAt: null };
      this.data.tokens.push(t);
    }
    Object.assign(t, { scope, prefix: access.slice(0, 10), hash: sha256(access), oauth: { clientId, refreshHash: sha256(refresh) } });
    await this.save();
    return { access, refresh, scope };
  }

  async refreshOAuthToken({ clientId, refreshToken }) {
    if (typeof refreshToken !== 'string') return null;
    const h = sha256(refreshToken);
    const t = this.data.tokens.find((x) => x.oauth && x.oauth.refreshHash.length === h.length && crypto.timingSafeEqual(Buffer.from(x.oauth.refreshHash), Buffer.from(h)));
    if (!t || (clientId && t.oauth.clientId !== clientId)) return null;
    return this.issueOAuthToken({ clientId: t.oauth.clientId, scope: t.scope });
  }

  // Signature courte liée à la session, pour le formulaire de validation (anti-CSRF).
  sign(value) { return crypto.createHmac('sha256', this.data.sessionSecret).update(String(value)).digest('base64url'); }

  // Réinitialisation de secours (commande en ligne, pas d'accès web).
  async resetAccount() {
    this.data.user = null;
    this.data.sessionEpoch = (this.data.sessionEpoch || 1) + 1;
    await this.save();
  }
}
