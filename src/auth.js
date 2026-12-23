// Comptes, mot de passe + code TOTP à 6 chiffres, sessions du navigateur et jetons d'agents.
// Tout est stocké dans <données>/.agent-base-memory/auth.json (jamais versionné par Git).
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { generateSecret, verifyTotp, otpauthUri } from './totp.js';
import { HttpError, badRequest } from './errors.js';
import { APP_DIR } from './store.js';
import { createJsonSaver } from './json-file.js';

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
export const TOKEN_PREFIX = 'abm_';
export const SESSION_COOKIE = 'abm_session';
export const SETUP_COOKIE = 'abm_setup';
const SHORT_SESSION_MS = 12 * 3600000;
const INVITE_MS = 7 * 86400000; // un lien d'invitation marche 7 jours
const MAX_MEMBERS = 50;
export const FORBIDDEN_NAMES = new Set(['__proto__', 'constructor', 'prototype']);

// « 2 », « 0,5 », 1.5 (Go) ; vide, 0 ou null : pas de limite.
export function parseQuota(gb) {
  if (gb == null || gb === '' || gb === 0 || gb === '0') return null;
  const n = Number(String(gb).replace(',', '.'));
  if (!Number.isFinite(n) || n < 0.01 || n > 100000) throw badRequest('Limite d\'espace invalide : un nombre de Go entre 0,01 et 100000 (vide = sans limite).', 'bad_quota');
  return Math.round(n * 1024 ** 3);
}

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
  _fresh(key, now = Date.now()) {
    const h = (this.hits.get(key) || []).filter((t) => now - t < this.windowMs);
    if (h.length) this.hits.set(key, h);
    else this.hits.delete(key);
    return h;
  }
  count(key) { return this._fresh(key).length; }
  check(key, extra = 0) {
    const now = Date.now();
    const h = this._fresh(key, now);
    if (h.length + extra >= this.max) {
      const retry = h.length ? Math.ceil((this.windowMs - (now - h[0])) / 1000) : Math.ceil(this.windowMs / 1000);
      throw new HttpError(429, 'too_many_attempts', `Trop d'essais. Réessaie dans ${Math.ceil(retry / 60)} min.`, { retryAfter: retry });
    }
  }
  fail(key) {
    const now = Date.now();
    const h = this._fresh(key, now);
    h.push(now);
    if (this.hits.size > 10000) this.hits.delete(this.hits.keys().next().value);
    this.hits.set(key, h);
  }
  reset(key) { this.hits.delete(key); }
}

// Ce que le chatbot sait d'un profil (ajouté à ses consignes), ou '' si rien.
export function profilePrompt(p) {
  if (!p) return '';
  const lines = [
    p.displayName && `Name: ${p.displayName}`, p.pronouns && `Pronouns: ${p.pronouns}`, p.job && `Job: ${p.job}`,
    p.location && `Location: ${p.location}`, p.languages && `Languages they speak: ${p.languages}`, p.interests && `Interests: ${p.interests}`,
    (p.status || p.statusEmoji) && `Current status: ${[p.statusEmoji, p.status].filter(Boolean).join(' ')}`,
    p.bio && `About: ${p.bio}`, p.forAi && `What they want you to know: ${p.forAi}`,
  ].filter(Boolean);
  const style = [
    p.aiTone && { familier: 'Use a casual, friendly tone.', neutre: 'Use a neutral tone.', pro: 'Use a professional tone.' }[p.aiTone],
    p.aiLength && { court: 'Keep answers short and to the point.', normal: '', detaille: 'Give detailed, thorough answers.' }[p.aiLength],
    p.aiAddress && { tu: 'In French, address them with "tu".', vous: 'In French, address them with "vous".' }[p.aiAddress],
    p.aiEmoji && { oui: 'Emojis are welcome.', non: 'Do not use emojis.' }[p.aiEmoji],
  ].filter(Boolean);
  if (style.length) lines.push(`How they want you to answer: ${style.join(' ')}`);
  return lines.length ? `About the user (from their profile; use it when it helps, do not repeat it back):\n${lines.join('\n')}` : '';
}

