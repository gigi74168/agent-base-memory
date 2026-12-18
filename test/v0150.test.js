// v0.15.0 : résumé d'une note par l'IA et liens proposés (notes proches pas encore reliées).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer } from './helpers.js';
import { topWords, summaryConversation, parseSummary, linkText } from '../src/assistant.js';

globalThis.localStorage = { getItem: () => 'fr', setItem() {} };
globalThis.document ??= { documentElement: {}, addEventListener() {}, createElement: () => ({}) };
const { addSeeAlso, addSummary } = await import('../public/js/note-ai.js');

const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`)));
const shut = (srv) => new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); });

const NOTES = {
  'Projets/Serveur NAS.md': '# Serveur NAS\n\nInstaller Docker sur le NAS Synology, puis le conteneur Ollama.\nLe NAS garde les sauvegardes. Docker Compose lance Ollama et la base.\n\n[[Courses]]',
  'Projets/Ollama.md': '# Ollama\n\nOllama tourne dans Docker. Modèles Gemma et Qwen, sur le NAS de la maison.',
  'Tech/Docker Compose.md': '# Docker Compose\n\nFichier compose pour lancer plusieurs conteneurs Docker : Ollama, la base, le tunnel.',
  'Courses.md': '# Courses\n\nPain, lait, Docker ? non.',
  'Vacances.md': '# Vacances\n\nPlage, soleil, montagne.',
  'Journal.md': '# Journal\n\nVoir [[Serveur NAS]] pour le NAS.',
};

async function seed(s) {
  for (const [path, content] of Object.entries(NOTES)) {
    const r = await s.req('POST', '/api/v1/notes', { body: { path, content } });
    assert.equal(r.status, 201, r.text);
  }
}

test('mots parlants : ceux du titre, puis les plus fréquents, sans mots vides ni code', () => {
  const w = topWords('Serveur NAS', '---\ntags: x\n---\nLe NAS et Docker. Docker sur le NAS. Ollama, ollama.\n```\nDocker Docker Docker secret\n```\nhttps://exemple.fr/docker');
  assert.deepEqual(w.slice(0, 2), ['Serveur', 'NAS']);
  assert.ok(w.includes('Docker') && w.includes('Ollama'));
  assert.ok(!w.includes('secret'));
  assert.ok(!w.map((x) => x.toLowerCase()).includes('dans'));
});

test('notes proches : pas la note elle-même ni celles déjà reliées, lien prêt à écrire', async () => {
  const s = await startServer();
  try {
    await seed(s);
    const r = await s.req('GET', `/api/v1/notes/${encodeURIComponent('Projets/Serveur NAS.md')}/related`);
    assert.equal(r.status, 200, r.text);
    const paths = r.json.related.map((x) => x.path);
    assert.ok(paths.includes('Projets/Ollama.md'), paths.join());
    assert.ok(paths.includes('Tech/Docker Compose.md'), paths.join());
    for (const no of ['Projets/Serveur NAS.md', 'Courses.md', 'Journal.md', 'Vacances.md']) assert.ok(!paths.includes(no), `${no} ne devrait pas être proposée`);
    const ollama = r.json.related.find((x) => x.path === 'Projets/Ollama.md');
    assert.equal(ollama.link, '[[Ollama]]');
    assert.ok(ollama.words.length >= 2);
    assert.equal((await s.req('GET', '/api/v1/notes/Inconnue.md/related')).status, 404);
  } finally { await s.close(); }
});

test('lien à écrire : nom du fichier, chemin si le nom est pris deux fois, titre en alias', () => {
  const store = { resolveLink: (name) => ({ Ollama: 'Projets/Ollama.md', Notes: 'A/Notes.md' }[name] || null) };
  assert.equal(linkText(store, { path: 'Projets/Ollama.md', title: 'Ollama' }), '[[Ollama]]');
  assert.equal(linkText(store, { path: 'B/Notes.md', title: 'Notes' }), '[[B/Notes]]');
  assert.equal(linkText(store, { path: 'Projets/Ollama.md', title: 'Mon Ollama' }), '[[Ollama|Mon Ollama]]');
});

test('résumé : la conversation montre la note et les notes numérotées', () => {
  const m = summaryConversation({ path: 'a.md', title: 'A', content: 'Texte.' }, [{ path: 'b.md', title: 'B', snippet: 'extrait b' }]);
  assert.equal(m[0].role, 'system');
  assert.match(m[0].content, /LINKS:/);
  assert.match(m[1].content, /1\. \[\[B\]\] \(b\.md\)\n {3}extrait b/);
  assert.throws(() => summaryConversation({ path: 'a.md', title: 'A', content: '  ' }, []), /vide/);
});

test('résumé : lecture de la réponse, liens seulement parmi les notes proposées', () => {
  const cands = [{ path: 'b.md', title: 'B' }, { path: 'c.md', title: 'Projet C' }];
  let r = parseSummary('Une note sur le NAS.\nAvec Docker.\n\nLINKS:\n2 | Même projet.\n- 1 | « Parle aussi de Docker. »\n7 | inventée\n2 | doublon', cands);
  assert.equal(r.summary, 'Une note sur le NAS.\nAvec Docker.');
  assert.deepEqual(r.links, [{ path: 'c.md', title: 'Projet C', why: 'Même projet.' }, { path: 'b.md', title: 'B', why: 'Parle aussi de Docker.' }]);
  r = parseSummary('```\nRésumé : court.\n**LINKS:**\n[[Projet C]] | même sujet\n[[Autre]] | non\n```', cands);
  assert.equal(r.summary, 'court.');
  assert.deepEqual(r.links.map((l) => l.path), ['c.md']);
  r = parseSummary('Juste un résumé, pas de liens.', cands);
  assert.deepEqual(r, { summary: 'Juste un résumé, pas de liens.', links: [] });
});

test('/ai/summary : résumé en flux et liens choisis par l\'IA, fermé sans chatbot', async () => {
  const s = await startServer();
  const seen = [];
  const ai = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const b = JSON.parse(body);
    seen.push(b);
    const list = b.messages[1].content;
    const n = list.split('\n').find((l) => /\[\[Ollama\]\]/.test(l)).match(/^(\d+)\./)[1];
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    for (const p of ['Le NAS fait tourner ', 'Docker et Ollama.\n\nLINKS:\n', `${n} | Ollama tourne sur ce NAS.\n`, '99 | inventée']) res.write(`${JSON.stringify({ message: { role: 'assistant', content: p }, done: false })}\n`);
    res.end(`${JSON.stringify({ message: { content: '' }, done: true })}\n`);
  });
  const url = await listen(ai);
  try {
    await seed(s);
    const body = { path: 'Projets/Serveur NAS.md' };
    let r = await s.req('POST', '/api/v1/ai/summary', { body });
    assert.equal(r.status, 409);
    await s.req('PUT', '/api/v1/code-ai', { body: { provider: 'ollama', url, model: 'm', chatEnabled: true } });
    r = await s.req('POST', '/api/v1/ai/summary', { body: {} });
    assert.equal(r.status, 400);
    r = await s.req('POST', '/api/v1/ai/summary', { body: { path: 'Inconnue.md' } });
    assert.equal(r.status, 404);
    r = await s.req('POST', '/api/v1/ai/summary', { body });
    assert.equal(r.status, 200, r.text);
    const out = r.text.trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(out[0].type, 'meta');
    assert.ok(out[0].candidates >= 2);
    assert.ok(out.some((o) => o.type === 'delta'));
    const done = out.at(-1);
    assert.equal(done.type, 'done', r.text);
    assert.equal(done.summary, 'Le NAS fait tourner Docker et Ollama.');
    assert.deepEqual(done.links, [{ path: 'Projets/Ollama.md', title: 'Ollama', why: 'Ollama tourne sur ce NAS.', link: '[[Ollama]]' }]);
    assert.match(seen.at(-1).messages[1].content, /Installer Docker sur le NAS/);
    assert.doesNotMatch(seen.at(-1).messages[1].content, /\[\[Courses\]\] \(/); // déjà reliée : pas proposée
  } finally { await s.close(); await shut(ai); }
});

test('MCP : outil suggest_links', async () => {
  const src = await import('node:fs/promises').then((fs) => fs.readFile(new URL('../src/mcp.js', import.meta.url), 'utf8'));
  assert.match(src, /registerTool\('suggest_links'/);
});

test('note : « Voir aussi » créé ou complété, résumé sous le titre', () => {
  assert.equal(addSeeAlso('# A\n\nTexte.', '[[B]]'), '# A\n\nTexte.\n\n## Voir aussi\n\n- [[B]]\n');
  assert.equal(addSeeAlso('# A\n\n## Voir aussi\n\n- [[B]]\n\n## Fin\n\nx', '[[C]]'), '# A\n\n## Voir aussi\n\n- [[B]]\n- [[C]]\n\n## Fin\n\nx');
  assert.equal(addSeeAlso('# A\n\n## Voir aussi\n', '[[C]]'), '# A\n\n## Voir aussi\n\n- [[C]]\n');
  assert.equal(addSeeAlso('# A [[B]]', '[[B]]'), '# A [[B]]');
  assert.equal(addSummary('---\ntags: x\n---\n# Titre\n\nTexte.', 'Court.\nDeux.'), '---\ntags: x\n---\n# Titre\n\n> **Résumé** : Court.\n> Deux.\n\nTexte.');
  assert.equal(addSummary('Texte.', 'Court.'), '> **Résumé** : Court.\n\nTexte.');
});
