// v0.6.1 : corbeille et statistiques d'utilisation par agent.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { startServer } from './helpers.js';

test('corbeille : supprimer, lister, restaurer (même sous un autre nom), vider', async () => {
  const s = await startServer();
  try {
    const tok = (await s.req('POST', '/api/v1/tokens', { body: { name: 'agent-corbeille', scope: 'write' } })).json.token;
    await s.req('PUT', '/api/v1/notes/projets/idee.md', { body: { content: '# Idée\n\nla première' } });
    await s.req('PUT', '/api/v1/notes/projets/autre.md', { body: { content: '# Autre' } });
    await s.req('POST', '/api/v1/files?path=projets/data.csv', { body: Buffer.from('a,b\n1,2\n'), headers: { 'Content-Type': 'text/csv' } });

    // une note supprimée par un agent part dans la corbeille
    const del = await s.req('DELETE', '/api/v1/notes/projets/idee.md', { token: tok });
    assert.equal(del.status, 200, del.text);
    assert.ok(del.json.trashId);
    assert.equal((await s.req('GET', '/api/v1/notes/projets/idee.md')).status, 404);
    let list = (await s.req('GET', '/api/v1/trash', { token: tok })).json;
    assert.equal(list.days, 30);
    assert.equal(list.items.length, 1);
    assert.equal(list.items[0].path, 'projets/idee.md');
    assert.equal(list.items[0].author, 'agent-corbeille');
    assert.equal(list.items[0].type, 'file');
    // invisible dans les notes, l'index et la recherche
    assert.ok(!(await s.req('GET', '/api/v1/notes')).json.notes.some((n) => n.path.includes('idee')));

    // quelqu'un recrée une note au même chemin : la restauration prend « idee (2).md »
    await s.req('PUT', '/api/v1/notes/projets/idee.md', { body: { content: '# Nouvelle' } });
    const back = await s.req('POST', `/api/v1/trash/${list.items[0].id}/restore`, { token: tok });
    assert.equal(back.status, 200, back.text);
    assert.equal(back.json.path, 'projets/idee (2).md');
    assert.equal(back.json.renamed, true);
    assert.match((await s.req('GET', '/api/v1/notes/projets/idee%20(2).md')).json.content, /la première/);
    assert.equal((await s.req('GET', '/api/v1/trash')).json.items.length, 0);

    // un dossier plein : refusé sans all, puis à la corbeille en entier avec all=1
    assert.equal((await s.req('DELETE', '/api/v1/folders/projets')).status, 409);
    const fd = await s.req('DELETE', '/api/v1/folders/projets?all=1');
    assert.equal(fd.status, 200, fd.text);
    list = (await s.req('GET', '/api/v1/trash')).json;
    assert.equal(list.items[0].type, 'folder');
    assert.equal(list.items[0].count, 4);
    assert.equal((await s.req('GET', '/api/v1/files?folder=projets')).json.files.length, 0);
    const r2 = await s.req('POST', `/api/v1/trash/${list.items[0].id}/restore`);
    assert.equal(r2.json.path, 'projets');
    assert.equal((await s.req('GET', '/api/v1/notes/projets/autre.md')).status, 200);
    assert.equal((await s.req('GET', '/files/projets/data.csv')).text, 'a,b\n1,2\n');

    // un agent ne peut pas vider la corbeille ; toi oui
    await s.req('DELETE', '/api/v1/files/projets/data.csv', { token: tok });
    assert.equal((await s.req('DELETE', '/api/v1/trash', { token: tok })).status, 403);
    const id = (await s.req('GET', '/api/v1/trash')).json.items[0].id;
    assert.equal((await s.req('DELETE', `/api/v1/trash/${id}`, { token: tok })).status, 403);
    assert.equal((await s.req('DELETE', `/api/v1/trash/${id}`)).status, 200);
    assert.equal((await s.req('DELETE', '/api/v1/trash/../../auth')).status, 404);
    assert.equal((await s.req('POST', '/api/v1/trash/nexistepas/restore')).status, 404);

    // vidée toute seule après 30 jours
    await s.req('DELETE', '/api/v1/notes/projets/autre.md');
    const it = (await s.req('GET', '/api/v1/trash')).json.items[0];
    const metaFile = path.join(s.dataDir, '.agent-base-memory', 'trash', it.id, 'meta.json');
    const meta = JSON.parse(await fs.readFile(metaFile, 'utf8'));
    meta.deletedAt = new Date(Date.now() - 31 * 86400000).toISOString();
    await fs.writeFile(metaFile, JSON.stringify(meta));
    assert.deepEqual(await s.ctx.store.trashEmpty({ olderThanDays: 30 }), { removed: 1 });
    assert.equal((await s.req('DELETE', '/api/v1/trash')).json.removed, 0);
  } finally { await s.close(); }
});

test('stats : requêtes API et MCP comptées par agent, réservées au propriétaire', async () => {
  const s = await startServer();
  try {
    const a = (await s.req('POST', '/api/v1/tokens', { body: { name: 'Claude', scope: 'write' } })).json.token;
    const b = (await s.req('POST', '/api/v1/tokens', { body: { name: 'Open WebUI', scope: 'read' } })).json.token;
    await s.req('PUT', '/api/v1/notes/a.md', { token: a, body: { content: '# A' } });
    await s.req('GET', '/api/v1/notes/a.md', { token: a });
    await s.req('GET', '/api/v1/notes', { token: b });
    await s.req('PUT', '/api/v1/notes/b.md', { token: b, body: { content: '# B' } }); // refusé : lecture seule
    // MCP : un lot avec un appel d'outil et une notification (pas comptée)
    const mcp = await s.req('POST', '/mcp', { token: a, headers: { Accept: 'application/json, text/event-stream' },
      body: [{ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_tags', arguments: {} } }, { jsonrpc: '2.0', method: 'notifications/initialized' }] });
    assert.ok(mcp.status < 500, mcp.text);

    assert.equal((await s.req('GET', '/api/v1/stats', { token: a })).status, 403);
    const st = (await s.req('GET', '/api/v1/stats?days=7')).json;
    assert.equal(st.days.length, 7);
    const claude = st.agents.find((x) => x.name === 'Claude');
    assert.equal(claude.api, 2);
    assert.equal(claude.mcp, 1);
    assert.equal(claude.total, 3);
    assert.deepEqual(claude.top.find(([k]) => k === 'list_tags'), ['list_tags', 1]);
    assert.ok(claude.top.some(([k]) => k === 'PUT notes'));
    assert.equal(claude.perDay.at(-1), 3);
    const owui = st.agents.find((x) => x.name === 'Open WebUI');
    assert.equal(owui.total, 2);
    assert.equal(owui.errors, 1);
    // l'appli dans le navigateur est rangée à part, en dernier
    assert.equal(st.agents.at(-1).web, true);
    assert.ok(st.total >= 5);

    // gardées sur disque, sans le contenu des requêtes
    await s.ctx.stats.flush();
    const raw = await fs.readFile(path.join(s.dataDir, '.agent-base-memory', 'stats.json'), 'utf8');
    assert.ok(!raw.includes('# A') && !raw.includes(a));
    assert.equal((await s.req('DELETE', '/api/v1/stats')).status, 200);
    assert.equal((await s.req('GET', '/api/v1/stats')).json.agents.filter((x) => !x.web).length, 0);
  } finally { await s.close(); }
});
