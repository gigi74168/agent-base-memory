// v0.3 : modèles de structure, tunnel Cloudflare réglé depuis l'appli, traductions complètes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, tmpDir } from './helpers.js';
import { buildTemplate, TEMPLATES, LANGS } from '../src/templates.js';
import { parseTunnelToken, Tunnel } from '../src/tunnel.js';
import { langOf, tr, PAGE_KEYS } from '../src/i18n.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fakeToken = () => Buffer.from(JSON.stringify({ a: 'a'.repeat(32), t: '6ff42ae2-765d-4adf-8112-31c55c1551ef', s: 'c2VjcmV0LXNlY3JldC1zZWNyZXQtc2VjcmV0LXNlY3JldA==' })).toString('base64');

// Faux cloudflared : note s'il a reçu le jeton par l'environnement, puis annonce la connexion.
async function fakeCloudflared() {
  const dir = await tmpDir();
  const bin = path.join(dir, 'cloudflared');
  await fs.writeFile(bin, `#!/bin/sh\necho "args=$*" > "${dir}/seen"\n[ -n "$TUNNEL_TOKEN" ] && echo "token=yes" >> "${dir}/seen"\necho "2026-12-16T10:00:00Z INF Registered tunnel connection connIndex=0"\nexec sleep 30\n`, { mode: 0o755 });
  return { dir, bin };
}

test('chaque modèle existe dans toutes les langues et ne contient pas de secret', () => {
  for (const { id } of TEMPLATES) {
    for (const lang of LANGS) {
      const t = buildTemplate(id, lang, '2026-12-16');
      assert.ok(t, `${id}/${lang}`);
      for (const [file, content] of Object.entries(t.files)) {
        assert.ok(file.endsWith('.md'), file);
        assert.ok(content.startsWith('# '), `${id}/${lang}/${file}`);
      }
    }
  }
  const agent = buildTemplate('agent', 'fr', '2026-12-16');
  assert.ok(agent.files['memory/core.md']);
  assert.ok(agent.files['memory/journal/2026-12-16.md']);
  assert.ok(agent.files['memory/facts/infra.md']);
  assert.deepEqual(buildTemplate('empty', 'fr'), { folders: [], files: {} });
  assert.equal(buildTemplate('inconnu', 'fr'), null);
});

