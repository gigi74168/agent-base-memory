// v0.17.8 : résumés automatiques en tâche de fond (dès l'activation, et après une modification),
// bouton du panneau qui écrit le résumé dans la note, assistant de code (numéros de ligne, web, modes,
// fichiers ajoutés), images dans le chat, choix du modèle, discussions qui gardent leurs images.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer } from './helpers.js';
import { withImages } from '../src/codeai.js';
import { numbered } from '../src/assistant.js';

process.env.ABM_AUTOSUM_DELAY_MS = '300';
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`)));
const shut = (srv) => new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); });
const lines = (t) => t.trim().split('\n').map((l) => JSON.parse(l));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('délai dépassé'); await wait(100); } };

// Faux Ollama : /api/chat répond reply(chat) ; /api/tags liste des modèles.
function fake(reply) {
  const seen = [];
  const srv = http.createServer(async (req, res) => {
    if (req.url.startsWith('/api/tags')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ models: [{ name: 'qwen2.5-coder:7b' }, { name: 'llama3.2:latest' }, { name: 'm' }] })); return; }
    let body = ''; for await (const c of req) body += c;
    const chat = JSON.parse(body || '{}');
    seen.push(chat);
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    res.write(`${JSON.stringify({ message: { role: 'assistant', content: reply(chat, seen.length - 1) }, done: false })}\n`);
    res.end(`${JSON.stringify({ message: { content: '' }, done: true, done_reason: 'stop', eval_count: 5 })}\n`);
  });
  return { srv, seen };
}
const LONG = `# Rome\n\n${'Rome en mai, budget serré, musées le matin et balades le soir. '.repeat(4)}`;

test('résumés auto : activer lance tout de suite toutes les notes, puis une note modifiée est refaite', async () => {
  const s = await startServer();
  const { srv, seen } = fake((chat) => `Résumé de ${/Paris/.test(JSON.stringify(chat.messages)) ? 'Paris' : 'Rome'} numéro ${Date.now() % 1000}.\n\nLINKS:\n`);
  const url = await listen(srv);
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'm', chatEnabled: true, webOff: true } });
    for (let i = 0; i < 12; i++) await s.req('PUT', `/api/v1/notes/Auto/Note ${i}.md`, { body: { content: LONG.replace('Rome', `Rome ${i}`) } });
    let r = await s.req('PUT', '/api/v1/ai/auto-summary', { body: { enabled: true, folders: ['Auto'] } });
    assert.equal(r.status, 200);
    // plus de limite à 10 notes : les 12 sont faites sans rien relancer
    await until(async () => { const g = await s.req('GET', '/api/v1/ai/auto-summary'); return !g.json.job.running && g.json.pending === 0 && g.json.job.done === 12; });
    const n = await s.req('GET', '/api/v1/notes/Auto/Note 3.md');
    assert.match(n.json.content, /<!-- abm-resume v=[0-9a-f]+ -->\n> \*\*Résumé IA\*\* : Résumé de Rome/);
    // modification de la note : refaite toute seule quelques instants après
    const calls = seen.length;
    await s.req('PUT', '/api/v1/notes/Auto/Note 3.md', { body: { content: LONG.replace('Rome', 'Paris') } });
    await until(async () => (await s.req('GET', '/api/v1/notes/Auto/Note 3.md')).json.content.includes('Résumé de Paris'));
    assert.equal(seen.length, calls + 1);
    // une note hors des dossiers suivis n'est pas touchée
    await s.req('PUT', '/api/v1/notes/Ailleurs/X.md', { body: { content: LONG } });
    await wait(800);
    assert.doesNotMatch((await s.req('GET', '/api/v1/notes/Ailleurs/X.md')).json.content, /abm-resume/);
    // l'état montre l'avancement et la disponibilité de l'IA
    const g = await s.req('GET', '/api/v1/ai/auto-summary');
    assert.equal(g.json.chatReady, true);
    assert.equal(g.json.job.running, false);
  } finally { await s.close(); await shut(srv); }
});

