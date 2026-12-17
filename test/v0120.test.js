// v0.12 : tableaux de projet (kanban), tokens estimés, effort du chat, logos des sites, discussions enrichies.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startServer } from './helpers.js';
import { normalizeBoard, parseBoard, addCard, moveCard, emptyBoard, priorityOf } from '../src/board.js';
import { estimateTokens, StatsStore } from '../src/stats.js';
import { EFFORT, effortOf, makeHint } from '../src/assistant.js';
import { validHost, favicon } from '../src/websearch.js';
import { ChatStore } from '../src/chats.js';
import { fileKind } from '../src/paths.js';

const data = (r) => JSON.parse(r.content[0].text);

test('kanban : nettoyage, ids uniques, ajout et déplacement de tickets', () => {
  const b = normalizeBoard({ title: ' Site ', columns: [{ name: 'À faire', cards: ['Logo', { id: 'T-7', title: 'Menu', priority: 'URGENT', people: 'Léa, Tom' }, { id: 'T-7', title: 'Doublon' }] }, { name: 'Fait' }] });
  assert.equal(b.title, 'Site');
  assert.deepEqual(b.columns.map((c) => c.id), ['a-faire', 'fait']);
  const ids = b.columns[0].cards.map((c) => c.id);
  assert.equal(new Set(ids).size, 3);
  assert.ok(ids.includes('T-7'));
  assert.equal(b.columns[0].cards[1].priority, 'urgent');
  assert.deepEqual(b.columns[0].cards[1].people, ['Léa', 'Tom']);
  assert.equal(priorityOf('n\'importe'), 'medium');
  assert.equal(emptyBoard().columns.length, 5);
  assert.throws(() => parseBoard('pas du json'), /bad_board|tableau/i);
  const a = addCard(b, { column: 'Fait', title: 'Déployer', priority: 'high' });
  assert.match(a.card.id, /^T-\d+$/);
  assert.equal(a.board.columns[1].cards.length, 1);
  const m = moveCard(a.board, { card: 'logo', column: 'fait', position: 0 });
  assert.equal(m.column, 'Fait');
  assert.equal(m.board.columns[1].cards[0].title, 'Logo');
  assert.throws(() => moveCard(b, { card: 'T-404', column: 'fait' }), /introuvable/);
  assert.throws(() => addCard(b, { column: 'Nulle part', title: 'x' }), /introuvable/);
  assert.equal(fileKind('projets/Site.board.json'), 'board');
});

