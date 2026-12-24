// v0.18.5 : assistant de code, ce qui entoure les modifications : modèle sans outils (SEARCH/REPLACE),
// mémoire de ce qui a été appliqué, gros fichiers et petits contextes, arrêt des boucles, essais de la page.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer } from './helpers.js';
import { CodeAgent } from '../src/code-tools.js';
import { codeHistory, fileView, compact, roomFor } from '../src/code-history.js';
import { parseActions, cleanReport, reportText, bundlePage } from '../src/draft-preview.js';
import { codeBlocks, searchReplace, applyLineEdits } from '../public/js/line-edits.js';

const SR = (old, neu) => `<<<<<<< SEARCH\n${old}\n=======\n${neu}\n>>>>>>> REPLACE`;
const store = (files) => ({
  listFiles: async () => Object.keys(files).map((path) => ({ path, size: files[path].length })), list: async () => [],
  readText: async (p) => { if (files[p] == null) throw new Error('absent'); return { content: files[p] }; }, get: async () => { throw new Error('absent'); },
});
const agent = (files, context = {}, more = {}) => {
  const sent = [];
  const a = new CodeAgent({ store: store(files), context: { content: files['s/a.js'] ?? '', ...context }, conv: { folder: 's', shown: ['s/a.js'], prompts: {} }, codeAI: {}, send: (o) => sent.push(o), ...more });
  return Object.assign(a, { sent, call: (name, args) => a.run({ name, args }) });
};
const FILE = 'const a = 1;\nconst b = 2;\nconst c = 3;\nlog(a, b, c);\n';

test('blocs SEARCH/REPLACE : plusieurs écritures comprises, jamais confondus avec un fichier', () => {
  assert.deepEqual(searchReplace(`${SR('a', 'b')}\n\n${SR('c', '')}`).list, [{ old: 'a', neu: 'b' }, { old: 'c', neu: '' }]);
  assert.equal(searchReplace('------- SEARCH\na\n=======\nb\n+++++++ REPLACE').list.length, 1); // Cline
  assert.equal(searchReplace(`js/app.js\n${SR('a', 'b')}`).path, 'js/app.js'); // Aider
  assert.equal(searchReplace('<<<<<<< SEARCH\na\n=======\nb'), null); // coupé
  assert.equal(searchReplace('<<<<<<< HEAD\na\n=======\nb\n>>>>>>> autre'), null); // conflit git
  assert.equal(searchReplace(`${SR('a', 'b')}\nconst x = 1;`), null);
  const above = codeBlocks(`Je change **js/app.js** :\n\njs/app.js\n\`\`\`js\n${SR('a', 'b')}\n\`\`\``)[0];
  assert.equal(above.path, 'js/app.js'); assert.equal(above.edits.length, 1);
  assert.equal(codeBlocks('```js file=a.js\nconst x = 1;\n```')[0].edits, undefined);
});

test('sans outils : ce qui marche est gardé, le reste revient à l\'IA, puis des lignes à appliquer', async () => {
  const a = agent({ 's/a.js': FILE });
  a.native = false;
  const first = `Voilà.\n\n\`\`\`js file=s/a.js\n${SR('const a = 1;', 'const a = 10;')}\n${SR('const z = 9;', 'const z = 90;')}\n\`\`\``;
  const back = await a.review(first);
  assert.match(back[0].content, /Edits NOT applied:\n- s\/a\.js: SEARCH was not found/);
  assert.match(back[0].content, /  1 \| const a = 10;/); // la version de travail, à jour
  const second = `Corrigé.\n\n\`\`\`js file=s/a.js\n${SR('const c = 3;', 'const c = 30;')}\n\`\`\``;
  assert.equal(await a.review(second), null);
  const text = await a.finish(second);
  assert.doesNotMatch(text, /SEARCH/);
  const blocks = codeBlocks(text);
  assert.equal(applyLineEdits(FILE, blocks).text, FILE.replace('= 1;', '= 10;').replace('= 3;', '= 30;'));
});

