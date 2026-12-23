// v0.18.1 : images des partages, recherche après modification sur le disque, envois en morceaux, limite de connexion.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { startServer, tmpDir, quiet } from './helpers.js';
import { NoteStore } from '../src/store.js';
import { ShareStore } from '../src/shares.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const png = (store, name) => store.saveFile({ path: `attachments/${name}`, data: PNG, overwrite: true });

test('partage : les images du propriétaire suivent, celles d\'un visiteur restent refusées', async () => {
  const s = await startServer();
  try {
    const { store, shares } = s.ctx;
    for (const n of ['a.png', 'b.png', 'prive.png', 'prive2.png', 'disque.png']) await png(store, n);
    await store.write('p/Doc.md', '# Doc\n![[a.png]]\n');
    const sh = await s.req('POST', '/api/v1/shares', { body: { path: 'p', type: 'folder', mode: 'edit', pin: '1234' } });
    const id = sh.json.id;
    const login = await s.req('POST', `/api/share/${id}/login`, { useCookie: false, headers: { 'X-ABM': '1' }, body: { name: 'Eve', pin: '1234' } });
    const vis = { useCookie: false, headers: { Cookie: login.headers.getSetCookie()[0].split(';')[0], 'X-ABM': '1' } };
    const see = async (link, note = 'Doc.md') => (await s.req('GET', `/api/share/${id}/raw?note=${note}&link=${link}`, vis)).status;
    const text = async () => (await store.get('p/Doc.md')).content;
    assert.equal(await see('a.png'), 200);

    await store.write('p/Doc.md', `${await text()}![[b.png]]\n`);
    assert.equal(await see('b.png'), 200, 'image ajoutée par le propriétaire après le partage');

    // le visiteur ajoute une image privée ; le propriétaire enregistre ensuite, puis déplace la note
    await s.req('PUT', `/api/share/${id}/note?path=Doc.md`, { ...vis, body: { content: `${await text()}![[prive.png]]\n![[pas-encore.png]]\n` } });
    await store.write('p/Doc.md', `${await text()}\nmot du propriétaire\n`);
    assert.equal(await see('prive.png'), 404);
    await png(store, 'pas-encore.png');
    assert.equal(await see('pas-encore.png'), 404, 'image privée arrivée après le lien du visiteur');
    await store.move('p/Doc.md', 'p/Autre.md');
    assert.equal(await see('prive.png', 'Autre.md'), 404);
    assert.equal(await see('b.png', 'Autre.md'), 200);

    // une écriture du visiteur vue d'abord par une lecture du disque ne passe pas pour celle du propriétaire
    const atomic = store.atomicWrite.bind(store);
    store.atomicWrite = async (...a) => { await atomic(...a); await store.get('p/Autre.md'); };
    await s.req('PUT', `/api/share/${id}/note?path=Autre.md`, { ...vis, body: { content: '# Doc\n![[b.png]]\n![[prive2.png]]\n' } });
    store.atomicWrite = atomic;
    assert.equal(await see('prive2.png', 'Autre.md'), 404);

    // modifiée directement sur le disque par le propriétaire
    await fs.appendFile(path.join(s.dataDir, 'p/Autre.md'), '![[disque.png]]\n');
    await store.scan(true);
    assert.equal(await see('disque.png', 'Autre.md'), 200);

    // image envoyée après la note qui l'affiche
    await store.write('p/Suite.md', '# Suite\n![[tard.png]]\n');
    await png(store, 'tard.png');
    assert.equal(await see('tard.png', 'Suite.md'), 200);

    // « Actualiser les images » accepte tout
    assert.equal((await s.req('PATCH', `/api/v1/shares/${id}`, { body: { refreshAttachments: true } })).status, 200);
    assert.equal(await see('prive2.png', 'Autre.md'), 200);
    assert.equal(shares.find(id).denied, undefined);
  } finally { await s.close(); }
});

