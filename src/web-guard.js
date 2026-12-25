// Ouvrir une page web sans danger pour le réseau de la maison (v0.18.5).
// Le serveur tourne chez l'utilisateur : une page demandée par l'IA ne doit jamais pouvoir atteindre la box,
// le NAS, Home Assistant ou les métadonnées d'un hébergeur (SSRF). Les règles :
//  - http et https seulement, ports 80 et 443, pas d'identifiants dans l'adresse ;
//  - toutes les IP du nom sont vérifiées ; une seule IP privée ou réservée suffit à refuser ;
//  - on se connecte aux IP vérifiées (pas de 2e résolution DNS : pas de « rebinding ») ;
//  - chaque redirection repasse par les mêmes contrôles ;
//  - taille (après décompression), durée, nombre de redirections et type de contenu bornés ;
//  - rien sur l'utilisateur : pas de cookie, de clé, de référent ni de langue, un User-Agent générique.
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import zlib from 'node:zlib';
import { HttpError } from './errors.js';

export const MAX_BYTES = 2 * 1024 * 1024;
export const MAX_REDIRECTS = 5;
export const PAGE_TIMEOUT_MS = 12_000;
const MAX_URL = 2000;
const UA = 'Mozilla/5.0 (compatible; web-reader/1.0)';
const TYPES = /^(?:text\/(?:html|plain|markdown|x-markdown|xml)|application\/(?:xhtml\+xml|json|ld\+json|xml|rss\+xml|atom\+xml))$/;

const err = (code, message) => new HttpError(502, code, message, { expose: true });
const blocked = () => err('page_blocked', 'Adresse refusée : elle mène à un réseau privé ou réservé.');
const aborted = () => Object.assign(new Error('aborted'), { code: 'aborted' });

