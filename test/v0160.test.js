// v0.16 : partager un document précis avec un autre compte du serveur (lecture ou modification).
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';
import { totp } from '../src/totp.js';

async function invite(s, username) {
  const inv = await s.req('POST', '/api/v1/members', { body: { username } });
  assert.equal(inv.status, 201, inv.text);
  const token = inv.json.invite;
  const st = await s.req('POST', '/api/auth/invite', { useCookie: false, body: { token, password: `mot-de-passe-${username}` } });
  const res = await fetch(`${s.base}/api/auth/invite/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, code: totp(st.json.secret) }) });
  assert.equal(res.status, 200);
  return { id: inv.json.id, cookie: res.headers.getSetCookie().find((c) => c.startsWith('abm_session=')).split(';')[0] };
}
const as = (cookie, extra = '') => ({ useCookie: false, headers: { Cookie: cookie + extra, 'X-ABM': '1' } });

async function mcp(s, token, method, params = {}) {
  const res = await fetch(`${s.base}/mcp`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return (await res.json()).result;
}

test('partager une note avec un compte : lecture, modification, retrait', async () => {
  const s = await startServer();
  try {
    await s.req('PUT', '/api/v1/notes/projets/Recette.md', { body: { content: '# Recette\nfarine' } });
    await s.req('PUT', '/api/v1/notes/Secret.md', { body: { content: '# Secret' } });
    // tout seul sur le serveur : personne à qui partager
    assert.deepEqual((await s.req('GET', '/api/v1/grants/people')).json.people, []);
    const lea = await invite(s, 'lea');
    const tom = await invite(s, 'tom');

    // la liste des comptes, sans soi-même
    assert.deepEqual((await s.req('GET', '/api/v1/grants/people')).json.people.map((p) => p.username), ['lea', 'tom']);
    assert.deepEqual((await s.req('GET', '/api/v1/grants/people', as(lea.cookie))).json.people.map((p) => p.username), ['paul', 'tom']);

    // erreurs : compte inconnu, soi-même, fichier absent, mauvais mode
    assert.equal((await s.req('POST', '/api/v1/grants', { body: { path: 'projets/Recette.md', to: 'personne' } })).status, 404);
    assert.equal((await s.req('POST', '/api/v1/grants', { body: { path: 'projets/Recette.md', to: 'paul' } })).status, 400);
    assert.equal((await s.req('POST', '/api/v1/grants', { body: { path: 'Absent.md', to: 'lea' } })).status, 404);
    assert.equal((await s.req('POST', '/api/v1/grants', { body: { path: 'projets/Recette.md', to: 'lea', mode: 'admin' } })).status, 400);

    const g = await s.req('POST', '/api/v1/grants', { body: { path: 'projets/Recette.md', to: 'Lea', mode: 'read' } });
    assert.equal(g.status, 201, g.text);
    assert.equal(g.json.to, 'lea');
    assert.equal(g.json.kind, 'note');
    const id = g.json.id;
    // repartager avec la même personne : même partage, droit changé
    const again = await s.req('POST', '/api/v1/grants', { body: { path: 'projets/Recette.md', to: 'lea', mode: 'read' } });
    assert.equal(again.json.id, id);

    // côté Léa : elle le voit dans « Avec moi », sans le chemin dans la base de Paul
    const mine = await s.req('GET', '/api/v1/grants', as(lea.cookie));
    assert.equal(mine.json.in.length, 1);
    assert.equal(mine.json.in[0].name, 'Recette');
    assert.equal(mine.json.in[0].from, 'paul');
    assert.equal(mine.json.in[0].path, undefined);
    assert.equal((await s.req('GET', '/api/v1/grants', as(tom.cookie))).json.in.length, 0);
    // Paul voit son partage (et le filtre par document)
    assert.equal((await s.req('GET', '/api/v1/grants?path=projets%2FRecette.md')).json.out.length, 1);
    assert.equal((await s.req('GET', '/api/v1/grants?path=Secret.md')).json.out.length, 0);

    const info = await s.req('GET', `/api/v1/grants/${id}/info`, as(lea.cookie));
    assert.equal(info.status, 200, info.text);
    assert.equal(info.json.name, 'Recette');
    assert.equal(info.json.me, 'lea');
    const items = await s.req('GET', `/api/v1/grants/${id}/items`, as(lea.cookie));
    assert.deepEqual(items.json.items.map((i) => i.path), ['Recette.md']);
    const note = await s.req('GET', `/api/v1/grants/${id}/note`, as(lea.cookie));
    assert.match(note.json.content, /farine/);
    // rien d'autre de la base de Paul
    assert.equal((await s.req('GET', `/api/v1/grants/${id}/note?path=Secret.md`, as(lea.cookie))).status, 404);
    assert.equal((await s.req('GET', `/api/v1/grants/${id}/raw?path=../Secret.md`, as(lea.cookie))).status, 404);
    // Tom n'y a pas accès, ni quelqu'un sans compte
    assert.equal((await s.req('GET', `/api/v1/grants/${id}/note`, as(tom.cookie))).status, 404);
    assert.equal((await s.req('GET', `/api/v1/grants/${id}/note`, { useCookie: false })).status, 401);

    // lecture seule : écriture refusée ; Léa ne peut pas changer le droit elle-même
    assert.equal((await s.req('PUT', `/api/v1/grants/${id}/note`, { ...as(lea.cookie), body: { content: '# Recette\nsucre' } })).status, 403);
    assert.equal((await s.req('PATCH', `/api/v1/grants/${id}`, { ...as(lea.cookie), body: { mode: 'edit' } })).status, 404);

    // Paul passe en modification : Léa écrit dans la note de Paul, avec son nom dans l'historique
    assert.equal((await s.req('PATCH', `/api/v1/grants/${id}`, { body: { mode: 'edit' } })).json.mode, 'edit');
    const w = await s.req('PUT', `/api/v1/grants/${id}/note`, { ...as(lea.cookie), body: { content: '# Recette\nsucre', expected_version: note.json.version } });
    assert.equal(w.status, 200, w.text);
    assert.match((await s.req('GET', '/api/v1/notes/projets/Recette.md')).json.content, /sucre/);
    // conflit : la version a changé entre-temps
    assert.equal((await s.req('PUT', `/api/v1/grants/${id}/note`, { ...as(lea.cookie), body: { content: 'x', expected_version: note.json.version } })).status, 409);
    // le lien ne permet pas de créer d'autres notes chez Paul
    assert.equal((await s.req('PUT', `/api/v1/grants/${id}/note?path=Autre.md`, { ...as(lea.cookie), body: { content: 'x' } })).status, 404);
    await new Promise((r) => setTimeout(r, 300));
    const hist = await s.req('GET', '/api/v1/notes/projets/Recette.md/history');
    if (hist.status === 200) assert.ok(JSON.stringify(hist.json).includes('lea (partage)'), hist.text);

    // Paul renomme la note : le partage suit
    const mv = await s.req('POST', '/api/v1/notes/projets/Recette.md/move', { body: { to: 'cuisine/Recette de Paul.md' } });
    assert.ok(mv.status < 300, mv.text);
    await new Promise((r) => setTimeout(r, 100));
    assert.match((await s.req('GET', `/api/v1/grants/${id}/note`, as(lea.cookie))).json.content, /sucre/);
    assert.equal((await s.req('GET', '/api/v1/grants')).json.out[0].path, 'cuisine/Recette de Paul.md');

    // Léa l'enlève de sa liste
    assert.equal((await s.req('DELETE', `/api/v1/grants/${id}`, as(lea.cookie))).status, 200);
    assert.equal((await s.req('GET', `/api/v1/grants/${id}/note`, as(lea.cookie))).status, 404);
    assert.equal((await s.req('GET', '/api/v1/grants')).json.out.length, 0);
  } finally { await s.close(); }
});

test('une personne invitée partage avec le propriétaire ; pas depuis l\'espace « Partagé »', async () => {
  const s = await startServer();
  try {
    const lea = await invite(s, 'lea');
    await s.req('PUT', '/api/v1/notes/Idees.md', { ...as(lea.cookie), body: { content: '# Idées de Léa' } });
    const g = await s.req('POST', '/api/v1/grants', { ...as(lea.cookie), body: { path: 'Idees.md', to: 'paul', mode: 'edit' } });
    assert.equal(g.status, 201, g.text);
    const inc = (await s.req('GET', '/api/v1/grants')).json.in;
    assert.equal(inc[0].from, 'lea');
    assert.match((await s.req('GET', `/api/v1/grants/${g.json.id}/note`)).json.content, /Léa/);

    // depuis l'espace « Partagé » : refusé (tout le monde le voit déjà)
    await s.req('PUT', '/api/v1/notes/Commun.md', { ...as(lea.cookie, '; abm_base=shared'), body: { content: '# Commun' } });
    assert.equal((await s.req('POST', '/api/v1/grants', { ...as(lea.cookie, '; abm_base=shared'), body: { path: 'Commun.md', to: 'paul' } })).status, 409);

    // compte supprimé : ses partages disparaissent
    assert.equal((await s.req('DELETE', `/api/v1/members/${lea.id}`)).status, 200);
    assert.equal((await s.req('GET', '/api/v1/grants')).json.in.length, 0);
    assert.equal((await s.req('GET', `/api/v1/grants/${g.json.id}/note`)).status, 404);
  } finally { await s.close(); }
});

test('les agents MCP voient les documents partagés avec leur compte', async () => {
  const s = await startServer();
  try {
    const lea = await invite(s, 'lea');
    await s.req('PUT', '/api/v1/notes/Liste.md', { body: { content: '# Liste\n- pain' } });
    await s.req('PUT', '/api/v1/files/data.csv', { body: { content: 'a,b\n1,2' } });
    const g1 = (await s.req('POST', '/api/v1/grants', { body: { path: 'Liste.md', to: 'lea', mode: 'edit' } })).json;
    const g2 = (await s.req('POST', '/api/v1/grants', { body: { path: 'data.csv', to: 'lea', mode: 'read' } })).json;
    const tok = await s.req('POST', '/api/v1/tokens', { ...as(lea.cookie), body: { name: 'Agent de Léa', scope: 'write' } });
    assert.equal(tok.status, 201, tok.text);
    const token = tok.json.token;

    const tools = (await mcp(s, token, 'tools/list')).tools.map((t) => t.name);
    for (const t of ['list_shared_with_me', 'read_shared', 'write_shared']) assert.ok(tools.includes(t), t);

    const list = await mcp(s, token, 'tools/call', { name: 'list_shared_with_me', arguments: {} });
    assert.deepEqual(list.structuredContent.shared.map((x) => x.name).sort(), ['Liste', 'data.csv']);

    const r = await mcp(s, token, 'tools/call', { name: 'read_shared', arguments: { id: g1.id } });
    assert.match(r.structuredContent.content, /pain/);
    const w = await mcp(s, token, 'tools/call', { name: 'write_shared', arguments: { id: g1.id, content: '# Liste\n- pain\n- lait', expected_version: r.structuredContent.version } });
    assert.ok(!w.isError, JSON.stringify(w));
    assert.match((await s.req('GET', '/api/v1/notes/Liste.md')).json.content, /lait/);

    const csv = await mcp(s, token, 'tools/call', { name: 'read_shared', arguments: { id: g2.id } });
    assert.match(csv.structuredContent.content, /a,b/);
    const no = await mcp(s, token, 'tools/call', { name: 'write_shared', arguments: { id: g2.id, content: 'x' } });
    assert.ok(no.isError);
    // un document qui n'est pas pour elle
    const other = await mcp(s, token, 'tools/call', { name: 'read_shared', arguments: { id: 'pasunvraiid' } });
    assert.ok(other.isError);
  } finally { await s.close(); }
});
