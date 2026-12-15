// Sécurité des chemins : tout reste dans le dossier de données, jamais de "..", jamais de dossier caché.
import path from 'node:path';
import { badRequest } from './errors.js';

export const NOTE_EXT = '.md';
export const IMAGE_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
};
export const MIME_TO_EXT = {
  'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif',
  'image/webp': '.webp', 'image/avif': '.avif', 'image/svg+xml': '.svg',
};

// Nettoie un chemin relatif (style POSIX). Lève une 400 s'il est dangereux.
export function cleanRelPath(input, { requireExt = null, addExt = null } = {}) {
  if (typeof input !== 'string') throw badRequest('Chemin manquant', 'invalid_path');
  let p = input.trim().replace(/\\/g, '/');
  if (p.includes('\0')) throw badRequest('Chemin invalide', 'invalid_path');
  p = p.replace(/^\/+/, '').replace(/\/+/g, '/').replace(/\/$/, '');
  if (!p) throw badRequest('Chemin vide', 'invalid_path');
  const parts = p.split('/');
  for (const part of parts) {
    if (part === '.' || part === '..') throw badRequest('Chemin invalide (..)', 'invalid_path');
    if (part.startsWith('.')) throw badRequest('Les dossiers et fichiers cachés sont réservés', 'invalid_path');
    if (/[<>:"|?*\x00-\x1f]/.test(part)) throw badRequest(`Caractère interdit dans « ${part} »`, 'invalid_path');
    if (part.length > 200) throw badRequest('Nom trop long', 'invalid_path');
  }
  if (addExt && !p.toLowerCase().endsWith(addExt)) p += addExt;
  if (requireExt && !p.toLowerCase().endsWith(requireExt)) throw badRequest(`Le fichier doit finir par ${requireExt}`, 'invalid_path');
  return p;
}

export function notePath(input) {
  return cleanRelPath(input, { addExt: NOTE_EXT });
}

export function resolveInside(root, rel) {
  const abs = path.resolve(root, rel);
  const rootAbs = path.resolve(root);
  if (abs !== rootAbs && !abs.startsWith(rootAbs + path.sep)) throw badRequest('Chemin hors du dossier', 'invalid_path');
  return abs;
}

export function baseName(p) {
  const b = p.split('/').pop();
  return b.toLowerCase().endsWith(NOTE_EXT) ? b.slice(0, -NOTE_EXT.length) : b;
}

export function dirName(p) {
  const i = p.lastIndexOf('/');
  return i === -1 ? '' : p.slice(0, i);
}

export function slugifyFilename(name) {
  return String(name)
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^[-.]+|-+$/g, '')
    .slice(0, 80) || 'image';
}
