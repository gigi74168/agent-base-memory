import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startServer } from './helpers.js';
import { fileKind } from '../src/paths.js';

test('types de fichiers reconnus', () => {
  assert.equal(fileKind('cours/réseau.slides.md'), 'slides');
  assert.equal(fileKind('a/budget.csv'), 'sheet');
  assert.equal(fileKind('doc.html'), 'document');
  assert.equal(fileKind('scripts/backup.sh'), 'code');
  assert.equal(fileKind('Dockerfile'), 'code');
  assert.equal(fileKind('rapport.docx'), 'docx');
  assert.equal(fileKind('x.xlsx'), 'xlsx');
  assert.equal(fileKind('x.pptx'), 'pptx');
  assert.equal(fileKind('x.md'), 'note');
});

test('API fichiers : tableur, document, code, dépôt Office, conflits, refus', async () => {
  const s = await startServer();
  try {
    const { token } = (await s.req('POST', '/api/v1/tokens', { body: { name: 'agent', scope: 'write' } })).json;
    // création d'un tableur
    let r = await s.req('PUT', '/api/v1/files/tableurs/budget.csv', { token, body: { content: 'Poste;Montant\nNAS;250\nDisques;180\nTotal;=SUM(B2:B3)\n' } });
    assert.equal(r.status, 201, r.text);
    assert.equal(r.json.kind, 'sheet');
    const v1 = r.json.version;
    // lecture
    r = await s.req('GET', '/api/v1/files/tableurs/budget.csv', { token });
    assert.equal(r.status, 200);
    assert.match(r.json.content, /=SUM\(B2:B3\)/);
    assert.equal(r.headers.get('etag'), `"${v1}"`);
    // conflit
    await s.req('PUT', '/api/v1/files/tableurs/budget.csv', { token, body: { content: 'a;b\n', overwrite: true } });
    r = await s.req('PUT', '/api/v1/files/tableurs/budget.csv', { token, body: { content: 'x', expected_version: v1 } });
    assert.equal(r.status, 409);
    // document HTML en texte brut
    r = await s.req('PUT', '/api/v1/files/docs/compte-rendu.html', { token, body: '<h1>Réunion</h1><p>OK</p>', headers: { 'Content-Type': 'text/html' } });
    assert.equal(r.status, 201, r.text);
    // code
    r = await s.req('PUT', '/api/v1/files/scripts/backup.sh', { token, body: { content: '#!/bin/sh\necho ok\n' } });
    assert.equal(r.json.kind, 'code');
    // une note .md passe par l'API notes
    r = await s.req('PUT', '/api/v1/files/notes/x.md', { token, body: { content: 'x' } });
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'use_notes_api');
    // dépôt d'un faux docx refusé, vrai zip accepté, jamais d'écrasement
    r = await s.req('POST', '/api/v1/files?path=docs/rapport.docx', { token, body: Buffer.from('pas un zip'), headers: { 'Content-Type': 'application/octet-stream' } });
    assert.equal(r.status, 400);
    const zip = Buffer.from('504b0304140000000000000000000000000000000000000000000000000000', 'hex');
    r = await s.req('POST', '/api/v1/files?path=docs/rapport.docx', { token, body: zip, headers: { 'Content-Type': 'application/octet-stream' } });
    assert.equal(r.status, 201, r.text);
    assert.equal(r.json.kind, 'docx');
    r = await s.req('POST', '/api/v1/files', { token, body: { path: 'docs/rapport.docx', data_base64: zip.toString('base64') } });
    assert.equal(r.json.path, 'docs/rapport (2).docx');
    // liste
    r = await s.req('GET', '/api/v1/files', { token });
    const paths = r.json.files.map((f) => f.path);
    assert.deepEqual(paths, ['docs/compte-rendu.html', 'docs/rapport (2).docx', 'docs/rapport.docx', 'scripts/backup.sh', 'tableurs/budget.csv']);
    r = await s.req('GET', '/api/v1/files?kind=sheet', { token });
    assert.deepEqual(r.json.files.map((f) => f.path), ['tableurs/budget.csv']);
    // téléchargement avec le bon type
    const dl = await s.req('GET', '/files/docs/rapport.docx', { token, raw: true });
    assert.match(dl.headers.get('content-type'), /wordprocessingml/);
    // déplacer, historique, supprimer
    r = await s.req('POST', '/api/v1/files/scripts/backup.sh/move', { token, body: { to: 'scripts/sauvegarde.sh' } });
    assert.equal(r.json.to, 'scripts/sauvegarde.sh');
    r = await s.req('GET', '/api/v1/files/tableurs/budget.csv/history', { token });
    assert.ok(r.json.history.length >= 2);
    assert.equal(r.json.history[0].author, 'agent');
    r = await s.req('DELETE', '/api/v1/files/docs/rapport (2).docx', { token });
    assert.equal(r.json.deleted, true);
    await assert.rejects(fs.stat(path.join(s.dataDir, 'docs/rapport (2).docx')));
    // jeton lecture : pas d'écriture
    const ro = (await s.req('POST', '/api/v1/tokens', { body: { name: 'lecteur', scope: 'read' } })).json.token;
    r = await s.req('PUT', '/api/v1/files/a.txt', { token: ro, body: { content: 'x' } });
    assert.equal(r.status, 403);
  } finally { await s.close(); }
});

test('MCP fichiers : write_file, read_file, list_files, upload_file', async () => {
  const s = await startServer();
  try {
    const { token } = (await s.req('POST', '/api/v1/tokens', { body: { name: 'claude', scope: 'write' } })).json;
    const c = new Client({ name: 't', version: '1' });
    await c.connect(new StreamableHTTPClientTransport(new URL(`${s.base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    const d = (r) => JSON.parse(r.content[0].text);
    let r = await c.callTool({ name: 'write_file', arguments: { path: 'tableurs/notes.csv', content: 'Matière,Note\nRéseau,16\n' } });
    assert.ok(!r.isError, r.content[0].text);
    r = await c.callTool({ name: 'read_file', arguments: { path: 'tableurs/notes.csv' } });
    assert.equal(d(r).content, 'Matière,Note\nRéseau,16\n');
    r = await c.callTool({ name: 'upload_file', arguments: { path: 'cours/diapo.pptx', data_base64: Buffer.from('504b0304', 'hex').toString('base64') } });
    assert.ok(!r.isError, r.content[0].text);
    r = await c.callTool({ name: 'list_files', arguments: {} });
    assert.deepEqual(d(r).files.map((f) => f.kind), ['pptx', 'sheet']);
    r = await c.callTool({ name: 'write_note', arguments: { path: 'cours/Réseau.slides.md', content: '# Réseau\n\n---\n\n## VLAN\n- 10 : admin' } });
    assert.ok(!r.isError);
    r = await c.callTool({ name: 'read_file', arguments: { path: 'cours/Réseau.slides.md' } });
    assert.ok(r.isError);
    await c.close();
  } finally { await s.close(); }
});
