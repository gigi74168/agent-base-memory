import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startServer } from './helpers.js';
import { fileKind } from '../src/paths.js';
import { extractTags, isRealTag } from '../src/markdown.js';

const STL = 'solid cube\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid cube\n';
// plus petit glb valide : en-tête « glTF », version 2, longueur 12
const GLB = Buffer.from('676c5446020000000c000000', 'hex');

test('v0.4 : une couleur hexadécimale n\'est pas un tag', () => {
  const body = 'Couleur #4a6fa5 et #fff, fond #0d1117, ticket #12. Vrais tags : #cafe #réseau #v2 #bac-pro';
  assert.deepEqual(extractTags({}, body), ['bac-pro', 'cafe', 'réseau', 'v2']);
  for (const f of [isRealTag]) {
    assert.equal(f('4a6fa5'), false);
    assert.equal(f('FFF'), false);
    assert.equal(f('ffffff80'), false);
    assert.equal(f('123'), false);
    assert.equal(f('cafe'), true, 'un mot fait de lettres a-f reste un tag');
    assert.equal(f('beef'), true);
    assert.equal(f('facade'), true);
    assert.equal(f('aaaaaa'), false);
    assert.equal(f('a1b2c3d'), true, '7 caractères : pas une couleur');
    assert.equal(f('projet'), true);
  }
  // les tags du frontmatter restent tels quels
  assert.deepEqual(extractTags({ tags: ['4a6fa5'] }, ''), ['4a6fa5']);
});

test('v0.4 : types de fichiers 3D', () => {
  for (const e of ['glb', 'gltf', 'obj', 'stl', '3mf', 'ply']) assert.equal(fileKind(`3d/piece.${e}`), 'model', e);
  assert.notEqual(fileKind('3d/piece.mtl'), 'model');
  assert.equal(fileKind('pages/oral.html'), 'document');
});

test('v0.4 : dépôt de modèles 3D (API) et contrôle du contenu', async () => {
  const s = await startServer();
  try {
    const { token } = (await s.req('POST', '/api/v1/tokens', { body: { name: 'agent', scope: 'write' } })).json;
    let r = await s.req('POST', '/api/v1/files?path=3d/vide.glb', { token, body: Buffer.from('pas un glb du tout'), headers: { 'Content-Type': 'application/octet-stream' } });
    assert.equal(r.status, 400, 'un faux .glb est refusé');
    r = await s.req('POST', '/api/v1/files?path=3d/vide.glb', { token, body: GLB, headers: { 'Content-Type': 'application/octet-stream' } });
    assert.equal(r.status, 201, r.text);
    assert.equal(r.json.kind, 'model');
    r = await s.req('POST', '/api/v1/files?path=3d/faux.3mf', { token, body: Buffer.from('texte'), headers: { 'Content-Type': 'application/octet-stream' } });
    assert.equal(r.status, 400, 'un faux .3mf est refusé');
    r = await s.req('POST', '/api/v1/files', { token, body: { path: '3d/cube.stl', data_base64: Buffer.from(STL).toString('base64') } });
    assert.equal(r.status, 201, r.text);
    assert.equal(r.json.kind, 'model');
    r = await s.req('GET', '/api/v1/files?kind=model', { token });
    assert.deepEqual(r.json.files.map((f) => f.path).sort(), ['3d/cube.stl', '3d/vide.glb']);
    const raw = await s.req('GET', '/files/3d/vide.glb', { token, raw: true });
    assert.equal(raw.status, 200);
    assert.equal(raw.headers.get('content-type'), 'model/gltf-binary');
  } finally { await s.close(); }
});

test('v0.4 : pages web en direct dans un bac à sable', async () => {
  const s = await startServer();
  try {
    const { token } = (await s.req('POST', '/api/v1/tokens', { body: { name: 'agent', scope: 'write' } })).json;
    const page = '<!doctype html><title>Oral</title><script>document.title="ok"</script><h1>Oral</h1>';
    let r = await s.req('PUT', '/api/v1/files/pages/oral.html', { token, body: page, headers: { 'Content-Type': 'text/html' } });
    assert.equal(r.status, 201, r.text);
    // sans connexion : refusé
    r = await s.req('GET', '/view/pages/oral.html', { useCookie: false });
    assert.equal(r.status, 401);
    // avec la session : la page est servie telle quelle, isolée
    r = await s.req('GET', '/view/pages/oral.html');
    assert.equal(r.status, 200);
    assert.equal(r.text, page);
    assert.match(r.headers.get('content-type'), /^text\/html/);
    const csp = r.headers.get('content-security-policy');
    assert.match(csp, /sandbox allow-scripts/);
    assert.doesNotMatch(csp, /allow-same-origin/, 'jamais la même origine que l\'appli');
    assert.match(csp, /frame-ancestors 'self'/);
    assert.match(csp, /form-action 'none'/);
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
    // la voie /files/ garde son blocage des scripts
    r = await s.req('GET', '/files/pages/oral.html');
    assert.match(r.headers.get('content-security-policy'), /default-src 'none'.*sandbox$/);
    // seuls les .html passent par /view
    await s.req('PUT', '/api/v1/files/pages/data.csv', { token, body: { content: 'a,b\n' } });
    r = await s.req('GET', '/view/pages/data.csv');
    assert.equal(r.status, 404);
    r = await s.req('GET', '/view/pages/absente.html');
    assert.equal(r.status, 404);
    r = await s.req('GET', '/view/../secret.html');
    assert.ok([400, 404].includes(r.status), String(r.status));
  } finally { await s.close(); }
});

