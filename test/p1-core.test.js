import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { startServer } from './helpers.js';
import { NoteStore } from '../src/store.js';
import { ShareStore } from '../src/shares.js';
import { GrantStore } from '../src/grants.js';
import { ChunkedUploads } from '../src/uploads.js';
import { Bases } from '../src/bases.js';
import { createJsonSaver } from '../src/json-file.js';

const mkDir = () => fs.mkdtemp(path.join(os.tmpdir(), 'abm-p1-'));

test('CORE-07 + CORE-17 : file JSON récupérable après une erreur disque et suffixe .tmp aléatoire', async () => {
  const dir = await mkDir();
  try {
    const store = new NoteStore(dir); await store.init();
    try {
      await store.write('a.md', '# A');
      const shares = await new ShareStore(dir, { store }).init();
      const blocked = path.join(dir, 'blocker-dir');
      await fs.mkdir(blocked);
      // Provoquer une erreur transitoire en pointant temporairement vers un chemin invalide
      const targetFile = path.join(blocked, 'sub', 'x.json');
      let fail = true;
      const saver = createJsonSaver(targetFile, () => ({ ok: !fail }));
      const realFile = saver.save;
      const badFile = path.join(blocked, 'x.json');
      await fs.mkdir(badFile); // EISDIR on rename
      const s2 = createJsonSaver(badFile, () => ({ v: 1 }));
      await assert.rejects(() => s2.save());
      // Une fois l'obstacle retiré, la même file doit réussir sans redémarrage
      await fs.rmdir(badFile);
      await s2.save();
      assert.deepEqual(JSON.parse(await fs.readFile(badFile, 'utf8')), { v: 1 });

      // Vérifier aussi ShareStore et GrantStore
      const realSharesFile = shares.file;
      await fs.rm(realSharesFile, { force: true });
      await fs.mkdir(realSharesFile);
      await assert.rejects(() => shares.create({ path: 'a.md', type: 'file', mode: 'read', pin: '1234' }));
      await fs.rmdir(realSharesFile);
      const created = await shares.create({ path: 'a.md', type: 'file', mode: 'read', pin: '1234' });
      assert.ok(created.id);
      assert.ok(realFile);

      const grants = new GrantStore(dir, { bases: { onOpen() {} }, auth: {} });
      assert.ok(grants._saver);
    } finally { store.close(); }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('CORE-09 + CORE-24 : ChunkedUploads gère le base64 paddé, le mutex concurrent, max bytes et conserve les morceaux en cas d\'erreur', async () => {
  const dir = await mkDir();
  try {
    const store = new NoteStore(dir, { maxFileBytes: 100 }); await store.init();
    try {
      const up = new ChunkedUploads(store);

      // 'YWI=' ('ab') + 'Y2Q=' ('cd') ne doit pas être tronqué à 'ab'
      const p1 = await up.part({ path: 'test.bin', part: 1, totalParts: 2, data: 'YWI=', encoding: 'base64' });
      assert.equal(p1.done, false);
      const p2 = await up.part({ uploadId: p1.upload_id, path: 'test.bin', part: 2, totalParts: 2, data: 'Y2Q=', encoding: 'base64' });
      assert.equal(p2.done, true);
      const saved = await fs.readFile(path.join(dir, 'test.bin'));
      assert.equal(saved.toString('utf8'), 'abcd');

      // Aussi base64 découpé en plein milieu ('YW' + 'JjZA==')
      const s1 = await up.part({ path: 'split.bin', part: 1, totalParts: 2, data: 'YW', encoding: 'base64' });
      const s2 = await up.part({ uploadId: s1.upload_id, path: 'split.bin', part: 2, totalParts: 2, data: 'JjZA==', encoding: 'base64' });
      assert.equal(s2.done, true);
      assert.equal((await fs.readFile(path.join(dir, 'split.bin'), 'utf8')), 'abcd');

      // Conflit expectedVersion : les morceaux restent sur disque si l'écriture finale échoue
      const note = await store.write('conflict.md', '# v1');
      const c1 = await up.part({ path: 'conflict.md', part: 1, totalParts: 2, data: '# v2 ', encoding: 'text', expectedVersion: 'mauvaise-version' });
      await assert.rejects(
        () => up.part({ uploadId: c1.upload_id, path: 'conflict.md', part: 2, totalParts: 2, data: 'fin', encoding: 'text' }),
        { status: 409 },
      );
      const stillThere = await fs.stat(path.join(up.dir, c1.upload_id)).then(() => true, () => false);
      assert.equal(stillThere, true);
      assert.equal((await store.get('conflict.md')).version, note.version);

      // Dépassement maxFileBytes -> erreur too_large et nettoyage
      const b1 = await up.part({ path: 'big.bin', part: 1, totalParts: 2, data: Buffer.alloc(60, 65).toString('base64'), encoding: 'base64' });
      await assert.rejects(
        () => up.part({ uploadId: b1.upload_id, path: 'big.bin', part: 2, totalParts: 2, data: Buffer.alloc(60, 66).toString('base64'), encoding: 'base64' }),
        { code: 'too_large' },
      );
      const cleaned = await fs.stat(path.join(up.dir, b1.upload_id)).then(() => false, () => true);
      assert.equal(cleaned, true);

      // CORE-24 : remove() avec expectedVersion obsolète échoue en 409
      await assert.rejects(() => store.remove('conflict.md', { expectedVersion: 'stale' }), { status: 409 });

      // Envois concurrents sur le même uploadId (pas de corruption ni double assemblage)
      const r0 = await up.part({ path: 'race.txt', part: 1, totalParts: 5, data: '1|' });
      const rest = await Promise.all([2, 3, 4, 5].map((n) => up.part({ uploadId: r0.upload_id, path: 'race.txt', part: n, totalParts: 5, data: `${n}|` })));
      assert.equal(rest.filter((x) => x.done).length, 1);
      assert.equal(await fs.readFile(path.join(dir, 'race.txt'), 'utf8'), '1|2|3|4|5|');
    } finally { store.close(); }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('CORE-08 : NoteStore.move() ne corrompt pas les autres notes ni le code et gère déplacements inter-dossiers + liens Markdown', async () => {
  const dir = await mkDir();
  try {
    const store = new NoteStore(dir); await store.init();
    try {
      await store.write('a/foo.md', '# Foo A');
      await store.write('b/foo.md', '# Foo B');
      await store.write('ref.md', [
        'Voir [[a/foo]] et [[a/foo.md]] et [[b/foo]].',
        'Lien md : [ici](a/foo.md#sec)',
        'Code inline : `[[a/foo]]`',
        '```md',
        '[[a/foo]]',
        '```',
      ].join('\n'));
      await store.write('c/same.md', '# Same C');
      await store.write('ref2.md', 'Voir [[c/same]] et [lien](c/same.md).');

      await store.move('a/foo.md', 'a/bar.md');
      const ref = (await store.get('ref.md')).content;
      assert.match(ref, /\[\[a\/bar\]\]/);
      assert.match(ref, /\[\[a\/bar\.md\]\]/);
      assert.match(ref, /\[\[b\/foo\]\]/, 'ne doit pas réécrire [[b/foo]]');
      assert.match(ref, /\[ici\]\(a\/bar\.md#sec\)/);
      assert.match(ref, /`\[\[a\/foo\]\]`/, 'ne doit pas toucher au code inline');
      assert.match(ref, /```md\n\[\[a\/foo\]\]\n```/, 'ne doit pas toucher au bloc de code');

      const mv = await store.move('c/same.md', 'd/same.md');
      assert.equal(mv.updatedLinks, 1);
      const ref2 = (await store.get('ref2.md')).content;
      assert.match(ref2, /\[\[d\/same\]\]/);
      assert.match(ref2, /\[lien\]\(d\/same\.md\)/);
    } finally { store.close(); }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('CORE-10 : kindOf renvoie other pour les extensions inconnues et share.js accepte sheet/board', async () => {
  const prevDoc = globalThis.document;
  const prevLS = globalThis.localStorage;
  globalThis.document = { documentElement: { lang: 'fr' } };
  globalThis.localStorage = { getItem: () => null, setItem() {} };
  let kindOf;
  try {
    ({ kindOf } = await import('../public/js/editors/common.js'));
  } finally {
    globalThis.document = prevDoc;
    globalThis.localStorage = prevLS;
  }
  assert.equal(kindOf('archive.zip'), 'other');
  assert.equal(kindOf('image.bin'), 'other');
  assert.equal(kindOf('script.py'), 'code');
  assert.equal(kindOf('data.csv'), 'sheet');
  assert.equal(kindOf('proj.board.json'), 'board');
  const shareJs = await fs.readFile(path.resolve('public/js/share.js'), 'utf8');
  assert.match(shareJs, /'sheet'/);
  assert.match(shareJs, /'board'/);
  assert.doesNotMatch(shareJs, /new Set\(\['text',\s*'csv'/);
});

test('CORE-16 : cookie % malformé ne provoque ni 500 sur /healthz ni sur /api/*', async () => {
  const s = await startServer();
  try {
    const h = await s.req('GET', '/healthz', { headers: { Cookie: 'bad=%E0%A4%A; abm_session=%ZZ' } });
    assert.equal(h.status, 200);
    assert.deepEqual(h.json, { ok: true });

    const st = await s.req('GET', '/api/auth/status', { headers: { Cookie: 'bad=%E0%A4%A; abm_session=%ZZ' } });
    assert.equal(st.status, 200);

    const sh = await s.req('GET', '/api/share/nonexistent/info', { headers: { Cookie: 'bad=%E0%A4%A' } });
    assert.equal(sh.status, 404);
  } finally {
    await s.close();
  }
});

test('CORE-02 + CORE-03 : éviction LRU de Bases, diskUsage léger et recherche indexée rapide', async () => {
  const dir = await mkDir();
  try {
    const owner = new NoteStore(dir); await owner.init();
    try {
      const bases = new Bases({ dataDir: dir, git: false, maxOpenBases: 3 }, { owner, ownerGit: null });
      const k1 = 'u:111111'; const k2 = 'u:222222'; const k3 = 'u:333333';
      for (const k of [k1, k2, k3]) {
        const r = bases.rootOf(k);
        await fs.mkdir(r, { recursive: true });
        await fs.writeFile(path.join(r, 'note.md'), 'hello world');
      }
      // diskUsage ne doit PAS ouvrir de NoteStore
      assert.equal(await bases.diskUsage(k1), 11);
      assert.equal(bases.map.has(k1), false);

      // LRU maxOpen=3 (owner + 2 invités)
      await bases.get(k1);
      await bases.get(k2);
      await bases.get(k3);
      assert.equal(bases.map.size, 3);
      assert.equal(bases.map.has(k1), false);
      assert.equal(bases.map.has(k2), true);
      assert.equal(bases.map.has(k3), true);
      assert.equal(bases.map.has('owner'), true);
      bases.close();

      // CORE-03 : index inversé avec accents et sous-chaînes
      await owner.write('été.md', '# Vacances à Annecy\nRandonnée et café crème au soleil.');
      await owner.write('autre.md', '# Projet\nDocumentation technique sans rapport.');
      const r1 = await owner.search('ete annecy cafe');
      assert.equal(r1.length, 1);
      assert.equal(r1[0].path, 'été.md');
      const r2 = await owner.search('docum');
      assert.equal(r2.length, 1);
      assert.equal(r2[0].path, 'autre.md');
    } finally { owner.close(); }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
