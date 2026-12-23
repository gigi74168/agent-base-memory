// Tests de régression P0 sécurité : CAN-SEC-01, CAN-SEC-02, CAN-SEC-03, CAN-SEC-05.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { startServer, tmpDir, quiet } from './helpers.js';
import { totp } from '../src/totp.js';
import { StatsStore } from '../src/stats.js';
import { AuthStore } from '../src/auth.js';

// PNG 1x1 valide
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const SVG_OK = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>');

async function invite(s, username) {
  const inv = await s.req('POST', '/api/v1/members', { body: { username } });
  assert.equal(inv.status, 201, inv.text);
  const token = inv.json.invite;
  const st = await s.req('POST', '/api/auth/invite', { useCookie: false, body: { token, password: `mot-de-passe-${username}` } });
  const res = await fetch(`${s.base}/api/auth/invite/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, code: totp(st.json.secret) }),
  });
  assert.equal(res.status, 200);
  return { id: inv.json.id, cookie: res.headers.getSetCookie().find((c) => c.startsWith('abm_session=')).split(';')[0] };
}
const as = (cookie, extra = '') => ({ useCookie: false, headers: { Cookie: cookie + extra, 'X-ABM': '1' } });

async function mcpCall(s, token, method, params = {}, endpoint = '/mcp') {
  const res = await fetch(`${s.base}${endpoint}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return { status: res.status, json: await res.json() };
}

// Stubs minimaux pour importer public/js/editors/slides.js sous Node
async function loadSlidesModule() {
  const prevStorage = globalThis.localStorage;
  const prevDoc = globalThis.document;
  const prevNav = globalThis.navigator;
  const prevNode = globalThis.Node;
  class FakeNode {}
  if (!globalThis.Node) globalThis.Node = FakeNode;
  if (!globalThis.localStorage) {
    globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  }
  const makeEl = (tag) => {
    const clsSet = new Set();
    const el = Object.create(globalThis.Node.prototype);
    Object.assign(el, {
      tagName: String(tag).toUpperCase(),
      classList: {
        add(...cs) { cs.forEach((c) => clsSet.add(c)); },
        contains(c) { return clsSet.has(c); },
      },
      style: { setProperty() {} },
      dataset: {},
      children: [],
      attrs: {},
      textContent: '',
      setAttribute(k, v) {
        this.attrs[k] = v;
        if (k === 'class') this.className = v;
      },
      getAttribute(k) { return this.attrs[k] ?? null; },
      append(...nodes) { this.children.push(...nodes.filter((n) => n != null)); },
      replaceChildren(...nodes) { this.children = nodes.filter((n) => n != null); },
      addEventListener(type, fn) { this[`on${type}`] = fn; },
      querySelector(sel) { return sel === 'button' ? this.children.find((c) => c?.tagName === 'BUTTON') || null : null; },
    });
    Object.defineProperty(el, 'className', {
      get: () => [...clsSet].join(' '),
      set: (v) => { clsSet.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => clsSet.add(c)); },
    });
    return el;
  };
  if (!globalThis.document) {
    globalThis.document = {
      documentElement: { lang: 'fr' },
      createElement: makeEl,
      createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }),
      createDocumentFragment: () => makeEl('fragment'),
    };
  }
  if (!globalThis.navigator) {
    Object.defineProperty(globalThis, 'navigator', { value: { language: 'fr' }, configurable: true });
  }
  const mod = await import('../public/js/editors/slides.js');
  const cleanup = () => {
    if (prevStorage === undefined) delete globalThis.localStorage;
    if (prevDoc === undefined) delete globalThis.document;
    if (prevNav === undefined) delete globalThis.navigator;
    if (prevNode === undefined) delete globalThis.Node;
  };
  return { ...mod, cleanup };
}

