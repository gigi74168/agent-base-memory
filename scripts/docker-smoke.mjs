// Test de fumée de l'image Docker : compte, jeton, note, image, MCP. Usage : node scripts/docker-smoke.mjs http://127.0.0.1:3000
import { totp } from '../src/totp.js';
const B = process.argv[2];
let cookie = '';
const req = async (m, p, body, h = {}) => {
  const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', 'X-ABM': '1', cookie, ...h }, body: body ? JSON.stringify(body) : undefined });
  const sets = r.headers.getSetCookie ? r.headers.getSetCookie() : (r.headers.get('set-cookie') ? [r.headers.get('set-cookie')] : []);
  for (const sc of sets) {
    const pair = sc.split(';')[0];
    if (pair.startsWith('abm_session=')) cookie = pair;
    else if (pair.startsWith('abm_setup=') && pair.length > 'abm_setup='.length) cookie = pair;
  }
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; } return { s: r.status, j };
};
const s = await req('POST', '/api/auth/setup', { username: 'paul', password: 'motdepasse-docker', setupToken: process.env.SETUP_TOKEN || 'ci-setup' });
const c = await req('POST', '/api/auth/setup/confirm', { code: totp(s.j.secret) });
console.log('setup', s.s, c.s);
const tk = await req('POST', '/api/v1/tokens', { name: 'test-docker', scope: 'write' });
const token = tk.j.token; console.log('token', tk.s, !!token);
cookie = '';
const A = { authorization: 'Bearer ' + token };
console.log('notes', (await req('GET', '/api/v1/notes', null, A)).j.notes.map(n => n.path));
console.log('put', (await req('PUT', '/api/v1/notes/agents%2Fsmoke.md', { content: '# Docker\nLien vers [[hôte]]' }, A)).s);
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const up = await fetch(B + '/api/v1/images?note=agents/smoke.md', { method: 'POST', headers: { ...A, 'content-type': 'image/png', 'X-Filename': encodeURIComponent('pixel é.png') }, body: png });
console.log('image', up.status, (await up.json()).path);
const mcp = await fetch(B + '/mcp', { method: 'POST', headers: { ...A, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
const mt = await mcp.text(); console.log('mcp', mcp.status, (mt.match(/"name":"[a-z_]+"/g) || []).length, 'outils');
console.log('backlinks', JSON.stringify((await req('GET', '/api/v1/notes/Dossier%20avec%20espace%2Fh%C3%B4te.md/backlinks', null, A)).j.backlinks?.map(b => b.path)));
const ok = s.s === 200 && c.s === 200 && token && up.status === 201 && mcp.status === 200;
if (!ok) { console.error('Échec du test de fumée'); process.exit(1); }
console.log('Test de fumée OK');