export const AVATAR_STYLES = ['bulle', 'bloc', 'pixel', 'tampon', 'tache'];
export const AVATAR_PHOTO_MAX = 200_000;
// Vérifie ce que le navigateur envoie pour un avatar ; null = revenir à la tête par défaut.
export function cleanAvatar(b) {
  if (!b || typeof b !== 'object') return null;
  if (b.photo != null) {
    const p = String(b.photo);
    if (p.length > AVATAR_PHOTO_MAX) throw badRequest('Photo trop lourde (200 Ko au plus).', 'avatar_too_big');
    if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(p)) throw badRequest('Photo invalide (PNG, JPEG ou WebP).', 'bad_avatar');
    return { photo: p };
  }
  if (!AVATAR_STYLES.includes(b.style)) throw badRequest('Style d\'avatar inconnu.', 'bad_avatar');
  const out = { style: b.style };
  if (Number.isInteger(b.color) && b.color >= 0 && b.color < 8) out.color = b.color;
  if (typeof b.seed === 'string' && /^[\w-]{1,40}$/.test(b.seed)) out.seed = b.seed;
  return out;
}

// Réglages › Mon profil (v0.17.5) : ce que la personne dit d'elle. Chaque champ est facultatif ;
// « forAi » est ajouté aux consignes du chatbot pour qu'il la connaisse.
// v0.17.6 : statut (emoji + texte), centres d'intérêt, langues parlées, couleur de la bannière,
// et la façon dont l'IA doit parler (ton, longueur, tu/vous, emojis).
export const PROFILE_FIELDS = { displayName: 60, pronouns: 30, job: 80, location: 80, website: 200, bio: 500, forAi: 1000, statusEmoji: 16, status: 80, interests: 200, languages: 80, banner: 7, aiTone: 10, aiLength: 10, aiAddress: 4, aiEmoji: 4 };
export const PROFILE_CHOICES = { aiTone: ['familier', 'neutre', 'pro'], aiLength: ['court', 'normal', 'detaille'], aiAddress: ['tu', 'vous'], aiEmoji: ['oui', 'non'] };
export function cleanProfile(patch, before = {}) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw badRequest('Profil attendu : un objet { champ: texte }.', 'bad_profile');
  const out = { ...before };
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in PROFILE_FIELDS)) throw badRequest(`Champ de profil inconnu : ${k}`, 'bad_profile');
    if (v != null && typeof v !== 'string') throw badRequest('Un champ de profil est un texte.', 'bad_profile');
    // une seule ligne, sauf la bio et le texte pour l'IA ; pas de caractères de contrôle
    const multi = k === 'bio' || k === 'forAi';
    let t = String(v ?? '').replace(multi ? /[\u0000-\u0009\u000b-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, ' ').trim();
    if (t.length > PROFILE_FIELDS[k]) throw badRequest(`Texte trop long (${PROFILE_FIELDS[k]} caractères au plus).`, 'profile_too_long');
    if (k in PROFILE_CHOICES && t && !PROFILE_CHOICES[k].includes(t)) throw badRequest(`Valeur inconnue pour ${k} : ${PROFILE_CHOICES[k].join(', ')}.`, 'bad_profile');
    if (k === 'banner' && t && !/^#[0-9a-f]{6}$/i.test(t)) throw badRequest('Couleur de bannière invalide (#rrggbb).', 'bad_profile');
    if (k === 'banner') t = t.toLowerCase();
    if (k === 'statusEmoji' && t && (/[\p{L}\p{N}]/u.test(t) || [...t].length > 4)) throw badRequest('Un seul emoji pour le statut.', 'bad_profile');
    if (k === 'website' && t) {
      if (!/^https?:\/\//i.test(t)) t = `https://${t}`;
      let u = null;
      try { u = new URL(t); } catch { /* invalide */ }
      if (!u || !/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) throw badRequest('Adresse de site invalide.', 'bad_profile');
      t = u.href;
    }
    if (t) out[k] = t; else delete out[k];
  }
  return out;
}

export class AuthStore {
  constructor(root, { setupToken = null, sessionDays = 30, log = console } = {}) {
    this.file = path.join(root, APP_DIR, 'auth.json');
    this.sessionDays = sessionDays;
    this.log = log;
    this.data = null;
    this.setupToken = setupToken;
    this.pending = null; // configuration en cours (secret TOTP pas encore confirmé)
    this.invitePending = new Map(); // invitations en cours : id du compte -> mot de passe et secret TOTP pas encore confirmés
    this.loginLimiter = new RateLimiter({ max: 8, windowMs: 15 * 60 * 1000 });
    // essais venant de partout sur un même compte ; les adresses déjà connectées à ce compte ne sont pas concernées
    this.knownIps = new Map();
    this.userLimiter = new RateLimiter({ max: 60, windowMs: 15 * 60 * 1000 });
    this.setupLimiter = new RateLimiter({ max: 8, windowMs: 15 * 60 * 1000 });
    this.passwordLimiter = new RateLimiter({ max: 8, windowMs: 15 * 60 * 1000 });
    this.loginInFlight = new Map();
    this._saver = createJsonSaver(this.file, () => this.data, {
      mode: 0o600,
      afterSave: async () => { this.diskMtime = await this.readMtime(); },
    });
  }

  get saving() { return this._saver.idle(); }

  async init() {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const raw = await fs.readFile(this.file, 'utf8').catch(() => null);
    this.data = raw ? JSON.parse(raw) : { version: 1, user: null, tokens: [], sessionSecret: null, sessionEpoch: 1 };
    if (!this.data.sessionSecret) { this.data.sessionSecret = crypto.randomBytes(32).toString('base64'); await this.save(); }
    this.data.tokens ||= [];
    this.data.oauthClients ||= [];
    this.data.members ||= [];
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
      d.members ||= [];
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
    return this._saver.save();
  }

  isConfigured() { return Boolean(this.data?.user?.totpEnabled); }

  // ---------- comptes : le propriétaire (« owner ») et les personnes invitées ----------

  userRecord(id) {
    if (!id || id === 'owner') return this.data.user;
    return this.data.members.find((m) => m.id === id) || null;
  }

  findByName(name) {
    const n = String(name || '').trim().toLowerCase();
    if (!n) return null;
    if (this.data.user && this.data.user.username.toLowerCase() === n) return { id: 'owner', u: this.data.user };
    const m = this.data.members.find((x) => x.totpEnabled && x.username.toLowerCase() === n);
    return m ? { id: m.id, u: m } : null;
  }

  hasMembers() { return this.data.members.length > 0; }
  epochOf(id) { return !id || id === 'owner' ? this.data.sessionEpoch : (this.userRecord(id)?.sessionEpoch || 1); }

  // ---------- première configuration ----------

  async startSetup({ username, password, setupToken }) {
    if (this.isConfigured()) throw new HttpError(409, 'already_configured', 'Le compte existe déjà.');
    if (!this.setupToken || typeof setupToken !== 'string' || setupToken.length !== this.setupToken.length
      || !crypto.timingSafeEqual(Buffer.from(setupToken), Buffer.from(this.setupToken))) {
      throw new HttpError(403, 'bad_setup_token', 'Code d\'installation incorrect (il est affiché dans les logs du conteneur).');
    }
    const u = String(username || '').trim();
    if (!/^[\p{L}\p{N}._@-]{2,64}$/u.test(u) || FORBIDDEN_NAMES.has(u.toLowerCase())) throw badRequest('Identifiant invalide (2 à 64 caractères, sans espace).', 'bad_username');
    validatePassword(password);
    const secret = generateSecret();
    const setupNonce = crypto.randomBytes(16).toString('base64url');
    this.pending = { username: u, passwordHash: await hashPassword(password), totpSecret: secret, nonce: setupNonce, expires: Date.now() + 15 * 60 * 1000 };
    return { secret, otpauth: otpauthUri({ secret, account: u, issuer: 'Agent Base Memory' }), setupNonce };
  }

  async confirmSetup({ code, setupNonce, ip = '' }) {
    if (this.isConfigured()) throw new HttpError(409, 'already_configured', 'Le compte existe déjà.');
    const limKey = `setup:${ip || 'local'}`;
    this.setupLimiter.check(limKey);
    if (!this.pending || this.pending.expires < Date.now()) throw badRequest('Configuration expirée, recommence.', 'setup_expired');
    if (this.pending.nonce) {
      const provided = typeof setupNonce === 'string' ? setupNonce : '';
      if (provided.length !== this.pending.nonce.length || !crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(this.pending.nonce))) {
        this.setupLimiter.fail(limKey);
        throw new HttpError(403, 'bad_setup_nonce', 'Session d\'installation invalide, recommence depuis le début.');
      }
    }
    const counter = verifyTotp(this.pending.totpSecret, code);
    if (counter == null) {
      this.setupLimiter.fail(limKey);
      throw badRequest('Code à 6 chiffres incorrect. Vérifie l\'heure du téléphone.', 'bad_code');
    }
    this.data.user = {
      username: this.pending.username, passwordHash: this.pending.passwordHash,
      totpSecret: this.pending.totpSecret, totpEnabled: true, lastTotpCounter: counter, createdAt: new Date().toISOString(),
    };
    this.pending = null;
    this.setupToken = null;
    this.setupLimiter.reset(limKey);
    await this.save();
    return this.issueSession();
  }

  // ---------- connexion ----------

  async login({ username, password, code, ip, remember = true }) {
    if (!this.isConfigured()) throw new HttpError(409, 'not_configured', 'Configure d\'abord le compte.');
    const key = `ip:${ip}`;
    const userKey = `user:${String(username || '').trim().toLowerCase()}`;
    const pIp = this.loginInFlight.get(key) || 0;
    const pUser = this.loginInFlight.get(userKey) || 0;
    this.loginLimiter.check(key, pIp);
    const found = typeof username === 'string' ? this.findByName(username) : null;
    const u = found?.u;
    if (!found || !this.knownIps.has(`${found.id}|${ip}`)) this.userLimiter.check(userKey, pUser);
    this.loginInFlight.set(key, pIp + 1);
    this.loginInFlight.set(userKey, pUser + 1);
    let okPass;
    try {
      // même calcul (scrypt) que le compte existe ou non : pas d'indice sur les identifiants
      okPass = await verifyPassword(password ?? '', (u || this.data.user).passwordHash);
    } finally {
      for (const k of [key, userKey]) {
        const left = (this.loginInFlight.get(k) || 1) - 1;
        if (left <= 0) this.loginInFlight.delete(k);
        else this.loginInFlight.set(k, left);
      }
    }
    if (!u || !okPass) {
      this.loginLimiter.fail(key); this.userLimiter.fail(userKey);
      throw new HttpError(401, 'bad_credentials', 'Identifiant ou mot de passe incorrect.');
    }
    const counter = verifyTotp(u.totpSecret, code, { lastCounter: u.lastTotpCounter ?? -1 });
    if (counter == null) {
      this.loginLimiter.fail(key); this.userLimiter.fail(userKey);
      throw new HttpError(401, 'bad_code', 'Code à 6 chiffres incorrect ou déjà utilisé.');
    }
    u.lastTotpCounter = counter;
    u.lastLoginAt = new Date().toISOString();
    await this.save();
    this.loginLimiter.reset(key);
    this.userLimiter.reset(userKey);
    const seen = `${found.id}|${ip}`;
    this.knownIps.delete(seen);
    this.knownIps.set(seen, true);
    if (this.knownIps.size > 500) this.knownIps.delete(this.knownIps.keys().next().value);
    return this.issueSession({ id: found.id, remember: remember !== false && remember !== 'false' && remember !== 0 });
  }

  // « Rester connecté » coché : cookie gardé SESSION_DAYS jours. Décoché : cookie de session
  // (oublié à la fermeture du navigateur), et de toute façon refusé après 12 h.
  issueSession({ remember = true, id = 'owner' } = {}) {
    const exp = Date.now() + (remember ? this.sessionDays * 86400000 : SHORT_SESSION_MS);
    const u = this.userRecord(id);
    const payload = Buffer.from(JSON.stringify({ u: u.username, ...(id !== 'owner' ? { i: id } : {}), e: exp, v: this.epochOf(id), ...(remember ? {} : { r: 0 }) })).toString('base64url');
    const sig = crypto.createHmac('sha256', this.data.sessionSecret).update(payload).digest('base64url');
    return { token: `${payload}.${sig}`, expires: new Date(exp), remember };
  }

  // Session courte, en lecture seule, pour le navigateur sans écran qui fait les captures d'écran.
  // user / base : la capture montre la base de celui qui la demande (sa base ou l'espace partagé).
  issueRenderSession(ms = 120000, { user = 'owner', base = 'me' } = {}) {
    const exp = Date.now() + ms;
    const u = this.userRecord(user);
    if (!u) throw new HttpError(403, 'forbidden', 'Compte supprimé.');
    const payload = Buffer.from(JSON.stringify({ u: u.username, ...(user !== 'owner' ? { i: user } : {}), e: exp, v: this.epochOf(user), r: 0, s: 'read', ...(base === 'shared' ? { b: 'shared' } : {}) })).toString('base64url');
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
      const id = typeof p.i === 'string' ? p.i : 'owner';
      const u = this.userRecord(id);
      if (!u || (id !== 'owner' && !u.totpEnabled)) return null;
      if (p.e < Date.now() || p.v !== this.epochOf(id) || p.u !== u.username) return null;
      const role = id === 'owner' ? 'owner' : 'member';
      // session de rendu (captures d'écran) : lecture seule, et pas une vraie session (ne peut ni valider OAuth ni changer de réglage)
      if (p.s === 'read') return { kind: 'render', name: p.u, scope: 'read', user: id, role, base: p.b === 'shared' ? 'shared' : 'me' };
      // le propriétaire a tous les droits (admin) ; une personne invitée lit et écrit, sans les réglages du serveur
      return { kind: 'session', name: p.u, scope: role === 'owner' ? 'admin' : 'write', user: id, role, remember: p.r !== 0 };
    } catch { return null; }
  }

  bumpEpoch(id) {
    if (!id || id === 'owner') this.data.sessionEpoch = (this.data.sessionEpoch || 1) + 1;
    else { const m = this.userRecord(id); if (m) m.sessionEpoch = (m.sessionEpoch || 1) + 1; }
  }

  async logoutEverywhere(id = 'owner') {
    this.bumpEpoch(id);
    await this.save();
  }

  async changePassword({ currentPassword, newPassword, code, remember = true, user = 'owner' }) {
    const u = this.userRecord(user);
    if (!u) throw new HttpError(401, 'unauthorized', 'Compte introuvable.');
    const limKey = `pw:${user}`;
    this.passwordLimiter.check(limKey);
    if (!(await verifyPassword(currentPassword ?? '', u.passwordHash))) {
      this.passwordLimiter.fail(limKey);
      throw new HttpError(401, 'bad_credentials', 'Mot de passe actuel incorrect.');
    }
    const counter = verifyTotp(u.totpSecret, code, { lastCounter: u.lastTotpCounter ?? -1 });
    if (counter == null) {
      this.passwordLimiter.fail(limKey);
      throw new HttpError(401, 'bad_code', 'Code à 6 chiffres incorrect.');
    }
    validatePassword(newPassword);
    u.passwordHash = await hashPassword(newPassword);
    u.lastTotpCounter = counter;
    this.bumpEpoch(user);
    this.passwordLimiter.reset(limKey);
    await this.save();
    return this.issueSession({ remember, id: user });
  }

  // ---------- jetons d'agents ----------

  // Chaque compte ne voit et ne gère que ses jetons.
  listTokens(user = 'owner') {
    return this.data.tokens.filter((t) => (t.user || 'owner') === user)
      .map(({ hash, oauth, user: _u, ...t }) => ({ ...t, base: t.base === 'shared' ? 'shared' : 'me', ...(oauth ? { via: 'oauth' } : {}) }));
  }

  // base : « me » (la base du compte) ou « shared » (l'espace partagé par tous les comptes)
  async createToken({ name, scope = 'write', user = 'owner', base = 'me' }) {
    const n = String(name || '').trim();
    if (!n || n.length > 60) throw badRequest('Donne un nom au jeton (ex : claude, open-webui).', 'bad_name');
    if (FORBIDDEN_NAMES.has(n.toLowerCase())) throw badRequest('Nom réservé.', 'bad_name');
    if (!['read', 'write'].includes(scope)) throw badRequest('Portée : « read » ou « write ».', 'bad_scope');
    if (!['me', 'shared'].includes(base)) throw badRequest('Base : « me » ou « shared ».', 'bad_base');
    if (user !== 'owner' && !this.userRecord(user)) throw new HttpError(404, 'not_found', 'Compte introuvable.');
    const secret = TOKEN_PREFIX + crypto.randomBytes(24).toString('base64url');
    const t = { id: crypto.randomBytes(6).toString('hex'), name: n, scope, user, base, prefix: secret.slice(0, 10), createdAt: new Date().toISOString(), lastUsedAt: null, hash: sha256(secret) };
    this.data.tokens.push(t);
    await this.save();
    const { hash, user: _u, ...pub } = t;
    return { ...pub, token: secret };
  }

  async revokeToken(id, user = 'owner') {
    const before = this.data.tokens.length;
    this.data.tokens = this.data.tokens.filter((t) => !(t.id === id && (t.user || 'owner') === user));
    if (this.data.tokens.length === before) throw new HttpError(404, 'not_found', 'Jeton introuvable.');
    await this.save();
    return { revoked: id };
  }

  verifyToken(secret) {
    if (typeof secret !== 'string' || !secret.startsWith(TOKEN_PREFIX)) return null;
    const h = sha256(secret);
    const t = this.data.tokens.find((x) => x.hash.length === h.length && crypto.timingSafeEqual(Buffer.from(x.hash), Buffer.from(h)));
    if (!t) return null;
    const user = t.user || 'owner';
    // le jeton d'une personne dont le compte a été supprimé ou remis à zéro ne marche plus
    if (user !== 'owner' && !this.data.members.some((m) => m.id === user && m.totpEnabled)) return null;
    const now = Date.now();
    if (!t.lastUsedAt || now - Date.parse(t.lastUsedAt) > 60000) { t.lastUsedAt = new Date(now).toISOString(); this.save().catch(() => {}); }
    return { kind: 'token', id: t.id, name: t.name, scope: t.scope, user, role: user === 'owner' ? 'owner' : 'member', base: t.base === 'shared' ? 'shared' : 'me' };
  }

  // ---------- personnes invitées (une base chacune + l'espace partagé) ----------

  listMembers() {
    return this.data.members.map((m) => ({
      id: m.id, username: m.username, createdAt: m.createdAt, lastLoginAt: m.lastLoginAt || null, active: Boolean(m.totpEnabled),
      quotaBytes: m.quotaBytes || null,
      ai: m.ai === true,
      avatar: m.avatar || null,
      inviteExpires: !m.totpEnabled && m.invite ? new Date(m.invite.expires).toISOString() : null,
    }));
  }

  newInvite(m) {
    const token = 'abmi_' + crypto.randomBytes(24).toString('base64url');
    m.invite = { hash: sha256(token), expires: Date.now() + INVITE_MS };
    return token;
  }

  // Limite d'espace de la base d'une personne (null : pas de limite). En octets.
  quotaOf(id) { return this.data.members.find((m) => m.id === id)?.quotaBytes || null; }

  // Limite de l'espace « Partagé » (compte pour tout le monde, propriétaire compris).
  sharedQuota() { return this.data.sharedQuotaBytes || null; }

  async setSharedQuota(quotaGb) {
    this.data.sharedQuotaBytes = parseQuota(quotaGb);
    await this.save();
    return this.sharedQuota();
  }

  async setMemberQuota(id, quotaGb) { return this.updateMember(id, { quotaGb }); }

  // Réglages d'un compte invité : limite d'espace (quotaGb) et accès à l'IA (ai).
  async updateMember(id, body = {}) {
    const m = this.data.members.find((x) => x.id === id);
    if (!m) throw new HttpError(404, 'not_found', 'Compte introuvable.');
    if ('quotaGb' in body) m.quotaBytes = parseQuota(body.quotaGb);
    if ('ai' in body) m.ai = body.ai === true;
    await this.save();
    return this.listMembers().find((x) => x.id === id);
  }

  // Avatar d'un compte (Réglages › Mon profil) : une tête dessinée (style, couleur, graine) ou une photo.
  avatarOf(id) { return this.userRecord(id)?.avatar || null; }

  async setAvatar(id, body) {
    const u = this.userRecord(id);
    if (!u) throw new HttpError(404, 'not_found', 'Compte introuvable.');
    u.avatar = cleanAvatar(body);
    if (!u.avatar) delete u.avatar;
    await this.save();
    return u.avatar || null;
  }

  // Profil (nom affiché, bio, ce que l'IA doit savoir…), modifiable champ par champ.
  profileOf(id) { return { ...(this.userRecord(id)?.profile || {}) }; }

  async setProfile(id, patch) {
    const u = this.userRecord(id);
    if (!u) throw new HttpError(404, 'not_found', 'Compte introuvable.');
    const p = cleanProfile(patch, u.profile || {});
    if (Object.keys(p).length) u.profile = p; else delete u.profile;
    await this.save();
    return { ...p };
  }

  // Ce que le chatbot sait de la personne (ajouté à ses consignes), ou '' si rien.
  profilePrompt(id) {
    return profilePrompt(this.userRecord(id)?.profile);
  }

  // L'IA (chatbot, assistant et prédiction de code) : toujours pour le propriétaire,
  // pour une personne invitée seulement si le propriétaire le lui a permis.
  aiAllowed(user) {
    if (!user || user === 'owner') return true;
    return this.data.members.find((m) => m.id === user)?.ai === true;
  }

  async inviteMember({ username, quotaGb = null, ai = false }) {
    const u = String(username || '').trim();
    if (!/^[\p{L}\p{N}._@-]{2,64}$/u.test(u) || FORBIDDEN_NAMES.has(u.toLowerCase())) throw badRequest('Identifiant invalide (2 à 64 caractères, sans espace).', 'bad_username');
    const low = u.toLowerCase();
    if (this.data.user?.username.toLowerCase() === low || this.data.members.some((m) => m.username.toLowerCase() === low)) {
      throw new HttpError(409, 'username_taken', 'Cet identifiant est déjà pris.');
    }
    if (this.data.members.length >= MAX_MEMBERS) throw new HttpError(409, 'too_many_members', `${MAX_MEMBERS} comptes au maximum.`);
    const m = { id: crypto.randomBytes(6).toString('hex'), username: u, createdAt: new Date().toISOString(), totpEnabled: false, sessionEpoch: 1, quotaBytes: parseQuota(quotaGb), ai: ai === true };
    const invite = this.newInvite(m);
    this.data.members.push(m);
    await this.save();
    return { ...this.listMembers().find((x) => x.id === m.id), invite };
  }

  // Nouveau lien d'invitation : mot de passe et code à 6 chiffres à refaire, appareils déconnectés.
  async resetMember(id) {
    const m = this.data.members.find((x) => x.id === id);
    if (!m) throw new HttpError(404, 'not_found', 'Compte introuvable.');
    Object.assign(m, { passwordHash: null, totpSecret: null, totpEnabled: false, lastTotpCounter: -1, sessionEpoch: (m.sessionEpoch || 1) + 1 });
    const invite = this.newInvite(m);
    this.invitePending.delete(id);
    await this.save();
    return { ...this.listMembers().find((x) => x.id === id), invite };
  }

  // Supprime le compte et ses jetons. Ses notes restent dans le dossier de données.
  async removeMember(id) {
    const before = this.data.members.length;
    this.data.members = this.data.members.filter((m) => m.id !== id);
    if (this.data.members.length === before) throw new HttpError(404, 'not_found', 'Compte introuvable.');
    this.data.tokens = this.data.tokens.filter((t) => (t.user || 'owner') !== id);
    this.invitePending.delete(id);
    await this.save();
    return { removed: id };
  }

  memberByInvite(token) {
    if (typeof token !== 'string' || !token.startsWith('abmi_')) return null;
    const h = sha256(token);
    return this.data.members.find((m) => m.invite && m.invite.expires > Date.now()
      && m.invite.hash.length === h.length && crypto.timingSafeEqual(Buffer.from(m.invite.hash), Buffer.from(h))) || null;
  }

  inviteInfo(token) {
    const m = this.memberByInvite(token);
    if (!m) throw new HttpError(404, 'invite_invalid', 'Invitation expirée ou déjà utilisée : demande un nouveau lien.');
    return { username: m.username };
  }

  async startInvite({ token, password }) {
    const m = this.memberByInvite(token);
    if (!m) throw new HttpError(404, 'invite_invalid', 'Invitation expirée ou déjà utilisée : demande un nouveau lien.');
    validatePassword(password);
    const secret = generateSecret();
    this.invitePending.set(m.id, { passwordHash: await hashPassword(password), totpSecret: secret, expires: Date.now() + 15 * 60 * 1000 });
    return { secret, otpauth: otpauthUri({ secret, account: m.username, issuer: 'Agent Base Memory' }), username: m.username };
  }

  async confirmInvite({ token, code }) {
    const m = this.memberByInvite(token);
    if (!m) throw new HttpError(404, 'invite_invalid', 'Invitation expirée ou déjà utilisée : demande un nouveau lien.');
    const p = this.invitePending.get(m.id);
    if (!p || p.expires < Date.now()) throw badRequest('Configuration expirée, recommence.', 'setup_expired');
    const counter = verifyTotp(p.totpSecret, code);
    if (counter == null) throw badRequest('Code à 6 chiffres incorrect. Vérifie l\'heure du téléphone.', 'bad_code');
    Object.assign(m, { passwordHash: p.passwordHash, totpSecret: p.totpSecret, totpEnabled: true, lastTotpCounter: counter, lastLoginAt: new Date().toISOString() });
    delete m.invite;
    this.invitePending.delete(m.id);
    await this.save();
    return this.issueSession({ id: m.id });
  }

  // ---------- connexion MCP par OAuth (page de validation) ----------

  // Inscription automatique d'un client MCP (RFC 7591). On garde au plus 100 clients.
  async registerClient({ clientName, redirectUris }) {
    const n = String(clientName || '').trim();
    if (FORBIDDEN_NAMES.has(n.toLowerCase())) throw badRequest('Nom réservé.', 'bad_name');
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
  async issueOAuthToken({ clientId, scope, user = 'owner' }) {
    const client = this.getClient(clientId);
    if (!client) throw new HttpError(400, 'invalid_client', 'Client inconnu.');
    const access = TOKEN_PREFIX + crypto.randomBytes(24).toString('base64url');
    const refresh = 'abmr_' + crypto.randomBytes(32).toString('base64url');
    let t = this.data.tokens.find((x) => x.oauth?.clientId === clientId && (x.user || 'owner') === user);
    if (!t) {
      t = { id: crypto.randomBytes(6).toString('hex'), name: String(client.client_name || 'Client MCP').slice(0, 60), user, base: 'me', createdAt: new Date().toISOString(), lastUsedAt: null };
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
    return this.issueOAuthToken({ clientId: t.oauth.clientId, scope: t.scope, user: t.user || 'owner' });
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