test('panneau « Résumer et proposer des liens » : save: true écrit le résumé dans la note', async () => {
  const s = await startServer();
  const { srv } = fake(() => 'Un voyage à Rome.\n\nLINKS:\n');
  const url = await listen(srv);
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'm', chatEnabled: true, webOff: true } });
    await s.req('PUT', '/api/v1/notes/Voyage.md', { body: { content: '# Voyage\n\nRome en mai.\n' } });
    const r = await s.req('POST', '/api/v1/ai/summary', { body: { path: 'Voyage.md', save: true } });
    const done = lines(r.text).at(-1);
    assert.equal(done.type, 'done');
    assert.equal(done.saved, true);
    const n = await s.req('GET', '/api/v1/notes/Voyage.md');
    assert.match(n.json.content, /^# Voyage\n\nRome en mai\.\n\n<!-- abm-resume v=[0-9a-f]+ -->\n> \*\*Résumé IA\*\* : Un voyage à Rome\.\n<!-- \/abm-resume -->\n$/);
    // sans save : rien n'est écrit
    await s.req('PUT', '/api/v1/notes/Autre.md', { body: { content: '# Autre\n\nTexte.\n' } });
    const r2 = await s.req('POST', '/api/v1/ai/summary', { body: { path: 'Autre.md' } });
    assert.equal(lines(r2.text).at(-1).saved, false);
    assert.doesNotMatch((await s.req('GET', '/api/v1/notes/Autre.md')).json.content, /abm-resume/);
  } finally { await s.close(); await shut(srv); }
});

test('assistant de code : numéros de ligne, modes, fichiers ajoutés, web proposé', async () => {
  assert.equal(numbered('a\nb\n'), '  1 | a\n  2 | b');
  const s = await startServer();
  const { srv, seen } = fake(() => 'OK');
  const url = await listen(srv);
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'm', chatEnabled: true, webOff: true } });
    await s.req('PUT', '/api/v1/files/proj/util.js', { body: { content: 'export const z = 1;\n' } });
    await s.req('PUT', '/api/v1/files/proj/gros.js', { body: { content: `${'// x\n'.repeat(3000)}` } });
    const content = 'const a = 1;\nconst b = 2;\nconsole.log(a + b);\n';
    let r = await s.req('POST', '/api/v1/ai/chat', { body: { mode: 'code', context: { path: 'proj/main.js', language: 'js', content, folder: 'proj', files: ['proj/gros.js'], mode: 'plan', selection: 'const b = 2;', selFrom: 2, selTo: 2 }, messages: [{ role: 'user', content: 'change b' }] } });
    assert.equal(r.status, 200, r.text);
    const sys = seen.at(-1).messages[0].content;
    assert.match(sys, /<<<<<<< SEARCH/); // v0.18.5 : recherche / remplace au lieu des numéros de ligne
    assert.match(sys, /  2 \| const b = 2;/);
    assert.match(sys, /\(lines 2-2\)/);
    assert.match(sys, /Mode PLAN/);
    assert.match(sys, /### proj\/gros\.js/); // ajouté à la main, montré même s'il est gros
    assert.doesNotMatch(sys, /web_search/); // pas de moteur web prêt (webOff)
    r = await s.req('POST', '/api/v1/ai/chat', { body: { mode: 'code', context: { path: 'proj/main.js', content, folder: 'proj', mode: 'ask' }, messages: [{ role: 'user', content: 'explique' }] } });
    assert.match(seen.at(-1).messages[0].content, /Mode QUESTION/);
    // web prêt : l'assistant de code a l'outil de recherche
    await s.req('PUT', '/api/v1/code-ai', { body: { webOff: false } });
    r = await s.req('POST', '/api/v1/ai/chat', { body: { mode: 'code', context: { path: 'proj/main.js', content, folder: 'proj' }, messages: [{ role: 'user', content: 'quelle version de node ?' }] } });
    const st = (await s.req('GET', '/api/v1/ai')).json;
    if (st.web) {
      assert.match(seen.at(-1).messages[0].content, /You can search the web/);
      assert.ok((seen.at(-1).tools || []).some((t) => t.function?.name === 'web_search'));
      // coupé dans la zone de message : pas d'outil web
      await s.req('POST', '/api/v1/ai/chat', { body: { mode: 'code', context: { path: 'proj/main.js', content, folder: 'proj', web: false }, messages: [{ role: 'user', content: 'x' }] } });
      assert.ok(!(seen.at(-1).tools || []).some((t) => t.function?.name === 'web_search'));
    }
  } finally { await s.close(); await shut(srv); }
});

