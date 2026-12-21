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
export const RASTER_IMAGE_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
};
// Modèles 3D : aperçu dans l'appli (glTF, OBJ, STL des imprimantes 3D, 3MF, PLY).
export const MODEL_TYPES = {
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.obj': 'model/obj',
  '.mtl': 'model/mtl',
  '.stl': 'model/stl',
  '.3mf': 'model/3mf',
  '.ply': 'application/octet-stream',
};
export const MIME_TO_EXT = {
  'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif',
  'image/webp': '.webp', 'image/avif': '.avif', 'image/svg+xml': '.svg',
};

// Nettoie un chemin relatif (style POSIX). Lève une 400 s'il est dangereux.
export function cleanRelPath(input, { requireExt = null, addExt = null } = {}) {
  if (typeof input !== 'string') throw badRequest('Chemin manquant', 'invalid_path');
  let p = input.replace(/\\/g, '/');
  if (p.includes('\0')) throw badRequest('Chemin invalide', 'invalid_path');
  let prev;
  do {
    prev = p;
    p = p.trim().replace(/^\/+/, '').replace(/\/+/g, '/').replace(/\/+$/, '');
  } while (p !== prev);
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

// ---------- types de fichiers (éditeurs intégrés) ----------
const CODE_EXT = ['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'json', 'yaml', 'yml', 'toml', 'ini', 'conf', 'cfg', 'env',
  'sh', 'bash', 'zsh', 'ps1', 'bat', 'css', 'scss', 'xml', 'sql', 'go', 'rs', 'java', 'kt', 'c', 'h', 'cpp', 'hpp', 'cs',
  'php', 'rb', 'lua', 'swift', 'dart', 'r', 'vue', 'svelte', 'log', 'properties', 'dockerfile', 'tf', 'nix', 'gitignore',
  'mts', 'cts', 'pyw', 'jsonc', 'json5', 'graphql', 'gql', 'proto', 'scala', 'pl', 'ino', 'asm', 'gradle', 'kts', 'vb', 'htaccess', 'editorconfig', 'npmrc', 'lock'];
export const KIND_BY_EXT = {
  md: 'note', txt: 'text', html: 'document', htm: 'document', csv: 'sheet', tsv: 'sheet',
  docx: 'docx', xlsx: 'xlsx', pptx: 'pptx', pdf: 'pdf', odt: 'office', ods: 'office', odp: 'office', doc: 'office', xls: 'office', ppt: 'office',
  ...Object.fromEntries(CODE_EXT.map((e) => [e, 'code'])),
  ...Object.fromEntries(Object.keys(IMAGE_TYPES).map((e) => [e.slice(1), 'image'])),
  ...Object.fromEntries(Object.keys(MODEL_TYPES).filter((e) => e !== '.mtl').map((e) => [e.slice(1), 'model'])),
};
// Fichiers sans extension reconnus par leur nom
const KIND_BY_NAME = { dockerfile: 'code', makefile: 'code', 'docker-compose.yml': 'code' };

export function fileKind(p) {
  const name = p.split('/').pop().toLowerCase();
  if (name.endsWith('.slides.md')) return 'slides';
  if (name.endsWith('.board.json')) return 'board';
  if (KIND_BY_NAME[name]) return KIND_BY_NAME[name];
  const i = name.lastIndexOf('.');
  return i === -1 ? 'other' : (KIND_BY_EXT[name.slice(i + 1)] || 'other');
}

// Types modifiables comme du texte par l'API « fichiers » (les notes .md passent par l'API « notes »).
export const TEXT_KINDS = new Set(['text', 'document', 'sheet', 'code', 'board']);
export const OFFICE_TYPES = {
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.odt': 'application/vnd.oasis.opendocument.text',
  '.ods': 'application/vnd.oasis.opendocument.spreadsheet',
  '.odp': 'application/vnd.oasis.opendocument.presentation',
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.xls': 'application/vnd.ms-excel',
  '.ppt': 'application/vnd.ms-powerpoint',
};
export function textMime(kind, ext) {
  if (kind === 'document') return 'text/html; charset=utf-8';
  if (kind === 'sheet') return ext === '.tsv' ? 'text/tab-separated-values; charset=utf-8' : 'text/csv; charset=utf-8';
  if (ext === '.json' || kind === 'board') return 'application/json; charset=utf-8';
  return 'text/plain; charset=utf-8';
}
