import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { NoteStore, sniffImage } from '../src/store.js';
import { tmpDir, quiet } from './helpers.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

async function makeStore() {
  const dir = await tmpDir();
  const s = new NoteStore(dir, { log: quiet });
  await s.init();
  return { s, dir };
}

test('créer, lire, lier, rétroliens et graphe', async () => {
  const { s, dir } = await makeStore();
  await s.write('Projets/Homelab.md', '# Homelab\nUtilise [[NAS]] et [[Docker]]. #infra', { mode: 'create' });
  await s.write('NAS', '# NAS UGREEN\nVoir [[Homelab]]');
  const nas = await s.get('NAS');
  assert.equal(nas.path, 'NAS.md');
  assert.deepEqual(nas.backlinks, ['Projets/Homelab.md']);
  assert.deepEqual(nas.links, ['Projets/Homelab.md']);
  const g = await s.graph();
  assert.ok(g.nodes.find((n) => n.id === 'missing:Docker' && n.type === 'missing'));
  assert.equal(g.links.filter((l) => l.source === 'Projets/Homelab.md').length, 2);
  const bl = await s.backlinks('NAS.md');
  assert.match(bl[0].context, /\[\[NAS\]\]/);
  s.close();
  await fs.rm(dir, { recursive: true, force: true });
});

test('écritures concurrentes : expected_version protège contre l\'écrasement', async () => {
  const { s, dir } = await makeStore();
  const v1 = (await s.write('a.md', 'v1')).version;
  await s.write('a.md', 'v2 par agent A', { expectedVersion: v1 });
  await assert.rejects(s.write('a.md', 'v2 par agent B', { expectedVersion: v1 }), (e) => e.status === 409 && Boolean(e.currentVersion));
  await assert.rejects(s.write('a.md', 'x', { mode: 'create' }), (e) => e.status === 409);
  // 20 ajouts en parallèle : aucun perdu
  await Promise.all(Array.from({ length: 20 }, (_, i) => s.append('journal.md', `ligne ${i}`, { author: `agent${i % 3}` })));
  const j = await s.get('journal.md');
  for (let i = 0; i < 20; i++) assert.ok(j.content.includes(`ligne ${i}\n`), `ligne ${i}`);
  s.close();
  await fs.rm(dir, { recursive: true, force: true });
});

test('chemins dangereux refusés', async () => {
  const { s, dir } = await makeStore();
  for (const bad of ['../evil.md', 'a/../../x.md', '.agent-base-memory/auth.json', '.git/config', 'a/.cache/x', 'a\0b']) {
    await assert.rejects(s.write(bad, 'x'), (e) => e.status === 400, bad);
  }
  s.close();
  await fs.rm(dir, { recursive: true, force: true });
});

test('modifications faites à la main dans le dossier de l\'hôte : détectées', async () => {
  const { s, dir } = await makeStore();
  await fs.mkdir(path.join(dir, 'Écrit à la main'), { recursive: true });
  await fs.writeFile(path.join(dir, 'Écrit à la main', 'Idée.md'), '# Idée\nlien vers [[Autre]]');
  await new Promise((r) => setTimeout(r, 150));
  s.lastScan = 0; s.dirty = true;
  const list = await s.list();
  assert.ok(list.find((n) => n.path === 'Écrit à la main/Idée.md'));
  assert.deepEqual(await s.folders(), ['Écrit à la main']);
  s.close();
  await fs.rm(dir, { recursive: true, force: true });
});

test('déplacer une note met à jour les [[liens]]', async () => {
  const { s, dir } = await makeStore();
  await s.write('Ancien nom.md', 'contenu');
  await s.write('ref.md', 'voir [[Ancien nom]] et [[Ancien nom|alias]] et [[Ancien nom#titre]]');
  const r = await s.move('Ancien nom.md', 'Dossier/Nouveau nom.md');
  assert.equal(r.updatedLinks, 1);
  const ref = await s.get('ref.md');
  assert.equal(ref.content, 'voir [[Nouveau nom]] et [[Nouveau nom|alias]] et [[Nouveau nom#titre]]');
  assert.deepEqual(ref.links, ['Dossier/Nouveau nom.md']);
  s.close();
  await fs.rm(dir, { recursive: true, force: true });
});

test('recherche : accents ignorés, titre prioritaire, extrait', async () => {
  const { s, dir } = await makeStore();
  await s.write('reseau.md', '# Réseau\nLes VLAN du lycée');
  await s.write('autre.md', '# Autre\nparle de reseau une fois');
  const r = await s.search('reseau');
  assert.equal(r[0].path, 'reseau.md');
  assert.equal(r.length, 2);
  assert.equal((await s.search('vlan lycee'))[0].path, 'reseau.md');
  assert.equal((await s.search('introuvable')).length, 0);
  s.close();
  await fs.rm(dir, { recursive: true, force: true });
});

test('images : détection du vrai type, lien Markdown relatif, refus des faux fichiers', async () => {
  const { s, dir } = await makeStore();
  const img = await s.saveImage({ filename: 'Schéma réseau.png', data: PNG, notePath: 'Projets/Homelab.md' });
  assert.match(img.path, /^attachments\/\d{4}-\d{2}\/Schema-reseau-[0-9a-f]{8}\.png$/);
  assert.match(img.markdown, /^!\[Schema-reseau\]\(\.\.\/attachments\//);
  assert.equal(img.mimeType, 'image/png');
  await assert.rejects(s.saveImage({ filename: 'x.png', data: Buffer.from('<script>alert(1)</script>') }), (e) => e.status === 400);
  const svg = await s.saveImage({ filename: 'logo.svg', data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>') });
  assert.equal(svg.mimeType, 'image/svg+xml');
  assert.equal(sniffImage(Buffer.from('GIF89a......')), 'image/gif');
  await s.write('n.md', `![[${img.path.split('/').pop()}]]`);
  assert.deepEqual((await s.get('n.md')).attachments, [img.path]);
  s.close();
  await fs.rm(dir, { recursive: true, force: true });
});
