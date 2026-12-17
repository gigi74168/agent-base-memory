// v0.10.0 : nouveau thème « Studio » et bloc « L'IA réfléchit » gardé dans la discussion.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { startServer } from './helpers.js';

test('discussion : la réflexion (temps + étapes) est gardée, nettoyée et bornée', async () => {
  const s = await startServer();
  try {
    const steps = ['Cherche dans ta base', 'Trouve 2 notes utiles', 'Écrit\u0000 la réponse', 42, ...Array.from({ length: 20 }, (_, i) => `étape ${i}`)];
    let r = await s.req('POST', '/api/v1/chats', { body: { messages: [
      { role: 'user', content: 'Salut' },
      { role: 'assistant', content: 'Bonjour', thought: { ms: 3200.4, steps } },
      { role: 'assistant', content: 'Sans réflexion', thought: { ms: 10, steps: [] } },
      { role: 'assistant', content: 'Mauvaise forme', thought: 'oui' },
    ] } });
    assert.equal(r.status, 201);
    r = await s.req('GET', `/api/v1/chats/${r.json.id}`);
    const [, a, b, c] = r.json.messages;
    assert.equal(a.thought.ms, 3200);
    assert.equal(a.thought.steps.length, 16); // v0.12 : 16 étapes (liste des tâches)
    assert.deepEqual(a.thought.steps.slice(0, 3), ['Cherche dans ta base', 'Trouve 2 notes utiles', 'Écrit  la réponse']);
    assert.ok(!a.thought.steps.includes(''));
    assert.equal(b.thought, undefined);
    assert.equal(c.thought, undefined);
    const id = r.json.id;
    r = await s.req('PATCH', `/api/v1/chats/${id}`, { body: { messages: [{ role: 'assistant', content: 'x', thought: { ms: 1e12, steps: ['a'] } }] } });
    assert.equal(r.status, 200);
    r = await s.req('GET', `/api/v1/chats/${id}`);
    assert.deepEqual(r.json.messages[0].thought, { ms: 3600000, steps: ['a'] });
  } finally { await s.close(); }
});

test('thème Studio : clair, sombre et auto définis, par défaut pour tout le monde', async () => {
  const css = await fs.readFile(new URL('../public/css/themes.css', import.meta.url), 'utf8');
  for (const id of ['studio', 'studio-clair', 'studio-sombre']) assert.match(css, new RegExp(`\\[data-theme="${id}"\\]`));
  assert.match(css, /@media \(prefers-color-scheme: dark\)\s*\{\s*\[data-theme="studio"\]/);
  const boot = await fs.readFile(new URL('../public/js/theme-boot.js', import.meta.url), 'utf8');
  assert.match(boot, /abm-theme-v10/);
  const html = await fs.readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /data-theme="studio"/);
});

// ---------- éditeur IA ----------
import http from 'node:http';
import { editConversation, cleanEdit, usedSources } from '../src/assistant.js';