// Parseur HTML minimal pour tester inlineFiles() sans DOMParser natif dans Node
function makeFakeParser() {
  return (html) => {
    const imgs = [];
    const re = /<img\b([^>]*?)>/gi;
    let m;
    while ((m = re.exec(html))) {
      const full = m[0];
      const srcM = /\bsrc\s*=\s*("([^"]*)"|'([^']*)')/i.exec(m[1]);
      if (!srcM) continue;
      imgs.push({
        raw: full,
        src: srcM[2] ?? srcM[3] ?? '',
        replaced: null,
        getAttribute(k) { return k === 'src' ? (this.replaced ?? this.src) : null; },
        setAttribute(k, v) { if (k === 'src') this.replaced = v; },
      });
    }
    return {
      querySelectorAll: (sel) => (sel === 'img[src]' ? imgs : []),
      documentElement: {
        get outerHTML() {
          let out = html;
          for (const img of imgs) {
            if (img.replaced != null) {
              const next = img.raw.replace(/\bsrc\s*=\s*("[^"]*"|'[^']*')/i, `src="${img.replaced}"`);
              out = out.replace(img.raw, next);
            }
          }
          return out;
        },
      },
    };
  };
}

// ==================== CAN-SEC-01 ====================

test('CAN-SEC-01 : ?note=&link= restreint aux images embarquées, jamais celles ajoutées par un visiteur (share + grant)', async () => {
  const s = await startServer();
  try {
    const store = s.ctx.store;
    // Fichiers hors partage et dans le partage
    await store.saveFile({ path: 'attachments/pic.png', data: PNG_1X1, overwrite: true });
    await store.saveFile({ path: 'attachments/private-img.png', data: PNG_1X1, overwrite: true });
    await store.saveFile({ path: 'attachments/icon.svg', data: SVG_OK, overwrite: true });
    await store.saveFile({ path: 'private/secret.json', data: Buffer.from('{"secret":true}'), overwrite: true });
    await store.saveFile({ path: 'private/taxes.pdf', data: Buffer.from('%PDF-1.4\nsecret'), overwrite: true });
    await store.saveFile({ path: 'private/page.html', data: Buffer.from('<h1>secret</h1>'), overwrite: true });
    await store.saveFile({ path: 'shared-dir/local.svg', data: SVG_OK, overwrite: true });
    await store.saveFile({ path: 'shared-dir/data.csv', data: Buffer.from('a,b\n1,2\n'), overwrite: true });

    const noteContent = [
      '# Note partagée',
      '![[pic.png]]',
      '![[icon.svg]]',
      '![[taxes.pdf]]',
      '[[private-img.png]]',
      'Mention simple: private-img.png',
      'Mention JSON: secret.json',
      'Mention HTML: page.html',
      '```',
      '![[private-img.png]]',
      '```',
    ].join('\n');
    await s.req('PUT', '/api/v1/notes/shared-dir/Doc.md', { body: { content: noteContent } });

    // Partage de dossier en mode edit
    const sh = await s.req('POST', '/api/v1/shares', { body: { path: 'shared-dir', type: 'folder', mode: 'edit', pin: '1234' } });
    assert.equal(sh.status, 201, sh.text);
    const sid = sh.json.id;

    // Connexion visiteur
    const login = await fetch(`${s.base}/api/share/${sid}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ABM': '1' },
      body: JSON.stringify({ name: 'Eve', pin: '1234' }),
    });
    assert.equal(login.status, 200);
    const sCookie = login.headers.getSetCookie().find((c) => c.startsWith(`abm_share_${sid}=`)).split(';')[0];
    const asVis = { useCookie: false, headers: { Cookie: sCookie, 'X-ABM': '1' } };

    // 1. PNG matriciel embarqué hors partage -> 200
    assert.equal((await s.req('GET', `/api/share/${sid}/raw?note=Doc.md&link=pic.png`, asVis)).status, 200);
    // 2. Fichiers non-image -> 404 (même embarqué en ![[taxes.pdf]])
    assert.equal((await s.req('GET', `/api/share/${sid}/raw?note=Doc.md&link=taxes.pdf`, asVis)).status, 404);
    assert.equal((await s.req('GET', `/api/share/${sid}/raw?note=Doc.md&link=secret.json`, asVis)).status, 404);
    assert.equal((await s.req('GET', `/api/share/${sid}/raw?note=Doc.md&link=page.html`, asVis)).status, 404);
    // 3. SVG embarqué hors partage -> 200 (servi sans script : CSP sandbox) ; SVG dans le partage via ?path= -> 200 ; CSV dans le partage via ?path= -> 200
    assert.equal((await s.req('GET', `/api/share/${sid}/raw?note=Doc.md&link=icon.svg`, asVis)).status, 200);
    assert.equal((await s.req('GET', `/api/share/${sid}/raw?path=local.svg`, asVis)).status, 200);
    assert.equal((await s.req('GET', `/api/share/${sid}/raw?path=data.csv`, asVis)).status, 200);
    // 4. Image non embarquée (texte brut, [[lien]], bloc de code) -> 404
    assert.equal((await s.req('GET', `/api/share/${sid}/raw?note=Doc.md&link=private-img.png`, asVis)).status, 404);

    // 5. Le visiteur injecte ![[private-img.png]] via PUT /:id/note -> toujours 404 (liste figée)
    const injected = await s.req('PUT', `/api/share/${sid}/note?path=Doc.md`, {
      ...asVis,
      body: { content: `${noteContent}\n![[private-img.png]]\n` },
    });
    assert.equal(injected.status, 200, injected.text);
    assert.equal((await s.req('GET', `/api/share/${sid}/raw?note=Doc.md&link=private-img.png`, asVis)).status, 404);

    // 6. Le propriétaire repasse en read puis effectue des PATCH ordinaires (unlock, pin, expiresAt) -> NE bénit JAMAIS l'image injectée
    assert.equal((await s.req('PATCH', `/api/v1/shares/${sid}`, { body: { mode: 'read' } })).status, 200);
    assert.equal((await s.req('GET', `/api/share/${sid}/raw?note=Doc.md&link=private-img.png`, asVis)).status, 404);
    assert.equal((await s.req('PATCH', `/api/v1/shares/${sid}`, { body: { unlock: true } })).status, 200);
    assert.equal((await s.req('GET', `/api/share/${sid}/raw?note=Doc.md&link=private-img.png`, asVis)).status, 404);
    assert.equal((await s.req('PATCH', `/api/v1/shares/${sid}`, { body: { pin: '9999' } })).status, 200);
    // Après changement de PIN, le visiteur doit se reconnecter avec le nouveau PIN
    const login2 = await fetch(`${s.base}/api/share/${sid}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ABM': '1' },
      body: JSON.stringify({ name: 'Eve', pin: '9999' }),
    });
    assert.equal(login2.status, 200);
    const sCookie2 = login2.headers.getSetCookie().find((c) => c.startsWith(`abm_share_${sid}=`)).split(';')[0];
    const asVis2 = { useCookie: false, headers: { Cookie: sCookie2, 'X-ABM': '1' } };
    assert.equal((await s.req('GET', `/api/share/${sid}/raw?note=Doc.md&link=private-img.png`, asVis2)).status, 404);
    assert.equal((await s.req('PATCH', `/api/v1/shares/${sid}`, { body: { expiresAt: null } })).status, 200);
    assert.equal((await s.req('GET', `/api/share/${sid}/raw?note=Doc.md&link=private-img.png`, asVis2)).status, 404);

    // 7. Refresh explicite côté propriétaire autorise alors l'image
    const refreshed = await s.req('PATCH', `/api/v1/shares/${sid}`, { body: { refreshAttachments: true } });
    assert.equal(refreshed.status, 200);
    assert.equal((await s.req('GET', `/api/share/${sid}/raw?note=Doc.md&link=private-img.png`, asVis2)).status, 200);

    // 8. followMove met à jour attachments
    await store.moveFile('attachments/pic.png', 'attachments/pic-renamed.png');
    await s.req('PUT', '/api/v1/notes/shared-dir/Doc.md', { body: { content: '# Note\n![[pic-renamed.png]]\n' } });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal((await s.req('GET', `/api/share/${sid}/raw?note=Doc.md&link=pic-renamed.png`, asVis2)).status, 200);

    // 9. Ancien partage sans champ attachments -> fail-closed (404)
    const rawRec = s.ctx.shares.find(sid);
    delete rawRec.attachments;
    assert.equal((await s.req('GET', `/api/share/${sid}/raw?note=Doc.md&link=pic-renamed.png`, asVis2)).status, 404);

    // 10. Même protection via /api/v1/grants/:id/raw (y compris refreshAttachments: null)
    const lea = await invite(s, 'lea');
    await s.req('PUT', '/api/v1/notes/shared-dir/Doc.md', { body: { content: '# Grant\n![[pic-renamed.png]]\n' } });
    const g = await s.req('POST', '/api/v1/grants', { body: { path: 'shared-dir/Doc.md', to: 'lea', mode: 'edit' } });
    assert.equal(g.status, 201, g.text);
    const gid = g.json.id;
    assert.equal((await s.req('GET', `/api/v1/grants/${gid}/raw?link=pic-renamed.png`, as(lea.cookie))).status, 200);
    assert.equal((await s.req('PUT', `/api/v1/grants/${gid}/note`, { ...as(lea.cookie), body: { content: '# Grant\n![[pic-renamed.png]]\n![[private-img.png]]\n' } })).status, 200);
    assert.equal((await s.req('GET', `/api/v1/grants/${gid}/raw?link=private-img.png`, as(lea.cookie))).status, 404);
    assert.equal((await s.req('PATCH', `/api/v1/grants/${gid}`, { body: { mode: 'read' } })).status, 200);
    assert.equal((await s.req('GET', `/api/v1/grants/${gid}/raw?link=private-img.png`, as(lea.cookie))).status, 404);
    // refreshAttachments: null ne doit JAMAIS re-figer la liste
    const ownerId = s.ctx.grants.find(gid).from;
    await s.ctx.grants.update(ownerId, gid, { mode: 'read', refreshAttachments: null });
    assert.equal((await s.req('GET', `/api/v1/grants/${gid}/raw?link=private-img.png`, as(lea.cookie))).status, 404);
  } finally { await s.close(); }
});

