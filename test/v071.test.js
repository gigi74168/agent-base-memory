// v0.7.1 : créer un fichier de code ou de texte vide.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

test('un nouveau fichier de code vide se crée et s\'ouvre', async () => {
  const s = await startServer();
  try {
    for (const p of ['code/script.py', 'code/notes.txt', 'code/Dockerfile', 'code/app.mts']) {
      const r = await s.req('POST', `/api/v1/files?path=${encodeURIComponent(p)}`, { body: Buffer.alloc(0), headers: { 'Content-Type': 'text/plain;charset=utf-8' } });
      assert.equal(r.status, 201, `${p} : ${r.text}`);
      const g = await s.req('GET', `/api/v1/files/${p.split('/').map(encodeURIComponent).join('/')}`);
      assert.equal(g.status, 200, g.text);
      assert.equal(g.json.content, '');
    }
    // même nom : une copie « (2) », pas d'écrasement
    const again = await s.req('POST', '/api/v1/files?path=code/script.py', { body: Buffer.alloc(0), headers: { 'Content-Type': 'text/plain' } });
    assert.equal(again.json.path, 'code/script (2).py');
    // le fichier apparaît dans la liste
    const list = (await s.req('GET', '/api/v1/files')).json.files.map((f) => f.path);
    assert.ok(list.includes('code/script.py'));
    // un PDF ou une extension inconnue vide reste refusé, avec un message clair
    let r = await s.req('POST', '/api/v1/files?path=x/vide.pdf', { body: Buffer.alloc(0), headers: { 'Content-Type': 'application/pdf' } });
    assert.equal(r.status, 400);
    r = await s.req('POST', '/api/v1/files?path=x/truc.zzz', { body: Buffer.alloc(0), headers: { 'Content-Type': 'text/plain' } });
    assert.equal(r.status, 400);
    assert.match(r.json.message, /Extension inconnue/);
  } finally { await s.close(); }
});