test('éditeur IA : consigne, passage et contexte, réponse sans emballage', () => {
  const m = editConversation({ text: 'Bonjour tout le monde', instruction: '  Raccourcis  ', before: 'x'.repeat(3000) + 'AVANT', after: 'APRÈS' + 'y'.repeat(3000), title: 'Ma note' });
  assert.equal(m[0].role, 'system');
  assert.match(m[1].content, /Passage:\n"""\nBonjour tout le monde\n"""/);
  assert.match(m[1].content, /Instruction: Raccourcis$/);
  assert.match(m[1].content, /AVANT\n"""/);
  assert.ok(m[1].content.length < 4000);
  assert.throws(() => editConversation({ text: '  ', instruction: 'x' }), /Sélectionne un passage/);
  assert.throws(() => editConversation({ text: 'a', instruction: '' }), /Dis à l'IA/);
  assert.throws(() => editConversation({ text: 'a'.repeat(12_001), instruction: 'x' }), /trop long/);
  assert.equal(cleanEdit('```markdown\nSalut **toi**\n```'), 'Salut **toi**');
  assert.equal(cleanEdit('\n\nTexte  \n'), 'Texte');
  assert.equal(cleanEdit('"""\nA\n"""'), 'A');
});

test('éditeur IA : /ai/edit répond en flux, fermé sans chatbot ni droit à l\'IA', async () => {
  const s = await startServer();
  const seen = [];
  const ai = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    seen.push(JSON.parse(body));
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    for (const p of ['```\n', 'Salut ', 'à tous.', '\n```']) res.write(`${JSON.stringify({ message: { role: 'assistant', content: p }, done: false })}\n`);
    res.end(`${JSON.stringify({ message: { content: '' }, done: true })}\n`);
  });
  await new Promise((r) => ai.listen(0, '127.0.0.1', r));
  try {
    const body = { text: 'Bonjour tout le monde', instruction: 'Plus court', before: 'Début. ', after: ' Fin.' };
    let r = await s.req('POST', '/api/v1/ai/edit', { body });
    assert.equal(r.status, 409);
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url: `http://127.0.0.1:${ai.address().port}`, model: 'm', chatEnabled: true } });
    r = await s.req('POST', '/api/v1/ai/edit', { body: { ...body, text: '' } });
    assert.equal(r.status, 400);
    r = await s.req('POST', '/api/v1/ai/edit', { body });
    assert.equal(r.status, 200, r.text);
    const out = r.text.trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(out[0].type, 'meta');
    assert.ok(out.some((o) => o.type === 'delta'));
    const done = out.at(-1);
    assert.equal(done.type, 'done');
    assert.equal(done.text, 'Salut à tous.');
    assert.match(seen[0].messages[1].content, /Instruction: Plus court/);
  } finally { await s.close(); await new Promise((r) => { ai.close(r); ai.closeAllConnections?.(); }); }
});

test('code à 6 cases et zone d\'import : branchés sur les écrans', async () => {
  const app = await fs.readFile(new URL('../public/js/app.js', import.meta.url), 'utf8');
  const onb = await fs.readFile(new URL('../public/js/onboarding.js', import.meta.url), 'utf8');
  assert.equal((app.match(/otpField\(/g) || []).length, 3);
  assert.equal((onb.match(/otpField\(/g) || []).length, 1);
  assert.doesNotMatch(app + onb, /class: 'input code-input'/);
  assert.match(app, /dropzone\(\{/);
  assert.match(app, /attachAiEditor\(/);
});

test('chat : seules les notes utilisées sont montrées en sources', () => {
  const src = [
    { path: 'cours/Journal de Claude.md', title: 'Journal de Claude' },
    { path: 'anglais/Unit 1.md', title: 'Manuel d\'anglais partie 1' },
    { path: 'eco/Cahier.md', title: 'Cahier d\'économie' },
    { path: 'art/Activite 5.md', title: 'Activité 5' },
  ];
  assert.deepEqual(usedSources('Pour faire un résumé, dis-moi de quoi.', src), []);
  assert.deepEqual(usedSources('D\'après [[Cahier d\'économie]], oui.', src).map((s) => s.path), ['eco/Cahier.md']);
  assert.deepEqual(usedSources('Ton cahier d’économie… et le manuel d\'anglais partie 1 disent ça.', src).map((s) => s.path), ['anglais/Unit 1.md', 'eco/Cahier.md']);
  assert.deepEqual(usedSources('Prends ton cahier.', src), []);
  assert.deepEqual(usedSources('Voir [[activite 5]].', src).map((s) => s.path), ['art/Activite 5.md']);
  assert.deepEqual(usedSources('Rien.', src, { read: ['cours/Journal de Claude.md'], pinned: ['eco/Cahier.md'] }).map((s) => s.path), ['cours/Journal de Claude.md', 'eco/Cahier.md']);
});

test('chat : « ce dossier » = le dossier choisi, et l\'IA tutoie', async () => {
  const { buildConversation } = await import('../src/assistant.js');
  const notes = [{ path: 'memory/projects/Base.md', title: 'Base', folder: 'memory/projects', mtime: '2026-12-17', content: '# Base\n\nProjet NAS.' }];
  const store = {
    search: async () => [],
    list: async () => notes,
    listFiles: async () => [{ path: 'memory/data.csv', kind: 'csv' }],
    get: async (p) => notes.find((n) => n.path === p),
  };
  const conv = await buildConversation(store, { messages: [{ role: 'user', content: 'Regarde dans ce dossier' }], context: { folders: ['memory'] } });
  const sys = conv.messages[0].content;
  assert.match(sys, /never ask which folder/);
  assert.match(sys, /"memory"/);
  assert.match(sys, /memory\/projects\/Base\.md \(shown above\)/);
  assert.match(sys, /informal « tu »/);
});