test('v0.4 : MCP, un agent dépose un modèle 3D et une page', async () => {
  const s = await startServer();
  try {
    const { token } = (await s.req('POST', '/api/v1/tokens', { body: { name: 'claude', scope: 'write' } })).json;
    const c = new Client({ name: 't', version: '1' });
    await c.connect(new StreamableHTTPClientTransport(new URL(`${s.base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    const d = (r) => JSON.parse(r.content[0].text);
    assert.equal(c.getServerVersion().version, JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version);
    assert.match(c.getInstructions(), /\.glb/);
    let r = await c.callTool({ name: 'upload_file', arguments: { path: '3d/support-camera.stl', data_base64: Buffer.from(STL).toString('base64') } });
    assert.ok(!r.isError, r.content[0].text);
    r = await c.callTool({ name: 'write_file', arguments: { path: 'pages/oral.html', content: '<!doctype html><h1>Oral</h1>' } });
    assert.ok(!r.isError, r.content[0].text);
    r = await c.callTool({ name: 'list_files', arguments: {} });
    const kinds = Object.fromEntries(d(r).files.map((f) => [f.path, f.kind]));
    assert.deepEqual(kinds, { '3d/support-camera.stl': 'model', 'pages/oral.html': 'document' });
    r = await c.callTool({ name: 'list_files', arguments: { kind: 'model' } });
    assert.deepEqual(d(r).files.map((f) => f.path), ['3d/support-camera.stl']);
    await c.close();
  } finally { await s.close(); }
});

test('connexion : « Rester connecté » décoché donne un cookie de session de 12 h', async () => {
  const s = await startServer();
  try {
    s.cookie = '';
    let r = await s.req('POST', '/api/auth/login', { body: { username: 'paul', password: 'motdepasse-solide', code: s.code(1), remember: false } });
    assert.equal(r.status, 200, r.text);
    const short = r.headers.get('set-cookie');
    assert.doesNotMatch(short, /Expires=|Max-Age=/i, 'pas de date : oublié à la fermeture du navigateur');
    const tok = decodeURIComponent(short.match(/abm_session=([^;]+)/)[1]);
    const exp = JSON.parse(Buffer.from(tok.split('.')[0], 'base64url').toString()).e;
    assert.ok(exp - Date.now() <= 12 * 3600000 + 5000, 'refusé après 12 h');
    r = await s.req('GET', '/api/auth/status');
    assert.equal(r.json.loggedIn, true);
  } finally { await s.close(); }
  const d = await startServer();
  try {
    d.cookie = '';
    const r = await d.req('POST', '/api/auth/login', { body: { username: 'paul', password: 'motdepasse-solide', code: d.code(1) } });
    assert.equal(r.status, 200, r.text);
    assert.match(r.headers.get('set-cookie'), /Expires=/i, 'par défaut : connexion gardée');
  } finally { await d.close(); }
});

test('mise à jour : comparaison des versions et bandeau quand une version plus récente est publiée', async () => {
  const { compareVersions, UpdateChecker } = await import('../src/updates.js');
  assert.equal(compareVersions('0.6.0', '0.5.0'), 1);
  assert.equal(compareVersions('v0.5.0', '0.5.0'), 0);
  assert.equal(compareVersions('0.5.0', '0.10.0'), -1);
  assert.equal(compareVersions('0.6.0-beta', '0.6.0'), -1);
  assert.equal(compareVersions('n\'importe quoi', '0.5.0'), 0);
  const http = await import('node:http');
  let served = '9.9.9';
  let hits = 0;
  const fake = http.createServer((_q, res) => { hits++; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ name: 'agent-base-memory', version: served })); });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${fake.address().port}/package.json`;
  const s = await startServer({ env: { UPDATE_CHECK: 'true', UPDATE_URL: url } });
  try {
    let r = await s.req('GET', '/api/v1/version');
    assert.equal(r.status, 200);
    assert.equal(r.json.updateAvailable, false, 'rien tant que la vérification n\'a pas tourné');
    r = await s.req('POST', '/api/v1/version/check');
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.latest, '9.9.9');
    assert.equal(r.json.updateAvailable, true);
    served = '0.0.1';
    r = await s.req('POST', '/api/v1/version/check');
    assert.equal(r.json.updateAvailable, false, 'une version plus ancienne ne déclenche rien');
    const tok = (await s.req('POST', '/api/v1/tokens', { body: { name: 'lecteur', scope: 'read' } })).json.token;
    r = await s.req('POST', '/api/v1/version/check', { token: tok });
    assert.equal(r.status, 403, 'seul le propriétaire lance une vérification');
  } finally { await s.close(); }
  const off = new UpdateChecker({ enabled: false, url, fetchImpl: () => { throw new Error('ne doit pas appeler'); } });
  const before = hits;
  const st = await off.check();
  assert.equal(st.enabled, false);
  assert.equal(st.updateAvailable, false);
  assert.equal(hits, before);
  await new Promise((r) => fake.close(r));
});

test('MCP : upload_image place la photo dans une présentation (bonne diapo, avant les notes) et dans un document .html', async () => {
  const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a3c1ce4e0000000049454e44ae426082', 'hex');
  const s = await startServer();
  try {
    const tok = (await s.req('POST', '/api/v1/tokens', { body: { name: 'agent-photo', scope: 'write' } })).json.token;
    const deck = '---\ntheme: sombre\n---\n\n# Titre\n\nSous-titre\n\n---\n\n## Réseau\n\n- un point\n\nNote : dire bonjour\n\n---\n\n## Fin\n';
    let r = await s.req('PUT', '/api/v1/notes/oraux/Démo.slides.md', { token: tok, body: { content: deck } });
    assert.ok(r.status < 300, r.text);
    r = await s.req('PUT', '/api/v1/files/docs/rapport.html', { token: tok, body: { content: '<!doctype html><html><body><h1>Rapport</h1>\n</body></html>' } });
    assert.ok(r.status < 300, r.text);
    const c = new Client({ name: 'test', version: '1' });
    await c.connect(new StreamableHTTPClientTransport(new URL(`${s.base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${tok}` } } }));
    const call = async (args) => {
      const out = await c.callTool({ name: 'upload_image', arguments: { filename: 'schema.png', data_base64: PNG.toString('base64'), ...args } });
      assert.ok(!out.isError, out.content[0].text);
      return JSON.parse(out.content[0].text);
    };
    let img = await call({ insert_into: 'oraux/Démo.slides.md', slide: 2, caption: 'Schéma du réseau' });
    assert.equal(img.inserted.where, 'diapo 2');
    let note = (await s.req('GET', '/api/v1/notes/oraux/Démo.slides.md', { token: tok })).json.content;
    const slides = note.split(/\n---\n/);
    assert.match(note, /^---\ntheme: sombre\n---\n/, 'le frontmatter reste en place');
    assert.match(slides[2], /- un point\n\n!\[Schéma du réseau\]\(\.\.\/attachments\/\d{4}-\d{2}\/schema-[0-9a-f]{8}\.png\)\n\nNote : dire bonjour/);
    assert.doesNotMatch(slides[3], /schema/);
    img = await call({ insert_into: 'oraux/Démo.slides.md' });
    note = (await s.req('GET', '/api/v1/notes/oraux/Démo.slides.md', { token: tok })).json.content;
    assert.match(note.split(/\n---\n/).pop(), /## Fin\n\n!\[schema-[0-9a-f]{8}\]/, 'par défaut : dernière diapo');
    const bad = await c.callTool({ name: 'upload_image', arguments: { filename: 'x.png', data_base64: PNG.toString('base64'), insert_into: 'oraux/Démo.slides.md', slide: 9 } });
    assert.ok(bad.isError);
    assert.match(bad.content[0].text, /Diapo 9 introuvable/);
    img = await call({ insert_into: 'docs/rapport.html', caption: 'Baie <A>' });
    const doc = (await s.req('GET', '/api/v1/files/docs/rapport.html', { token: tok })).json.content;
    assert.match(doc, /<h1>Rapport<\/h1>\n<figure><img src="\/files\/attachments\/[^"]+\.png" alt="Baie &lt;A&gt;"><figcaption>Baie &lt;A&gt;<\/figcaption><\/figure>\n<\/body>/);
    // l'API REST fait pareil
    r = await s.req('POST', '/api/v1/images?filename=photo.png&insert_into=oraux%2FD%C3%A9mo.slides.md&slide=1', { token: tok, body: PNG, headers: { 'Content-Type': 'image/png' } });
    assert.equal(r.status, 201, r.text);
    assert.equal(r.json.inserted.where, 'diapo 1');
    await c.close();
  } finally { await s.close(); }
});
