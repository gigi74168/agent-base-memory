// v0.5 : dossiers créés et supprimés depuis l'explorateur de fichiers.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { startServer } from './helpers.js';

test('dossiers : créer, lister, refuser de supprimer un dossier plein, supprimer un dossier vide', async () => {
  const s = await startServer();
  try {
    let r = await s.req('POST', '/api/v1/folders', { body: { path: 'Cours/Réseau' } });
    assert.equal(r.status, 201);
    assert.deepEqual(r.json, { path: 'Cours/Réseau', created: true });
    assert.ok((await fs.stat(path.join(s.dataDir, 'Cours/Réseau'))).isDirectory());
    // recréer le même dossier ne casse rien
    r = await s.req('POST', '/api/v1/folders', { body: { path: 'Cours/Réseau' } });
    assert.equal(r.json.created, false);
    r = await s.req('GET', '/api/v1/folders');
    assert.ok(r.json.folders.includes('Cours') && r.json.folders.includes('Cours/Réseau'));
    // pas de sortie du dossier de la base, pas de dossier caché
    for (const bad of ['../dehors', '.git/x', '']) {
      r = await s.req('POST', '/api/v1/folders', { body: { path: bad } });
      assert.ok(r.status >= 400 && r.status < 500, `${bad} → ${r.status}`);
    }
    // un fichier du même nom
    await s.req('PUT', '/api/v1/notes/Fiche.md', { body: { content: '# Fiche' } });
    r = await s.req('POST', '/api/v1/folders', { body: { path: 'Fiche.md' } });
    assert.equal(r.status, 409);
    // dossier plein
    r = await s.req('DELETE', '/api/v1/folders/Cours');
    assert.equal(r.status, 409);
    assert.equal(r.json.error, 'folder_not_empty');
    r = await s.req('DELETE', `/api/v1/folders/${encodeURIComponent('Cours')}/${encodeURIComponent('Réseau')}`);
    assert.equal(r.status, 200);
    assert.equal(r.json.deleted, true);
    r = await s.req('DELETE', '/api/v1/folders/Cours');
    assert.equal(r.status, 200);
    r = await s.req('DELETE', '/api/v1/folders/Cours');
    assert.equal(r.status, 404);
  } finally { await s.close(); }
});

test('dossiers : un jeton en lecture seule ne peut ni créer ni supprimer', async () => {
  const s = await startServer();
  try {
    const tok = (await s.req('POST', '/api/v1/tokens', { body: { name: 'lecteur', scope: 'read' } })).json.token;
    assert.equal((await s.req('POST', '/api/v1/folders', { body: { path: 'X' }, token: tok })).status, 403);
    await s.req('POST', '/api/v1/folders', { body: { path: 'Vide' } });
    assert.equal((await s.req('DELETE', '/api/v1/folders/Vide', { token: tok })).status, 403);
    assert.equal((await s.req('GET', '/api/v1/folders', { token: tok })).status, 200);
  } finally { await s.close(); }
});
