// v0.6 : modifications en direct (flux d'événements) et partage par lien (nom + code PIN).
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

// Lit un flux SSE jusqu'à trouver l'événement voulu.
async function nextEvent(res, name, timeoutMs = 5000) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const deadline = Date.now() + timeoutMs;
  try {
    while (Date.now() < deadline) {
      const { value, done } = await Promise.race([reader.read(), new Promise((r) => setTimeout(() => r({ timeout: true }), deadline - Date.now()))]);
      if (done || !value) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const ev = block.match(/^event: (.+)$/m)?.[1];
        const data = block.match(/^data: (.+)$/m)?.[1];
        if (ev === name) return JSON.parse(data);
      }
    }
  } finally { reader.releaseLock(); }
  throw new Error(`pas d'événement ${name}`);
}

test('direct : une modification par un agent arrive sur le flux de l\'appli', async () => {
  const s = await startServer();
  try {
    const tok = (await s.req('POST', '/api/v1/tokens', { body: { name: 'agent-test', scope: 'write' } })).json.token;
    const ctrl = new AbortController();
    const res = await fetch(`${s.base}/api/v1/events`, { headers: { Cookie: s.cookie }, signal: ctrl.signal });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/event-stream/);
    await nextEvent(res, 'hello');
    const w = await s.req('PUT', '/api/v1/notes/direct/Essai.md', { token: tok, body: { content: '# Essai\n\nv1\n' } });
    assert.ok([200, 201].includes(w.status), w.text);
    const ev = await nextEvent(res, 'change');
    const c = ev.changes.find((x) => x.path === 'direct/Essai.md');
    assert.ok(c, JSON.stringify(ev));
    assert.equal(c.version, w.json.version);
    assert.equal(ev.author, 'agent-test');
    ctrl.abort();
    // sans connexion : refusé
    assert.equal((await fetch(`${s.base}/api/v1/events`)).status, 401);
  } finally { await s.close(); }
});

