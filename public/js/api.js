// Petit client pour l'API (cookie de session + en-tête anti-CSRF).
import { T } from './i18n.js';
export class ApiError extends Error {
  constructor(status, body) {
    super(body?.message || `Erreur ${status}`);
    this.status = status;
    this.code = body?.error;
    this.body = body;
  }
}

export async function api(method, url, { body, raw = false, headers = {}, signal } = {}) {
  const h = { 'X-ABM': '1', ...headers };
  let payload = body;
  if (body !== undefined && !(body instanceof Blob) && !(body instanceof ArrayBuffer) && typeof body !== 'string') {
    payload = JSON.stringify(body);
    h['Content-Type'] = 'application/json';
  }
  const res = await fetch(url, { method, headers: h, body: payload, credentials: 'same-origin', signal });
  if (raw) return res;
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { message: text }; }
  if (!res.ok) throw new ApiError(res.status, json);
  return json;
}

export const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
export const notes = {
  list: () => api('GET', '/api/v1/notes').then((r) => r.notes),
  get: (p) => api('GET', `/api/v1/notes/${enc(p)}`),
  put: (p, content, expected) => api('PUT', `/api/v1/notes/${enc(p)}`, { body: { content, expected_version: expected || undefined } }),
  create: (p, content) => api('POST', '/api/v1/notes', { body: { path: p, content } }),
  remove: (p) => api('DELETE', `/api/v1/notes/${enc(p)}`),
  move: (p, to) => api('POST', `/api/v1/notes/${enc(p)}/move`, { body: { to } }),
  backlinks: (p) => api('GET', `/api/v1/notes/${enc(p)}/backlinks`).then((r) => r.backlinks),
  history: (p) => api('GET', `/api/v1/notes/${enc(p)}/history`).then((r) => r.history),
};
export const files = {
  list: (kind) => api('GET', `/api/v1/files${kind ? `?kind=${encodeURIComponent(kind)}` : ''}`).then((r) => r.files),
  get: (p) => api('GET', `/api/v1/files/${enc(p)}`),
  put: (p, content, expected) => api('PUT', `/api/v1/files/${enc(p)}`, { body: { content, expected_version: expected || undefined } }),
  upload: (p, blob, { overwrite = false } = {}) => api('POST', `/api/v1/files?path=${encodeURIComponent(p)}${overwrite ? '&overwrite=true' : ''}`,
    { body: blob, headers: { 'Content-Type': blob.type || 'application/octet-stream' } }),
  remove: (p) => api('DELETE', `/api/v1/files/${enc(p)}`),
  move: (p, to) => api('POST', `/api/v1/files/${enc(p)}/move`, { body: { to } }),
  history: (p) => api('GET', `/api/v1/files/${enc(p)}/history`).then((r) => r.history),
  raw: async (p) => {
    // no-cache : le navigateur revalide (304 si rien n'a changé), pour ne jamais rouvrir une ancienne version
    const r = await fetch(`/files/${enc(p)}`, { credentials: 'same-origin', cache: 'no-cache' });
    if (!r.ok) throw new ApiError(r.status, { message: T('Fichier illisible ({status})', { status: r.status }) });
    return r.arrayBuffer();
  },
};
export const folders = {
  list: () => api('GET', '/api/v1/folders').then((r) => r.folders),
  create: (p) => api('POST', '/api/v1/folders', { body: { path: p } }),
  remove: (p, { all = false } = {}) => api('DELETE', `/api/v1/folders/${enc(p)}${all ? '?all=1' : ''}`),
};
export const trash = {
  list: () => api('GET', '/api/v1/trash'),
  restore: (id) => api('POST', `/api/v1/trash/${encodeURIComponent(id)}/restore`),
  remove: (id) => api('DELETE', `/api/v1/trash/${encodeURIComponent(id)}`),
  empty: () => api('DELETE', '/api/v1/trash'),
};