test('partage créé avant la 0.18 : ses images sont retrouvées au démarrage', async () => {
  const dir = await tmpDir();
  const store = new NoteStore(dir, { log: quiet });
  await store.init();
  try {
    await png(store, 'a.png');
    await store.write('Doc.md', '# Doc\n![[a.png]]\n');
    await fs.writeFile(path.join(dir, '.agent-base-memory/shares.json'), JSON.stringify({ version: 1, secret: 'x', shares: [{ id: 'abcdefgh', path: 'Doc.md', type: 'file', mode: 'read' }] }));
    const shares = await new ShareStore(dir, { store, log: quiet }).init();
    assert.deepEqual(shares.data.shares[0].attachments, ['attachments/a.png']);
  } finally { store.close(); await fs.rm(dir, { recursive: true, force: true }); }
});

test('recherche : index tenu à jour note par note, même modifiée sur le disque et lue avant le scan', async () => {
  const dir = await tmpDir();
  const store = new NoteStore(dir, { log: quiet });
  await fs.writeFile(path.join(dir, 'a.md'), '# A\n\nancien\n');
  await store.scan();
  const n = async (q) => (await store.search(q)).length;
  try {
    assert.equal(await n('ancien'), 1);
    const events = [];
    store.on('change', (e) => events.push(...e.changes.map((c) => c.path)));
    await fs.writeFile(path.join(dir, 'a.md'), '# A\n\nnouveauterme ici\n');
    await store.get('a.md');
    await store.scan();
    assert.deepEqual([await n('nouveauterme'), await n('ancien')], [1, 0]);
    assert.deepEqual(events, ['a.md'], 'les pages ouvertes sont prévenues une fois');
    const idx = store.searchIndex();
    await store.write('b.md', '# B\n\nnouveauterme bis\n');
    assert.equal(await n('nouveauterme'), 2);
    await store.write('b.md', '# B\n\nautre\n');
    await store.move('a.md', 'c/d.md');
    assert.deepEqual((await store.search('nouveauterme')).map((r) => r.path), ['c/d.md']);
    await store.remove('b.md');
    assert.equal(await n('autre'), 0);
    assert.equal(store.searchIndex(), idx, 'index mis à jour, pas refait');
    // même contenu qu'un index refait de zéro
    const flat = (i) => JSON.stringify([...i.byToken].map(([t, m]) => [t, [...m].sort()]).sort());
    const kept = flat(idx);
    store._searchIdx = null;
    assert.equal(kept, flat(store.searchIndex()));
  } finally { store.close(); await fs.rm(dir, { recursive: true, force: true }); }
});

test('MCP upload_chunk : morceaux envoyés en même temps, un seul fichier', async () => {
  const s = await startServer();
  try {
    const { token } = (await s.req('POST', '/api/v1/tokens', { body: { name: 'agent', scope: 'write' } })).json;
    const call = async (args) => {
      const r = await s.req('POST', '/mcp', { token, headers: { Accept: 'application/json, text/event-stream' }, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'upload_chunk', arguments: { path: 'up/f.bin', total_parts: 6, encoding: 'base64', ...args } } } });
      return JSON.parse(r.json.result.content[0].text);
    };
    const first = await call({ part: 1, data: Buffer.from('AAA').toString('base64') });
    const rest = await Promise.all([2, 3, 4, 5, 6].map((part) => call({ part, upload_id: first.upload_id, data: Buffer.from(String(part).repeat(3)).toString('base64') })));
    assert.equal(rest.filter((r) => r.done).length, 1);
    assert.deepEqual(await fs.readdir(path.join(s.dataDir, 'up')), ['f.bin']);
    assert.equal(await fs.readFile(path.join(s.dataDir, 'up/f.bin'), 'utf8'), 'AAA222333444555666');
  } finally { await s.close(); }
});

test('connexion : des essais faux venus d\'ailleurs ne bloquent pas une adresse déjà connectée', async () => {
  const s = await startServer();
  try {
    const { auth } = s.ctx;
    const good = (ip, step) => auth.login({ username: 'paul', password: 'motdepasse-solide', code: s.code(step), ip });
    await good('1.1.1.1', 1);
    for (let i = 0; i < 12; i++) auth.userLimiter.fail('user:paul');
    auth.userLimiter.check('user:paul'); // 12 essais ne suffisent plus à bloquer le compte
    for (let i = 0; i < 60; i++) auth.userLimiter.fail('user:paul');
    await assert.rejects(good('2.2.2.2', 0), (e) => e.status === 429);
    await assert.rejects(good('1.1.1.1', 0), (e) => e.status === 401, 'code déjà dépassé : refusé, mais pas bloqué');
  } finally { await s.close(); }
});
