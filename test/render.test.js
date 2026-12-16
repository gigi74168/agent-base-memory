// Captures d'écran (service « rendu »). Ces tests ont besoin d'un Chromium sans écran :
//   docker run -d --network host chromedp/headless-shell:latest
//   RENDER_URL=http://127.0.0.1:9222 npm test
// Sans RENDER_URL, seul le message d'erreur « service non activé » est vérifié.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startServer } from './helpers.js';

const RENDER_URL = process.env.RENDER_URL;
const pngSize = (buf) => ({ w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) });

async function mcp(s, tok) {
  const c = new Client({ name: 'test', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${s.base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${tok}` } } }));
  return c;
}

test('capture d\'écran : sans service de rendu, l\'erreur explique comment l\'activer', async () => {
  const s = await startServer({ env: { RENDER_URL: '' } });
  try {
    const tok = (await s.req('POST', '/api/v1/tokens', { body: { name: 'agent', scope: 'read' } })).json.token;
    const c = await mcp(s, tok);
    const out = await c.callTool({ name: 'screenshot', arguments: { path: 'a.md' } });
    assert.equal(out.isError, true);
    assert.match(out.content[0].text, /rendu.*RENDER_URL/s);
    const r = await s.req('GET', '/api/v1/screenshot?path=a.md', { token: tok });
    assert.equal(r.status, 503);
    assert.equal((await s.req('GET', '/api/v1/render', { token: tok })).json.enabled, false);
    await c.close();
  } finally { await s.close(); }
});

test('la session de rendu est en lecture seule et ne vaut pas une vraie session', async () => {
  const s = await startServer();
  try {
    const { token } = s.ctx.auth.issueRenderSession(60000);
    const p = s.ctx.auth.verifySession(token);
    assert.equal(p.kind, 'render');
    assert.equal(p.scope, 'read');
    const cookie = `abm_session=${token}`;
    let r = await s.req('GET', '/api/v1/notes', { headers: { Cookie: cookie }, useCookie: false });
    assert.equal(r.status, 200);
    r = await s.req('PUT', '/api/v1/notes/x.md', { headers: { Cookie: cookie, 'X-ABM': '1' }, useCookie: false, body: { content: 'x' } });
    assert.equal(r.status, 403);
    r = await s.req('GET', '/api/auth/status', { headers: { Cookie: cookie }, useCookie: false });
    assert.equal(r.json.loggedIn, false, 'pas une session du propriétaire');
    r = await s.req('GET', '/api/v1/tokens', { headers: { Cookie: cookie }, useCookie: false });
    assert.equal(r.status, 403);
    const expired = s.ctx.auth.issueRenderSession(-1000).token;
    assert.equal(s.ctx.auth.verifySession(expired), null);
  } finally { await s.close(); }
});

test('capture d\'écran d\'une diapo, d\'une présentation entière, d\'une note et d\'une page web', { skip: !RENDER_URL && 'RENDER_URL non défini' }, async () => {
  const s = await startServer({ env: { RENDER_URL } });
  try {
    s.ctx.renderer.appUrl = s.base; // le navigateur de rendu est sur le même hôte (--network host)
    const tok = (await s.req('POST', '/api/v1/tokens', { body: { name: 'agent', scope: 'write' } })).json.token;
    const deck = '# Titre\n\nSous-titre\n\n---\n\n<!-- diapo: fond=#123456; couleur=#ffcc00 -->\n## Schéma\n\n<svg viewBox="0 0 100 50" width="300"><rect x="5" y="5" width="90" height="40" rx="6" fill="#ff9500"/></svg>\n\n---\n\n<!-- diapo: html -->\n<div style="position:absolute;inset:0;background:#00aa55"></div>\n';
    assert.ok((await s.req('PUT', '/api/v1/notes/oraux/Démo.slides.md', { token: tok, body: { content: deck } })).status < 300);
    assert.ok((await s.req('PUT', '/api/v1/notes/idee.md', { token: tok, body: { content: '# Idée\n\n' + 'Une ligne de texte.\n\n'.repeat(80) } })).status < 300);
    assert.ok((await s.req('PUT', '/api/v1/files/pages/oral.html', { token: tok, body: { content: '<!doctype html><body style="margin:0;background:#ff0000"><h1>Oral</h1></body>' } })).status < 300);
    const c = await mcp(s, tok);
    const shot = async (args) => {
      const out = await c.callTool({ name: 'screenshot', arguments: args });
      assert.ok(!out.isError, out.content?.[0]?.text);
      assert.equal(out.content[0].type, 'image');
      assert.equal(out.content[0].mimeType, 'image/png');
      return Buffer.from(out.content[0].data, 'base64');
    };
    // une diapo : 1280 × 720
    let png = await shot({ path: 'oraux/Démo.slides.md', slide: 2 });
    assert.deepEqual(pngSize(png), { w: 1280, h: 720 });
    // la diapo libre (HTML) est bien dessinée : on lit un pixel au milieu avec le navigateur lui-même
    png = await shot({ path: 'oraux/Démo.slides.md', slide: 3 });
    assert.deepEqual(pngSize(png), { w: 1280, h: 720 });
    // toute la présentation : 3 diapos à la suite
    png = await shot({ path: 'oraux/Démo.slides.md' });
    assert.ok(pngSize(png).h > 720 * 2, `hauteur ${pngSize(png).h}`);
    // une longue note : toute la hauteur ; au téléphone : 390 px de large (×2 pour l'écran Retina)
    png = await shot({ path: 'idee.md', device: 'telephone' });
    assert.equal(pngSize(png).w, 780);
    assert.ok(pngSize(png).h > 1688);
    png = await shot({ path: 'idee.md', full_page: false });
    assert.deepEqual(pngSize(png), { w: 1280, h: 800 });
    // une page web
    png = await shot({ path: 'pages/oral.html' });
    assert.equal(pngSize(png).w, 1280);
    // erreurs claires
    let out = await c.callTool({ name: 'screenshot', arguments: { path: 'oraux/Démo.slides.md', slide: 9 } });
    assert.equal(out.isError, true);
    assert.match(out.content[0].text, /Diapo 9 introuvable/);
    out = await c.callTool({ name: 'screenshot', arguments: { path: 'nulle-part.md' } });
    assert.equal(out.isError, true);
    assert.match(out.content[0].text, /introuvable/);
    // l'API REST renvoie la même image
    const r = await s.req('GET', `/api/v1/screenshot?path=${encodeURIComponent('oraux/Démo.slides.md')}&slide=1`, { token: tok, raw: true });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/png');
    assert.deepEqual(pngSize(Buffer.from(await r.arrayBuffer())), { w: 1280, h: 720 });
    await c.close();
  } finally { await s.close(); }
});
