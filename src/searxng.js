// Recherche avec un SearXNG à soi (v0.18.5). Ce que dit son code source (voir docs/recherche/recherche-web.md) :
//  - « format=json » doit être autorisé (search.formats), sinon 403 ;
//  - son limiteur répond 429 à qui n'a pas l'air d'un navigateur (Accept sans text/html, pas d'Accept-Language…)
//    et n'accorde de toute façon que 4 demandes JSON par heure et par adresse, sauf pass_ip ;
//  - la réponse porte plus que « results » : fiches (infoboxes), réponses directes (answers), corrections,
//    suggestions et moteurs en panne (unresponsive_engines).
// L'adresse est réglée par le propriétaire : elle peut être sur son réseau. Les pages ouvertes par l'IA, jamais (web-guard.js).
import { HttpError } from './errors.js';
import { toDay } from './web-page.js';
import { rankResults, webQuery, RECENCY, clip, snip } from './websearch.js';

const TIMEOUT_MS = 10_000;
const UA = 'Mozilla/5.0 (compatible; agent-base-memory; +https://github.com/gigi74168/agent-base-memory)';
const err = (code, message) => new HttpError(502, code, message, { expose: true });
const LIMITER = 'Le limiteur de ton SearXNG bloque l\'appli (réponse 429). Ajoute l\'adresse IP de l\'appli à pass_ip dans limiter.toml, ou mets « limiter: false » dans settings.yml, puis redémarre SearXNG.';

// v0.20 : un SearXNG protégé par un proxy : en-tête Authorization tiré de ABM_SEARXNG_AUTH (« Bearer … » ou
// « Basic … »), jamais mis dans l'adresse ni renvoyé au navigateur.
function searxAuth(_url, auth) {
  const h = String(auth || process.env.ABM_SEARXNG_AUTH || '').trim();
  return h ? { Authorization: h } : {};
}

// « https://searx.maison/search?q=<query> » (écriture d'autres applis) → l'adresse de base
export const searxBase = (url) => String(url || '').trim().replace(/[?#].*$/, '').replace(/\/+$/, '').replace(/\/search$/, '');

async function ask(url, { signal, fetchImpl = fetch, lang = 'fr', timeout = TIMEOUT_MS, accept = 'application/json,text/html;q=0.9', auth = '' } = {}) {
  const ctrl = new AbortController();
  const stop = () => ctrl.abort();
  if (signal?.aborted) stop();
  signal?.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, timeout);
  try {
    const res = await fetchImpl(url, { signal: ctrl.signal, headers: { 'User-Agent': UA, Accept: accept, 'Accept-Language': /^[a-z]{2}$/.test(lang) ? lang : 'fr', ...searxAuth(url, auth) } });
    return { status: res.status, text: typeof res.text === 'function' ? await res.text() : JSON.stringify(await res.json()) };
  } catch {
    if (signal?.aborted) throw Object.assign(new Error('aborted'), { code: 'aborted' });
    throw err('web_unreachable', 'La recherche web (SearXNG) ne répond pas.');
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
}

const list = (v) => (Array.isArray(v) ? v : []);
const isWeb = (u) => /^https?:\/\//i.test(String(u || ''));

// Réponse JSON de SearXNG → { items, answers, corrections, suggestions, down, engines }.
export function parseSearxng(data) {
  const items = [];
  // les résultats arrivent groupés par genre : le score (place chez chaque moteur, nombre de moteurs) est plus fiable
  const rows = list(data?.results).filter((r) => isWeb(r?.url) && String(r.url).length <= 600);
  if (rows.some((r) => Number(r.score) > 0)) rows.sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0));
  const engines = new Set();
  for (const r of rows) for (const e of list(r.engines).length ? r.engines : [r.engine]) if (e) engines.add(String(e));
  for (const r of rows.slice(0, 40)) {
    const date = toDay(r.publishedDate || r.pubdate);
    items.push({ title: clip(r.title || r.url, 160), url: String(r.url), snippet: snip(r.content, 400), ...(date ? { date } : {}) });
  }
  // une fiche (Wikipédia, Wikidata) : le résumé et ses lignes « nom : valeur »
  const cards = [];
  for (const b of list(data?.infoboxes)) {
    const url = [b?.id, ...list(b?.urls).map((u) => u?.url)].find(isWeb);
    if (!url || !b.infobox) continue;
    const facts = list(b.attributes).filter((a) => a?.label && typeof a.value === 'string').slice(0, 10).map((a) => `${a.label} : ${a.value}`);
    const text = [b.content, facts.join(' ; ')].filter(Boolean).join(' ');
    if (text) cards.push({ title: clip(/wikipedia\.org/.test(url) ? `${b.infobox} (Wikipédia)` : b.infobox, 160), url, snippet: snip(text, 700) });
  }
  // réponse directe (calcul, conversion, météo, définition) : un texte autrefois, un objet aujourd'hui
  const answers = [];
  for (const a of list(data?.answers)) {
    const t = typeof a === 'string' ? a : a?.answer || list(a?.translations).map((x) => x?.text).filter(Boolean).join(', ') || a?.current?.summary || '';
    if (typeof t !== 'string' || !t.trim()) continue;
    if (isWeb(a?.url)) cards.push({ title: clip(`Réponse directe : ${t}`, 160), url: a.url, snippet: snip(t, 500) }); else answers.push(clip(t, 300));
  }
  const words = (v) => list(v).filter((x) => typeof x === 'string').slice(0, 5).map((x) => clip(x, 100));
  return {
    items, cards, answers: answers.slice(0, 3), corrections: words(data?.corrections), suggestions: words(data?.suggestions), engines: [...engines],
    down: list(data?.unresponsive_engines).map((x) => (Array.isArray(x) ? { name: clip(x[0], 40), why: clip(x[1], 80) } : { name: clip(x, 40), why: '' })).filter((x) => x.name),
  };
}

