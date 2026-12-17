// Recherche web du chat IA, via un SearXNG à soi (gratuit, sans clé).
// Le format JSON doit être autorisé dans SearXNG (settings.yml : search.formats: [html, json]).
import { HttpError } from './errors.js';

const MAX_RESULTS = 5;
const TIMEOUT_MS = 10000;
const clip = (t, n) => { const s = String(t || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

// Ce que l'IA cherche : la dernière question, sans les politesses, bornée.
export function webQuery(text) {
  return clip(String(text || '').replace(/[`*_#>[\]]/g, ' '), 200);
}

export async function searchWeb(baseUrl, query, { signal, fetchImpl = fetch, lang = 'auto' } = {}) {
  const q = webQuery(query);
  if (!q) return [];
  const url = `${String(baseUrl).replace(/\/+$/, '')}/search?${new URLSearchParams({ q, format: 'json', language: lang, safesearch: '1' })}`;
  const ctrl = new AbortController();
  const stop = () => ctrl.abort();
  signal?.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, TIMEOUT_MS);
  let res;
  try {
    res = await fetchImpl(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
  } catch (e) {
    if (signal?.aborted) throw Object.assign(new Error('aborted'), { code: 'aborted' });
    throw new HttpError(502, 'web_unreachable', 'La recherche web (SearXNG) ne répond pas.', { expose: true });
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
  if (res.status === 403) throw new HttpError(502, 'web_json_off', 'SearXNG refuse le format JSON : ajoute « json » dans search.formats de son settings.yml.', { expose: true });
  if (!res.ok) throw new HttpError(502, 'web_error', `La recherche web a répondu ${res.status}.`, { expose: true });
  const data = await res.json().catch(() => null);
  const seen = new Set();
  const out = [];
  for (const r of Array.isArray(data?.results) ? data.results : []) {
    const link = String(r?.url || '');
    if (!/^https?:\/\//i.test(link) || seen.has(link)) continue;
    seen.add(link);
    out.push({ title: clip(r.title || link, 160), url: link.slice(0, 600), snippet: clip(r.content, 400) });
    if (out.length >= MAX_RESULTS) break;
  }
  return out;
}

// Bloc ajouté au message système : les résultats, numérotés.
export function webContext(results) {
  if (!results.length) return '\n\nWeb search: no result.';
  return `\n\nWeb search results (today). Use them when relevant and cite each one you use as a Markdown link [title](url):\n\n${results
    .map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}\n   ${r.snippet}`).join('\n')}`;
}

// Résultats vraiment cités dans la réponse (par leur adresse).
export function usedWeb(answer, results) {
  const t = String(answer || '');
  return results.filter((r) => t.includes(r.url) || t.includes(r.url.replace(/\/$/, '')));
}