test('sans outils : une modification qui échoue jusqu\'au bout n\'est pas proposée', async () => {
  const a = agent({ 's/a.js': FILE });
  a.native = false;
  const bad = `Voilà.\n\n\`\`\`js file=s/a.js\n${SR('const zz = 9;', 'const zz = 90;')}\n\`\`\`\n\nEt :\n\n\`\`\`js file=s/b.js\nun();\n// ... reste du code\n\`\`\``;
  for (let i = 0; i < 3; i++) assert.ok(await a.review(bad));
  assert.equal(await a.review(bad), null);
  const blocks = codeBlocks(await a.finish(bad));
  assert.deepEqual(blocks.map((b) => [b.refused, b.path]), [['missing', null], ['partial', null]]);
  assert.equal(a.changed().length, 0);
});

test('mode Plan : les blocs écrits une fois le plan accepté deviennent des lignes à appliquer', async () => {
  const a = agent({ 's/a.js': FILE }, { mode: 'plan' });
  const t = `\`\`\`js file=s/a.js\n${SR('const a = 1;', 'const a = 10;')}\n\`\`\``;
  assert.equal(await a.review(t), null);
  assert.deepEqual(codeBlocks(await a.finish(t))[0].range, { from: 1, to: 1 });
  const q = agent({ 's/a.js': FILE }, { mode: 'ask' });
  assert.equal(await q.finish(t), t);
});

test('modifier : autres noms d\'arguments, liste de modifications, fichier Windows, réécriture incomplète', async () => {
  const a = agent({ 's/a.js': FILE.replace(/\n/g, '\r\n') });
  assert.match(await a.call('edit_file', { file_path: 'a.js', old_string: 'const a = 1;\nconst b = 2;', new_string: 'const a = 1;\nconst b = 5;' }), /^Edited s\/a\.js/);
  const r = await a.call('edit_file', { path: 'a.js', edits: [{ old_text: 'const c = 3;', new_text: 'const c = 6;' }, { old_text: 'absent();', new_text: 'x' }] });
  assert.match(r, /Edit 1: Edited/); assert.match(r, /Edit 2: Nothing was changed/); assert.match(r, /only the 1 that failed/);
  const blocks = codeBlocks(await a.finish('Fait.'));
  assert.equal(applyLineEdits(FILE.replace(/\n/g, '\r\n'), blocks).text, FILE.replace('= 2;', '= 5;').replace('= 3;', '= 6;').replace(/\n/g, '\r\n'));
  assert.match(await a.call('write_file', { path: 'a.js', content: 'const a = 1;\n// ... rest of the file unchanged\n' }), /Nothing was written[\s\S]*edit_file/);
  assert.match(a.files.get('s/a.js').text, /const c = 6/);
  const long = agent({ 's/a.js': 'x();\n'.repeat(100) });
  assert.match(await long.call('write_file', { path: 'a.js', content: 'x();\n' }), /it had 100 lines before/);
});

test('échecs répétés : le conseil change, puis les outils se coupent', async () => {
  const a = agent({ 's/a.js': FILE });
  const out = [];
  for (let i = 0; i < 8; i++) out.push(await a.call('edit_file', { path: 'a.js', old_text: `absent${i}();`, new_text: 'x' }));
  assert.doesNotMatch(out[0], /in a row/);
  assert.match(out[1], /number 2 in a row[\s\S]*ONE single line/);
  assert.match(out[2], /COMPLETE file with write_file/);
  assert.match(out[7], /tools are now off/);
  assert.deepEqual(a.tools(), []);
  // le même appel encore et encore
  const b = agent({ 's/a.js': FILE });
  const same = []; for (let i = 0; i < 5; i++) same.push(await b.call('read_file', { path: 'a.js' }));
  assert.match(same[2], /already made this exact call/); assert.match(same[4], /tools are now off/); assert.deepEqual(b.tools(), []);
  // aller-retour : il est prévenu
  const c = agent({ 's/a.js': FILE });
  await c.call('edit_file', { path: 'a.js', old_text: 'a = 1', new_text: 'a = 2' });
  assert.match(await c.call('edit_file', { path: 'a.js', old_text: 'a = 2', new_text: 'a = 1' }), /exactly as it was before/);
});