test('appliquer un modèle crée ce qui manque sans rien remplacer', async () => {
  const s = await startServer();
  try {
    const list = await s.req('GET', '/api/v1/templates');
    assert.equal(list.status, 200);
    assert.ok(list.json.templates.some((t) => t.id === 'agent'));

    await s.req('PUT', '/api/v1/notes/memory/core.md', { body: { content: '# À moi\n\nmon texte' } });
    const r = await s.req('POST', '/api/v1/templates/agent/apply', { body: { lang: 'en', today: '2026-12-16' } });
    assert.equal(r.status, 200, r.text);
    assert.ok(r.json.skipped.includes('memory/core.md'));
    assert.ok(r.json.files.includes('memory/facts/preferences.md'));
    assert.ok(r.json.folders.includes('memory/inbox'));
    const core = await s.req('GET', '/api/v1/notes/memory/core.md');
    assert.match(core.json.content, /mon texte/);
    const pref = await s.req('GET', '/api/v1/notes/memory/facts/preferences.md');
    assert.match(pref.json.content, /^# Preferences/);
    const folders = await s.req('GET', '/api/v1/folders');
    assert.ok(folders.json.folders.includes('memory/archive'), 'les dossiers vides existent');

    const again = await s.req('POST', '/api/v1/templates/agent/apply', { body: { lang: 'fr', today: '2026-12-16' } });
    assert.equal(again.json.files.length, 0);
    assert.equal((await s.req('POST', '/api/v1/templates/nope/apply', { body: {} })).status, 404);

    // un agent ne peut pas changer la structure
    const tok = await s.req('POST', '/api/v1/tokens', { body: { name: 'claude', scope: 'write' } });
    const denied = await s.req('POST', '/api/v1/templates/para/apply', { token: tok.json.token, body: {} });
    assert.equal(denied.status, 403);
  } finally { await s.close(); }
});

test('avant le compte, le statut dit combien de notes existent déjà', async () => {
  const s = await startServer({ setup: false });
  try {
    await fs.writeFile(path.join(s.dataDir, 'deja.md'), '# Déjà là\n');
    await s.ctx.store.scan();
    const st = await s.req('GET', '/api/auth/status');
    assert.equal(st.json.configured, false);
    assert.equal(st.json.notes, 1);
  } finally { await s.close(); }
});

test('jeton de tunnel : format vérifié', () => {
  assert.ok(parseTunnelToken(fakeToken()));
  assert.ok(parseTunnelToken(`cloudflared service install ${fakeToken()}`), 'la commande copiée entière marche aussi');
  assert.equal(parseTunnelToken('abc'), null);
  assert.equal(parseTunnelToken(Buffer.from(JSON.stringify({ a: 'x', t: 'y' })).toString('base64').padEnd(80, 'A')), null);
});

test('tunnel réglé depuis l\'appli : jeton gardé en 600, jamais renvoyé, cloudflared lancé avec', async () => {
  const fake = await fakeCloudflared();
  const prev = process.env.CLOUDFLARED_BIN;
  process.env.CLOUDFLARED_BIN = fake.bin;
  const s = await startServer();
  try {
    let st = await s.req('GET', '/api/v1/tunnel');
    assert.equal(st.json.configured, false);
    assert.equal(st.json.available, true);
    assert.equal((await s.req('PUT', '/api/v1/tunnel', { body: { token: 'pas-un-jeton' } })).status, 400);

    const put = await s.req('PUT', '/api/v1/tunnel', { body: { token: fakeToken() } });
    assert.equal(put.status, 200, put.text);
    assert.ok(!put.text.includes(fakeToken()), 'le jeton ne ressort jamais');
    const file = path.join(s.dataDir, '.agent-base-memory', 'tunnel.token');
    assert.equal((await fs.stat(file)).mode & 0o777, 0o600);

    for (let i = 0; i < 40 && st.json.state !== 'connected'; i++) { await wait(100); st = await s.req('GET', '/api/v1/tunnel'); }
    assert.equal(st.json.state, 'connected');
    assert.ok(!st.text.includes(fakeToken()));
    const seen = await fs.readFile(path.join(fake.dir, 'seen'), 'utf8');
    assert.match(seen, /token=yes/);
    assert.ok(!seen.includes(fakeToken()), 'pas de jeton dans la ligne de commande');

    const tok = await s.req('POST', '/api/v1/tokens', { body: { name: 'claude', scope: 'write' } });
    assert.equal((await s.req('GET', '/api/v1/tunnel', { token: tok.json.token })).status, 403);

    const del = await s.req('DELETE', '/api/v1/tunnel');
    assert.equal(del.json.configured, false);
    await assert.rejects(fs.stat(file));
  } finally {
    await s.close();
    if (prev === undefined) delete process.env.CLOUDFLARED_BIN; else process.env.CLOUDFLARED_BIN = prev;
    await fs.rm(fake.dir, { recursive: true, force: true });
  }
});

test('tunnel lancé par le compose : l\'appli ne le touche pas', async () => {
  const dir = await tmpDir();
  const t = new Tunnel({ appDir: dir, managedByEnv: true });
  await t.init();
  assert.equal(t.status().source, 'env');
  await assert.rejects(t.setToken(fakeToken()), /TUNNEL_TOKEN/);
  await fs.rm(dir, { recursive: true, force: true });
});

test('pages du serveur : langue du cookie, sinon du navigateur, sinon anglais', () => {
  const req = (h) => ({ get: (k) => h[k.toLowerCase()] });
  assert.equal(langOf(req({ cookie: 'abm-lang=it; x=1' })), 'it');
  assert.equal(langOf(req({ 'accept-language': 'de-DE,ru;q=0.8,fr;q=0.5' })), 'ru');
  assert.equal(langOf(req({})), 'en');
  assert.equal(tr('es', 'Autoriser {name} ?', { name: 'Claude' }), '¿Permitir Claude?');
  for (const k of PAGE_KEYS) for (const l of ['en', 'es', 'it', 'ru']) assert.notEqual(tr(l, k), k, `${l}: ${k}`);
});

test('traductions : chaque texte de l\'interface existe dans les 4 langues', async () => {
  const root = path.resolve(here, '../public/js');
  const files = [];
  const walk = async (d) => {
    for (const e of await fs.readdir(d, { withFileTypes: true })) {
      if (e.isDirectory()) { if (e.name !== 'i18n' && e.name !== 'vendor') await walk(path.join(d, e.name)); } else if (e.name.endsWith('.js')) files.push(path.join(d, e.name));
    }
  };
  await walk(root);
  const keys = new Set();
  const re = /\bT\(\s*('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/g;
  for (const f of files) {
    const src = await fs.readFile(f, 'utf8');
    for (const m of src.matchAll(re)) keys.add(m[1].slice(1, -1).replace(/\\(['"\\])/g, '$1').replace(/\\n/g, '\n'));
  }
  assert.ok(keys.size > 300, `textes trouvés : ${keys.size}`);
  for (const lang of ['en', 'es', 'it', 'ru']) {
    const dict = (await import(`../public/js/i18n/${lang}.js`)).default;
    const missing = [...keys].filter((k) => typeof dict[k] !== 'string');
    assert.deepEqual(missing, [], `${lang} : textes sans traduction`);
    for (const [k, v] of Object.entries(dict)) {
      const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
      assert.equal(vars(v), vars(k), `${lang} : variables différentes pour « ${k} »`);
    }
  }
});
