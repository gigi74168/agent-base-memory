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
    assert.equal(a.thought.steps.length, 12);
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
