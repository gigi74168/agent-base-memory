// v0.8 : plusieurs comptes (une base chacun) + l'espace « Partagé » modifié ensemble.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { startServer } from './helpers.js';
import { totp } from '../src/totp.js';

// Accepte une invitation et renvoie le cookie de session de la personne invitée.
async function acceptInvite(s, invite, password = 'mot-de-passe-lea') {
  const info = await s.req('GET', `/api/auth/invite?token=${encodeURIComponent(invite)}`, { useCookie: false });
  assert.equal(info.status, 200);
  const st = await s.req('POST', '/api/auth/invite', { useCookie: false, body: { token: invite, password } });
  assert.equal(st.status, 200, st.text);
  assert.match(st.json.qrSvg, /<svg/);
  const res = await fetch(`${s.base}/api/auth/invite/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: invite, code: totp(st.json.secret) }) });
  assert.equal(res.status, 200, await res.clone().text());
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith('abm_session=')).split(';')[0];
  return { cookie, secret: st.json.secret, username: info.json.username };
}
const as = (cookie, extra = '') => ({ useCookie: false, headers: { Cookie: cookie + extra, 'X-ABM': '1' } });

test('inviter une personne : sa propre base, ses jetons, pas les réglages du serveur', async () => {
  const s = await startServer();
  try {
    await s.req('PUT', '/api/v1/notes/Secret%20de%20Paul.md', { body: { content: '# Secret de Paul\nmot magique' } });
    let st = await s.req('GET', '/api/auth/status');
    assert.equal(st.json.role, 'owner');
    assert.equal(st.json.multi, false);

    const inv = await s.req('POST', '/api/v1/members', { body: { username: 'lea' } });
    assert.equal(inv.status, 201, inv.text);
    assert.match(inv.json.invite, /^abmi_/);
    assert.equal(inv.json.active, false);
    assert.equal((await s.req('POST', '/api/v1/members', { body: { username: 'Paul' } })).status, 409, 'identifiant déjà pris');
    assert.equal((await s.req('POST', '/api/v1/members', { body: { username: 'lea' } })).status, 409);

    const lea = await acceptInvite(s, inv.json.invite);
    assert.equal(lea.username, 'lea');
    // le lien ne sert qu'une fois
    assert.equal((await s.req('GET', `/api/auth/invite?token=${inv.json.invite}`, { useCookie: false })).status, 404);

    st = await s.req('GET', '/api/auth/status', as(lea.cookie));
    assert.equal(st.json.loggedIn, true);
    assert.equal(st.json.role, 'member');
    assert.equal(st.json.user, 'lea');
    assert.equal(st.json.multi, true);
    assert.equal(st.json.base, 'me');

    // sa base est vide : elle ne voit pas les notes de Paul
    let notes = await s.req('GET', '/api/v1/notes', as(lea.cookie));
    assert.deepEqual(notes.json.notes, []);
    assert.equal((await s.req('GET', '/api/v1/notes/Secret%20de%20Paul.md', as(lea.cookie))).status, 404);
    assert.equal((await s.req('GET', '/files/Secret%20de%20Paul.md', as(lea.cookie))).status, 404);
    assert.equal((await s.req('GET', '/api/v1/search?q=magique', as(lea.cookie))).json.results.length, 0);
    const w = await s.req('PUT', '/api/v1/notes/Idees.md', { ...as(lea.cookie), body: { content: '# Idées de Léa' } });
    assert.equal(w.status, 201, w.text);
    // et Paul ne voit pas la sienne ; elle est rangée à part dans le dossier de données
    assert.equal((await s.req('GET', '/api/v1/notes/Idees.md')).status, 404);
    await fs.access(path.join(s.dataDir, '.agent-base-memory', 'users', inv.json.id, 'Idees.md'));

    // pas de réglages du serveur pour elle
    for (const [m, u] of [['GET', '/api/v1/members'], ['GET', '/api/v1/tunnel'], ['GET', '/api/v1/stats'], ['PUT', '/api/v1/code-ai'], ['GET', '/api/v1/shares']]) {
      assert.equal((await s.req(m, u, { ...as(lea.cookie), body: m === 'PUT' ? {} : undefined })).status, 403, `${m} ${u}`);
    }
    // mais elle a ses propres jetons, liés à sa base
    const tok = await s.req('POST', '/api/v1/tokens', { ...as(lea.cookie), body: { name: 'claude-lea', scope: 'write' } });
    assert.equal(tok.status, 201, tok.text);
    assert.equal((await s.req('GET', '/api/v1/tokens', as(lea.cookie))).json.tokens.length, 1);
    assert.equal((await s.req('GET', '/api/v1/tokens')).json.tokens.length, 0, 'Paul ne voit pas les jetons de Léa');
    const viaTok = await s.req('GET', '/api/v1/notes', { token: tok.json.token });
    assert.deepEqual(viaTok.json.notes.map((n) => n.path), ['Idees.md']);
    // Paul ne peut pas révoquer le jeton de Léa
    assert.equal((await s.req('DELETE', `/api/v1/tokens/${tok.json.id}`)).status, 404);

    // elle change son mot de passe et se reconnecte
    const paul = s.cookie;
    const pw = await s.req('POST', '/api/auth/password', { ...as(lea.cookie), body: { currentPassword: 'mot-de-passe-lea', newPassword: 'nouveau-mdp-lea', code: totp(lea.secret, { time: Date.now() + 30000 }) } });
    assert.equal(pw.status, 200, pw.text);
    s.cookie = paul; // l'aide de test garde le dernier cookie reçu
    assert.equal((await s.req('GET', '/api/v1/notes', as(lea.cookie))).status, 401, 'ancienne session coupée');
    s.ctx.auth.data.members[0].lastTotpCounter = -1; // le test n'attend pas 30 s le code suivant
    const login = await fetch(`${s.base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'LEA', password: 'nouveau-mdp-lea', code: totp(lea.secret) }) });
    assert.equal(login.status, 200, await login.clone().text());
    const lea2 = login.headers.getSetCookie().find((c) => c.startsWith('abm_session=')).split(';')[0];
    assert.equal((await s.req('GET', '/api/v1/notes', as(lea2))).status, 200);
    // la session de Paul n'a pas bougé
    assert.equal((await s.req('GET', '/api/v1/notes')).status, 200);

    const list = await s.req('GET', '/api/v1/members');
    assert.equal(list.json.members[0].active, true);

    // remise à zéro : sessions et jetons coupés, nouveau lien
    const reset = await s.req('POST', `/api/v1/members/${inv.json.id}/reset`);
    assert.match(reset.json.invite, /^abmi_/);
    assert.equal((await s.req('GET', '/api/v1/notes', as(lea2))).status, 401);
    assert.equal((await s.req('GET', '/api/v1/notes', { token: tok.json.token })).status, 401);
    const lea3 = await acceptInvite(s, reset.json.invite, 'troisieme-mdp');
    assert.deepEqual((await s.req('GET', '/api/v1/notes', as(lea3.cookie))).json.notes.map((n) => n.path), ['Idees.md'], 'ses notes sont toujours là');

    // suppression : plus de connexion ; ses notes restent sur le disque
    assert.equal((await s.req('DELETE', `/api/v1/members/${inv.json.id}`)).status, 200);
    assert.equal((await s.req('GET', '/api/v1/notes', as(lea3.cookie))).status, 401);
    await fs.access(path.join(s.dataDir, '.agent-base-memory', 'users', inv.json.id, 'Idees.md'));
    assert.equal((await s.req('GET', '/api/v1/members')).json.members.length, 0);
  } finally { await s.close(); }
});

