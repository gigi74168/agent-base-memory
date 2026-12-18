// v0.13.5 : « Tester » explique pourquoi il n'y a pas de réflexion (refusée, ignorée, pas demandée).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer, tmpDir, quiet } from './helpers.js';
import { CodeAI } from '../src/codeai.js';

const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`)));
const shut = (srv) => new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); });

// passerelle façon ElephantPool : refuse, ignore ou renvoie la réflexion selon « mode »
function gateway() {
  const g = { mode: 'ignore', seen: [] };
  g.srv = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const b = JSON.parse(body || '{}');
    g.seen.push(b);
    if (g.mode === 'refuse' && (b.reasoning_effort || b.chat_template_kwargs)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: { message: 'Unrecognized request argument supplied: reasoning_effort' } }));
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    if (g.mode === 'think' && b.reasoning_effort) res.write(`data: ${JSON.stringify({ choices: [{ delta: { role: 'assistant', reasoning_content: 'Hmm.' } }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { role: 'assistant', content: 'OK' } }] })}\n\n`);
    res.end('data: [DONE]\n\n');
  });
  return g;
}

test('chat : thinkInfo dit refusée / ignorée / reçue, et retryThink redemande', async () => {
  const g = gateway();
  const url = await listen(g.srv);
  const dir = await tmpDir();
  try {
    const ai = await new CodeAI(dir, { env: {}, log: quiet }).init();
    Object.assign(ai.data, { enabled: true, provider: 'elephantpool', url, model: 'gemma-4-e4b', key: 'k', chatEnabled: true });
    const m = [{ role: 'user', content: 'hey' }];
    // ignorée : demandée, rien reçu, champs reçus visibles
    let out = await ai.chat(m);
    assert.equal(out.thinkInfo.asked, true);
    assert.equal(out.thinkInfo.got, false);
    assert.equal(out.thinkInfo.refused, null);
    assert.deepEqual(out.thinkInfo.params, ['reasoning_effort', 'think', 'chat_template_kwargs']);
    assert.deepEqual(out.thinkInfo.fields, ['role', 'content']);
    // refusée : statut et message de la passerelle
    g.mode = 'refuse';
    Object.assign(ai.data, { model: 'autre' });
    out = await ai.chat(m);
    assert.equal(out.text, 'OK');
    assert.equal(out.thinkInfo.refused.status, 400);
    assert.match(out.thinkInfo.refused.detail, /reasoning_effort/);
    // retenue ensuite : plus demandée, marquée « cached »
    out = await ai.chat(m);
    assert.equal(out.thinkInfo.asked, false);
    assert.equal(out.thinkInfo.cached, true);
    // « Tester » (retryThink) redemande : la passerelle accepte maintenant
    g.mode = 'think';
    out = await ai.chat(m, { retryThink: true });
    assert.equal(out.thinkInfo.asked, true);
    assert.equal(out.thinkInfo.got, true);
    assert.equal(out.thought, 'Hmm.');
    assert.ok(out.thinkInfo.fields.includes('reasoning_content'));
    // réglage coupé : pas demandée
    ai.data.chatThink = false;
    out = await ai.chat(m);
    assert.equal(out.thinkInfo.on, false);
    assert.equal(out.thinkInfo.asked, false);
  } finally { await shut(g.srv); }
});

test('API /ai/chat : le done porte think, retryThink passe au premier tour', async () => {
  const g = gateway();
  const url = await listen(g.srv);
  const app = await startServer();
  const lines = (t) => t.trim().split('\n').map((l) => JSON.parse(l));
  const chat = async (body) => lines((await app.req('POST', '/api/v1/ai/chat', { body })).text);
  try {
    const put = await app.req('PUT', '/api/v1/code-ai', { body: { provider: 'custom', url, model: 'gemma-4-e4b', chatEnabled: true } });
    assert.equal(put.status, 200);
    g.mode = 'refuse';
    let done = (await chat({ notes: false, messages: [{ role: 'user', content: 'Reply with just: OK' }] })).find((o) => o.type === 'done');
    assert.equal(done.think.refused.status, 400);
    done = (await chat({ notes: false, messages: [{ role: 'user', content: 'OK ?' }] })).find((o) => o.type === 'done');
    assert.equal(done.think.cached, true);
    g.mode = 'think';
    const evs = await chat({ notes: false, retryThink: true, messages: [{ role: 'user', content: 'OK ?' }] });
    done = evs.find((o) => o.type === 'done');
    assert.equal(done.think.got, true);
    assert.ok(evs.some((o) => o.type === 'think' && o.text === 'Hmm.'));
  } finally { await app.close(); await shut(g.srv); }
});