// ---------- adresses IP ----------
const V4 = new net.BlockList();
for (const [ip, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
  ['168.63.129.16', 32], // service interne d'Azure, sur une IP d'apparence publique
]) V4.addSubnet(ip, bits, 'ipv4');
// IPv6 : seules les adresses publiques (2000::/3) passent, moins les plages réservées et celles qui
// cachent une IPv4 (6to4, Teredo). ::1, fc00::/7, fe80::/10, ff00::/8, ::ffff:a.b.c.d et 64:ff9b:: n'y sont pas.
const V6_PUBLIC = new net.BlockList();
V6_PUBLIC.addSubnet('2000::', 3, 'ipv6');
const V6_RESERVED = new net.BlockList();
for (const [ip, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) V6_RESERVED.addSubnet(ip, bits, 'ipv6');

// Les réseaux où la machine est branchée. En IPv6, les appareils de la maison ont une adresse publique :
// on refuse tout le bloc /56 de la connexion. Seulement pour les adresses publiques : ::1 élargi à /56 couvrirait
// ::ffff:0:0/96, donc toutes les IPv4 (le reste de l'IPv6 est déjà refusé plus haut).
let own = { at: 0, list: null };
export function networksOf(interfaces) {
  const list = new net.BlockList();
  for (const i of Object.values(interfaces).flat()) {
    if (!i?.cidr) continue;
    const bits = Number(i.cidr.split('/')[1]);
    try {
      if (i.family === 'IPv6') { if (V6_PUBLIC.check(i.address, 'ipv6')) list.addSubnet(i.address, Math.min(bits, 56), 'ipv6'); } else list.addSubnet(i.address, Math.max(bits, 8), 'ipv4');
    } catch { /* interface illisible : les plages ci-dessus suffisent */ }
  }
  return list;
}
function ownNetworks() {
  if (!own.list || Date.now() - own.at >= 60_000) own = { at: Date.now(), list: networksOf(os.networkInterfaces()) };
  return own.list;
}

export function isBlockedIp(ip) {
  const s = String(ip || '').replace(/^\[|\]$/g, '');
  const v = net.isIP(s);
  if (v === 4) return V4.check(s, 'ipv4') || ownNetworks().check(s, 'ipv4');
  if (v !== 6 || s.includes('%')) return true;
  return !V6_PUBLIC.check(s, 'ipv6') || V6_RESERVED.check(s, 'ipv6') || ownNetworks().check(s, 'ipv6');
}

// ---------- adresse de la page ----------
// Renvoie un objet URL, ou lève une erreur. Les écritures détournées (http://2130706433, 0x7f.1…)
// sont remises en forme par URL avant le contrôle.
export function checkUrl(input) {
  let u;
  try { u = input instanceof URL ? input : new URL(String(input || '').trim()); } catch { throw err('page_bad_url', 'Adresse de page invalide.'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw err('page_bad_url', 'Seules les adresses http et https peuvent être ouvertes.');
  if (u.username || u.password) throw err('page_bad_url', 'Adresse refusée : elle contient des identifiants.');
  if (u.port && u.port !== '80' && u.port !== '443') throw err('page_blocked', 'Adresse refusée : port inhabituel.');
  if (u.href.length > MAX_URL) throw err('page_bad_url', 'Adresse de page trop longue.');
  const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (net.isIP(host)) { if (isBlockedIp(host)) throw blocked(); } else if (!host.includes('.') || /\.(?:localhost|local|localdomain|internal|intranet|lan|home|corp|arpa|test|invalid|onion)$/i.test(host)) throw blocked();
  return u;
}

// Toutes les IP du nom, vérifiées. resolve : pour les tests.
export async function resolveSafe(hostname, { resolve = (h) => dns.lookup(h, { all: true, verbatim: true }) } = {}) {
  const host = hostname.replace(/^\[|\]$/g, '');
  const kind = net.isIP(host);
  let list;
  if (kind) list = [{ address: host, family: kind }];
  else { try { list = await resolve(host); } catch { throw err('page_unreachable', 'Site introuvable.'); } }
  if (!list?.length) throw err('page_unreachable', 'Site introuvable.');
  if (list.some((a) => isBlockedIp(a.address))) throw blocked();
  return list.map((a) => ({ address: a.address, family: net.isIP(a.address) }));
}

// « lookup » donné à la connexion : il ne rend que les IP déjà vérifiées, sans refaire de DNS.
export const pinnedLookup = (addrs) => (_host, opts, cb) => {
  if (typeof opts === 'function') { cb = opts; opts = {}; }
  if (opts?.all) return cb(null, addrs);
  return cb(null, addrs[0].address, addrs[0].family);
};

// Tests seulement : les sites en « .example » (un domaine réservé, qui n'existe pas) sont servis par un
// faux serveur local. Aucun autre nom n'est concerné.
const fakeFor = (u) => (process.env.ABM_WEB_PAGE_FAKE && /\.example$/.test(u.hostname) ? new URL(process.env.ABM_WEB_PAGE_FAKE) : null);

// ---------- lecture ----------
function request(u, addrs, signal) {
  const fake = fakeFor(u);
  const mod = u.protocol === 'https:' && !fake ? https : http;
  return new Promise((ok, ko) => {
    const req = mod.request({
      method: 'GET', agent: false, signal,
      hostname: u.hostname.replace(/^\[|\]$/g, ''), port: fake ? fake.port : u.port || (u.protocol === 'https:' ? 443 : 80),
      path: `${u.pathname}${u.search}`, lookup: pinnedLookup(addrs), maxHeaderSize: 32 * 1024,
      headers: { Host: u.host, 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,application/json;q=0.8,*/*;q=0.1', 'Accept-Encoding': 'gzip, deflate, br' },
    }, ok);
    req.on('error', ko);
    req.end();
  });
}

// Corps décompressé, coupé à max octets (une petite archive qui gonfle est arrêtée elle aussi).
function readBody(res, max, signal) {
  const enc = String(res.headers['content-encoding'] || '').trim().toLowerCase();
  let src = res;
  if (enc === 'gzip' || enc === 'x-gzip' || enc === 'deflate') src = res.pipe(zlib.createUnzip());
  else if (enc === 'br') src = res.pipe(zlib.createBrotliDecompress());
  else if (enc && enc !== 'identity') { res.destroy(); throw err('page_type', 'Page illisible : compression inconnue.'); }
  return new Promise((ok, ko) => {
    const parts = [];
    let size = 0;
    let ended = false;
    const finish = (fn, v) => { if (ended) return; ended = true; signal.removeEventListener('abort', stop); fn(v); res.destroy(); if (src !== res) src.destroy(); };
    const stop = () => finish(ko, aborted());
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) return stop();
    src.on('data', (c) => {
      if (ended) return;
      parts.push(c.subarray(0, max - size));
      size += c.length;
      if (size >= max) finish(ok, { data: Buffer.concat(parts), cut: true });
    });
    src.on('end', () => finish(ok, { data: Buffer.concat(parts), cut: false }));
    src.on('error', (e) => finish(ko, e));
    res.on('error', (e) => finish(ko, e));
    res.on('aborted', () => finish(ko, new Error('coupé')));
  });
}

// Jeu de caractères : la marque en tête du fichier, l'en-tête HTTP, la balise meta, puis les octets eux-mêmes.
// Les vieilles pages n'annoncent rien, ou annoncent faux : un texte qui n'est pas de l'UTF-8 valable est du windows-1252.
export function decode(data, type) {
  const bom = data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf ? 'utf-8' : data[0] === 0xff && data[1] === 0xfe ? 'utf-16le' : data[0] === 0xfe && data[1] === 0xff ? 'utf-16be' : '';
  let cs = bom || String(type).match(/charset=["']?([\w-]+)/i)?.[1];
  if (!cs && /html|xml/i.test(type)) cs = data.subarray(0, 4096).toString('latin1').match(/<(?:meta|\?xml)[^>]{0,300}?(?:charset|encoding)\s*=\s*["']?\s*([\w-]+)/i)?.[1];
  let dec = null;
  try { dec = new TextDecoder(cs || 'utf-8', { fatal: true }); } catch { /* nom inconnu */ }
  if (!dec || dec.encoding === 'utf-8') {
    // stream : une page coupée au milieu d'une lettre reste de l'UTF-8
    try { return new TextDecoder('utf-8', { fatal: true }).decode(data, { stream: true }); } catch { /* pas de l'UTF-8 */ }
    // quelques octets abîmés dans une vraie page UTF-8 ne changent pas tout
    const text = new TextDecoder().decode(data);
    const bad = text.split('\ufffd').length - 1;
    const good = (text.match(/[\u0080-\ufffc]/g) || []).length;
    return good > 3 * bad ? text : new TextDecoder('windows-1252').decode(data);
  }
  return new TextDecoder(dec.encoding).decode(data);
}

// Ouvre une page : { url (après redirections), type, text, cut }.
export async function fetchPage(input, { signal, resolve, maxBytes = MAX_BYTES, timeout = PAGE_TIMEOUT_MS } = {}) {
  if (signal?.aborted) throw aborted();
  const ctrl = new AbortController();
  const stop = () => ctrl.abort();
  signal?.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, timeout); // pour tout : DNS, redirections et lecture
  // une attente (le DNS surtout) que l'arrêt interrompt
  const race = (p) => new Promise((ok, ko) => {
    const cut = () => ko(aborted());
    if (ctrl.signal.aborted) cut();
    ctrl.signal.addEventListener('abort', cut, { once: true });
    p.then(ok, ko).finally(() => ctrl.signal.removeEventListener('abort', cut));
  });
  try {
    let u = checkUrl(input);
    for (let hop = 0; ; hop++) {
      const fake = fakeFor(u);
      const addrs = fake ? [{ address: fake.hostname, family: 4 }] : await race(resolveSafe(u.hostname, { resolve }));
      const res = await request(u, addrs, ctrl.signal);
      const loc = res.headers.location;
      if (res.statusCode >= 300 && res.statusCode < 400 && loc) {
        res.destroy();
        if (hop >= MAX_REDIRECTS) throw err('page_redirects', 'Trop de redirections.');
        let next;
        try { next = new URL(loc, u); } catch { throw err('page_bad_url', 'Adresse de page invalide.'); }
        u = checkUrl(next);
        continue;
      }
      if (res.statusCode !== 200) { res.destroy(); throw err('page_status', `La page a répondu ${res.statusCode}.`); }
      const type = String(res.headers['content-type'] || 'text/html').toLowerCase();
      const mime = type.split(';')[0].trim();
      if (!TYPES.test(mime)) { res.destroy(); throw err('page_type', mime === 'application/pdf' ? 'C\'est un PDF : je ne sais lire que les pages web.' : `Ce n'est pas une page de texte (${mime.slice(0, 60)}).`); }
      const { data, cut } = await readBody(res, maxBytes, ctrl.signal);
      u.hash = '';
      return { url: u.href, type: mime, text: decode(data, type), cut };
    }
  } catch (e) {
    if (signal?.aborted) throw aborted();
    if (ctrl.signal.aborted) throw err('page_timeout', 'La page met trop de temps à répondre.');
    if (e instanceof HttpError) throw e;
    throw err('page_unreachable', 'La page ne répond pas.');
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
}

// ---------- adresse d'un service réglé par le propriétaire (v0.20) ----------
// L'IA (Ollama, llama.cpp…) et SearXNG tournent souvent sur le réseau de la maison : ces adresses-là restent
// permises. On refuse seulement ce qui ne sert jamais à ça et vise les secrets d'un hébergeur : les métadonnées
// cloud (169.254.0.0/16, fe80::/10, fd00:ec2::254, 168.63.129.16, metadata.google.internal…), 0.0.0.0, la diffusion
// et les identifiants dans l'adresse.
const META_V4 = new net.BlockList();
for (const [ip, bits] of [['169.254.0.0', 16], ['0.0.0.0', 8], ['224.0.0.0', 4], ['240.0.0.0', 4], ['168.63.129.16', 32], ['100.100.100.200', 32]]) META_V4.addSubnet(ip, bits, 'ipv4');
const META_V6 = new net.BlockList();
for (const [ip, bits] of [['fe80::', 10], ['ff00::', 8], ['fd00:ec2::254', 128], ['::', 128]]) META_V6.addSubnet(ip, bits, 'ipv6');
const META_HOSTS = /^(?:metadata(?:\.google\.internal)?|metadata\.azure\.com|instance-data(?:\.ec2\.internal)?)$/i;

// v0.20 : une adresse IPv6 qui porte une IPv4 (::ffff:a9fe:a9fe, ::a9fe:a9fe, 64:ff9b::…) → cette IPv4
function embeddedV4(s) {
  if (net.isIP(s) !== 6) return null;
  let [head, tail = ''] = s.toLowerCase().split('::');
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  const conv = (str) => str ? str.split(':').flatMap((g) => (g.includes('.') ? (() => { const b = g.split('.').map(Number); return [((b[0] << 8) | b[1]).toString(16), ((b[2] << 8) | b[3]).toString(16)]; })() : [g])) : [];
  const h = conv(head); const t = conv(tail);
  const groups = s.includes('::') ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h;
  if (groups.length !== 8) return dotted ? dotted[1] : null;
  const n = groups.map((g) => parseInt(g || '0', 16));
  const mapped = n.slice(0, 5).every((x) => x === 0) && (n[5] === 0xffff || n[5] === 0);
  const nat64 = n[0] === 0x64 && n[1] === 0xff9b && n.slice(2, 6).every((x) => x === 0);
  if (!mapped && !nat64) return null;
  return [n[6] >> 8, n[6] & 255, n[7] >> 8, n[7] & 255].join('.');
}

export function isMetadataIp(ip) {
  let s = String(ip || '').replace(/^\[|\]$/g, '');
  const v4 = embeddedV4(s);
  if (v4 && v4 !== '0.0.0.1') s = v4; // « ::1 » (localhost) reste de l'IPv6
  const v = net.isIP(s);
  if (v === 4) return META_V4.check(s, 'ipv4');
  if (v === 6) return META_V6.check(s, 'ipv6');
  return true;
}

export async function assertServiceUrl(input, { resolve = (h) => dns.lookup(h, { all: true, verbatim: true }) } = {}) {
  const bad = (m) => new HttpError(400, 'bad_url', m);
  let u;
  try { u = new URL(String(input || '').trim()); } catch { throw bad('Adresse invalide : elle doit commencer par http:// ou https://.'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw bad('Adresse invalide : elle doit commencer par http:// ou https://.');
  if (u.username || u.password) throw bad('Adresse refusée : pas d\'identifiants dans l\'adresse (mets la clé dans son champ).');
  const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (META_HOSTS.test(host)) throw bad('Adresse refusée : elle vise les métadonnées de l\'hébergeur.');
  let list;
  if (net.isIP(host)) list = [{ address: host }];
  else { try { list = await resolve(host); } catch { return u; } } // pas encore joignable : le test de connexion le dira
  if (list.some((a) => isMetadataIp(a.address))) throw bad('Adresse refusée : elle vise une adresse réservée (métadonnées de l\'hébergeur, lien local ou diffusion).');
  return u;
}
