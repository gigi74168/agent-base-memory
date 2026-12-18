// v0.13 : avatar de chaque compte (tête dessinée ou photo), vérifié côté serveur.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';
import { cleanAvatar } from '../src/auth.js';

test('avatar : enregistré, renvoyé par /auth/status, visible dans la liste des comptes', async () => {
  const s = await startServer();
  try {
    let st = await s.req('GET', '/api/auth/status');
    assert.equal(st.json.avatar, null, 'pas d’avatar au départ');
    const put = await s.req('PUT', '/api/auth/avatar', { body: { avatar: { style: 'pixel', color: 3, seed: 'abc123', extra: 'x' } } });
    assert.equal(put.status, 200, put.text);
    assert.deepEqual(put.json.avatar, { style: 'pixel', color: 3, seed: 'abc123' });
    st = await s.req('GET', '/api/auth/status');
    assert.deepEqual(st.json.avatar, { style: 'pixel', color: 3, seed: 'abc123' });
    // une photo (petite) passe, puis revient à la tête par défaut
    const photo = 'data:image/jpeg;base64,' + Buffer.alloc(30000, 7).toString('base64');
    assert.equal((await s.req('PUT', '/api/auth/avatar', { body: { avatar: { photo } } })).status, 200);
    assert.equal((await s.req('GET', '/api/auth/status')).json.avatar.photo, photo);
    assert.equal((await s.req('PUT', '/api/auth/avatar', { body: { avatar: null } })).json.avatar, null);
    // un compte invité a son propre avatar, que le propriétaire voit dans la liste
    await s.req('POST', '/api/v1/members', { body: { username: 'lea' } });
    s.ctx.auth.data.members[0].avatar = { style: 'tampon' };
    const list = await s.req('GET', '/api/v1/members');
    assert.deepEqual(list.json.members[0].avatar, { style: 'tampon' });
    // il faut une session de l'appli
    assert.equal((await s.req('PUT', '/api/auth/avatar', { body: { avatar: { style: 'bulle' } }, useCookie: false })).status, 401);
  } finally { await s.close(); }
});

test('avatar : refuse les styles inconnus, les fausses photos et les photos trop lourdes', async () => {
  assert.throws(() => cleanAvatar({ style: 'licorne' }), /Style/);
  assert.throws(() => cleanAvatar({ photo: 'data:image/svg+xml;base64,PHN2Zz4=' }), /invalide/);
  assert.throws(() => cleanAvatar({ photo: 'javascript:alert(1)' }), /invalide/);
  assert.throws(() => cleanAvatar({ photo: 'data:image/png;base64,' + 'A'.repeat(210000) }), /lourde/);
  assert.deepEqual(cleanAvatar({ style: 'bloc', color: 99, seed: '<script>' }), { style: 'bloc' });
  assert.equal(cleanAvatar(null), null);
  const s = await startServer();
  try {
    const big = await s.req('PUT', '/api/auth/avatar', { body: { avatar: { photo: 'data:image/png;base64,' + 'A'.repeat(210000) } } });
    assert.equal(big.status, 400);
    assert.equal(big.json.error, 'avatar_too_big');
  } finally { await s.close(); }
});