// Une question technique ou en anglais n'a souvent ses réponses qu'en anglais : pas de filtre de langue.
const ENGLISH = /\b(?:how|what|the|with|for|from|error|errors|failed|cannot|not|found|docs?|documentation|api|cli|github|release|changelog|config|install|tutorial|example)\b/i;
const langFor = (q, lang) => (/^[a-z]{2}$/.test(lang) && (lang === 'en' || !ENGLISH.test(q)) ? lang : 'all');

async function query(base, q, { language, recency, site, ...opts }) {
  const params = { q: site ? `${q} site:${site}` : q, format: 'json', language, safesearch: '1',
    // du récent : les moteurs d'actualités en plus (une catégorie absente est ignorée par SearXNG)
    ...(RECENCY[recency] ? { time_range: recency, ...(recency === 'year' ? {} : { categories: 'general,news' }) } : {}) };
  const r = await ask(`${base}/search?${new URLSearchParams(params)}`, opts);
  if (r.status === 403) throw err('web_json_off', 'SearXNG refuse le format JSON : ajoute « json » dans search.formats de son settings.yml.');
  if (r.status === 429) throw err('web_limiter', LIMITER);
  if (r.status < 200 || r.status >= 300) throw err('web_error', `La recherche web a répondu ${r.status}.`);
  let data = null;
  try { data = JSON.parse(r.text); } catch { /* une page de connexion, un proxy… */ }
  if (!data || !Array.isArray(data.results)) throw err('web_not_searxng', 'Cette adresse répond, mais pas comme un SearXNG (page de connexion ou autre service ?).');
  return parseSearxng(data);
}

// Résultats classés ; « extra » porte les réponses directes, corrections et suggestions.
export async function searchWeb(baseUrl, text, { lang = 'auto', recency = '', site = '', max = 5, ...opts } = {}) {
  const q = webQuery(text);
  if (!q) return [];
  const base = searxBase(baseUrl);
  const language = langFor(q, lang);
  const rank = (...got) => rankResults(got.flatMap((g, i) => [{ items: g.items, weight: i ? 0.8 : 1 }, { items: recency ? [] : g.cards, weight: 1.1 }]), q, { recency, site, max: max + (got[0].cards.length ? 1 : 0) });
  const got = [await query(base, q, { language, recency, site, lang, ...opts })];
  let out = rank(...got);
  // presque rien dans sa langue : on regarde dans toutes
  if (out.length < 2 && language !== 'all') {
    try { got.push(await query(base, q, { language: 'all', recency, site, lang, ...opts })); out = rank(...got); } catch (e) { if (e.code === 'aborted') throw e; }
  }
  const last = got.at(-1);
  if (!out.length && !last.answers.length && last.down.length && !last.items.length) {
    throw err('web_engines_down', `SearXNG n'a rien ramené, et signale des moteurs en panne : ${last.down.slice(0, 5).map((d) => `${d.name}${d.why ? ` (${d.why})` : ''}`).join(', ')}.`);
  }
  out.extra = { answers: got[0].answers, corrections: last.corrections, suggestions: last.suggestions };
  return out;
}

// Bouton « Tester la recherche » : ce qui marche, ce qui ne marche pas, et quoi changer.
export async function checkSearxng(url, { lang = 'fr', ...opts } = {}) {
  const base = searxBase(url);
  // réglages publiés par SearXNG lui-même ; facultatif
  const config = ask(`${base}/config`, { lang, timeout: 5000, ...opts }).then((r) => (r.status === 200 ? JSON.parse(r.text) : null)).catch(() => null);
  let got;
  try { got = await query(base, 'Wikipedia', { language: 'all', recency: '', site: '', lang, ...opts }); } catch (e) {
    // 403 : le format JSON coupé, ou un proxy devant ? La page normale de recherche le dit.
    if (e.code === 'web_json_off') {
      const page = await ask(`${base}/`, { lang, timeout: 5000, accept: 'text/html', ...opts }).catch(() => null);
      if (page && (page.status === 401 || page.status === 403)) throw err('web_forbidden', 'Un proxy ou un pare-feu devant SearXNG refuse l\'appli (réponse 403). Donne plutôt son adresse sur ton réseau, par exemple http://searxng:8080.');
    }
    throw e;
  }
  const c = await config;
  const tips = [];
  if (c?.limiter?.enabled) tips.push('Le limiteur est allumé : il n\'accorde que 4 recherches JSON par heure à une adresse. Ajoute l\'adresse IP de l\'appli à pass_ip dans limiter.toml.');
  if (!got.items.length) tips.push('Aucun moteur n\'a répondu : regarde lesquels sont allumés dans les préférences de SearXNG.');
  else if (got.engines.length === 1) tips.push('Un seul moteur répond : allume-en d\'autres dans SearXNG pour des résultats plus sûrs.');
  return { count: rankResults([{ items: got.items }], 'Wikipedia', { max: 40 }).length, first: got.items[0]?.title || '', searxng: { version: clip(c?.version, 40), engines: got.engines.slice(0, 12), down: got.down.slice(0, 12), tips } };
}
