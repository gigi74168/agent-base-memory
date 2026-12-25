// v0.20 : chiffre les clés API enregistrées sur le disque (AES-256-GCM).
// La clé de chiffrement vient de ABM_SECRET_KEY (ou ABM_SECRET_KEY_FILE, pratique avec les secrets Docker) ;
// sinon d'un fichier secret.key créé à côté (droits 600). Ainsi une copie de code-ai.json seule (sauvegarde,
// capture, partage du dossier) ne montre plus les clés en clair. Mets la clé hors du dossier des données
// (variable d'environnement) pour qu'une copie du dossier entier ne suffise pas non plus.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const PREFIX = 'enc:v1:';
export const isSealed = (v) => typeof v === 'string' && v.startsWith(PREFIX);

export class SecretBox {
  constructor(dir, { env = process.env } = {}) {
    this.dir = dir;
    this.env = env;
    this.key = null;
  }

  async init() {
    if (this.key) return this;
    let raw = this.env.ABM_SECRET_KEY || '';
    if (!raw && this.env.ABM_SECRET_KEY_FILE) raw = (await fs.readFile(this.env.ABM_SECRET_KEY_FILE, 'utf8').catch(() => '')).trim();
    if (!raw) {
      const file = path.join(this.dir, 'secret.key');
      raw = (await fs.readFile(file, 'utf8').catch(() => '')).trim();
      if (!raw) {
        raw = crypto.randomBytes(32).toString('base64');
        await fs.mkdir(this.dir, { recursive: true });
        await fs.writeFile(file, `${raw}\n`, { mode: 0o600, flag: 'wx' }).catch(async () => { raw = (await fs.readFile(file, 'utf8')).trim(); });
      }
    }
    this.key = crypto.createHash('sha256').update(String(raw)).digest();
    return this;
  }

  seal(plain) {
    if (!plain || isSealed(plain)) return plain || '';
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
    return PREFIX + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
  }

  // null si la valeur ne peut pas être ouverte (clé changée) : on la traite comme absente
  open(value) {
    if (!isSealed(value)) return value || '';
    try {
      const buf = Buffer.from(value.slice(PREFIX.length), 'base64');
      const d = crypto.createDecipheriv('aes-256-gcm', this.key, buf.subarray(0, 12));
      d.setAuthTag(buf.subarray(12, 28));
      return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
    } catch { return null; }
  }
}

export const SECRET_FIELDS = ['key', 'webKey', 'keenableKey'];