// ==================== CAN-SEC-02 ====================

test('CAN-SEC-02 : CSP /view-frame/slide, /files/*.md bloqué, téléchargement partage .md conservé', async () => {
  const s = await startServer();
  try {
    await s.req('PUT', '/api/v1/notes/pages/Secret.md', { body: { content: '# Secret' } });
    await s.ctx.store.saveFile({ path: 'pages/test.html', data: Buffer.from('<h1>ok</h1>'), overwrite: true });

    const slideFrame = await s.req('GET', '/view-frame/slide');
    assert.equal(slideFrame.status, 200);
    const slideCsp = slideFrame.headers.get('content-security-policy') || '';
    assert.match(slideCsp, /connect-src 'none'/);
    assert.doesNotMatch(slideCsp, /connect-src https:/);
    assert.match(slideCsp, /sandbox allow-scripts/);
    assert.doesNotMatch(slideCsp, /allow-same-origin/);

    const viewPage = await s.req('GET', '/view/pages/test.html');
    assert.equal(viewPage.status, 200);
    assert.match(viewPage.headers.get('content-security-policy') || '', /connect-src https:/);

    // /files/*.md bloqué en 404 (y compris variantes brutes HTTP sans normalisation WHATWG)
    const canary = 'CANARY-MD-SECRET-VALUE';
    await fs.writeFile(path.join(s.dataDir, 'secret.md'), canary);
    await fs.writeFile(path.join(s.dataDir, 'secret.MD'), canary);
    await fs.writeFile(path.join(s.dataDir, 'ok.png'), PNG_1X1);
    await fs.mkdir(path.join(s.dataDir, 'folder'), { recursive: true });
    await fs.writeFile(path.join(s.dataDir, 'folder', 'secret.md'), canary);
    await s.ctx.store.scan(true);
    assert.equal((await s.req('GET', '/files/pages/Secret.md')).status, 404);
    const okPng = await s.req('GET', '/files/ok.png');
    assert.equal(okPng.status, 200);
    assert.match(okPng.headers.get('content-type') || '', /^image\/png/i);
    const { port } = new URL(s.base);
    const rawGet = (reqPath) => new Promise((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port, path: reqPath, headers: { Cookie: s.cookie } }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { body += c; });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
      });
      r.on('error', reject);
      r.end();
    });
    for (const bypass of [
      '/files/secret.md%20',
      '/files/secret.md%09',
      '/files/secret.md%0a',
      '/files/secret.md/',
      '/files/secret.md//',
      '/files/secret.md%2f',
      '/files/secret.MD%20',
      '/files/folder/secret.md%20',
      '/files/folder/secret.md/',
      '/files/folder%5csecret.md%20',
      '/files/secret.md%20/',
      '/files/secret.md%20//',
      '/files/secret.md%20%2f',
      '/files/secret.md%20%5c',
      '/files/secret.md%20/%20',
      '/files/secret.md%c2%a0/',
      '/files/secret.md%ef%bb%bf/',
      '/files/secret.MD%20/',
      '/files/folder/secret.md%20/',
      '/files/folder%5csecret.md%20/',
    ]) {
      const r = await rawGet(bypass);
      assert.ok(r.status === 404 || r.status === 400, `${bypass} -> status ${r.status}`);
      assert.ok(!r.body.includes(canary), `${bypass} leaked .md body`);
      assert.doesNotMatch(r.headers['content-type'] || '', /text\/markdown/i, `${bypass} leaked text/markdown content-type`);
    }

    // Téléchargement d'une note .md partagée via /api/share/:id/raw fonctionne toujours
    const sh = await s.req('POST', '/api/v1/shares', { body: { path: 'pages/Secret.md', type: 'file', mode: 'read', pin: '4321' } });
    const login = await fetch(`${s.base}/api/share/${sh.json.id}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ABM': '1' },
      body: JSON.stringify({ name: 'Bob', pin: '4321' }),
    });
    const sCookie = login.headers.getSetCookie().find((c) => c.startsWith(`abm_share_${sh.json.id}=`)).split(';')[0];
    const dl = await s.req('GET', `/api/share/${sh.json.id}/raw?download=1`, { useCookie: false, headers: { Cookie: sCookie } });
    assert.equal(dl.status, 200);
    assert.match(dl.text, /# Secret/);

    // Et téléchargement par ?path=secret.md&download=1 sur un partage de dossier
    const fsh = await s.req('POST', '/api/v1/shares', { body: { path: 'folder', type: 'folder', mode: 'read', pin: '4321' } });
    const flogin = await fetch(`${s.base}/api/share/${fsh.json.id}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ABM': '1' },
      body: JSON.stringify({ name: 'Bob', pin: '4321' }),
    });
    const fCookie = flogin.headers.getSetCookie().find((c) => c.startsWith(`abm_share_${fsh.json.id}=`)).split(';')[0];
    const fdl = await s.req('GET', `/api/share/${fsh.json.id}/raw?path=secret.md&download=1`, { useCookie: false, headers: { Cookie: fCookie } });
    assert.equal(fdl.status, 200);
    assert.equal(fdl.text, canary);
  } finally { await s.close(); }
});

