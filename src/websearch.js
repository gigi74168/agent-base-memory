// Recherche web du chat IA.
// Par défaut, moteur intégré : DuckDuckGo (version HTML) + Wikipédia, sans clé ni autre serveur.
// En option, un SearXNG à soi (format JSON autorisé dans settings.yml : search.formats: [html, json]).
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

// ---------- moteur intégré ----------
const UA = 'Mozilla/5.0 (compatible; agent-base-memory; +https://github.com/gigi74168/agent-base-memory)';
const ddgUrl = () => process.env.ABM_WEB_DDG_URL || 'https://html.duckduckgo.com/html/';
const wikiUrl = (lang) => process.env.ABM_WEB_WIKI_URL || `https://${lang}.wikipedia.org/w/api.php`;

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", '#x27': "'", eacute: 'é', egrave: 'è', ecirc: 'ê', euml: 'ë', agrave: 'à', acirc: 'â', ccedil: 'ç', icirc: 'î', iuml: 'ï', ocirc: 'ô', ugrave: 'ù', ucirc: 'û', laquo: '«', raquo: '»', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', hellip: '…', mdash: '—', ndash: '–', middot: '·' };
export function htmlText(h) {
  return String(h || '').replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+|#39);/gi, (m, e) => {
      if (ENT[e] != null) return ENT[e];
      if (/^#x/i.test(e)) return String.fromCodePoint(parseInt(e.slice(2), 16));
      if (/^#\d/.test(e)) return String.fromCodePoint(Number(e.slice(1)));
      return m;
    }).replace(/\s+/g, ' ').trim();
}

// Résultats de la page HTML de DuckDuckGo (liens de redirection « uddg » décodés, pubs écartées).
export function parseDuckDuckGo(html) {
  const out = [];
  const src = String(html || '');
  const starts = [...src.matchAll(/<div[^>]*\sclass="([^"]*)"/g)].filter((m) => /(^|\s)result(\s|$)/.test(m[1]));
  for (let i = 0; i < starts.length; i++) {
    if (/result--ad/.test(starts[i][1])) continue; // publicité
    const b = src.slice(starts[i].index, starts[i + 1]?.index ?? src.length);
    const a = b.match(/<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!a) continue;
    let href = htmlText(a[1]);
    const ud = href.match(/[?&]uddg=([^&]+)/);
    if (ud) { try { href = decodeURIComponent(ud[1]); } catch { continue; } }
    if (href.startsWith('//')) href = `https:${href}`;
    if (!/^https?:\/\//i.test(href) || /duckduckgo\.com\/y\.js/.test(href)) continue;
    const sn = b.match(/class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|td)>/);
    out.push({ title: clip(htmlText(a[2]) || href, 160), url: href.slice(0, 600), snippet: clip(htmlText(sn?.[1]), 400) });
  }
  return out;
}

async function getText(fetchImpl, url, opts, signal) {
  const ctrl = new AbortController();
  const stop = () => ctrl.abort();
  signal?.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { ...opts, signal: ctrl.signal });
    return { status: res.status, text: await res.text() };
  } catch (e) {
    if (signal?.aborted) throw Object.assign(new Error('aborted'), { code: 'aborted' });
    return { status: 0, text: '' };
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
}

export async function searchBuiltin(query, { signal, fetchImpl = fetch, lang = 'fr' } = {}) {
  const q = webQuery(query);
  if (!q) return [];
  const l = /^[a-z]{2}$/.test(lang) ? lang : 'fr';
  const [ddg, wiki] = await Promise.all([
    getText(fetchImpl, ddgUrl(), {
      method: 'POST',
      headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'text/html', 'Accept-Language': l },
      body: new URLSearchParams({ q, kl: l === 'en' ? 'us-en' : `${l}-${l}` }).toString(),
    }, signal),
    getText(fetchImpl, `${wikiUrl(l)}?${new URLSearchParams({ action: 'query', list: 'search', srsearch: q, format: 'json', srlimit: '3', utf8: '1' })}`,
      { headers: { 'User-Agent': UA, Accept: 'application/json' } }, signal),
  ]);
  const results = ddg.status === 200 ? parseDuckDuckGo(ddg.text) : [];
  let wj = null;
  try { wj = wiki.status === 200 ? JSON.parse(wiki.text) : null; } catch { wj = null; }
  const base = (process.env.ABM_WEB_WIKI_URL ? 'https://wikipedia.example' : `https://${l}.wikipedia.org`);
  for (const w of wj?.query?.search || []) {
    const title = String(w.title || '');
    if (!title) continue;
    results.push({ title: clip(`${title} (Wikipédia)`, 160), url: `${base}/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`, snippet: clip(htmlText(w.snippet), 400) });
  }
  if (!results.length && ddg.status !== 200 && wiki.status !== 200) {
    throw new HttpError(502, 'web_unreachable', 'La recherche web ne répond pas (DuckDuckGo et Wikipédia injoignables).', { expose: true });
  }
  const seen = new Set();
  return results.filter((r) => (seen.has(r.url) ? false : seen.add(r.url))).slice(0, MAX_RESULTS);
}

// Moteur choisi : SearXNG si une adresse est réglée, sinon le moteur intégré.
export function search(webUrl, query, opts = {}) {
  return webUrl ? searchWeb(webUrl, query, opts) : searchBuiltin(query, opts);
}