test('espace « Partagé » : tout le monde voit et modifie les mêmes documents', async () => {
  const s = await startServer();
  try {
    const inv = await s.req('POST', '/api/v1/members', { body: { username: 'lea' } });
    const lea = await acceptInvite(s, inv.json.invite);
    const shared = '; abm_base=shared';
    // Paul écrit dans le partagé
    const w = await s.req('PUT', '/api/v1/notes/Courses.md', { headers: { Cookie: s.cookie + shared, 'X-ABM': '1' }, useCookie: false, body: { content: '# Courses\n- pain' } });
    assert.equal(w.status, 201, w.text);
    assert.equal((await s.req('GET', '/api/auth/status', { headers: { Cookie: s.cookie + shared, 'X-ABM': '1' }, useCookie: false })).json.base, 'shared');
    // pas dans sa base à lui
    assert.equal((await s.req('GET', '/api/v1/notes/Courses.md')).status, 404);
    // Léa la voit dans le partagé et la complète
    const n = await s.req('GET', '/api/v1/notes/Courses.md', as(lea.cookie, shared));
    assert.equal(n.status, 200);
    const up = await s.req('PUT', '/api/v1/notes/Courses.md', { ...as(lea.cookie, shared), body: { content: `${n.json.content}\n- lait`, expected_version: n.json.version } });
    assert.equal(up.status, 200, up.text);
    // une modification faite sur une ancienne version est refusée (pas d'écrasement)
    const conflict = await s.req('PUT', '/api/v1/notes/Courses.md', { headers: { Cookie: s.cookie + shared, 'X-ABM': '1' }, useCookie: false, body: { content: '# Courses\n- beurre', expected_version: n.json.version } });
    assert.equal(conflict.status, 409);
    const again = await s.req('GET', '/api/v1/notes/Courses.md', { headers: { Cookie: s.cookie + shared, 'X-ABM': '1' }, useCookie: false });
    assert.match(again.json.content, /- lait/);
    // l'historique garde le nom de qui a modifié
    const hist = await s.req('GET', '/api/v1/notes/Courses.md/history', as(lea.cookie, shared));
    assert.ok(hist.json.history.some((h) => h.author === 'lea'), JSON.stringify(hist.json));
    assert.ok(hist.json.history.some((h) => h.author === 'paul'));
    // un jeton peut viser l'espace partagé
    const tok = await s.req('POST', '/api/v1/tokens', { ...as(lea.cookie), body: { name: 'agent-partage', scope: 'read', base: 'shared' } });
    assert.equal(tok.json.base, 'shared');
    assert.deepEqual((await s.req('GET', '/api/v1/notes', { token: tok.json.token })).json.notes.map((x) => x.path), ['Courses.md']);
    // le MCP aussi
    const mcp = await s.req('POST', '/mcp', { token: tok.json.token, headers: { Accept: 'application/json, text/event-stream' }, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_notes', arguments: { query: 'lait' } } } });
    assert.match(mcp.text, /Courses\.md/);
    // le partage par lien reste réservé à la base du propriétaire
    assert.equal((await s.req('POST', '/api/v1/shares', { headers: { Cookie: s.cookie + shared, 'X-ABM': '1' }, useCookie: false, body: { path: 'Courses.md' } })).status, 409);
    // le dossier partagé est rangé à part
    await fs.access(path.join(s.dataDir, '.agent-base-memory', 'shared', 'Courses.md'));
  } finally { await s.close(); }
});

test('session de rendu : la capture montre la base de celui qui la demande', async () => {
  const s = await startServer();
  try {
    const inv = await s.req('POST', '/api/v1/members', { body: { username: 'lea' } });
    await acceptInvite(s, inv.json.invite);
    await s.req('PUT', '/api/v1/notes/Paul.md', { body: { content: '# Paul' } });
    const { token } = s.ctx.auth.issueRenderSession(60000, { user: inv.json.id, base: 'me' });
    const p = s.ctx.auth.verifySession(token);
    assert.equal(p.kind, 'render');
    assert.equal(p.user, inv.json.id);
    const r = await s.req('GET', '/api/v1/notes', { headers: { Cookie: `abm_session=${token}; abm_base=shared` }, useCookie: false });
    assert.deepEqual(r.json.notes, [], 'base de Léa, pas celle de Paul ni le partagé');
  } finally { await s.close(); }
});

test('limite d\'espace par compte : écriture refusée au-delà, réglable par le propriétaire', async () => {
  const s = await startServer();
  try {
    const inv = await s.req('POST', '/api/v1/members', { body: { username: 'lea', quotaGb: '0,0001' } });
    assert.equal(inv.status, 400, 'trop petit');
    const inv2 = await s.req('POST', '/api/v1/members', { body: { username: 'lea', quotaGb: 0.01 } });
    assert.equal(inv2.status, 201, inv2.text);
    assert.equal(inv2.json.quotaBytes, Math.round(0.01 * 1024 ** 3));
    const lea = await acceptInvite(s, inv2.json.invite);
    // on baisse la limite à ~10 Mo… puis on teste avec une limite minuscule réglée directement
    s.ctx.auth.data.members[0].quotaBytes = 3000;
    let w = await s.req('PUT', '/api/v1/notes/a.md', { ...as(lea.cookie), body: { content: 'x'.repeat(2000) } });
    assert.equal(w.status, 201, w.text);
    w = await s.req('PUT', '/api/v1/notes/b.md', { ...as(lea.cookie), body: { content: 'y'.repeat(2000) } });
    assert.equal(w.status, 507);
    assert.equal(w.json.error, 'quota_exceeded');
    assert.match(w.json.message, /Espace plein/);
    // remplacer par plus petit passe toujours
    w = await s.req('PUT', '/api/v1/notes/a.md', { ...as(lea.cookie), body: { content: 'petit' } });
    assert.equal(w.status, 200, w.text);
    // le statut donne l'espace utilisé et la limite
    const st = await s.req('GET', '/api/v1/status', as(lea.cookie));
    assert.equal(st.json.quota, 3000);
    assert.ok(st.json.used > 0 && st.json.used < 3000);
    // le propriétaire voit l'espace utilisé, change ou enlève la limite
    let m = await s.req('GET', '/api/v1/members');
    assert.ok(m.json.members[0].usedBytes > 0);
    m = await s.req('PUT', `/api/v1/members/${inv2.json.id}`, { body: { quotaGb: '' } });
    assert.equal(m.json.quotaBytes, null);
    w = await s.req('PUT', '/api/v1/notes/b.md', { ...as(lea.cookie), body: { content: 'y'.repeat(5000) } });
    assert.equal(w.status, 201);
    // pas de limite pour le propriétaire ; Léa ne peut pas changer sa limite
    assert.equal((await s.req('PUT', `/api/v1/members/${inv2.json.id}`, { ...as(lea.cookie), body: { quotaGb: 100 } })).status, 403);
    assert.equal((await s.req('GET', '/api/v1/status')).json.quota, null);

    // limite de l'espace « Partagé » : vaut pour tout le monde, propriétaire compris
    const sh = '; abm_base=shared';
    assert.equal((await s.req('PUT', '/api/v1/shared-quota', { ...as(lea.cookie), body: { quotaGb: 1 } })).status, 403);
    let q = await s.req('PUT', '/api/v1/shared-quota', { body: { quotaGb: '0,01' } });
    assert.equal(q.status, 200, q.text);
    assert.equal(q.json.quotaBytes, Math.round(0.01 * 1024 ** 3));
    s.ctx.auth.data.sharedQuotaBytes = 3000;
    w = await s.req('PUT', '/api/v1/notes/commun.md', { ...as(lea.cookie, sh), body: { content: 'x'.repeat(2000) } });
    assert.equal(w.status, 201, w.text);
    w = await s.req('PUT', '/api/v1/notes/commun2.md', { ...as(s.cookie, sh), body: { content: 'y'.repeat(2000) } });
    assert.equal(w.status, 507, 'le propriétaire aussi');
    // la base de Léa n'est pas touchée par la limite du Partagé
    w = await s.req('PUT', '/api/v1/notes/c.md', { ...as(lea.cookie), body: { content: 'z'.repeat(2000) } });
    assert.equal(w.status, 201);
    m = await s.req('GET', '/api/v1/members');
    assert.equal(m.json.shared.quotaBytes, 3000);
    assert.ok(m.json.shared.usedBytes >= 2000);
    assert.equal((await s.req('GET', '/api/v1/status', as(lea.cookie, sh))).json.quota, 3000);
    q = await s.req('PUT', '/api/v1/shared-quota', { body: { quotaGb: '' } });
    assert.equal(q.json.quotaBytes, null);
    w = await s.req('PUT', '/api/v1/notes/commun2.md', { ...as(s.cookie, sh), body: { content: 'y'.repeat(2000) } });
    assert.equal(w.status, 201);
  } finally { await s.close(); }
});
