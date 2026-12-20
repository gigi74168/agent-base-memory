// v0.17.6 : réponse coupée en plein milieu (on la fait continuer), résumé IA qui répondait « (rien) »,
// nouveaux champs du profil (statut, centres d'intérêt, langues, façon de répondre).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer } from './helpers.js';
import { cleanProfile, profilePrompt } from '../src/auth.js';
import { askBlock, artifactBlock } from '../src/assistant.js';
import { withAuto, stripAuto, needsAuto, autoVersion, autoHash } from '../src/autosum.js';

const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`)));
const shut = (srv) => new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); });
const lines = (t) => t.trim().split('\n').map((l) => JSON.parse(l));

// Faux Ollama : script(chat, n) renvoie { thinking, content, reason } pour le n-ième appel.
function fake(script) {
  const seen = [];
  const srv = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const chat = JSON.parse(body || '{}');
    seen.push(chat);
    const o = script(chat, seen.length - 1);
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    if (o.thinking) res.write(`${JSON.stringify({ message: { role: 'assistant', content: '', thinking: o.thinking }, done: false })}\n`);
    if (o.content) res.write(`${JSON.stringify({ message: { role: 'assistant', content: o.content }, done: false })}\n`);
    if (o.tool_calls) res.write(`${JSON.stringify({ message: { role: 'assistant', content: '', tool_calls: o.tool_calls }, done: false })}\n`);
    res.end(`${JSON.stringify({ message: { content: '' }, done: true, done_reason: o.reason || 'stop', eval_count: 10 })}\n`);
  });
  return { srv, seen };
}

test('réponse coupée par la limite de longueur : l\'IA reprend où elle s\'est arrêtée', async () => {
  const s = await startServer();
  const { srv, seen } = fake((chat, n) => (n === 0
    ? { thinking: 'Je réfléchis.', content: 'Voici la première moitié', reason: 'length' }
    : { content: ' et la fin de la réponse.' }));
  const url = await listen(srv);
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'm', chatEnabled: true, webOff: true } });
    const r = await s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'Explique-moi tout.' }] } });
    const out = lines(r.text);
    assert.equal(out.at(-1).type, 'done');
    const text = out.filter((o) => o.type === 'delta').map((o) => o.text).join('');
    assert.equal(text, 'Voici la première moitié et la fin de la réponse.');
    assert.equal(seen.length, 2);
    // la relance contient le début déjà écrit et demande de continuer, sans réfléchir
    const last = seen[1].messages;
    assert.equal(last.at(-2).role, 'assistant');
    assert.match(last.at(-2).content, /première moitié/);
    assert.match(last.at(-1).content, /cut off/);
    assert.equal(seen[1].think, false);
    // la réflexion a plus de place que la réponse seule
    assert.ok(seen[0].options.num_predict > 2048);
  } finally { await s.close(); await shut(srv); }
});

test('réponse finie normalement : pas de relance', async () => {
  const s = await startServer();
  const { srv, seen } = fake(() => ({ content: 'Réponse complète.' }));
  const url = await listen(srv);
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'm', chatEnabled: true, webOff: true } });
    await s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'Salut' }] } });
    assert.equal(seen.length, 1);
  } finally { await s.close(); await shut(srv); }
});

test('résumé IA : on coupe la réflexion, et un modèle qui ne répond rien est relancé avec plus de place', async () => {
  const s = await startServer();
  // 1er appel : le modèle ignore think:false, réfléchit jusqu'à la limite et n'écrit rien (« (rien) » avant)
  const { srv, seen } = fake((chat, n) => (n === 0
    ? { thinking: 'Hmm. '.repeat(50), reason: 'length' }
    : { content: 'Une note sur le **Livret A** et son taux.\n\nLIENS:\n' }));
  const url = await listen(srv);
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'm', chatEnabled: true, webOff: true } });
    await s.req('PUT', '/api/v1/notes/Livret.md', { body: { content: '# Livret A\n\nLe taux est de 1,5 %.' } });
    const r = await s.req('POST', '/api/v1/ai/summary', { body: { path: 'Livret.md' } });
    const out = lines(r.text);
    assert.ok(out.some((o) => o.type === 'reset'), 'l\'appli efface ce qui était arrivé');
    const done = out.at(-1);
    assert.equal(done.type, 'done');
    assert.equal(done.summary, 'Une note sur le **Livret A** et son taux.');
    assert.equal(seen[0].think, false);
    assert.equal(seen[0].options.num_predict, 900);
    assert.equal(seen[1].options.num_predict, 4000);
  } finally { await s.close(); await shut(srv); }
});

test('résumé IA : vraiment rien → message clair au lieu de « (rien) »', async () => {
  const s = await startServer();
  const { srv } = fake(() => ({ content: '' }));
  const url = await listen(srv);
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'm', chatEnabled: true, webOff: true } });
    await s.req('PUT', '/api/v1/notes/Vide.md', { body: { content: '# Vide\n\nTexte.' } });
    const r = await s.req('POST', '/api/v1/ai/summary', { body: { path: 'Vide.md' } });
    const out = lines(r.text);
    assert.equal(out.at(-1).type, 'error');
    assert.equal(out.at(-1).error, 'ai_empty');
    assert.match(out.at(-1).message, /rien répondu/);
  } finally { await s.close(); await shut(srv); }
});

test('profil : statut, centres d\'intérêt, langues, bannière et façon de répondre', () => {
  const p = cleanProfile({ statusEmoji: '🎧', status: 'En vacances', interests: 'vélo, jazz', languages: 'français, anglais', banner: '#FF9500', aiTone: 'familier', aiLength: 'court', aiAddress: 'tu', aiEmoji: 'non' });
  assert.equal(p.banner, '#ff9500');
  assert.equal(p.aiTone, 'familier');
  assert.throws(() => cleanProfile({ aiTone: 'grognon' }), /invalide|inconnu/i);
  assert.throws(() => cleanProfile({ statusEmoji: 'abc' }), /emoji/i);
  assert.throws(() => cleanProfile({ banner: 'red' }), /invalide/i);
  const prompt = profilePrompt(p);
  assert.match(prompt, /vélo, jazz/);
  assert.match(prompt, /français, anglais/);
  assert.match(prompt, /En vacances/);
  assert.match(prompt, /casual|familiar|informal/i);
  assert.match(prompt, /short|brief|concise/i);
  assert.match(prompt, /\btu\b/);
  assert.match(prompt, /emoji/i);
});

test('outil ask_user : un questionnaire cliquable termine la réponse', async () => {
  assert.equal(askBlock({ questions: [{ question: 'Seul choix ?', options: ['a'] }] }), null);
  const b = askBlock({ title: 'Format', questions: [{ question: 'Quelle longueur ?', options: ['Court', 'Long'], multiple: true }] });
  const json = JSON.parse(b.match(/```questionnaire\n([\s\S]*?)\n```/)[1]);
  assert.deepEqual(json, { title: 'Format', questions: [{ q: 'Quelle longueur ?', options: ['Court', 'Long'], multi: true }] });
  const s = await startServer();
  const { srv, seen } = fake(() => ({ content: 'Je préfère te demander.', tool_calls: [{ function: { name: 'ask_user', arguments: { questions: [{ question: 'Pour qui ?', options: ['Moi', 'Mon équipe'] }] } } }] }));
  const url = await listen(srv);
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'm', chatEnabled: true, webOff: true } });
    const r = await s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'Fais-moi un plan.' }] } });
    const out = lines(r.text);
    assert.equal(out.at(-1).type, 'done');
    // les outils sont proposés au modèle, et la consigne dit comment s'en servir sans outils
    const tools = seen[0].tools.map((t) => t.function.name);
    assert.ok(tools.includes('ask_user') && tools.includes('show_artifact'));
    assert.match(seen[0].messages[0].content, /```questionnaire/);
    const text = out.filter((o) => o.type === 'delta').map((o) => o.text).join('');
    assert.match(text, /^Je préfère te demander\.[\s\S]*```questionnaire\n[\s\S]*"Pour qui \?"/);
    assert.equal(seen.length, 1, 'la réponse s\'arrête pour attendre les réponses');
  } finally { await s.close(); await shut(srv); }
});

test('outil show_artifact : une mini page dans le chat', async () => {
  assert.equal(artifactBlock({ html: '  ' }), null);
  const b = artifactBlock({ title: 'Stats "ventes"', html: '<h1>Ventes</h1>\n```\ncode\n```' });
  assert.match(b, /^\n\n````artifact title="Stats  ventes"\n<h1>Ventes<\/h1>/);
  assert.match(b, /\n````\n$/);
  const s = await startServer();
  const { srv } = fake(() => ({ content: 'Voici tes chiffres.', tool_calls: [{ function: { name: 'show_artifact', arguments: { title: 'Ventes', html: '<!doctype html><body><canvas></canvas></body>' } } }] }));
  const url = await listen(srv);
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'm', chatEnabled: true, webOff: true } });
    const r = await s.req('POST', '/api/v1/ai/chat', { body: { messages: [{ role: 'user', content: 'Montre mes ventes en graphique.' }] } });
    const text = lines(r.text).filter((o) => o.type === 'delta').map((o) => o.text).join('');
    assert.match(text, /```artifact title="Ventes"\n<!doctype html><body><canvas><\/canvas><\/body>\n```/);
  } finally { await s.close(); await shut(srv); }
});

test('Compacter : l\'IA résume la discussion, et les messages résumés restent gardés', async () => {
  const s = await startServer();
  const { srv, seen } = fake(() => ({ content: '- Paul prépare un voyage à Rome\n- Budget : 800 €' }));
  const url = await listen(srv);
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'm', chatEnabled: true, webOff: true } });
    let r = await s.req('POST', '/api/v1/ai/compact', { body: { messages: [{ role: 'user', content: 'Je pars à Rome' }] } });
    assert.equal(r.status, 400);
    r = await s.req('POST', '/api/v1/ai/compact', { body: { messages: [{ role: 'user', content: 'Je pars à Rome' }, { role: 'assistant', content: 'Super, quel budget ?' }, { role: 'user', content: '800 €' }] } });
    assert.equal(r.status, 200);
    assert.match(r.json.summary, /Rome[\s\S]*800/);
    assert.equal(seen[0].think, false);
    assert.match(seen[0].messages[1].content, /USER: Je pars à Rome[\s\S]*ASSISTANT: Super/);
    // la discussion garde « compacted » et le résumé (« compact » = nombre de messages résumés)
    const c = await s.req('POST', '/api/v1/chats', { body: { messages: [{ role: 'user', content: 'Je pars à Rome', compacted: true }, { role: 'assistant', content: r.json.summary, compact: 3 }, { role: 'user', content: 'Et ensuite ?' }] } });
    const g = await s.req('GET', `/api/v1/chats/${c.json.id}`);
    assert.equal(g.json.messages[0].compacted, true);
    assert.equal(g.json.messages[1].compact, 3);
    assert.equal(g.json.messages[2].compacted, undefined);
  } finally { await s.close(); await shut(srv); }
});

test('résumés automatiques : bloc en bas de la note, refait seulement quand la note change', async () => {
  const body = `# Voyage\n\n${'Rome en mai, budget serré, musées le matin et balades le soir. '.repeat(6)}`;
  assert.equal(needsAuto('# Court\n\nTrop court.'), false);
  assert.equal(needsAuto(body), true);
  const done = withAuto(body, 'Un voyage à Rome en mai.');
  assert.match(done, /<!-- abm-resume v=[0-9a-f]{12} -->\n> \*\*Résumé IA\*\* : Un voyage à Rome en mai\.\n<!-- \/abm-resume -->\n$/);
  assert.equal(needsAuto(done), false);
  assert.equal(stripAuto(done).trim(), body.trim());
  assert.equal(autoVersion(done), autoHash(body));
  // refait : un seul bloc
  assert.equal((withAuto(`${done}\nUne ligne de plus.`, 'Nouveau.').match(/abm-resume v=/g) || []).length, 1);
  assert.equal(needsAuto(`${done}\nUne ligne de plus.`), true);

  const s = await startServer();
  const { srv, seen } = fake(() => ({ content: 'Un voyage à Rome en mai, pas cher.\n\nLINKS:\n' }));
  const url = await listen(srv);
  try {
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'm', chatEnabled: true, webOff: true } });
    await s.req('PUT', '/api/v1/notes/Voyages/Rome.md', { body: { content: body } });
    await s.req('PUT', '/api/v1/notes/Voyages/Court.md', { body: { content: '# Court\n\nRien.' } });
    await s.req('PUT', '/api/v1/notes/Autre/Paris.md', { body: { content: body.replace('Rome', 'Paris') } });
    let r = await s.req('PUT', '/api/v1/ai/auto-summary', { body: { enabled: true, folders: ['Voyages'], start: false } });
    assert.deepEqual(r.json.folders, ['Voyages']);
    r = await s.req('GET', '/api/v1/ai/auto-summary');
    assert.equal(r.json.pending, 1);
    r = await s.req('POST', '/api/v1/ai/auto-summary/run', { body: { wait: true } });
    assert.deepEqual(r.json.done, ['Voyages/Rome.md']);
    const n = await s.req('GET', '/api/v1/notes/Voyages/Rome.md');
    assert.match(n.json.content, /> \*\*Résumé IA\*\* : Un voyage à Rome en mai, pas cher\.\n<!-- \/abm-resume -->\n$/);
    // la note résumée n'envoie pas l'ancien résumé à l'IA, et un 2e passage ne refait rien
    r = await s.req('POST', '/api/v1/ai/auto-summary/run', { body: { wait: true } });
    assert.deepEqual(r.json.done, []);
    assert.equal(seen.length, 1);
    const p = await s.req('GET', '/api/v1/notes/Autre/Paris.md');
    assert.doesNotMatch(p.json.content, /abm-resume/);
    r = await s.req('PUT', '/api/v1/ai/auto-summary', { body: { folders: ['../x'] } });
    assert.deepEqual(r.json.folders, []);
  } finally { await s.close(); await shut(srv); }
});
