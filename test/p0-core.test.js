// Tests de régression P0 core : CORE-05, CORE-06, CORE-01, CORE-04.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { startServer, tmpDir, quiet } from './helpers.js';
import { NoteStore } from '../src/store.js';
import { GitHistory } from '../src/git.js';
import { totp } from '../src/totp.js';

const execFileAsync = promisify(execFile);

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

    // 4. Entrées meta.json corrompues ('.', '..', legacy 'meta.json') -> 404 trash_not_found
    const badEntries = [
      { id: 'corrupt001', path: 'evil-legacy-dotdot', name: '..', type: 'file', kind: 'text', size: 1, count: 1, deletedAt: new Date().toISOString() },
      { id: 'corrupt002', path: 'evil-payload-dotdot', name: '..', payload: 'payload', type: 'file', kind: 'text', size: 1, count: 1, deletedAt: new Date().toISOString() },
      { id: 'corrupt003', path: 'evil-dot', name: '.', payload: 'payload', type: 'file', kind: 'text', size: 1, count: 1, deletedAt: new Date().toISOString() },
      { id: 'corrupt004', path: 'evil-legacy-meta', name: 'meta.json', type: 'file', kind: 'text', size: 1, count: 1, deletedAt: new Date().toISOString() },
    ];
    for (const m of badEntries) {
      const bdir = path.join(store.trashDir, m.id);
      await fs.mkdir(path.join(bdir, 'payload'), { recursive: true });
      await fs.writeFile(path.join(bdir, 'meta.json'), JSON.stringify(m));
      await assert.rejects(
        () => store.trashRestore(m.id),
        (e) => e.status === 404 && e.code === 'trash_not_found',
        `${m.id} (${m.name}, payload=${m.payload}) doit être rejeté`,
      );
    }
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

    // Suppression via store -> CAN-SEC-10 révoque immédiatement le grant (pas de résurrection)
    await store.removeFile('shared.csv');
    await store.remove('SharedNote.md');
    await store.remove('Deck.slides.md');

    const wCsv = await mcpCall(s, tok, 'tools/call', { name: 'write_shared', arguments: { id: gCsv, content: 'x' } });
    assert.equal(wCsv.isError, true);
    assert.match(wCsv.content[0].text, /grant_not_found|file_not_found/);
    assert.equal(await fs.stat(path.join(s.dataDir, 'shared.csv')).catch(() => null), null);

    const wNote = await mcpCall(s, tok, 'tools/call', { name: 'write_shared', arguments: { id: gNote, content: 'x' } });
    assert.equal(wNote.isError, true);
    assert.match(wNote.content[0].text, /grant_not_found|note_not_found/);
    assert.doesNotMatch(wNote.content[0].text, /use_notes_api/);
    assert.equal(await fs.stat(path.join(s.dataDir, 'SharedNote.md')).catch(() => null), null);

    const wSlide = await mcpCall(s, tok, 'tools/call', { name: 'write_shared', arguments: { id: gSlide, content: 'x' } });
    assert.equal(wSlide.isError, true);
    assert.match(wSlide.content[0].text, /grant_not_found|note_not_found/);
    assert.doesNotMatch(wSlide.content[0].text, /use_notes_api/);

    // Suppression directe sur le disque (index potentiellement obsolète) -> PUT /:id/text, /:id/note et write_shared -> 404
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

    const wDiskTxt = await mcpCall(s, tok, 'tools/call', { name: 'write_shared', arguments: { id: gTxt2, content: 'revive' } });
    assert.equal(wDiskTxt.isError, true);
    assert.match(wDiskTxt.content[0].text, /file_not_found/);

    const wDiskNote = await mcpCall(s, tok, 'tools/call', { name: 'write_shared', arguments: { id: gNote2, content: 'revive' } });
    assert.equal(wDiskNote.isError, true);
    assert.match(wDiskNote.content[0].text, /note_not_found/);
    assert.doesNotMatch(wDiskNote.content[0].text, /use_notes_api/);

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
    // v0.20 : un agent qui remplace une note existante sans sa version est arrêté (pas d'écrasement à l'aveugle)
    const blind = await s.req('PUT', '/api/v1/notes/Collab.md', { token: tokLea, body: { content: '# lea seule' } });
    assert.equal(blind.status, 409);
    assert.match(JSON.stringify(blind.json), /version_required/);
    const sharedP2 = await s.req('PUT', '/api/v1/notes/Collab.md', { token: tokLea, body: { content: '# paul + lea', expected_version: sharedP1.json.version } });
    assert.equal(sharedP2.status, 200);
    const hCollab = await s.req('GET', '/api/v1/notes/Collab.md/history', { token: tokPaul });
    assert.ok(hCollab.json.history.some((v) => v.author === 'paul'));
    assert.ok(hCollab.json.history.some((v) => v.author === 'lea'));

    // Guard SSE / saveNow dans public/js/app.js
    const appJs = await fs.readFile(path.resolve('public/js/app.js'), 'utf8');
    assert.match(appJs, /r\.revision\s*===\s*state\.revision\s*\+\s*1/);
    assert.match(appJs, /ev\.revision\s*===\s*state\.revision/);
  } finally { await s.close(); }
});

