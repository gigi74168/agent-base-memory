import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { totp } from '../src/totp.js';

// Tests : jamais de vraie recherche sur internet (Tavily injoignable), DuckDuckGo sans pause.
process.env.ABM_WEB_TAVILY_URL ??= 'http://127.0.0.1:9/search';
process.env.ABM_WEB_KEENABLE_URL ??= 'http://127.0.0.1:9/search';
process.env.ABM_WEB_DDG_GAP_MS ??= '0';
process.env.ABM_WEB_DDG_COOLDOWN_MS ??= '0';

export async function tmpDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'abm-test-'));
}

export const quiet = { log() {}, warn() {}, error() {}, info() {} };

// Démarre l'appli sur un port libre, crée le compte, renvoie des aides pour les requêtes.
export async function startServer({ setup = true, env = {} } = {}) {
  const dataDir = await tmpDir();
  const config = loadConfig({ DATA_DIR: dataDir, SETUP_TOKEN: 'setup-token-test', GIT_HISTORY: 'true', UPDATE_CHECK: 'false', ...env });
  const ctx = await createApp(config, { log: quiet });
  const server = await new Promise((resolve) => { const s = ctx.app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  let secret = null;
  const req = async (method, url, { body, headers = {}, token, raw = false, useCookie = true } = {}) => {
    const h = { ...headers };
    if (token) h.Authorization = `Bearer ${token}`;
    if (useCookie && cookie && !token) { h.Cookie = cookie; h['X-ABM'] ??= '1'; }
    let b = body;
    if (body !== undefined && !Buffer.isBuffer(body) && typeof body !== 'string') { b = JSON.stringify(body); h['Content-Type'] ??= 'application/json'; }
    const res = await fetch(base + url, { method, headers: h, body: b });
    const sets = res.headers.getSetCookie ? res.headers.getSetCookie() : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
    for (const set of sets) {
      if (set.startsWith('abm_session=')) cookie = set.split(';')[0];
      else if (set.startsWith('abm_setup=')) {
        const pair = set.split(';')[0];
        if (pair.length > 'abm_setup='.length) cookie = pair;
      }
    }
    if (raw) return res;
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* pas du JSON */ }
    return { status: res.status, json, text, headers: res.headers };
  };
  const api = {
    base, dataDir, ctx, req,
    get cookie() { return cookie; },
    set cookie(v) { cookie = v; },
    get secret() { return secret; },
    code: (offsetSteps = 0) => totp(secret, { time: Date.now() + offsetSteps * 30000 }),
    async close() { const closed = new Promise((r) => server.close(r)); ctx.close(); server.closeAllConnections?.(); await closed; await fs.rm(dataDir, { recursive: true, force: true }); },
  };
  if (setup) {
    const s = await req('POST', '/api/auth/setup', { body: { username: 'paul', password: 'motdepasse-solide', setupToken: 'setup-token-test' } });
    if (s.status !== 200) throw new Error('setup: ' + s.text);
    secret = s.json.secret;
    const c = await req('POST', '/api/auth/setup/confirm', { body: { code: api.code() } });
    if (c.status !== 200) throw new Error('confirm: ' + c.text);
  }
  return api;
}
