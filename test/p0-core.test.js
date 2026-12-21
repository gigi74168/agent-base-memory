// Tests de régression P0 core : CORE-05, CORE-06, CORE-01, CORE-04.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { startServer, tmpDir, quiet } from './helpers.js';
import { NoteStore } from '../src/store.js';
import { GitHistory } from '../src/git.js';
import { totp } from '../src/totp.js';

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
const as = (cookie) => ({ useCookie: false, headers: { Cookie: cookie, 'X-ABM': '1' } });

async function mcpCall(s, token, method, params = {}) {
  const res = await fetch(`${s.base}/mcp`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return (await res.json()).result;
}

// ==================== CORE-05 ====================

test('CORE-05 : fichier et dossier nommés meta.json + restauration héritée (corbeille)', async () => {
  const dir = await tmpDir();
  try {
    const store = new NoteStore(dir, { log: quiet });
    await store.init();

    // 1. Fichier meta.json (racine et sous-dossier)
    const rootContent = '{"hello":"root"}';
    const subContent = '{"hello":"sub"}';
    await store.writeText('meta.json', rootContent);
    await store.writeText('projets/meta.json', subContent);

    const r1 = await store.removeFile('meta.json');
    const r2 = await store.removeFile('projets/meta.json');
    const list = await store.trashList();
    assert.ok(list.some((x) => x.id === r1.trashId && x.path === 'meta.json'));
    assert.ok(list.some((x) => x.id === r2.trashId && x.path === 'projets/meta.json'));

    const meta1 = JSON.parse(await fs.readFile(path.join(store.trashDir, r1.trashId, 'meta.json'), 'utf8'));
    assert.equal(meta1.id, r1.trashId);
    assert.equal(meta1.payload, 'payload');
    assert.equal(await fs.readFile(path.join(store.trashDir, r1.trashId, 'payload', 'meta.json'), 'utf8'), rootContent);

    await store.trashRestore(r1.trashId);
    await store.trashRestore(r2.trashId);
    assert.equal(await fs.readFile(path.join(dir, 'meta.json'), 'utf8'), rootContent);
    assert.equal(await fs.readFile(path.join(dir, 'projets', 'meta.json'), 'utf8'), subContent);

    // 2. Dossier non vide nommé meta.json
    await store.write('autres/meta.json/note.md', '# Dedans');
    const rf = await store.removeFolder('autres/meta.json', { all: true });
    assert.ok((await store.trashList()).some((x) => x.id === rf.trashId && x.type === 'folder'));
    await store.trashRestore(rf.trashId);
    assert.equal(await fs.readFile(path.join(dir, 'autres', 'meta.json', 'note.md'), 'utf8'), '# Dedans');

    // 3. Entrée de corbeille héritée (sans meta.payload)
    const legacyId = 'legacy0001';
    const legacyDir = path.join(store.trashDir, legacyId);
    await fs.mkdir(legacyDir, { recursive: true });
    await fs.writeFile(path.join(legacyDir, 'legacy.md'), '# Ancien');
    await fs.writeFile(path.join(legacyDir, 'meta.json'), JSON.stringify({
      id: legacyId, path: 'legacy.md', name: 'legacy.md', type: 'file', kind: 'note', size: 8, count: 1, deletedAt: new Date().toISOString(), author: 'web',
    }));
    await store.trashRestore(legacyId);
    assert.equal(await fs.readFile(path.join(dir, 'legacy.md'), 'utf8'), '# Ancien');
    store.close();
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

// ==================== CORE-06 ====================

test('CORE-06 : writeText mode:update, dispatch write_shared par fileKind et ensureFresh()', async () => {
  const s = await startServer();
  try {
    const store = s.ctx.store;
    // Direct : writeText mode:'update' sur fichier absent -> 404 sans création
    await assert.rejects(
      () => store.writeText('absent.txt', 'hello', { mode: 'update' }),
      (e) => e.status === 404 && e.code === 'file_not_found',
    );
    assert.equal(await fs.stat(path.join(s.dataDir, 'absent.txt')).catch(() => null), null);

    // Partage entre comptes + MCP write_shared
    const lea = await invite(s, 'lea');
    const tok = (await s.req('POST', '/api/v1/tokens', { ...as(lea.cookie), body: { name: 'lea-agent', scope: 'write' } })).json.token;

    await store.writeText('shared.csv', 'a,b\n1,2\n');
    await store.write('SharedNote.md', '# Note');
    await store.write('Deck.slides.md', '# Diapo 1');
    const gCsv = (await s.req('POST', '/api/v1/grants', { body: { path: 'shared.csv', to: 'lea', mode: 'edit' } })).json.id;
    const gNote = (await s.req('POST', '/api/v1/grants', { body: { path: 'SharedNote.md', to: 'lea', mode: 'edit' } })).json.id;
    const gSlide = (await s.req('POST', '/api/v1/grants', { body: { path: 'Deck.slides.md', to: 'lea', mode: 'edit' } })).json.id;

    // Suppression des originaux -> MCP write_shared renvoie 404 (pas use_notes_api, pas de résurrection)
    await store.removeFile('shared.csv');
    await store.remove('SharedNote.md');
    await store.remove('Deck.slides.md');

    const wCsv = await mcpCall(s, tok, 'tools/call', { name: 'write_shared', arguments: { id: gCsv, content: 'x' } });
    assert.equal(wCsv.isError, true);
    assert.match(wCsv.content[0].text, /file_not_found/);
    assert.equal(await fs.stat(path.join(s.dataDir, 'shared.csv')).catch(() => null), null);

    const wNote = await mcpCall(s, tok, 'tools/call', { name: 'write_shared', arguments: { id: gNote, content: 'x' } });
    assert.equal(wNote.isError, true);
    assert.match(wNote.content[0].text, /note_not_found/);
    assert.doesNotMatch(wNote.content[0].text, /use_notes_api/);
    assert.equal(await fs.stat(path.join(s.dataDir, 'SharedNote.md')).catch(() => null), null);

    const wSlide = await mcpCall(s, tok, 'tools/call', { name: 'write_shared', arguments: { id: gSlide, content: 'x' } });
    assert.equal(wSlide.isError, true);
    assert.match(wSlide.content[0].text, /note_not_found/);
    assert.doesNotMatch(wSlide.content[0].text, /use_notes_api/);

    // Suppression directe sur le disque (index potentiellement obsolète) -> PUT /:id/text et /:id/note -> 404
    await store.writeText('disk.txt', 'v1');
    await store.write('DiskNote.md', '# v1');
    const shTxt = (await s.req('POST', '/api/v1/shares', { body: { path: 'disk.txt', type: 'file', mode: 'edit', pin: '1111' } })).json.id;
    const shNote = (await s.req('POST', '/api/v1/shares', { body: { path: 'DiskNote.md', type: 'file', mode: 'edit', pin: '2222' } })).json.id;
    const gTxt2 = (await s.req('POST', '/api/v1/grants', { body: { path: 'disk.txt', to: 'lea', mode: 'edit' } })).json.id;
    const gNote2 = (await s.req('POST', '/api/v1/grants', { body: { path: 'DiskNote.md', to: 'lea', mode: 'edit' } })).json.id;

    const l1 = await fetch(`${s.base}/api/share/${shTxt}/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ABM': '1' }, body: JSON.stringify({ name: 'A', pin: '1111' }) });
    const c1 = l1.headers.getSetCookie().find((c) => c.startsWith(`abm_share_${shTxt}=`)).split(';')[0];
    const l2 = await fetch(`${s.base}/api/share/${shNote}/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ABM': '1' }, body: JSON.stringify({ name: 'B', pin: '2222' }) });
    const c2 = l2.headers.getSetCookie().find((c) => c.startsWith(`abm_share_${shNote}=`)).split(';')[0];

    await fs.unlink(path.join(s.dataDir, 'disk.txt'));
    await fs.unlink(path.join(s.dataDir, 'DiskNote.md'));
    store.dirty = true;

    assert.equal((await s.req('PUT', `/api/share/${shTxt}/text`, { useCookie: false, headers: { Cookie: c1, 'X-ABM': '1' }, body: { content: 'revive' } })).status, 404);
    assert.equal((await s.req('PUT', `/api/v1/grants/${gTxt2}/text`, { ...as(lea.cookie), body: { content: 'revive' } })).status, 404);
    assert.equal((await s.req('PUT', `/api/share/${shNote}/note`, { useCookie: false, headers: { Cookie: c2, 'X-ABM': '1' }, body: { content: 'revive' } })).status, 404);
    assert.equal((await s.req('PUT', `/api/v1/grants/${gNote2}/note`, { ...as(lea.cookie), body: { content: 'revive' } })).status, 404);
    assert.equal(await fs.stat(path.join(s.dataDir, 'disk.txt')).catch(() => null), null);
    assert.equal(await fs.stat(path.join(s.dataDir, 'DiskNote.md')).catch(() => null), null);
  } finally { await s.close(); }
});

// ==================== CORE-01 ====================

test('CORE-01 : parité resolveLink() et sonde perf 1 000 notes linkIndex()', async () => {
  const dir = await tmpDir();
  try {
    const store = new NoteStore(dir, { log: quiet });
    await store.init();
    await store.write('Alpha.md', '# Alpha');
    await store.write('sub/Beta.md', '# Sub Beta');
    await store.write('deep/folder/Beta.md', '# Deep Beta');
    await store.write('sub/Foo.md', '# Foo note');
    await store.saveFile({ path: 'assets/Foo.png', data: Buffer.from('89504e470d0a1a0a', 'hex'), overwrite: true });

    // Parité pools séparés, priorité relative et chemin le plus court
    assert.equal(store.resolveLink('Foo', 'sub/Beta.md'), 'sub/Foo.md');
    assert.equal(store.resolveLink('Foo.png', 'sub/Beta.md'), 'assets/Foo.png');
    assert.equal(store.resolveLink('beta', 'sub/Foo.md'), 'sub/Beta.md');
    assert.equal(store.resolveLink('Beta', 'Alpha.md'), 'sub/Beta.md'); // plus court chemin gagne
    assert.equal(store.resolveLink('alpha', 'sub/Beta.md'), 'Alpha.md');
    assert.equal(store.resolveLink('sub/beta', 'Alpha.md'), 'sub/Beta.md');
    store.close();
  } finally { await fs.rm(dir, { recursive: true, force: true }); }

  // Sonde perf 1 000 notes
  const pdir = await tmpDir();
  try {
    for (let f = 0; f < 10; f++) {
      await fs.mkdir(path.join(pdir, `f${f}`), { recursive: true });
      for (let i = 0; i < 100; i++) {
        const n = f * 100 + i;
        const a = `note-${(n + 1) % 1000}`;
        const b = `note-${(n + 37) % 1000}`;
        const c = `note-${(n + 113) % 1000}`;
        await fs.writeFile(path.join(pdir, `f${f}`, `note-${n}.md`), `# Note ${n}\nVoir [[${a}]], [[${b}]] et [[${c}]].\n`);
      }
    }
    const store = new NoteStore(pdir, { log: quiet });
    await store.init();
    assert.equal(store.notes.size, 1000);
    const t0 = performance.now();
    const li = store.linkIndex();
    const elapsed = performance.now() - t0;
    assert.equal(li.outgoing.size, 1000);
    assert.ok(elapsed < 250, `linkIndex(1000) trop lent : ${elapsed.toFixed(1)} ms`);
    store.close();
  } finally { await fs.rm(pdir, { recursive: true, force: true }); }
});

// ==================== CORE-04 ====================

test('CORE-04 : écriture incrémentale sans scan(), lock libéré avant git, revision et historique git', async () => {
  const dir = await tmpDir();
  try {
    const git = new GitHistory(dir, { enabled: true, log: quiet });
    await git.init();
    const store = new NoteStore(dir, { git, log: quiet });
    await store.init();

    // 1. Pas de scan() complet lors d'une écriture simple
    let scanCalls = 0;
    const origScan = store.scan.bind(store);
    store.scan = (...args) => { scanCalls++; return origScan(...args); };
    const w1 = await store.write('A.md', '# v1', { author: 'paul' });
    assert.equal(scanCalls, 0, 'write() ne doit pas appeler scan() complet');
    assert.equal(typeof w1.revision, 'number');

    const wSame = await store.write('A.md', '# v1', { author: 'paul' });
    assert.equal(wSame.changed, false);
    assert.equal(wSame.revision, w1.revision, 'PUT inchangé ne doit pas incrémenter revision');

    // 2. withLock() est libéré pendant que git.commitAll() est en attente
    let releaseCommit;
    const commitStarted = new Promise((res) => {
      const orig = git.commitAll.bind(git);
      git.commitAll = async (...args) => {
        res();
        await new Promise((r) => { releaseCommit = r; });
        return orig(...args);
      };
    });
    const pendingWrite = store.write('B.md', '# B', { author: 'paul' });
    await commitStarted;
    let enteredLock = false;
    await store.withLock(async () => { enteredLock = true; });
    assert.equal(enteredLock, true, 'withLock() doit être libéré avant la fin de git.commitAll()');
    releaseCommit();
    await pendingWrite;
    store.close();
  } finally { await fs.rm(dir, { recursive: true, force: true }); }

  // 3. Intégration HTTP : revision + ordre historique git (même auteur + paul -> lea)
  const s = await startServer();
  try {
    const p1 = await s.req('PUT', '/api/v1/notes/Hist.md', { body: { content: '# v1' } });
    assert.equal(p1.status, 201);
    assert.equal(p1.json.revision, (await s.req('GET', '/api/v1/status')).json.revision);

    const pSame = await s.req('PUT', '/api/v1/notes/Hist.md', { body: { content: '# v1' } });
    assert.equal(pSame.json.revision, p1.json.revision);

    const p2 = await s.req('PUT', '/api/v1/notes/Hist.md', { body: { content: '# v2' } });
    assert.equal(p2.json.revision, p1.json.revision + 1);

    const histSame = await s.req('GET', '/api/v1/notes/Hist.md/history');
    assert.equal(histSame.status, 200);
    assert.ok(histSame.json.history.length >= 2);
    assert.equal(histSame.json.history[0].author, 'web');

    const lea = await invite(s, 'lea');
    const tokPaul = (await s.req('POST', '/api/v1/tokens', { body: { name: 'paul', scope: 'write', base: 'shared' } })).json.token;
    const tokLea = (await s.req('POST', '/api/v1/tokens', { useCookie: false, headers: { Cookie: lea.cookie, 'X-ABM': '1' }, body: { name: 'lea', scope: 'write', base: 'shared' } })).json.token;
    const sharedP1 = await s.req('PUT', '/api/v1/notes/Collab.md', { token: tokPaul, body: { content: '# paul' } });
    assert.equal(sharedP1.status, 201);
    const sharedP2 = await s.req('PUT', '/api/v1/notes/Collab.md', { token: tokLea, body: { content: '# paul + lea' } });
    assert.equal(sharedP2.status, 200);
    const hCollab = await s.req('GET', '/api/v1/notes/Collab.md/history', { token: tokPaul });
    assert.ok(hCollab.json.history.some((v) => v.author === 'paul'));
    assert.ok(hCollab.json.history.some((v) => v.author === 'lea'));

    // Guard SSE / saveNow dans public/js/app.js
    const appJs = await fs.readFile(path.resolve('public/js/app.js'), 'utf8');
    assert.match(appJs, /r\.revision\s*===\s*state\.revision\s*\+\s*1/);
    assert.match(appJs, /ev\.revision\s*<=\s*state\.revision/);
  } finally { await s.close(); }
});
