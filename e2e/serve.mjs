// Serveur de test : dossier de données neuf, notes d'exemple, compte créé et session enregistrée pour Playwright.
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { totp } from '../src/totp.js';
import { seed } from './seed.mjs';

const PORT = Number(process.env.E2E_PORT || 3399);
const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'abm-e2e-'));
await seed(dataDir);
const config = loadConfig({ UPDATE_CHECK: 'false', ...process.env, DATA_DIR: dataDir, SETUP_TOKEN: 'e2e-setup', PORT: String(PORT), HOST: '127.0.0.1' });
// Fausses pages web pour l'outil « ouvrir une page » : tous les sites en « .example » mènent ici (v0.18.5).
const pages = http.createServer((req, res) => {
  const vide = req.url.includes('vide');
  setTimeout(() => {
    res.writeHead(req.url.includes('404') ? 404 : 200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><title>Page de ${req.headers.host}</title><meta property="article:published_time" content="2026-11-03"><nav>Menu du site</nav><article><h1>Page de ${req.headers.host}</h1>${vide ? '' : `<p>${'Le taux est de 1,5 % depuis le 1er août. '.repeat(12)}</p>`}</article>`);
  }, 350);
});
await new Promise((r) => pages.listen(0, '127.0.0.1', r));
process.env.ABM_WEB_PAGE_FAKE = `http://127.0.0.1:${pages.address().port}`;
const quiet = { log() {}, info() {}, warn: console.warn, error: console.error };
const ctx = await createApp(config, { log: quiet });
await fs.rm('e2e/.auth', { recursive: true, force: true });
// on crée le compte sur un port temporaire, puis on ouvre le vrai port : Playwright ne démarre qu'une fois tout prêt
const tmp = ctx.app.listen(0, '127.0.0.1');
await new Promise((r) => tmp.once('listening', r));
const tmpBase = `http://127.0.0.1:${tmp.address().port}`;
const base = `http://127.0.0.1:${PORT}`;
const post = (url, body, extraHeaders = {}) => fetch(tmpBase + url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ABM': '1', ...extraHeaders }, body: JSON.stringify(body) });
const sr = await post('/api/auth/setup', { username: 'paul', password: 'motdepasse-e2e', setupToken: 'e2e-setup' });
const setupCookie = (sr.headers.getSetCookie?.() || []).find((x) => x.startsWith('abm_setup='))?.split(';')[0] || '';
const s = await sr.json();
const c = await post('/api/auth/setup/confirm', { code: totp(s.secret) }, setupCookie ? { Cookie: setupCookie } : {});
const sessionSet = (c.headers.getSetCookie?.() || []).find((x) => x.startsWith('abm_session='));
if (!sessionSet) throw new Error(`setup/confirm failed (${c.status}): ${await c.text()}`);
const cookie = sessionSet.split(';')[0].split('=');
await fs.mkdir('e2e/.auth', { recursive: true });
await fs.writeFile('e2e/.auth/state.json', JSON.stringify({
  cookies: [{ name: cookie[0], value: cookie.slice(1).join('='), domain: '127.0.0.1', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' }],
  origins: [],
}));
await fs.writeFile('e2e/.auth/info.json', JSON.stringify({ secret: s.secret, dataDir, username: 'paul', password: 'motdepasse-e2e' }));
tmp.close();
const server = ctx.app.listen(PORT, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
console.log(`serveur e2e prêt sur ${base} (données : ${dataDir})`);
const stop = async () => { server.close(); ctx.close(); await fs.rm(dataDir, { recursive: true, force: true }); process.exit(0); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
