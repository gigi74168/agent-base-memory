// Envoi d'un gros fichier en plusieurs morceaux (outil MCP upload_chunk).
// Un agent ne peut pas toujours mettre 1 Mo dans un seul appel d'outil : il découpe le contenu,
// envoie les morceaux un par un, et le fichier est enregistré quand le dernier arrive.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { APP_DIR } from './store.js';
import { badRequest, notFound } from './errors.js';
import { cleanRelPath } from './paths.js';

const TTL_MS = 60 * 60 * 1000; // un envoi commencé est oublié au bout d'une heure
const MAX_PARTS = 2000;
const ID_RE = /^[a-f0-9]{24}$/;

// Commun à tout le processus : le MCP crée un serveur (donc un ChunkedUploads) par requête.
const LOCKS = new Map();

export class ChunkedUploads {
  constructor(store) {
    this.store = store;
    this.dir = path.join(store.root, APP_DIR, 'uploads');
  }

  _withUploadLock(id, fn) {
    const key = path.join(this.dir, id);
    const prev = LOCKS.get(key) || Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.catch(() => {});
    LOCKS.set(key, tail);
    tail.finally(() => {
      if (LOCKS.get(key) === tail) LOCKS.delete(key);
    });
    return run;
  }

  async cleanup() {
    // v0.20 : le dossier des envois n'est parcouru qu'une fois par minute (avant : à chaque morceau)
    if (this._cleanedAt && Date.now() - this._cleanedAt < 60_000) return;
    this._cleanedAt = Date.now();
    const entries = await fs.readdir(this.dir, { withFileTypes: true }).catch(() => []);
    const now = Date.now();
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const st = await fs.stat(path.join(this.dir, e.name)).catch(() => null);
      if (st && now - st.mtimeMs > TTL_MS) await fs.rm(path.join(this.dir, e.name), { recursive: true, force: true });
    }
  }

  // Taille d'un morceau une fois décodé (le base64 prend ~4/3 de place).
  static bytesOf(data, encoding) {
    return encoding === 'base64' ? Buffer.from(data, 'base64').length : Buffer.byteLength(data);
  }

  // Décode une suite de morceaux base64, qu'ils soient paddés individuellement ('YWI=' + 'Y2Q=') ou coupés en plein milieu.
  static decodeBase64Parts(parts) {
    const bufs = [];
    let pending = '';
    for (const chunk of parts) {
      pending += chunk;
      if (pending.includes('=')) {
        bufs.push(Buffer.from(pending, 'base64'));
        pending = '';
      }
    }
    if (pending) bufs.push(Buffer.from(pending, 'base64'));
    return Buffer.concat(bufs);
  }

  async part({ uploadId, path: target, part, totalParts, data, encoding = 'text', mode = 'upsert', expectedVersion = null, author = 'agent' }) {
    if (!Number.isInteger(part) || part < 1) throw badRequest('part doit être un entier à partir de 1');
    if (!Number.isInteger(totalParts) || totalParts < 1 || totalParts > MAX_PARTS) throw badRequest(`total_parts doit être entre 1 et ${MAX_PARTS}`);
    if (part > totalParts) throw badRequest('part ne peut pas dépasser total_parts');
    if (typeof data !== 'string') throw badRequest('Morceau manquant');
    if (!['text', 'base64'].includes(encoding)) throw badRequest('encoding : text ou base64');
    if (encoding === 'base64') data = data.replace(/^data:[^;]+;base64,/, '').replace(/\s/g, '');
    await this.cleanup();

    let id = uploadId;
    let isNew = false;
    if (!id) {
      if (part !== 1) throw badRequest('Commence par le morceau 1 : il renvoie l\'upload_id à repasser ensuite');
      id = crypto.randomBytes(12).toString('hex');
      isNew = true;
    } else if (!ID_RE.test(id)) {
      throw badRequest('upload_id invalide');
    }

    return this._withUploadLock(id, async () => {
      let meta;
      if (isNew) {
        const p = cleanRelPath(target);
        meta = { path: p, totalParts, encoding, mode, expectedVersion, author, bytes: 0, createdAt: new Date().toISOString() };
        await fs.mkdir(path.join(this.dir, id), { recursive: true });
      } else {
        meta = await fs.readFile(path.join(this.dir, id, 'meta.json'), 'utf8').then(JSON.parse, () => null);
        if (!meta) throw notFound('Envoi introuvable ou expiré (1 h) : recommence au morceau 1', 'upload_not_found');
        if (meta.author !== author) throw notFound('Envoi introuvable ou expiré (1 h) : recommence au morceau 1', 'upload_not_found');
        if (target && cleanRelPath(target) !== meta.path) throw badRequest(`Cet envoi est pour ${meta.path}`);
        if (totalParts !== meta.totalParts) throw badRequest(`Cet envoi compte ${meta.totalParts} morceaux`);
        if (encoding !== meta.encoding) throw badRequest(`Cet envoi est en ${meta.encoding}`);
      }

      const dir = path.join(this.dir, id);
      const partFile = path.join(dir, String(part).padStart(5, '0'));
      const previous = await fs.stat(partFile).then((st) => st.size, () => 0);
      const prevBytes = previous ? ChunkedUploads.bytesOf(await fs.readFile(partFile, 'utf8'), meta.encoding) : 0;
      const bytes = meta.bytes - prevBytes + ChunkedUploads.bytesOf(data, meta.encoding);
      const max = meta.encoding === 'text' ? 5 * 1024 * 1024 : this.store.maxFileBytes;
      if (bytes > max) {
        await fs.rm(dir, { recursive: true, force: true });
        throw badRequest(`Fichier trop lourd (max ${Math.round(max / 1048576)} Mo) : envoi annulé`, 'too_large');
      }
      await fs.writeFile(partFile, data, 'utf8');
      meta.bytes = bytes;
      await fs.writeFile(path.join(dir, 'meta.json'), JSON.stringify(meta), 'utf8');

      const have = (await fs.readdir(dir)).filter((n) => /^\d{5}$/.test(n)).map(Number);
      const missing = [];
      for (let i = 1; i <= meta.totalParts; i++) if (!have.includes(i)) missing.push(i);
      if (missing.length) {
        return { upload_id: id, path: meta.path, received: have.length, total_parts: meta.totalParts, missing: missing.slice(0, 50), done: false };
      }

      // Tous les morceaux sont là : on recolle et on enregistre avant de nettoyer.
      const parts = [];
      for (let i = 1; i <= meta.totalParts; i++) parts.push(await fs.readFile(path.join(dir, String(i).padStart(5, '0')), 'utf8'));
      let saved;
      if (meta.encoding === 'base64') {
        saved = await this.store.saveFile({ path: meta.path, data: ChunkedUploads.decodeBase64Parts(parts), author: meta.author });
      } else {
        const whole = parts.join('');
        if (/\.md$/i.test(meta.path)) {
          saved = await this.store.write(meta.path, whole, { mode: meta.mode, expectedVersion: meta.expectedVersion, author: meta.author });
        } else {
          saved = await this.store.writeText(meta.path, whole, { mode: meta.mode, expectedVersion: meta.expectedVersion, author: meta.author });
        }
      }
      await fs.rm(dir, { recursive: true, force: true });
      return { upload_id: id, done: true, total_parts: meta.totalParts, saved };
    });
  }
}