test('CORE-04 : :(literal) pathspec, LC_ALL=C, sérialisation par chemin (write/write, write/remove, remove/write)', async () => {
  // 1. LC_ALL: 'C' présent dans src/git.js et no-op commitAll() renvoie false sans avertissement
  const gitSrc = await fs.readFile(path.resolve('src/git.js'), 'utf8');
  assert.match(gitSrc, /LC_ALL:\s*'C'/);
  assert.match(gitSrc, /:\(literal\)/);

  const dir = await tmpDir();
  try {
    const warns = [];
    const log = { log() {}, warn(...a) { warns.push(a.join(' ')); }, error() {}, info() {} };
    const git = new GitHistory(dir, { enabled: true, log });
    await git.init();
    const store = new NoteStore(dir, { git, log });
    await store.init();

    // No-op commitAll() sous locale française éventuelle -> false sans warning
    const prevLcAll = process.env.LC_ALL;
    process.env.LC_ALL = 'fr_FR.UTF-8';
    try {
      const changed = await git.commitAll('Rien à valider', 'paul');
      assert.equal(changed, false);
      assert.deepEqual(warns, []);
    } finally {
      if (prevLcAll === undefined) delete process.env.LC_ALL;
      else process.env.LC_ALL = prevLcAll;
    }

    // 2. Fichier avec crochets : draft [v1].md ne doit pas commiter draft v.md non suivi
    await fs.writeFile(path.join(dir, 'draft v.md'), '# unrelated');
    await store.write('draft [v1].md', '# bracketed', { author: 'paul' });
    const vHist = await git.history('draft v.md');
    assert.equal(vHist.length, 0, 'draft v.md ne doit jamais être commité par draft [v1].md');
    const bracketHist = await git.history('draft [v1].md');
    assert.equal(bracketHist.length, 1);
    assert.equal(bracketHist[0].author, 'paul');

    // 3. 5 écritures parallèles alternées paul/lea sur la même note -> 5/5 commits avec auteur == contenu
    const authors = ['paul', 'lea', 'paul', 'lea', 'paul'];
    await Promise.all(authors.map((a, i) => store.write('race.md', `# Version ${i + 1} by ${a}`, { author: a })));
    const { stdout: raceLog } = await execFileAsync('git', ['log', '--format=%H|%an|%s', '--', 'race.md'], { cwd: dir });
    const raceCommits = raceLog.trim().split('\n').filter(Boolean);
    assert.equal(raceCommits.length, 5, `attendu 5/5 commits pour race.md, obtenu ${raceCommits.length}`);
    for (const line of raceCommits) {
      const [hash, author] = line.split('|');
      const { stdout: content } = await execFileAsync('git', ['show', `${hash}:race.md`], { cwd: dir });
      assert.ok(content.trim().endsWith(`by ${author}`), `commit ${hash} author=${author} ne correspond pas au contenu: ${content}`);
    }

    // 4. write('eph.md', paul) + remove('eph.md', lea) concurrents -> les 2 commits sont préservés
    await store.write('eph.md', '# v1', { author: 'init' });
    await Promise.all([
      store.write('eph.md', '# v2', { author: 'paul' }),
      store.remove('eph.md', { author: 'lea' }),
    ]);
    const { stdout: ephLog } = await execFileAsync('git', ['log', '--format=%an|%s', '--', 'eph.md'], { cwd: dir });
    assert.ok(ephLog.includes('paul|Modifie eph.md'), `manque paul|Modifie eph.md dans:\n${ephLog}`);
    assert.ok(ephLog.includes('lea|Supprime eph.md (corbeille)'), `manque lea|Supprime eph.md (corbeille) dans:\n${ephLog}`);

    // 5. remove('A.md', paul) + write('B.md', lea) avec queue git bloquée -> B.md n'est jamais attribué à paul
    await store.write('A.md', '# A', { author: 'init' });
    let releaseQueue;
    const origQueue = git.queue;
    git.queue = origQueue.then(() => new Promise((r) => { releaseQueue = r; }));
    const pRem = store.remove('A.md', { author: 'paul' });
    const pWriteB = store.write('B.md', '# B', { author: 'lea' });
    await new Promise((r) => setTimeout(r, 40));
    releaseQueue();
    await Promise.all([pRem, pWriteB]);
    const bHist = await git.history('B.md');
    assert.equal(bHist.length, 1);
    assert.equal(bHist[0].author, 'lea', 'B.md ne doit jamais être attribué à paul lors d’un remove(A.md) concurrent');
    assert.equal(bHist[0].message, 'Crée B.md');

    store.close();
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('CORE-04 R3 : saveFile collision lock, move/removeFolder races, untracked delete, history :(literal)', async () => {
  const dir = await tmpDir();
  try {
    const warns = [];
    const log = { log() {}, warn(...a) { warns.push(a.join(' ')); }, error() {}, info() {} };
    const git = new GitHistory(dir, { enabled: true, log });
    await git.init();
    const store = new NoteStore(dir, { git, log });
    await store.init();

    const holdQueue = () => {
      let release;
      const orig = git.queue;
      git.queue = orig.then(() => new Promise((r) => { release = r; }));
      return () => release();
    };

    // 1. saveFile collision rename vs saveFile(overwrite:true) on doc (2).pdf
    await store.saveFile({ path: 'doc.pdf', data: Buffer.from('%PDF-1.4 INIT'), author: 'init', overwrite: true });
    let rel = holdQueue();
    const pPaulPdf = store.saveFile({ path: 'doc.pdf', data: Buffer.from('%PDF-1.4 PAUL'), author: 'paul', overwrite: false });
    const pLeaPdf = store.saveFile({ path: 'doc (2).pdf', data: Buffer.from('%PDF-1.4 LEA'), author: 'lea', overwrite: true });
    await new Promise((r) => setTimeout(r, 40));
    rel();
    await Promise.all([pPaulPdf, pLeaPdf]);
    const { stdout: pdfLog } = await execFileAsync('git', ['log', '--format=%H|%an|%s', '--', ':(literal)doc (2).pdf'], { cwd: dir });
    const pdfCommits = pdfLog.trim().split('\n').filter(Boolean);
    assert.ok(pdfCommits.length >= 1, 'doc (2).pdf doit avoir au moins un commit');
    for (const line of pdfCommits) {
      const [hash, author] = line.split('|');
      const { stdout: body } = await execFileAsync('git', ['show', `${hash}:doc (2).pdf`], { cwd: dir });
      assert.ok(body.includes(author.toUpperCase()), `doc (2).pdf ${hash} author=${author} ne correspond pas au contenu=${body}`);
    }
    const { stdout: pdf3Log } = await execFileAsync('git', ['log', '--format=%H|%an|%s', '--', ':(literal)doc (3).pdf'], { cwd: dir });
    const pdf3Commits = pdf3Log.trim().split('\n').filter(Boolean);
    if (pdf3Commits.length) {
      for (const line of pdf3Commits) {
        const [hash, author] = line.split('|');
        const { stdout: body } = await execFileAsync('git', ['show', `${hash}:doc (3).pdf`], { cwd: dir });
        assert.ok(body.includes(author.toUpperCase()), `doc (3).pdf ${hash} author=${author} ne correspond pas au contenu=${body}`);
      }
    }
    assert.equal(pdfCommits.length + pdf3Commits.length, 2, 'attendu 2 commits distincts pour la course saveFile doc.pdf / doc (2).pdf');
    assert.equal(store._pathLocks.size, 0);

    // 1b. saveFile collision rename vs writeText on dup (2).txt
    await store.writeText('dup.txt', 'init', { author: 'init' });
    rel = holdQueue();
    const pSaveDup = store.saveFile({ path: 'dup.txt', data: Buffer.from('from saveFile paul'), author: 'paul', overwrite: false });
    const pWriteDup2 = store.writeText('dup (2).txt', 'from writeText lea', { author: 'lea' });
    await new Promise((r) => setTimeout(r, 40));
    rel();
    await Promise.all([pSaveDup, pWriteDup2]);
    for (const target of ['dup (2).txt', 'dup (3).txt']) {
      const { stdout: tLog } = await execFileAsync('git', ['log', '--format=%H|%an|%s', '--', `:(literal)${target}`], { cwd: dir });
      for (const line of tLog.trim().split('\n').filter(Boolean)) {
        const [hash, author] = line.split('|');
        const { stdout: body } = await execFileAsync('git', ['show', `${hash}:${target}`], { cwd: dir });
        assert.ok(body.includes(author), `${target} ${hash} author=${author} ne correspond pas au contenu=${body}`);
      }
    }
    const { stdout: allDupLog } = await execFileAsync('git', ['log', '--format=%an|%s', '--', ':(literal)dup (2).txt', ':(literal)dup (3).txt'], { cwd: dir });
    assert.equal(allDupLog.trim().split('\n').filter(Boolean).length, 2, `attendu 2 commits distincts:\n${allDupLog}`);
    assert.equal(store._pathLocks.size, 0);

    // 1c. saveFile collision rename vs removeFile on doc (2).pdf
    rel = holdQueue();
    const pPaulPdf2 = store.saveFile({ path: 'doc.pdf', data: Buffer.from('%PDF-1.4 PAUL2'), author: 'paul', overwrite: false });
    const pDelPdf2 = store.removeFile('doc (2).pdf', { author: 'lea' });
    await new Promise((r) => setTimeout(r, 40));
    rel();
    await Promise.all([pPaulPdf2, pDelPdf2]);
    assert.equal(store._pathLocks.size, 0);
    assert.deepEqual(warns, []);

    // 2. move('M.md', 'N.md', paul) racing write('M.md', lea) with held git.queue
    await store.write('M.md', '# m1', { author: 'init' });
    rel = holdQueue();
    const pWriteM = store.write('M.md', '# m2 by lea', { author: 'lea' });
    await new Promise((r) => setTimeout(r, 40));
    const pMoveM = store.move('M.md', 'N.md', { author: 'paul' });
    await new Promise((r) => setTimeout(r, 40));
    rel();
    await Promise.all([pWriteM, pMoveM]);
    const { stdout: mShow } = await execFileAsync('git', ['log', '-p', '--format=%an|%s', '--', ':(literal)M.md'], { cwd: dir });
    const modLine = mShow.split('\n').find((l) => l.includes('lea|Modifie M.md'));
    assert.ok(modLine, `attendu lea|Modifie M.md dans:\n${mShow}`);
    const modBlock = mShow.slice(mShow.indexOf('lea|Modifie M.md'), mShow.indexOf('init|Crée M.md'));
    assert.ok(modBlock.includes('+# m2 by lea'), `Modifie M.md doit contenir lea:\n${modBlock}`);
    assert.ok(!modBlock.includes('deleted file mode'), `Modifie M.md ne doit jamais commiter une suppression:\n${modBlock}`);
    const { stdout: nLog } = await execFileAsync('git', ['log', '--format=%an|%s', '--', ':(literal)N.md'], { cwd: dir });
    assert.ok(nLog.includes('paul|Déplace M.md vers N.md'), `attendu paul|Déplace M.md vers N.md dans:\n${nLog}`);
    assert.equal(store._pathLocks.size, 0);

    // 3. removeFolder('dir', { all: true }, lea) racing write('dir/A.md', paul) with held git.queue
    await store.createFolder('dir');
    rel = holdQueue();
    const pWriteDirA = store.write('dir/A.md', '# A by paul', { author: 'paul' });
    await new Promise((r) => setTimeout(r, 40));
    const pRemDir = store.removeFolder('dir', { author: 'lea', all: true });
    await new Promise((r) => setTimeout(r, 40));
    rel();
    await Promise.all([pWriteDirA, pRemDir]);
    const { stdout: dirALog } = await execFileAsync('git', ['log', '--format=%an|%s', '--', ':(literal)dir/A.md'], { cwd: dir });
    assert.ok(dirALog.includes('paul|Crée dir/A.md'), `dir/A.md doit être commité par paul avant suppression:\n${dirALog}`);
    assert.ok(dirALog.includes('lea|Supprime le dossier dir (corbeille)'), `dir/A.md doit ensuite être supprimé par lea:\n${dirALog}`);
    assert.equal(store._pathLocks.size, 0);
    assert.deepEqual(warns, []);

    // 4. Suppression de fichiers non suivis (jamais commités) après scan(true) -> zéro warning et git status propre
    await fs.writeFile(path.join(dir, 'never.md'), '# untracked note');
    await fs.writeFile(path.join(dir, 'never.txt'), 'untracked text');
    await store.scan(true);
    await store.remove('never.md', { author: 'paul' });
    await store.removeFile('never.txt', { author: 'paul' });
    assert.deepEqual(warns, [], `warnings inattendus: ${JSON.stringify(warns)}`);
    const { stdout: statusOut } = await execFileAsync('git', ['status', '--porcelain'], { cwd: dir });
    assert.equal(statusOut.trim(), '', `git status non propre: ${statusOut}`);

    // 5. store.history('draft [v1].md') avec draft v.md suivi -> ne retourne que draft [v1].md
    await store.write('draft v.md', '# decoy tracked', { author: 'paul' });
    await store.write('draft [v1].md', '# bracketed tracked', { author: 'lea' });
    const bracketHist = await store.history('draft [v1].md');
    assert.equal(bracketHist.length, 1, `attendu 1 commit pour draft [v1].md, obtenu ${JSON.stringify(bracketHist)}`);
    assert.equal(bracketHist[0].author, 'lea');
    assert.equal(bracketHist[0].message, 'Crée draft [v1].md');

    assert.equal(store._pathLocks.size, 0);
    assert.deepEqual(warns, []);
    store.close();
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('CORE-04 R4 : explicit paths (no hijack), move referrer lock/retry, _folderLocks barrier et isolation préfixe', async () => {
  const dir = await tmpDir();
  try {
    const warns = [];
    const log = { log() {}, warn(...a) { warns.push(a.join(' ')); }, error() {}, info() {} };
    const git = new GitHistory(dir, { enabled: true, log });
    await git.init();
    const store = new NoteStore(dir, { git, log });
    await store.init();

    const holdQueue = () => {
      let release;
      const orig = git.queue;
      git.queue = orig.then(() => new Promise((r) => { release = r; }));
      return () => release();
    };

    const waitMs = (ms) => new Promise((r) => setTimeout(r, ms));
    const withTimeout = (promise, ms, label) => Promise.race([
      promise,
      new Promise((_, reject) => setTimeout(() => reject(new Error(`timeout (${ms}ms): ${label}`)), ms)),
    ]);

    // 1a. move_hijack_other
    await store.write('TargetH.md', '# target', { author: 'init' });
    let rel = holdQueue();
    const pMoveH = store.move('TargetH.md', 'MovedH.md', { author: 'lea' });
    await waitMs(30);
    const pOther1 = store.write('other-move.md', '# from paul', { author: 'paul' });
    await waitMs(30);
    rel();
    await Promise.all([pMoveH, pOther1]);
    const { stdout: other1Log } = await execFileAsync('git', ['log', '--format=%an|%s', '--', ':(literal)other-move.md'], { cwd: dir });
    assert.deepEqual(other1Log.trim().split('\n').filter(Boolean), ['paul|Crée other-move.md']);

    // 1b. moveFile_hijack_other
    await store.writeText('x.txt', 'hello', { author: 'init' });
    rel = holdQueue();
    const pMoveFileH = store.moveFile('x.txt', 'y.txt', { author: 'lea' });
    await waitMs(30);
    const pOther2 = store.write('other-movefile.md', '# from paul', { author: 'paul' });
    await waitMs(30);
    rel();
    await Promise.all([pMoveFileH, pOther2]);
    const { stdout: other2Log } = await execFileAsync('git', ['log', '--format=%an|%s', '--', ':(literal)other-movefile.md'], { cwd: dir });
    assert.deepEqual(other2Log.trim().split('\n').filter(Boolean), ['paul|Crée other-movefile.md']);

    // 1c. removeFolder_hijack_other
    await store.write('hijackdir/a.md', '# a', { author: 'init' });
    rel = holdQueue();
    const pRemDirH = store.removeFolder('hijackdir', { all: true, author: 'lea' });
    await waitMs(30);
    const pOther3 = store.write('other-remdir.md', '# from paul', { author: 'paul' });
    await waitMs(30);
    rel();
    await Promise.all([pRemDirH, pOther3]);
    const { stdout: other3Log } = await execFileAsync('git', ['log', '--format=%an|%s', '--', ':(literal)other-remdir.md'], { cwd: dir });
    assert.deepEqual(other3Log.trim().split('\n').filter(Boolean), ['paul|Crée other-remdir.md']);

    // 1d. removeFolder + dossier vide de fichiers (sous-dossier vide) -> pas de git add -A
    await store.createFolder('onlysub/empty');
    rel = holdQueue();
    const pRemOnlySub = store.removeFolder('onlysub', { all: true, author: 'lea' });
    await waitMs(30);
    const pOther4 = store.write('other-onlysub.md', '# from paul', { author: 'paul' });
    await waitMs(30);
    rel();
    await Promise.all([pRemOnlySub, pOther4]);
    const { stdout: other4Log } = await execFileAsync('git', ['log', '--format=%an|%s', '--', ':(literal)other-onlysub.md'], { cwd: dir });
    assert.deepEqual(other4Log.trim().split('\n').filter(Boolean), ['paul|Crée other-onlysub.md']);

    // 2. removeFolder + concurrent recreate of dir/tracked.md (held git.queue)
    await store.write('recdir/tracked.md', '# v1', { author: 'init' });
    rel = holdQueue();
    const pRemRec = store.removeFolder('recdir', { all: true, author: 'lea' });
    await waitMs(30);
    const pWriteRec = store.write('recdir/tracked.md', '# v2 by paul', { author: 'paul' });
    await waitMs(30);
    rel();
    await Promise.all([pRemRec, pWriteRec]);
    const { stdout: recLog } = await execFileAsync('git', ['log', '-p', '--format=COMMIT|%H|%an|%s', '--', ':(literal)recdir/tracked.md'], { cwd: dir });
    const recBlocks = recLog.split('COMMIT|').filter(Boolean);
    assert.equal(recBlocks.length, 3, `attendu 3 commits pour recdir/tracked.md:\n${recLog}`);
    const paulRecBlock = recBlocks.find((b) => b.includes('|paul|Crée recdir/tracked.md'));
    const leaRecBlock = recBlocks.find((b) => b.includes('|lea|Supprime le dossier recdir (corbeille)'));
    assert.ok(paulRecBlock && paulRecBlock.includes('+# v2 by paul') && !paulRecBlock.includes('deleted file mode'), `commit paul invalide:\n${recLog}`);
    assert.ok(leaRecBlock && leaRecBlock.includes('deleted file mode') && !leaRecBlock.includes('+# v2 by paul'), `commit lea invalide:\n${recLog}`);

    // 3. move() referrer rewrite race (zero-mock)
    await store.write('Target.md', '# Target', { author: 'init' });
    await store.write('ref.md', '# Ref\nSee [[Target]]', { author: 'init' });
    rel = holdQueue();
    const pWriteRef = store.write('ref.md', '# Ref edited by paul\nSee [[Target]]', { author: 'paul' });
    await waitMs(30);
    const pMoveRef = store.move('Target.md', 'Moved.md', { author: 'lea', updateLinks: true });
    await waitMs(30);
    rel();
    await Promise.all([pWriteRef, pMoveRef]);
    const { stdout: refLog } = await execFileAsync('git', ['log', '--format=%H|%an|%s', '--', ':(literal)ref.md'], { cwd: dir });
    const refCommits = refLog.trim().split('\n').filter(Boolean).map((line) => {
      const [hash, author, subject] = line.split('|');
      return { hash, author, subject };
    });
    assert.equal(refCommits.length, 3, `attendu 3 commits pour ref.md:\n${refLog}`);
    const paulRef = refCommits.find((c) => c.author === 'paul' && c.subject === 'Modifie ref.md');
    const leaRef = refCommits.find((c) => c.author === 'lea' && c.subject === 'Déplace Target.md vers Moved.md');
    assert.ok(paulRef, `manque commit paul sur ref.md:\n${refLog}`);
    assert.ok(leaRef, `manque commit lea sur ref.md:\n${refLog}`);
    const { stdout: paulRefBody } = await execFileAsync('git', ['show', `${paulRef.hash}:ref.md`], { cwd: dir });
    const { stdout: leaRefBody } = await execFileAsync('git', ['show', `${leaRef.hash}:ref.md`], { cwd: dir });
    assert.equal(paulRefBody, '# Ref edited by paul\nSee [[Target]]');
    assert.equal(leaRefBody, '# Ref edited by paul\nSee [[Moved]]');

    // 3b. move() expanding referrer set retry loop
    await store.write('T2.md', '# T2', { author: 'init' });
    await store.write('newref.md', '# No link yet', { author: 'init' });
    rel = holdQueue();
    const pAddLink = store.write('newref.md', '# Now links\nSee [[T2]]', { author: 'paul' });
    const pHoldT2 = store.write('T2.md', '# T2 updated', { author: 'paul' });
    const origLinkIndex = store.linkIndex.bind(store);
    let hideCount = 0;
    store.linkIndex = () => {
      const li = origLinkIndex();
      if (hideCount === 0) {
        hideCount++;
        return { ...li, incoming: new Map() };
      }
      hideCount++;
      return li;
    };
    let pMoveT2;
    try {
      pMoveT2 = store.move('T2.md', 'M2.md', { author: 'lea', updateLinks: true });
      await waitMs(40);
      rel();
      await Promise.all([pAddLink, pHoldT2, pMoveT2]);
    } finally {
      store.linkIndex = origLinkIndex;
    }
    assert.ok(hideCount >= 2, `attendu un retry move() après expansion des rétroliens, hideCount=${hideCount}`);
    const { stdout: newrefLog } = await execFileAsync('git', ['log', '--format=%H|%an|%s', '--', ':(literal)newref.md'], { cwd: dir });
    const newrefCommits = newrefLog.trim().split('\n').filter(Boolean).map((l) => l.split('|'));
    const paulNewRef = newrefCommits.find(([, a, s]) => a === 'paul' && s === 'Modifie newref.md');
    const leaNewRef = newrefCommits.find(([, a, s]) => a === 'lea' && s === 'Déplace T2.md vers M2.md');
    assert.ok(paulNewRef && leaNewRef, `attendu commits paul + lea sur newref.md:\n${newrefLog}`);
    assert.equal((await execFileAsync('git', ['show', `${paulNewRef[0]}:newref.md`], { cwd: dir })).stdout, '# Now links\nSee [[T2]]');
    assert.equal((await execFileAsync('git', ['show', `${leaNewRef[0]}:newref.md`], { cwd: dir })).stdout, '# Now links\nSee [[M2]]');

    // 4. removeFolder() gap test (hook right after _drainPathLocks resolves)
    await store.write('gapdir/tracked.md', '# v1', { author: 'init' });
    const origDrain = store._drainPathLocks.bind(store);
    let paulGapPromise = null;
    store._drainPathLocks = async (prefix) => {
      await origDrain(prefix);
      if (prefix === 'gapdir' && !paulGapPromise) {
        paulGapPromise = store.write('gapdir/tracked.md', '# v2 by paul', { author: 'paul' });
        await waitMs(25);
      }
    };
    try {
      await withTimeout(store.removeFolder('gapdir', { all: true, author: 'lea' }), 5000, 'removeFolder gapdir');
      await withTimeout(paulGapPromise, 5000, 'paul write gapdir/tracked.md');
    } finally {
      store._drainPathLocks = origDrain;
    }
    const { stdout: gapLog } = await execFileAsync('git', ['log', '-p', '--format=COMMIT|%H|%an|%s', '--', ':(literal)gapdir/tracked.md'], { cwd: dir });
    const gapBlocks = gapLog.split('COMMIT|').filter(Boolean);
    const paulGapBlock = gapBlocks.find((b) => b.includes('|paul|'));
    assert.ok(paulGapBlock, `commit paul manquant:\n${gapLog}`);
    assert.ok(!paulGapBlock.includes('deleted file mode'), `paul ne doit jamais commiter deleted file mode:\n${paulGapBlock}`);
    assert.ok(paulGapBlock.includes('+# v2 by paul'), `contenu paul perdu:\n${paulGapBlock}`);
    assert.equal(await fs.readFile(path.join(dir, 'gapdir/tracked.md'), 'utf8'), '# v2 by paul');
    assert.equal(store._pathLocks.size, 0);
    assert.equal(store._folderLocks.size, 0);

    // 5. removeFolder('dir') does NOT wait on dir2/B.md lock + cleans _folderLocks on 404/409
    await store.write('dir/A.md', '# a', { author: 'init' });
    await store.write('dir2/B.md', '# b', { author: 'init' });
    let releaseDir2;
    let dir2Locked;
    const dir2Entered = new Promise((r) => { dir2Locked = r; });
    const pHoldDir2 = store._withPathLock('dir2/B.md', async () => {
      dir2Locked();
      await new Promise((r) => { releaseDir2 = r; });
    });
    await dir2Entered;
    const t0 = Date.now();
    await withTimeout(store.removeFolder('dir', { all: true, author: 'lea' }), 2000, 'removeFolder dir while dir2/B.md locked');
    assert.ok(Date.now() - t0 < 1500, 'removeFolder(dir) ne doit pas attendre dir2/B.md');
    releaseDir2();
    await pHoldDir2;

    await store.write('nonempty/x.md', '# x', { author: 'init' });
    await assert.rejects(() => store.removeFolder('missing-folder'), (e) => e.status === 404);
    await assert.rejects(() => store.removeFolder('nonempty'), (e) => e.status === 409);

    assert.equal(store._pathLocks.size, 0);
    assert.equal(store._folderLocks.size, 0);
    assert.deepEqual(warns, []);
    store.close();
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('CORE-04 R5 : scan() staged cache (no zombie / no same-mtime poisoning) et afterWrite() author + revision', async () => {
  // 1. Zombie cache entry : remove('victim.md') pendant scan() suspendu
  {
    const dir = await tmpDir();
    try {
      const store = new NoteStore(dir, { log: quiet });
      await store.init();
      await store.write('victim.md', '# victim', { author: 'init' });
      await store.write('after.md', '# after', { author: 'init' });

      let pausedResolve;
      let resumeResolve;
      const paused = new Promise((r) => { pausedResolve = r; });
      const resume = new Promise((r) => { resumeResolve = r; });
      const origBuildMeta = store.buildMeta.bind(store);
      const origStat = fs.stat;
      const origReaddir = fs.readdir;
      let victimBuilt = false;
      let statPaused = false;

      fs.readdir = async (p, opts) => {
        const entries = await origReaddir(p, opts);
        if (path.resolve(String(p)) === store.root && opts?.withFileTypes) {
          return [...entries].sort((a, b) => (a.name === 'victim.md' ? -1 : b.name === 'victim.md' ? 1 : a.name.localeCompare(b.name)));
        }
        return entries;
      };
      store.buildMeta = (relPath, content, st) => {
        const meta = origBuildMeta(relPath, content, st);
        if (relPath === 'victim.md' && !victimBuilt) victimBuilt = true;
        return meta;
      };
      fs.stat = async (p, ...args) => {
        const st = await origStat(p, ...args);
        if (victimBuilt && !statPaused && String(p).endsWith(`${path.sep}after.md`)) {
          statPaused = true;
          pausedResolve();
          await resume;
        }
        return st;
      };

      const scanP = store.scan(true);
      try {
        await paused;
        await store.remove('victim.md', { author: 'lea' });
        resumeResolve();
        await scanP;
      } finally {
        resumeResolve();
        fs.stat = origStat;
        fs.readdir = origReaddir;
        store.buildMeta = origBuildMeta;
      }

      assert.equal(store.dirty, true, 'scan() doit abandonner et laisser dirty=true');
      assert.equal(store.cache.has('victim.md'), false, 'victim.md ne doit pas ressusciter dans store.cache');
      assert.equal(store.notes.has('victim.md'), false, 'victim.md ne doit pas ressusciter dans store.notes');

      await store.ensureFresh();
      assert.equal(store.dirty, false);
      assert.equal(store.cache.has('victim.md'), false);
      assert.equal(store.notes.has('victim.md'), false);
      store.close();
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  }

  // 2. Cache poisoning à taille/mtimeMs identiques : [[T2]] -> [[M2]] pendant scan()
  {
    const dir = await tmpDir();
    try {
      const store = new NoteStore(dir, { log: quiet });
      await store.init();
      await store.write('ref.md', 'See [[T2]]', { author: 'init' });
      await store.write('zzz.md', '# zzz', { author: 'init' });
      const refAbs = path.join(dir, 'ref.md');
      const st0 = await fs.stat(refAbs);

      let pausedResolve;
      let resumeResolve;
      const paused = new Promise((r) => { pausedResolve = r; });
      const resume = new Promise((r) => { resumeResolve = r; });
      const origStat = fs.stat;
      const origReaddir = fs.readdir;
      const origBuildMeta = store.buildMeta.bind(store);
      let refBuilt = false;
      let zzzPaused = false;

      fs.readdir = async (p, opts) => {
        const entries = await origReaddir(p, opts);
        if (path.resolve(String(p)) === store.root && opts?.withFileTypes) {
          return [...entries].sort((a, b) => (a.name === 'ref.md' ? -1 : b.name === 'ref.md' ? 1 : a.name.localeCompare(b.name)));
        }
        return entries;
      };
      fs.stat = async (p, ...args) => {
        const st = await origStat(p, ...args);
        if (String(p) === refAbs) {
          return Object.assign(Object.create(Object.getPrototypeOf(st)), st, {
            mtimeMs: st0.mtimeMs,
            size: st0.size,
          });
        }
        if (refBuilt && !zzzPaused && String(p).endsWith(`${path.sep}zzz.md`)) {
          zzzPaused = true;
          pausedResolve();
          await resume;
        }
        return st;
      };
      store.buildMeta = (relPath, content, st) => {
        const meta = origBuildMeta(relPath, content, st);
        if (relPath === 'ref.md' && !refBuilt && content.includes('[[T2]]')) refBuilt = true;
        return meta;
      };

      try {
        const scanP = store.scan(true);
        await paused;
        await store.write('ref.md', 'See [[M2]]', { author: 'lea' });
        resumeResolve();
        await scanP;

        assert.equal(store.dirty, true);
        assert.deepEqual(store.cache.get('ref.md').meta.rawLinks.map((l) => l.target), ['M2']);
        assert.deepEqual(store.notes.get('ref.md').rawLinks.map((l) => l.target), ['M2']);

        await store.ensureFresh();
        assert.equal(store.dirty, false);
        assert.deepEqual(store.cache.get('ref.md').meta.rawLinks.map((l) => l.target), ['M2']);
        assert.deepEqual(store.notes.get('ref.md').rawLinks.map((l) => l.target), ['M2']);
      } finally {
        resumeResolve();
        fs.stat = origStat;
        fs.readdir = origReaddir;
        store.buildMeta = origBuildMeta;
      }
      store.close();
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  }

  // 3. afterWrite() : revision++ + pas d'attribution d'un changement externe à 'lea' pendant move()
  {
    const dir = await tmpDir();
    try {
      const store = new NoteStore(dir, { log: quiet });
      await store.init();
      await store.write('A.md', '# A', { author: 'init' });
      await store.write('external.md', '# ext1', { author: 'init' });

      const events = [];
      store.on('change', (ev) => events.push(ev));

      await fs.writeFile(path.join(dir, 'external.md'), '# ext2');
      const revBefore = store.revision;

      let pausedResolve;
      let resumeResolve;
      const paused = new Promise((r) => { pausedResolve = r; });
      const resume = new Promise((r) => { resumeResolve = r; });
      const origStat = fs.stat;
      const origReaddir = fs.readdir;
      const origBuildMeta = store.buildMeta.bind(store);
      let extBuilt = false;
      let aPaused = false;

      fs.readdir = async (p, opts) => {
        const entries = await origReaddir(p, opts);
        if (path.resolve(String(p)) === store.root && opts?.withFileTypes) {
          return [...entries].sort((a, b) => (a.name === 'external.md' ? -1 : b.name === 'external.md' ? 1 : a.name.localeCompare(b.name)));
        }
        return entries;
      };
      store.buildMeta = (relPath, content, st) => {
        const meta = origBuildMeta(relPath, content, st);
        if (relPath === 'external.md' && !extBuilt && content === '# ext2') extBuilt = true;
        return meta;
      };
      fs.stat = async (p, ...args) => {
        const st = await origStat(p, ...args);
        if (extBuilt && !aPaused && String(p).endsWith(`${path.sep}A.md`)) {
          aPaused = true;
          pausedResolve();
          await resume;
        }
        return st;
      };

      try {
        const scan1 = store.scan();
        await paused;
        const moveP = store.move('A.md', 'B.md', { author: 'lea' });
        await new Promise((r) => setTimeout(r, 20));
        assert.ok(store.revision > revBefore, 'afterWrite() doit incrémenter revision');
        assert.equal(events.length, 0, 'scan1 ne doit pas émettre avant la reprise');
        resumeResolve();
        await Promise.all([scan1, moveP]);
      } finally {
        resumeResolve();
        fs.stat = origStat;
        fs.readdir = origReaddir;
        store.buildMeta = origBuildMeta;
      }

      assert.equal(store.dirty, false);
      assert.equal(store.notes.has('A.md'), false);
      assert.equal(store.notes.has('B.md'), true);
      assert.equal(store.cache.has('A.md'), false);
      assert.equal(store.cache.has('B.md'), true);
      assert.equal(store.notes.get('external.md')._text, '# ext2');

      const extEvents = events.filter((e) => e.changes.some((c) => c.path === 'external.md'));
      assert.ok(extEvents.length >= 1, `attendu un événement pour external.md dans ${JSON.stringify(events)}`);
      for (const ev of extEvents) {
        assert.notEqual(ev.author, 'lea', `external.md ne doit jamais être attribué à lea : ${JSON.stringify(events)}`);
      }
      const moveEvents = events.filter((e) => e.changes.some((c) => c.path === 'A.md' || c.path === 'B.md'));
      assert.ok(moveEvents.length >= 1, `attendu un événement pour A.md/B.md dans ${JSON.stringify(events)}`);
      assert.ok(moveEvents.every((e) => e.author === 'lea'), `A.md/B.md doivent être attribués à lea : ${JSON.stringify(events)}`);
      store.close();
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  }
});