test('discussion : l\'IA sait ce qui a été appliqué, sans anciens numéros de ligne', () => {
  const ans = 'Fait.\n\n```js file=a.js lines=2-3 sum=abc\nnouveau();\n```\n\n```js file=b.js\nautre();\n```\n\nExemple :\n\n```js\nexemple();\n```';
  const h = codeHistory([{ role: 'user', content: 'x' }, { role: 'assistant', content: ans, applied: [0] }, { role: 'user', content: 'y' }]);
  assert.match(h[1].content, /\[Your edit of a\.js lines 2-3: APPLIED by the user\]/);
  assert.match(h[1].content, /\[Your edit of b\.js: NOT applied by the user\. It was:\]\n```js\nautre\(\);\n```/);
  assert.match(h[1].content, /exemple\(\);/);
  assert.doesNotMatch(h[1].content, /nouveau|file=|lines=|sum=/);
  // plus ancien : juste l'état ; navigateur pas à jour : on ne prétend pas savoir
  const old = codeHistory([{ role: 'user', content: 'x' }, { role: 'assistant', content: ans }, { role: 'user', content: 'y' }, { role: 'assistant', content: 'ok' }, { role: 'user', content: 'z' }]);
  assert.match(old[1].content, /maybe not applied: look at the current file/); assert.doesNotMatch(old[1].content, /autre\(\)/);
  // une réponse en erreur n'est pas envoyée : pas deux messages de suite du même côté
  assert.deepEqual(codeHistory([{ role: 'user', content: 'a' }, { role: 'user', content: 'b' }]), [{ role: 'user', content: 'a\n\nb' }]);
});