test('partage : création, PIN faux puis bon, lecture limitée au dossier, blocage après 5 essais', async () => {
  const s = await startServer();
  try {
    await s.req('PUT', '/api/v1/notes/projet/Plan.md', { body: { content: '# Plan\n\n![schéma](attachments/schema.png)\n' } });
    await s.req('PUT', '/api/v1/notes/projet/sous/Détail.md', { body: { content: '# Détail\n' } });
    await s.req('PUT', '/api/v1/notes/perso/Secret.md', { body: { content: '# Secret\n' } });
    // PIN obligatoire à 4 chiffres
    assert.equal((await s.req('POST', '/api/v1/shares', { body: { path: 'projet', type: 'folder', mode: 'read', pin: '12' } })).status, 400);
    const cr = await s.req('POST', '/api/v1/shares', { body: { path: 'projet', type: 'folder', mode: 'read', pin: '4821' } });
    assert.equal(cr.status, 201, cr.text);
    const id = cr.json.id;
    assert.match(id, /^[2-9a-zA-Z]{8}$/);
    assert.ok(!('pinHash' in cr.json));

    // le visiteur (sans session du propriétaire)
    const v = { cookie: '' };
    const vreq = async (method, url, body) => {
      const h = { 'X-ABM': '1' }; if (v.cookie) h.Cookie = v.cookie;
      if (body) h['Content-Type'] = 'application/json';
      const r = await fetch(s.base + url, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
      const set = r.headers.get('set-cookie'); if (set) v.cookie = set.split(';')[0];
      const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* */ }
      return { status: r.status, json, text };
    };
    const info = await vreq('GET', `/api/share/${id}/info`);
    assert.deepEqual({ type: info.json.type, mode: info.json.mode, name: info.json.name, me: info.json.me }, { type: 'folder', mode: 'read', name: 'projet', me: null });
    assert.equal((await vreq('GET', `/api/share/${id}/items`)).status, 401);
    const bad = await vreq('POST', `/api/share/${id}/login`, { name: 'Camille', pin: '0000' });
    assert.equal(bad.status, 401);
    assert.equal(bad.json.left, 4);
    const ok = await vreq('POST', `/api/share/${id}/login`, { name: 'Camille', pin: '4821' });
    assert.equal(ok.status, 200, ok.text);
    const items = (await vreq('GET', `/api/share/${id}/items`)).json.items.map((x) => x.path);
    assert.deepEqual(items, ['Plan.md', 'sous/Détail.md']);
    const n = await vreq('GET', `/api/share/${id}/note?path=Plan.md`);
    assert.equal(n.json.path, 'Plan.md');
    assert.match(n.json.content, /# Plan/);
    // hors du partage : introuvable
    assert.equal((await vreq('GET', `/api/share/${id}/note?path=${encodeURIComponent('../perso/Secret.md')}`)).status, 400);
    assert.equal((await vreq('GET', `/api/share/${id}/note?path=${encodeURIComponent('perso/Secret.md')}`)).status, 404);
    // lecture seule
    assert.equal((await vreq('PUT', `/api/share/${id}/note?path=Plan.md`, { content: 'x' })).status, 403);
    // sans l'en-tête X-ABM : refusé (CSRF)
    assert.equal((await fetch(`${s.base}/api/share/${id}/logout`, { method: 'POST' })).status, 403);

    // le propriétaire voit qui est entré
    const list = (await s.req('GET', '/api/v1/shares')).json.shares;
    assert.equal(list[0].visitors[0].name, 'Camille');

    // 5 PIN faux : bloqué, même avec le bon ensuite ; la session déjà ouverte tombe
    v.cookie = '';
    for (let i = 0; i < 4; i++) assert.equal((await vreq('POST', `/api/share/${id}/login`, { name: 'X', pin: '1111' })).status, 401);
    assert.equal((await vreq('POST', `/api/share/${id}/login`, { name: 'X', pin: '1111' })).status, 423);
    assert.equal((await vreq('POST', `/api/share/${id}/login`, { name: 'Camille', pin: '4821' })).status, 423);
    assert.equal((await s.req('GET', '/api/v1/shares')).json.shares[0].locked, true);
    // le propriétaire débloque
    assert.equal((await s.req('PATCH', `/api/v1/shares/${id}`, { body: { unlock: true } })).json.locked, false);
    assert.equal((await vreq('POST', `/api/share/${id}/login`, { name: 'Camille', pin: '4821' })).status, 200);
    // nouveau PIN : il faut le retaper
    await s.req('PATCH', `/api/v1/shares/${id}`, { body: { pin: '9090' } });
    assert.equal((await vreq('GET', `/api/share/${id}/items`)).status, 401);
    // supprimé : le lien ne marche plus
    await s.req('DELETE', `/api/v1/shares/${id}`);
    assert.equal((await vreq('GET', `/api/share/${id}/info`)).status, 404);
    // les liens se gèrent seulement avec la session du propriétaire
    const tok = (await s.req('POST', '/api/v1/tokens', { body: { name: 'a', scope: 'write' } })).json.token;
    assert.equal((await s.req('GET', '/api/v1/shares', { token: tok })).status, 403);
  } finally { await s.close(); }
});

test('partage en modification : un fichier seul, signé du nom du visiteur, en direct', async () => {
  const s = await startServer();
  try {
    await s.req('PUT', '/api/v1/notes/projet/Liste.md', { body: { content: '# Liste\n' } });
    await s.req('PUT', '/api/v1/notes/projet/Autre.md', { body: { content: '# Autre\n' } });
    const id = (await s.req('POST', '/api/v1/shares', { body: { path: 'projet/Liste.md', type: 'file', mode: 'edit', pin: '1234' } })).json.id;
    let cookie = '';
    const login = await fetch(`${s.base}/api/share/${id}/login`, { method: 'POST', headers: { 'X-ABM': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Camille', pin: '1234' }) });
    cookie = login.headers.get('set-cookie').split(';')[0];
    const H = { Cookie: cookie, 'X-ABM': '1', 'Content-Type': 'application/json' };
    const items = await (await fetch(`${s.base}/api/share/${id}/items`, { headers: H })).json();
    assert.deepEqual(items.items.map((x) => x.path), ['Liste.md']);
    const cur = await (await fetch(`${s.base}/api/share/${id}/note`, { headers: H })).json();
    // flux en direct du visiteur
    const ctrl = new AbortController();
    const es = await fetch(`${s.base}/api/share/${id}/events`, { headers: { Cookie: cookie }, signal: ctrl.signal });
    await nextEvent(es, 'hello');
    // le propriétaire modifie une autre note : le visiteur ne la voit pas ; puis celle du partage
    await s.req('PUT', '/api/v1/notes/projet/Autre.md', { body: { content: '# Autre\n\nchangé\n' } });
    await s.req('PUT', '/api/v1/notes/projet/Liste.md', { body: { content: '# Liste\n\n- pain\n' } });
    const ev = await nextEvent(es, 'change');
    assert.deepEqual(ev.changes.map((c) => c.path), ['Liste.md']);
    assert.equal(ev.author, null); // le nom des agents du propriétaire ne sort pas
    ctrl.abort();
    // conflit si la version a changé
    const stale = await fetch(`${s.base}/api/share/${id}/note`, { method: 'PUT', headers: H, body: JSON.stringify({ content: '# Liste\n\n- lait\n', expected_version: cur.version }) });
    assert.equal(stale.status, 409);
    const fresh = await (await fetch(`${s.base}/api/share/${id}/note`, { headers: H })).json();
    const put = await fetch(`${s.base}/api/share/${id}/note`, { method: 'PUT', headers: H, body: JSON.stringify({ content: '# Liste\n\n- pain\n- lait\n', expected_version: fresh.version }) });
    assert.equal(put.status, 200);
    const note = (await s.req('GET', '/api/v1/notes/projet/Liste.md')).json;
    assert.match(note.content, /- lait/);
    const hist = (await s.req('GET', '/api/v1/notes/projet/Liste.md/history')).json.history;
    assert.ok(hist.some((h) => /Camille \(partage\)/.test(h.author || '')), JSON.stringify(hist[0]));
    // un lien vers un fichier ne permet pas d'en créer un autre
    const other = await fetch(`${s.base}/api/share/${id}/note?path=${encodeURIComponent('Nouvelle.md')}`, { method: 'PUT', headers: H, body: JSON.stringify({ content: 'x' }) });
    assert.equal(other.status, 404);
    // déplacé : le partage suit le fichier
    await s.req('POST', '/api/v1/notes/projet/Liste.md/move', { body: { to: 'archives/Liste.md' } });
    assert.equal((await s.req('GET', '/api/v1/shares')).json.shares[0].path, 'archives/Liste.md');
  } finally { await s.close(); }
});

test('partage : durée de validité choisie, lien refusé une fois la date passée', async () => {
  const s = await startServer();
  try {
    await s.req('PUT', '/api/v1/notes/projet/Court.md', { body: { content: '# Court\n' } });
    const base = { path: 'projet/Court.md', type: 'file', mode: 'read', pin: '2468' };
    assert.equal((await s.req('POST', '/api/v1/shares', { body: { ...base, expiresAt: new Date(Date.now() - 60000).toISOString() } })).status, 400);
    assert.equal((await s.req('POST', '/api/v1/shares', { body: { ...base, expiresAt: new Date(Date.now() + 11 * 365 * 86400000).toISOString() } })).status, 400);
    assert.equal((await s.req('POST', '/api/v1/shares', { body: { ...base, expiresAt: 'demain' } })).status, 400);
    // sans durée : pas de limite
    const forever = await s.req('POST', '/api/v1/shares', { body: base });
    assert.equal(forever.json.expiresAt, null);
    const until = Date.now() + 1500;
    const cr = await s.req('POST', '/api/v1/shares', { body: { ...base, expiresAt: new Date(until).toISOString() } });
    assert.equal(cr.status, 201, cr.text);
    assert.equal(cr.json.expired, false);
    const id = cr.json.id;
    const info = await (await fetch(`${s.base}/api/share/${id}/info`)).json();
    assert.equal(Date.parse(info.expiresAt), until);
    const login = await fetch(`${s.base}/api/share/${id}/login`, { method: 'POST', headers: { 'X-ABM': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Camille', pin: '2468' }) });
    assert.equal(login.status, 200);
    const set = login.headers.get('set-cookie');
    // le cookie ne dure pas plus longtemps que le lien
    assert.ok(Date.parse(/Expires=([^;]+)/i.exec(set)[1]) <= until + 1000, set);
    const cookie = set.split(';')[0];
    assert.equal((await fetch(`${s.base}/api/share/${id}/items`, { headers: { Cookie: cookie } })).status, 200);
    await new Promise((r) => setTimeout(r, until - Date.now() + 200));
    // date passée : plus rien
    const gone = await fetch(`${s.base}/api/share/${id}/info`);
    assert.equal(gone.status, 410);
    assert.equal((await gone.json()).error, 'share_expired');
    assert.equal((await fetch(`${s.base}/api/share/${id}/items`, { headers: { Cookie: cookie } })).status, 401);
    const relog = await fetch(`${s.base}/api/share/${id}/login`, { method: 'POST', headers: { 'X-ABM': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Camille', pin: '2468' }) });
    assert.equal(relog.status, 410);
    const listed = (await s.req('GET', '/api/v1/shares')).json.shares.find((x) => x.id === id);
    assert.equal(listed.expired, true);
    // le propriétaire prolonge : sans limite
    const up = await s.req('PATCH', `/api/v1/shares/${id}`, { body: { expiresAt: null } });
    assert.equal(up.status, 200, up.text);
    assert.equal(up.json.expiresAt, null);
    assert.equal(up.json.expired, false);
    assert.equal((await fetch(`${s.base}/api/share/${id}/info`)).status, 200);
    // une autre modification sans expiresAt ne change pas la durée
    const d = new Date(Date.now() + 86400000).toISOString();
    await s.req('PATCH', `/api/v1/shares/${id}`, { body: { expiresAt: d } });
    const m = await s.req('PATCH', `/api/v1/shares/${id}`, { body: { mode: 'edit' } });
    assert.equal(m.json.expiresAt, d);
  } finally { await s.close(); }
});