test('CAN-SEC-02 : inlineFiles() parse le DOM (images uniquement) et renderSlide gate', async () => {
  const { inlineFiles, renderSlide, cleanup } = await loadSlidesModule();
  try {
    const called = [];
    const fetchImpl = async (ref) => {
      called.push(ref);
      if (ref === '/files/ok.png') {
        return { ok: true, headers: new Headers({ 'content-type': 'image/png' }), blob: async () => new Blob([PNG_1X1], { type: 'image/png' }) };
      }
      if (ref === '/files/bad-mime.png') {
        return { ok: true, headers: new Headers({ 'content-type': 'text/html' }), blob: async () => new Blob(['<b>x</b>'], { type: 'text/html' }) };
      }
      if (ref === '/files/icon.svg') {
        return { ok: true, headers: new Headers({ 'content-type': 'image/svg+xml' }), blob: async () => new Blob([SVG_OK], { type: 'image/svg+xml' }) };
      }
      return { ok: false, headers: new Headers(), blob: async () => null };
    };
    const html = [
      '<script>const x = "/files/secret.md"; const y = "/files/ok.png";</script>',
      '<img src="/files/icon.svg">',
      '<img src="/files/secret.md">',
      '<img src="/files/doc.pdf">',
      '<img src="/files/secret.md?.png">',
      '<img src="https://evil.example/files/a.png">',
      '<img src="//evil.example/files/a.png">',
      '<img src="/files/bad-mime.png">',
      '<img src="/files/ok.png">',
    ].join('\n');
    const out = await inlineFiles(html, {
      fetchImpl,
      parseHtml: makeFakeParser(),
      origin: 'http://localhost',
      toDataUrl: async () => 'data:image/png;base64,AAAA',
    });
    assert.deepEqual(called, ['/files/icon.svg', '/files/bad-mime.png', '/files/ok.png']);
    assert.ok(out.includes('const y = "/files/ok.png"'), 'ne doit jamais remplacer dans <script>');
    assert.ok(out.includes('<img src="data:image/png;base64,AAAA">'));
    assert.ok(out.includes('<img src="/files/bad-mime.png">'));
    assert.ok(!out.includes('<img src="/files/icon.svg">'), 'un SVG de la base s\'affiche');

    // renderSlide avec allowHtml: false + onRunHtml
    let ran = false;
    const blocked = renderSlide('<!-- diapo: html -->\n<script>alert(1)</script>', {
      allowHtml: false,
      onRunHtml: () => { ran = true; },
    });
    assert.ok(blocked.classList.contains('html-slide-blocked'));
    assert.ok(!blocked.classList.contains('html-slide'));
    const btn = blocked.querySelector('button');
    assert.ok(btn);
    btn.onclick();
    assert.equal(ran, true);
  } finally {
    cleanup();
  }

  // Vérification statique des points d'entrée doc-preview.js et office.js (.pptx)
  const docPreview = await fs.readFile(path.resolve('public/js/doc-preview.js'), 'utf8');
  assert.match(docPreview, /allowHtml:\s*allowHtmlSlides\.has\(i\)/);
  assert.match(docPreview, /onRunHtml:/);
  const office = await fs.readFile(path.resolve('public/js/editors/office.js'), 'utf8');
  assert.match(office, /renderSlide\(md,\s*\{[^}]*allowHtml:\s*false/);
});

// ==================== CAN-SEC-03 ====================

test('CAN-SEC-03 : base:\'shared\' bloqué sur grants et MCP, session requise pour muter les grants', async () => {
  const s = await startServer();
  try {
    const lea = await invite(s, 'lea');
    await s.req('PUT', '/api/v1/notes/Note.md', { body: { content: '# Note' } });
    const g = await s.req('POST', '/api/v1/grants', { body: { path: 'Note.md', to: 'lea', mode: 'edit' } });
    assert.equal(g.status, 201);
    const gid = g.json.id;

    // Jeton base: 'shared' (read + write)
    const stRead = (await s.req('POST', '/api/v1/tokens', { ...as(lea.cookie), body: { name: 'ro-shared', scope: 'read', base: 'shared' } })).json.token;
    const stWrite = (await s.req('POST', '/api/v1/tokens', { ...as(lea.cookie), body: { name: 'rw-shared', scope: 'write', base: 'shared' } })).json.token;
    for (const tok of [stRead, stWrite]) {
      assert.equal((await s.req('GET', '/api/v1/grants/people', { token: tok })).status, 403);
      assert.equal((await s.req('GET', '/api/v1/grants', { token: tok })).status, 403);
      assert.equal((await s.req('POST', '/api/v1/grants', { token: tok, body: { path: 'Note.md', to: 'paul' } })).status, 403);
      assert.equal((await s.req('PATCH', `/api/v1/grants/${gid}`, { token: tok, body: { mode: 'read' } })).status, 403);
      assert.equal((await s.req('DELETE', `/api/v1/grants/${gid}`, { token: tok })).status, 403);
      assert.equal((await s.req('GET', `/api/v1/grants/${gid}/info`, { token: tok })).status, 403);
      assert.equal((await s.req('GET', `/api/v1/grants/${gid}/note`, { token: tok })).status, 403);
      assert.equal((await s.req('GET', `/api/v1/grants/${gid}/raw`, { token: tok })).status, 403);
    }

    // MCP (/mcp et /mcp/:token) : outils de partage absents pour base:'shared'
    for (const ep of ['/mcp', `/mcp/${stWrite}`]) {
      const list = await mcpCall(s, stWrite, 'tools/list', {}, ep);
      const names = list.json.result.tools.map((t) => t.name);
      assert.ok(!names.includes('list_shared_with_me'), ep);
      assert.ok(!names.includes('read_shared'), ep);
      assert.ok(!names.includes('write_shared'), ep);
      const call = await mcpCall(s, stWrite, 'tools/call', { name: 'list_shared_with_me', arguments: {} }, ep);
      assert.ok(call.json.error || call.json.result?.isError, ep);
    }

    // Jeton base:'me' write -> 403 sur POST/PATCH/DELETE /api/v1/grants (session requise)
    const meWrite = (await s.req('POST', '/api/v1/tokens', { ...as(lea.cookie), body: { name: 'rw-me', scope: 'write', base: 'me' } })).json.token;
    assert.equal((await s.req('POST', '/api/v1/grants', { token: meWrite, body: { path: 'Note.md', to: 'paul' } })).status, 403);
    assert.equal((await s.req('PATCH', `/api/v1/grants/${gid}`, { token: meWrite, body: { mode: 'read' } })).status, 403);
    assert.equal((await s.req('DELETE', `/api/v1/grants/${gid}`, { token: meWrite })).status, 403);

    // Session navigateur avec abm_base=shared : GET 200 et POST 409 (compatibilité test/v0160.test.js:126)
    await s.req('PUT', '/api/v1/notes/Commun.md', { ...as(lea.cookie, '; abm_base=shared'), body: { content: '# Commun' } });
    assert.equal((await s.req('GET', '/api/v1/grants', as(lea.cookie, '; abm_base=shared'))).status, 200);
    assert.equal((await s.req('POST', '/api/v1/grants', { ...as(lea.cookie, '; abm_base=shared'), body: { path: 'Commun.md', to: 'paul' } })).status, 409);
  } finally { await s.close(); }
});

// ==================== CAN-SEC-05 ====================

test('CAN-SEC-05 : anti-pollution prototype (3 vecteurs + rechargement disque + crash guard finish)', async () => {
  const s = await startServer();
  try {
    // Vecteur 1 : POST /api/v1/ai/rating rejette fournisseurs inconnus / prototype
    for (const bad of ['__proto__', 'constructor', 'prototype', 'evil']) {
      const r = await s.req('POST', '/api/v1/ai/rating', { body: { id: 'm1', rating: 'up', provider: bad, model: 'test' } });
      assert.equal(r.status, 400, bad);
      assert.equal(r.json.error, 'bad_provider');
    }

    // Vecteur 2 : noms réservés refusés sur tokens, OAuth register, et AuthStore
    for (const bad of ['__proto__', 'constructor', 'prototype', 'CONSTRUCTOR']) {
      const t = await s.req('POST', '/api/v1/tokens', { body: { name: bad, scope: 'read' } });
      assert.equal(t.status, 400, `token ${bad}`);
      assert.equal(t.json.error, 'bad_name');

      const o = await s.req('POST', '/oauth/register', {
        useCookie: false,
        body: { client_name: bad, redirect_uris: ['http://localhost:9999/cb'] },
      });
      assert.equal(o.status, 400, `oauth ${bad}`);
      assert.equal(o.json.error, 'invalid_client_metadata');
    }
    const authDir = await tmpDir();
    try {
      const a = await new AuthStore(authDir, { setupToken: 'tok12345' }).init();
      await assert.rejects(() => a.startSetup({ username: '__proto__', password: 'motdepasse-solide', setupToken: 'tok12345' }), /bad_username|invalide/i);
      await assert.rejects(() => a.inviteMember({ username: 'constructor' }), /bad_username|invalide/i);
      await assert.rejects(() => a.registerClient({ clientName: 'prototype', redirectUris: ['http://localhost/cb'] }), /réservé|bad_name/i);
    } finally { await fs.rm(authDir, { recursive: true, force: true }); }

    // Vecteur 3 : MCP lecture seule avec method:"__proto__" et tools/call name:"__proto__"
    const roTok = (await s.req('POST', '/api/v1/tokens', { body: { name: 'ro-probe', scope: 'read', base: 'shared' } })).json.token;
    await mcpCall(s, roTok, '__proto__', {});
    await mcpCall(s, roTok, 'tools/call', { name: '__proto__', arguments: {} });
    await mcpCall(s, roTok, 'tools/call', { name: 'constructor', arguments: {} });

    // Crash guard : si stats.record lève une erreur, le serveur HTTP survit
    const origRecord = s.ctx.stats.record;
    s.ctx.stats.record = () => { throw new Error('boom-stats'); };
    try {
      assert.equal((await s.req('GET', '/api/v1/notes')).status, 200);
      assert.equal((await s.req('GET', '/api/v1/notes')).status, 200);
    } finally {
      s.ctx.stats.record = origRecord;
    }

    // Tests unitaires directs StatsStore + rechargement JSON empoisonné
    const dir = await tmpDir();
    try {
      const st = await new StatsStore(dir, { log: quiet }).init();
      st.aiRate({ id: 'x', rating: 'up', provider: '__proto__', model: 'm' });
      st.aiSummary();
      st.record({ who: '__proto__', kind: 'token', via: 'api', action: 'GET notes', ms: 5 });
      st.record({ who: 'constructor', kind: 'token', via: 'mcp', action: '__proto__', ms: 12 });
      st.tokens({ who: '__proto__', input: 5, output: 5 });
      st.summary();
      st.latencySummary();
      st.tokenSummary();

      const abm = path.join(dir, '.agent-base-memory');
      await fs.mkdir(abm, { recursive: true });
      await fs.writeFile(path.join(abm, 'stats.json'), '{"days":{"__proto__":{"polluted":true},"2026-12-21":{"__proto__":{"total":1,"api":1,"mcp":0,"errors":0,"actions":{"__proto__":1},"at":{"__proto__":{"n":1,"sum":1,"max":1,"b":[1,0,0,0,0,0,0,0,0]}}}}},"agents":{"__proto__":{"kind":"token"}},"tok":{"total":1,"input":1,"output":0,"days":{"__proto__":1},"hours":{"__proto__":1},"agents":{"__proto__":{"total":1,"days":{"__proto__":1}}}},"ai":{"models":{"__proto__":{"provider":"__proto__","model":"m","calls":1,"chat":1,"complete":0,"out":1,"genMs":1,"ms":1,"estimated":0,"days":{"__proto__":1}}},"ratings":{"__proto__":{"rating":"up","provider":"__proto__","model":"m"}},"nps":{"__proto__":{"score":10}}}}');
      const st2 = await new StatsStore(dir, { log: quiet }).init();
      st2.record({ who: 'agent', kind: 'token', via: 'api', action: 'GET notes', ms: 3 });
      st2.summary();
      st2.aiSummary();
      st2.tokenSummary();
      st2.latencySummary();
    } finally { await fs.rm(dir, { recursive: true, force: true }); }

    // Object.prototype intact
    for (const prop of ['calls', 'out', 'up', 'down', 'genMs', 'total', 'api', 'mcp', 'errors', 'n', 'sum', 'b', 'polluted']) {
      assert.equal(({})[prop], undefined, `Object.prototype.${prop} pollué`);
      assert.equal(Object.getOwnPropertyDescriptor(Object.prototype, prop), undefined, `Object.prototype.${prop} défini`);
    }
  } finally { await s.close(); }
});