test('gros fichier : début, sélection et plan, avec de vrais numéros', () => {
  const src = Array.from({ length: 3000 }, (_, i) => (i % 100 === 50 ? `function f${i}() {` : `  ligne ${i + 1};`)).join('\n');
  const v = fileView(src, { max: 20_000, keep: { from: 2000, to: 2003 } });
  assert.ok(v.cut && v.text.length < 21_000);
  assert.match(v.text, /^  1 \|   ligne 1;/); assert.match(v.text, /\n2000 \|   ligne 2000;/); assert.match(v.text, /1951 \| function f1950\(\) \{/); assert.match(v.text, /\(lines not shown\)/);
  assert.deepEqual(fileView('a\nb\n'), { text: '  1 | a\n  2 | b', cut: false });
  assert.ok(roomFor(4096) < 10_000 && roomFor(32_768) > 80_000 && roomFor(null) === 240_000);
});

test('place : les lectures dépassées partent d\'abord, rien ne bouge tant que ça tient', () => {
  const read = (p, n) => ({ role: 'tool', content: `### ${p} (lines 1-9 of 9)\n${'x'.repeat(n)}` });
  const msgs = () => [{ role: 'system', content: 'S' }, read('a.js', 3000), read('b.js', 3000), read('a.js', 3000), read('c.js', 500), read('d.js', 500)];
  const same = msgs(); assert.equal(compact(same, 50_000), 0); assert.deepEqual(same, msgs());
  const m = msgs(); assert.equal(compact(m, 10_500), 1 + 1);
  assert.match(m[1].content, /old result removed/); assert.match(m[2].content, /old result removed/); assert.match(m[3].content, /a\.js/); assert.match(m[5].content, /d\.js/);
});

test('contexte étroit et « @read » : la version de travail, par morceaux', async () => {
  const s = await startServer();
  const seen = [];
  const srv = http.createServer(async (req, res) => {
    let b = ''; for await (const c of req) b += c;
    if (req.url === '/api/chat' && JSON.parse(b).tools) { seen.push(JSON.parse(b)); res.writeHead(400, { 'Content-Type': 'application/json' }); return res.end('{"error":"petit does not support tools"}'); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (req.url === '/api/ps') return res.end(JSON.stringify({ models: [{ name: 'petit', context_length: 8192 }] }));
    if (req.url !== '/api/chat') return res.end('{}');
    const j = JSON.parse(b); seen.push(j);
    res.end(`${JSON.stringify({ message: { content: seen.filter((x) => !x.tools).length === 1 ? '@read site/gros.js 600-603' : 'Vu.' }, done: true, done_reason: 'stop' })}\n`);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url: `http://127.0.0.1:${srv.address().port}`, model: 'petit', chatEnabled: true, webOff: true } });
    const content = Array.from({ length: 5000 }, (_, i) => `ligne(${i + 1});`).join('\n'); // plus long que l'ancienne limite
    const history = Array.from({ length: 10 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `vieux ${i} ${'x'.repeat(3000)}` }));
    await s.req('POST', '/api/v1/ai/chat', { raw: false, body: { mode: 'code', context: { path: 'site/gros.js', content, folder: 'site' }, messages: [...history, { role: 'user', content: 'regarde' }] } });
    const first = seen[0].messages;
    assert.ok(JSON.stringify(first).length < roomFor(8192) * 1.1, `${JSON.stringify(first).length}`);
    assert.match(first[0].content, /too long to be shown whole/);
    assert.equal(first.at(-1).content, 'regarde'); assert.equal(first[1].role, 'user');
    assert.match(seen.at(-1).messages.at(-1).content, /lines 600-603 of 5000\)\n600 \| ligne\(600\);/); // pas encore enregistré : lu quand même
  } finally { srv.closeAllConnections?.(); await new Promise((r) => srv.close(r)); await s.close(); }
});

test('essais de la page : demandes comprises, et résultat raconté', async () => {
  assert.deepEqual(parseActions(['click Ajouter', 'type #nom = Ana = Bob', 'fill [name="x"]=1', 'press Enter', { action: 'click', selector: '#a' }]).steps.map(({ act, target, text }) => [act, target, text]),
    [['click', 'Ajouter', ''], ['type', '#nom', 'Ana = Bob'], ['type', '[name="x"]', '1'], ['press', 'Enter', ''], ['click', '#a', '']]);
  assert.match(parseActions(['dance']).error, /not understood: "dance"/);
  assert.deepEqual(parseActions(null).steps, []);
  const b = await bundlePage({ folder: '', text: async () => '<p>a</p>', bytes: async () => null }, 'a.html', { steps: parseActions(['click </script>']).steps });
  assert.equal(b.html.match(/<\/script>/g).length, 1);
  const r = cleanReport({ steps: [{ said: 'click Ajouter', el: 'button#plus', added: ['Total : 1'], removed: ['Total : 0'], changes: 1 }, { said: 'click Rien', el: 'button', changes: 0 }, { said: 'click X', fail: 'nothing visible matches "X"' }], controls: [{ role: 'button', name: '', el: 'button.x', x: 1, y: 2, w: 3, h: 4, state: 'disabled' }] });
  const t = reportText({ page: 'a.html', reports: { desktop: r, phone: r }, bundle: { used: [], missing: [] } });
  assert.match(t, /1\. click Ajouter: done on button#plus\. Now shows: "Total : 1"\. No longer shows: "Total : 0"/);
  assert.match(t, /2\. click Rien: done on button\. NOTHING changed/); assert.match(t, /3\. click X: NOT DONE, nothing visible/);
  assert.match(t, /button \(NO NAME: add a text or an aria-label\) button\.x 1,2 3x4 \[disabled\]/);
});