test('images : converties pour Ollama et pour les API compatibles OpenAI, gardées dans la discussion', async () => {
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  const msgs = [{ role: 'system', content: 'S' }, { role: 'user', content: 'Regarde', images: [png] }];
  assert.deepEqual(withImages(msgs, true)[1], { role: 'user', content: 'Regarde', images: ['iVBORw0KGgo='] });
  assert.deepEqual(withImages(msgs, false)[1], { role: 'user', content: [{ type: 'text', text: 'Regarde' }, { type: 'image_url', image_url: { url: png } }] });
  assert.equal(withImages([{ role: 'user', content: 'x' }], true)[0].images, undefined);

  const s = await startServer();
  const { srv, seen } = fake(() => 'Je vois un chat.');
  const url = await listen(srv);
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'm', chatEnabled: true, webOff: true } });
    // la dernière question porte l'image ; une adresse qui n'est pas une image est ignorée
    const r = await s.req('POST', '/api/v1/ai/chat', { body: { notes: false, messages: [{ role: 'user', content: 'avant', images: [png] }, { role: 'assistant', content: 'ok' }, { role: 'user', content: 'Qu\'est-ce que c\'est ?', images: [png, 'javascript:alert(1)'] }] } });
    assert.equal(lines(r.text).at(-1).type, 'done');
    const sent = seen.at(-1).messages;
    assert.deepEqual(sent.at(-1).images, ['iVBORw0KGgo=']);
    assert.equal(sent.filter((m) => m.images).length, 1); // seules les images du dernier message partent
    // gardées dans la discussion enregistrée
    const c = await s.req('POST', '/api/v1/chats', { body: { messages: [{ role: 'user', content: 'Regarde', images: [png, 'data:text/html;base64,PHA+'] }] } });
    const got = await s.req('GET', `/api/v1/chats/${c.json.id}`);
    assert.deepEqual(got.json.messages[0].images, [png]);
  } finally { await s.close(); await shut(srv); }
});

test('modèle : la liste vient du fournisseur et le modèle choisi part avec la demande', async () => {
  const s = await startServer();
  const { srv, seen } = fake(() => 'Salut');
  const url = await listen(srv);
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'm', chatEnabled: true, webOff: true } });
    const m = await s.req('GET', '/api/v1/ai/models');
    assert.deepEqual(m.json.models, ['llama3.2:latest', 'm', 'qwen2.5-coder:7b']);
    assert.equal(m.json.current, 'm');
    await s.req('POST', '/api/v1/ai/chat', { body: { notes: false, model: 'qwen2.5-coder:7b', messages: [{ role: 'user', content: 'x' }] } });
    assert.equal(seen.at(-1).model, 'qwen2.5-coder:7b');
    // un modèle inconnu du fournisseur est ignoré
    await s.req('POST', '/api/v1/ai/chat', { body: { notes: false, model: 'gpt-hors-liste', messages: [{ role: 'user', content: 'x' }] } });
    assert.equal(seen.at(-1).model, 'm');
  } finally { await s.close(); await shut(srv); }
});