test('kanban : outils MCP write_board / add_board_card / move_board_card, et JSON invalide refusé', async () => {
  const s = await startServer();
  try {
    const { token } = (await s.req('POST', '/api/v1/tokens', { body: { name: 'claude', scope: 'write' } })).json;
    const c = new Client({ name: 'test-agent', version: '1.0.0' });
    await c.connect(new StreamableHTTPClientTransport(new URL(`${s.base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    let r = await c.callTool({ name: 'write_board', arguments: { path: 'projets/Site web', title: 'Site web' } });
    assert.ok(!r.isError, r.content?.[0]?.text);
    assert.equal(data(r).path, 'projets/Site web.board.json');
    r = await c.callTool({ name: 'add_board_card', arguments: { path: 'projets/Site web.board.json', column: 'À faire', title: 'Page d\'accueil', priority: 'high', people: ['Paul'] } });
    assert.ok(!r.isError, r.content?.[0]?.text);
    const id = data(r).card.id;
    r = await c.callTool({ name: 'move_board_card', arguments: { path: 'projets/Site web', card: id, column: 'En cours' } });
    assert.ok(!r.isError, r.content?.[0]?.text);
    assert.equal(data(r).column, 'En cours');
    r = await c.callTool({ name: 'move_board_card', arguments: { path: 'projets/Site web', card: 'T-999', column: 'Fait' } });
    assert.ok(r.isError);
    await c.close();
    const f = await s.req('GET', '/api/v1/files/projets/Site%20web.board.json');
    assert.equal(f.status, 200);
    const board = JSON.parse(f.json?.content ?? f.text);
    assert.equal(board.columns.find((k) => k.id === 'doing').cards[0].title, 'Page d\'accueil');
    const bad = await s.req('PUT', '/api/v1/files/projets/Cassé.board.json', { body: { content: '{ pas du json' } });
    assert.equal(bad.status, 400);
    // les appels MCP comptent des tokens
    const t = await s.req('GET', '/api/v1/stats/tokens');
    assert.equal(t.status, 200);
    assert.ok(t.json.total > 0);
    assert.ok(t.json.input > 0 && t.json.output > 0);
    assert.equal(t.json.days.length, 371);
    assert.equal(t.json.hours.length, 168);
    assert.ok(t.json.agents.some((a) => a.name === 'claude' && a.total > 0));
  } finally { await s.close(); }
});

test('tokens : un token par morceau de 3 caractères, résumé sur un an', async () => {
  assert.equal(estimateTokens('bonjour le monde  !'), 7);
  assert.equal(estimateTokens(''), 0);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'abm-tok-'));
  const st = await new StatsStore(dir, { log: { warn() {}, error() {}, log() {} } }).init();
  st.tokens({ who: 'claude', input: 10, output: 5 });
  st.tokens({ who: 'gpt', input: 1, output: 1 });
  const sum = st.tokenSummary();
  assert.equal(sum.total, 17);
  assert.equal(sum.input, 11);
  assert.equal(sum.output, 6);
  assert.equal(sum.days.at(-1).n, 17);
  assert.equal(sum.hours.at(-1).n, 17);
  assert.deepEqual(sum.agents.map((a) => a.name), ['claude', 'gpt']);
});

test('chat : effort rapide / poussé et menu « Créer »', () => {
  assert.equal(effortOf('low'), 'low');
  assert.equal(effortOf('high'), 'high');
  assert.equal(effortOf('n\'importe'), 'medium');
  assert.ok(EFFORT.low.reads < EFFORT.high.reads);
  assert.ok(EFFORT.high.alwaysWeb);
  assert.match(EFFORT.low.prompt, /short/);
  assert.match(makeHint('board'), /board\.json/);
  assert.equal(makeHint('virus'), '');
});

test('logos des sites : noms d\'hôte vérifiés, jamais d\'adresse locale', async () => {
  assert.ok(validHost('fr.wikipedia.org'));
  for (const h of ['localhost', '127.0.0.1', 'a b.com', '../etc', 'x', `${'a'.repeat(300)}.com`]) assert.equal(validHost(h), false, h);
  let called = 0;
  const fetchImpl = async () => { called++; return new Response(Buffer.alloc(100, 1), { headers: { 'content-type': 'image/x-icon' } }); };
  assert.equal(await favicon('127.0.0.1', { fetchImpl }), null);
  assert.equal(called, 0);
  const ic = await favicon('www.exemple-v012.org', { fetchImpl });
  assert.equal(ic.type, 'image/x-icon');
  await favicon('exemple-v012.org', { fetchImpl }); // en mémoire
  assert.equal(called, 1);
  const svg = async () => new Response('<svg/>'.repeat(20), { headers: { 'content-type': 'image/svg+xml' } });
  assert.equal(await favicon('svg-v012.org', { fetchImpl: svg }), null);
});

test('discussions : étapes détaillées, recherches web, fichiers joints et effort gardés', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'abm-chat-'));
  const chats = new ChatStore(dir);
  const c = await chats.create({ messages: [
    { role: 'user', content: 'Résume ce fichier', effort: 'high', make: 'board', attach: [{ name: 'notes.txt', size: 12, text: 'ligne 1' }, { name: 'a' }, { name: 'b' }, { name: 'c' }] },
    { role: 'assistant', content: 'Voilà', thought: { ms: 1200, steps: ['Lire', { text: 'Chercher', chips: [{ label: 'wikipedia.org', icon: '<x>' }], sub: ['météo'] }, { text: '' }] }, search: { queries: [{ q: 'météo annecy', n: 3 }], sources: [{ title: 'Météo', url: 'https://meteo.example/annecy' }, { title: 'Piège', url: 'javascript:alert(1)' }] } },
  ] });
  const got = await chats.get(c.id);
  const [u, a] = got.messages;
  assert.equal(u.effort, 'high');
  assert.equal(u.make, 'board');
  assert.equal(u.attach.length, 3);
  assert.equal(u.attach[0].text, 'ligne 1');
  assert.equal(a.thought.steps.length, 2);
  assert.equal(a.thought.steps[1].chips[0].icon, 'paper');
  assert.deepEqual(a.thought.steps[1].sub, ['météo']);
  assert.equal(a.search.queries[0].n, 3);
  assert.deepEqual(a.search.sources.map((x) => x.url), ['https://meteo.example/annecy']);
  assert.equal(a.attach, undefined);
});
