// Recherche web du chat IA.
// Par défaut, moteur intégré : Tavily (fait pour les IA, sans compte ou avec une clé gratuite),
// Wikipédia, et DuckDuckGo en secours (une recherche à la fois, pause s'il dit « trop de demandes »).
// En option, un SearXNG à soi (format JSON autorisé dans settings.yml : search.formats: [html, json]).
import { HttpError } from './errors.js';

const MAX_RESULTS = 5;
const MAX_TOTAL = 8; // plusieurs recherches d'un coup : 8 résultats au plus en tout
const TIMEOUT_MS = 10000;
const clip = (t, n) => { const s = String(t || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

// Ce que l'IA cherche : la dernière question, sans les mots de liaison du début (« Non Loïc Hervé »
// → « Loïc Hervé »), sans la ponctuation de fin, bornée.
const FILLER = /^(?:(?:non|oui|si|ok|okay|et|mais|alors|donc|bah|ben|euh|hein|stp|svp|plutôt|plutot|pardon|en fait|je veux dire|cherche(?:r)?(?: sur (?:le web|internet))?|recherche(?:r)?(?: sur (?:le web|internet))?|sur (?:le web|internet)|no|yes|and|but|search(?: the web)?(?: for)?)\b[\s,:;.!-]*)+/i;
export function webQuery(text) {
  let q = String(text || '').replace(/[`*_#>[\]]/g, ' ').replace(/\s+/g, ' ').trim();
  const cut = q.replace(FILLER, '').trim();
  if (cut.length >= 2) q = cut;
  q = q.replace(/[\s?!.…]+$/u, '').trim();
  return clip(q, 200);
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

const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

// Bloc ajouté APRÈS la question de l'utilisateur (pas dans le message système, où le modèle le
// confondait avec les notes) : les résultats numérotés, à citer par leur numéro [1], [2]…
// L'appli transforme ensuite [1] en lien. Pas d'adresse à recopier, rien à « fuiter ».
export function webContext(results, query = '', { failed = '' } = {}) {
  const head = `\n\n----\nRecherche web faite par l'appli${query ? ` pour « ${clip(query, 120)} »` : ''}. Ce ne sont PAS des notes de l'utilisateur.`;
  if (failed) return `${head}\nLa recherche web a échoué. Dis-le en une phrase, puis réponds sans le web.`;
  if (!results.length) return `${head}\nAucun résultat. Dis simplement que tu n'as rien trouvé sur le web, sans inventer.`;
  return `${head}\n\n${results.map((r, i) => `[${r.n ?? i + 1}] ${r.title} (${hostOf(r.url)})\n${r.snippet || ''}`.trim()).join('\n\n')}
\nRéponds à la question avec ces résultats s'ils conviennent. Quand tu utilises un résultat, mets juste son numéro entre crochets, comme [1] ou [2]. N'écris pas d'adresse, ne recopie pas ce bloc et ne dis pas que ça vient des notes.`;
}

// Résultats vraiment cités dans la réponse (par leur numéro [n] ou leur adresse), avec leur numéro.
export function usedWeb(answer, results) {
  const t = String(answer || '');
  const nums = new Set([...t.matchAll(/\[(\d{1,2})\](?!\()/g)].map((m) => Number(m[1])));
  return results.map((r, i) => ({ ...r, n: r.n ?? i + 1 }))
    .filter((r) => nums.has(r.n) || t.includes(r.url) || t.includes(r.url.replace(/\/$/, '')))
    .map(({ title, url, n }) => ({ title, url, n }));
}

// ---------- outil de recherche de l'IA ----------
// Mots-clés à chercher pour une question : « Qui est Emmanuel Macron et Loïc Hervé » donne
// « Emmanuel Macron » puis « Loïc Hervé » (une recherche par sujet, pas la phrase entière).
const ASK = /^(?:(?:dis[- ]moi |explique[- ]moi |parle[- ]moi (?:de |d')|donne[- ]moi )?(?:qui (?:est|sont|était|étaient|c'est|c’est)|qu'?est[- ]ce que? (?:c'est|c’est)?|c'est quoi|c’est quoi|que (?:sais|connais)[- ]tu (?:de |d'|sur )?|tu connais|quel(?:le)?s? (?:est|sont)|who (?:is|are|was|were)|what (?:is|are)|tell me about)\s+)/i;
export function planQueries(text) {
  let q = webQuery(text).replace(ASK, '').replace(/^(?:les?|la|l'|des|the)\s+(?=[A-ZÀ-Ý])/u, '').trim();
  if (!q) return [];
  // plusieurs sujets séparés par « et », « , », « ou », « and », « vs » : une recherche chacun
  const parts = q.split(/\s*(?:,|;|\bet\b|\bou\b|\band\b|\bvs\.?|\bversus\b)\s*/iu).map((x) => x.trim()).filter((x) => x.length >= 2);
  const named = (x) => /^[A-ZÀ-Ý0-9]/u.test(x) || x.split(/\s+/).length <= 3;
  if (parts.length > 1 && parts.length <= 3 && parts.every(named)) return parts.map((x) => clip(x, 120));
  return [clip(q, 120)];
}

// Ce que le modèle a proposé comme recherches (une par ligne), nettoyé ; vide si inutilisable.
export function parsePlan(text, max = 3) {
  const out = [];
  for (const line of String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '').split('\n')) {
    const l = line.replace(/^\s*(?:[-*•]|\d+[.)]|@search|search:|recherche\s*:)\s*/i, '').replace(/^["«“']+|["»”']+$/gu, '').trim();
    // une recherche, pas une réponse : courte, sans lien, sans phrase finie
    if (!l || l.length > 80 || l.split(/\s+/).length > 8 || /```|https?:|www\.|[[\]()]|[.!:]$|^(?:none|aucune?|rien)$/i.test(l)) continue;
    if (!out.some((x) => x.toLowerCase() === l.toLowerCase())) out.push(l);
    if (out.length >= max) break;
  }
  return out;
}

// Consigne donnée au modèle pour choisir ses recherches (3 au plus, davantage en effort « Poussé »).
export function planMessages(question, max = 3) {
  const more = max > 3 ? ` For a complex question, split it into its parts (each option, each fact, each person, each figure to check) and write one query per part.` : '';
  return [
    { role: 'system', content: `You write web search queries. Reply ONLY with 1 to ${max} short keyword queries, one per line, nothing else. One query per distinct subject (person, place, thing).${more} Keep names exactly as written. Use the language of the question.` },
    { role: 'user', content: clip(question, 600) },
  ];
}

// L'IA demande une recherche pendant sa réponse : lignes « @search requête », rien d'autre.
export function searchRequest(text, max = 3) {
  const t = String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  if (!t) return null;
  const qs = [];
  for (const line of t.split('\n')) {
    const l = line.trim();
    if (!l) continue;
    const m = l.match(/^@search\s+(.+)$/i);
    if (!m) return null;
    qs.push(clip(m[1].replace(/^["«“']+|["»”']+$/gu, ''), 120));
  }
  return qs.length ? qs.slice(0, max) : null;
}

// Plusieurs recherches en même temps, mélangées (1er résultat de chaque, puis 2e…), sans doublon,
// numérotées à partir de `from` (pour continuer la numérotation d'une recherche précédente).
export async function searchMany(webUrl, queries, { from = 1, seen = new Set(), max = MAX_TOTAL, maxQueries = 3, ...opts } = {}) {
  const qs = (Array.isArray(queries) ? queries : [queries]).map((q) => String(q || '').trim()).filter(Boolean).slice(0, maxQueries);
  if (!qs.length) return [];
  // 4 recherches à la fois au plus : 25 d'un coup, les moteurs le prennent pour un robot
  const settled = new Array(qs.length);
  let next = 0;
  const worker = async () => {
    while (next < qs.length) {
      const i = next++;
      try { settled[i] = { status: 'fulfilled', value: await search(webUrl, qs[i], opts) }; } catch (e) { settled[i] = { status: 'rejected', reason: e }; }
      if (settled[i].status === 'rejected' && settled[i].reason?.code === 'aborted') return;
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, qs.length) }, worker));
  for (let i = 0; i < settled.length; i++) settled[i] ||= { status: 'rejected', reason: Object.assign(new Error('aborted'), { code: 'aborted' }) };
  const aborted = settled.find((r) => r.status === 'rejected' && r.reason?.code === 'aborted');
  if (aborted) throw aborted.reason;
  const lists = settled.map((r) => (r.status === 'fulfilled' ? r.value : []));
  if (lists.every((l) => !l.length)) {
    const err = settled.find((r) => r.status === 'rejected');
    if (err) throw err.reason;
  }
  const out = [];
  for (let i = 0; out.length < max && lists.some((l) => i < l.length); i++) {
    for (const [k, l] of lists.entries()) {
      const r = l[i];
      if (!r || seen.has(r.url)) continue;
      seen.add(r.url);
      out.push({ ...r, n: from + out.length, q: qs[k] });
      if (out.length >= max) break;
    }
  }
  return out;
}

// ---------- moteur intégré ----------
const UA = 'Mozilla/5.0 (compatible; agent-base-memory; +https://github.com/gigi74168/agent-base-memory)';
const ddgUrl = () => process.env.ABM_WEB_DDG_URL || 'https://html.duckduckgo.com/html/';
const ddgLiteUrl = () => process.env.ABM_WEB_DDG_LITE_URL || 'https://lite.duckduckgo.com/lite/';
const tavilyUrl = () => process.env.ABM_WEB_TAVILY_URL || 'https://api.tavily.com/search';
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

// Version « lite » de DuckDuckGo (secours quand la version HTML renvoie une page anti-robots).
export function parseDuckDuckGoLite(html) {
  const out = [];
  const src = String(html || '');
  const links = [...src.matchAll(/<a[^>]*class=['"]result-link['"][^>]*>[\s\S]*?<\/a>/g)];
  for (let i = 0; i < links.length; i++) {
    const tag = links[i][0];
    const hm = tag.match(/href=['"]([^'"]+)['"]/);
    if (!hm) continue;
    let href = htmlText(hm[1]);
    const ud = href.match(/[?&]uddg=([^&]+)/);
    if (ud) { try { href = decodeURIComponent(ud[1]); } catch { continue; } }
    if (href.startsWith('//')) href = `https:${href}`;
    if (!/^https?:\/\//i.test(href) || /duckduckgo\.com\/y\.js/.test(href)) continue;
    const rest = src.slice(links[i].index + tag.length, links[i + 1]?.index ?? src.length);
    const sn = rest.match(/class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/);
    out.push({ title: clip(htmlText(tag) || href, 160), url: href.slice(0, 600), snippet: clip(htmlText(sn?.[1]), 400) });
  }
  return out;
}

// Wikipédia : les 3 meilleures pages AVEC leur résumé (pas seulement un bout de phrase).
export function parseWikipedia(json, base) {
  const pages = Array.isArray(json?.query?.pages) ? json.query.pages : Object.values(json?.query?.pages || {});
  if (pages.length) {
    return pages.filter((p) => p?.title).sort((a, b) => (a.index ?? 99) - (b.index ?? 99)).map((p) => ({
      title: clip(`${p.title} (Wikipédia)`, 160),
      url: /^https?:\/\//.test(p.fullurl || '') && !process.env.ABM_WEB_WIKI_URL ? String(p.fullurl).slice(0, 600) : `${base}/wiki/${encodeURIComponent(String(p.title).replace(/ /g, '_'))}`,
      snippet: clip(p.extract, 700),
    }));
  }
  return (json?.query?.search || []).filter((w) => w?.title).map((w) => ({
    title: clip(`${w.title} (Wikipédia)`, 160), url: `${base}/wiki/${encodeURIComponent(String(w.title).replace(/ /g, '_'))}`, snippet: clip(htmlText(w.snippet), 400),
  }));
}

// Tavily : une API de recherche faite pour les IA. Sans clé : mode « keyless » (limité) ;
// avec la clé gratuite (1 000 recherches par mois), plus de marge. La clé reste sur le serveur.
export function parseTavily(json) {
  return (Array.isArray(json?.results) ? json.results : []).filter((r) => /^https?:\/\//i.test(String(r?.url || ''))).map((r) => ({
    title: clip(r.title || r.url, 160), url: String(r.url).slice(0, 600), snippet: clip(r.content, 500),
  }));
}
function tavilyRequest(q, key) {
  return {
    method: 'POST',
    headers: { 'User-Agent': UA, 'Content-Type': 'application/json', Accept: 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : { 'X-Tavily-Access-Mode': 'keyless' }) },
    body: JSON.stringify({ query: q, max_results: 6, search_depth: 'basic', include_answer: false }),
  };
}

// DuckDuckGo : une demande à la fois, avec une petite pause ; s'il répond « trop de demandes »
// (page anti-robots, 202/403/429), on le laisse tranquille un moment au lieu d'insister.
let ddgChain = Promise.resolve();
let ddgPauseUntil = 0;
const ddgGap = () => Number(process.env.ABM_WEB_DDG_GAP_MS ?? 800);
const ddgCooldown = () => Number(process.env.ABM_WEB_DDG_COOLDOWN_MS ?? 120000);
export const ddgPaused = () => Date.now() < ddgPauseUntil;
function ddgQueue(fn) {
  const run = ddgChain.then(async () => {
    if (ddgPaused()) return { status: 429, text: '', paused: true };
    const r = await fn();
    if ([202, 403, 429].includes(r.status) || (r.status === 200 && /anomaly|challenge-form|captcha/i.test(r.text.slice(0, 20000)) && !/result__a|result-link/.test(r.text))) {
      ddgPauseUntil = Date.now() + ddgCooldown();
    }
    await new Promise((ok) => setTimeout(ok, ddgGap()));
    return r;
  });
  ddgChain = run.catch(() => {});
  return run;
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

export async function searchBuiltin(query, { signal, fetchImpl = fetch, lang = 'fr', key = '' } = {}) {
  const q = webQuery(query);
  if (!q) return [];
  const l = /^[a-z]{2}$/.test(lang) ? lang : 'fr';
  const kl = l === 'en' ? 'us-en' : `${l}-${l}`;
  const wikiParams = (extra) => `${wikiUrl(l)}?${new URLSearchParams({
    action: 'query', generator: 'search', gsrsearch: q, gsrlimit: '3', prop: 'extracts|info', exintro: '1', explaintext: '1',
    exchars: '700', exlimit: '3', inprop: 'url', redirects: '1', format: 'json', formatversion: '2', utf8: '1', ...extra,
  })}`;
  const [tav, wiki, near] = await Promise.all([
    getText(fetchImpl, tavilyUrl(), tavilyRequest(q, key), signal),
    getText(fetchImpl, wikiParams({}), { headers: { 'User-Agent': UA, Accept: 'application/json' } }, signal),
    // la page dont le titre correspond au nom cherché (« Loïc Hervé » → la page « Loïc Hervé »)
    q.split(/\s+/).length <= 6
      ? getText(fetchImpl, wikiParams({ gsrwhat: 'nearmatch', gsrlimit: '1', exlimit: '1' }), { headers: { 'User-Agent': UA, Accept: 'application/json' } }, signal)
      : Promise.resolve({ status: 0, text: '' }),
  ]);
  let tj = null;
  try { tj = tav.status === 200 ? JSON.parse(tav.text) : null; } catch { tj = null; }
  let web = parseTavily(tj);
  // DuckDuckGo en secours seulement (il bloque vite les serveurs)
  let ddg = { status: 0 };
  let lite = { status: 0 };
  if (!web.length) {
    ddg = await ddgQueue(() => getText(fetchImpl, ddgUrl(), {
      method: 'POST',
      headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'text/html', 'Accept-Language': l },
      body: new URLSearchParams({ q, kl }).toString(),
    }, signal));
    if (ddg.status === 200) web = parseDuckDuckGo(ddg.text);
    if (!web.length && !ddg.paused) {
      // DuckDuckGo renvoie parfois une page anti-robots (202) : on essaie sa version « lite »
      lite = await ddgQueue(() => getText(fetchImpl, `${ddgLiteUrl()}?${new URLSearchParams({ q, kl })}`,
        { headers: { 'User-Agent': UA, Accept: 'text/html', 'Accept-Language': l } }, signal));
      if (lite.status === 200) web = parseDuckDuckGoLite(lite.text);
    }
  }
  let wj = null;
  try { wj = wiki.status === 200 ? JSON.parse(wiki.text) : null; } catch { wj = null; }
  const base = (process.env.ABM_WEB_WIKI_URL ? 'https://wikipedia.example' : `https://${l}.wikipedia.org`);
  let nj = null;
  try { nj = near.status === 200 ? JSON.parse(near.text) : null; } catch { nj = null; }
  const wk = [...parseWikipedia(nj, base).slice(0, 1), ...parseWikipedia(wj, base)];
  // Wikipédia d'abord (résumés fiables), puis le web ; 6 résultats au plus
  const results = [...wk.slice(0, 2), ...web, ...wk.slice(2)];
  const webOk = tav.status === 200 || ddg.status === 200 || lite.status === 200;
  if (!results.length && !webOk) {
    if (wiki.status !== 200 && near.status !== 200) {
      throw new HttpError(502, 'web_unreachable', 'La recherche web ne répond pas (Tavily, DuckDuckGo et Wikipédia injoignables).', { expose: true });
    }
    // Wikipédia répond mais n'a rien, et les moteurs web refusent : on le dit au lieu de « 0 résultat »
    const why = tav.status === 401 || tav.status === 403 ? 'la clé Tavily est refusée' : tav.status === 429 || tav.status === 432 || tav.status === 433 ? 'Tavily a atteint sa limite' : 'Tavily ne répond pas';
    throw new HttpError(502, 'web_blocked', `Moteurs web indisponibles depuis ton serveur (${why}, DuckDuckGo bloque). Ajoute une clé Tavily gratuite dans Réglages › IA.`, { expose: true });
  }
  const seen = new Set();
  return results.filter((r) => (seen.has(r.url) ? false : seen.add(r.url))).slice(0, MAX_RESULTS + 1);
}

// Diagnostic des moteurs intégrés : lequel répond depuis ce serveur (DuckDuckGo est parfois bloqué).
export async function diagnose({ fetchImpl = fetch, lang = 'fr', query = 'Wikipedia', key = '' } = {}) {
  const l = /^[a-z]{2}$/.test(lang) ? lang : 'fr';
  const kl = l === 'en' ? 'us-en' : `${l}-${l}`;
  const time = async (fn) => { const t0 = Date.now(); const r = await fn(); return { ...r, ms: Date.now() - t0 }; };
  const [tavily, ddg, lite, wiki] = await Promise.all([
    time(async () => { const r = await getText(fetchImpl, tavilyUrl(), tavilyRequest(query, key)); let n = 0; try { n = r.status === 200 ? parseTavily(JSON.parse(r.text)).length : 0; } catch { n = 0; } return { status: r.status, count: n, key: Boolean(key) }; }),
    time(async () => { const r = await getText(fetchImpl, ddgUrl(), { method: 'POST', headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'text/html' }, body: new URLSearchParams({ q: query, kl }).toString() }); return { status: r.status, count: r.status === 200 ? parseDuckDuckGo(r.text).length : 0 }; }),
    time(async () => { const r = await getText(fetchImpl, `${ddgLiteUrl()}?${new URLSearchParams({ q: query, kl })}`, { headers: { 'User-Agent': UA, Accept: 'text/html' } }); return { status: r.status, count: r.status === 200 ? parseDuckDuckGoLite(r.text).length : 0 }; }),
    time(async () => { const r = await getText(fetchImpl, `${wikiUrl(l)}?${new URLSearchParams({ action: 'query', list: 'search', srsearch: query, srlimit: '3', format: 'json' })}`, { headers: { 'User-Agent': UA, Accept: 'application/json' } }); let n = 0; try { n = r.status === 200 ? (JSON.parse(r.text)?.query?.search?.length || 0) : 0; } catch { n = 0; } return { status: r.status, count: n }; }),
  ]);
  return { tavily, duckduckgo: ddg, duckduckgoLite: lite, wikipedia: wiki };
}

// Moteur choisi : SearXNG si une adresse est réglée, sinon le moteur intégré.
export function search(webUrl, query, opts = {}) {
  return webUrl ? searchWeb(webUrl, query, opts) : searchBuiltin(query, opts);
}

// ---------- petits logos des sites (favicons) ----------
// Pris chez DuckDuckGo (le même service que la recherche) par le serveur : le navigateur ne contacte
// jamais les sites eux-mêmes. Gardés en mémoire (500 au plus, les absents aussi).
const iconUrl = (host) => `${process.env.ABM_WEB_ICON_URL || 'https://icons.duckduckgo.com/ip3/'}${host}.ico`;
const ICONS = new Map();
const MAX_ICON = 64 * 1024;
export const validHost = (h) => typeof h === 'string' && h.length <= 253 && /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/i.test(h);
export async function favicon(host, { fetchImpl = fetch, signal } = {}) {
  host = String(host || '').toLowerCase().replace(/^www\./, '');
  if (!validHost(host)) return null;
  if (ICONS.has(host)) { const v = ICONS.get(host); ICONS.delete(host); ICONS.set(host, v); return v; }
  const ctrl = new AbortController();
  const stop = () => ctrl.abort();
  signal?.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, 4000);
  let out = null;
  try {
    const res = await fetchImpl(iconUrl(host), { headers: { 'User-Agent': UA, Accept: 'image/*' }, signal: ctrl.signal });
    const type = String(res.headers.get('content-type') || '').split(';')[0].trim();
    if (res.ok && /^image\//.test(type) && !/svg/.test(type)) {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 30 && buf.length <= MAX_ICON) out = { type, data: buf };
    }
  } catch { out = null; } finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
  if (signal?.aborted) return null;
  ICONS.set(host, out);
  if (ICONS.size > 500) ICONS.delete(ICONS.keys().next().value);
  return out;
}
