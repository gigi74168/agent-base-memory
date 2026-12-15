import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeNote, extractWikilinks, extractTags, parseFrontmatter } from '../src/markdown.js';

test('frontmatter YAML, titre et tags', () => {
  const a = analyzeNote('---\ntitle: Mon homelab\ntags: [infra, "nas"]\n---\n# Ignoré\nTexte #docker et #réseau/vlan\n', 'homelab');
  assert.equal(a.title, 'Mon homelab');
  assert.deepEqual(a.tags, ['docker', 'infra', 'nas', 'réseau/vlan']);
});

test('titre depuis le # ou le nom de fichier', () => {
  assert.equal(analyzeNote('# Bonjour\nx', 'f').title, 'Bonjour');
  assert.equal(analyzeNote('rien', 'fichier').title, 'fichier');
});

test('wikilinks : alias, ancre, image, et rien dans le code', () => {
  const links = extractWikilinks('Voir [[Projet A|le projet]] et [[Notes/B#Section]] ![[schema.png]]\n```\n[[Pas un lien]]\n```\n`[[non plus]]`');
  assert.deepEqual(links, [
    { target: 'Projet A', alias: 'le projet', embed: false },
    { target: 'Notes/B', alias: null, embed: false },
    { target: 'schema.png', alias: null, embed: true },
  ]);
});

test('les titres Markdown ne sont pas des tags, les nombres non plus', () => {
  assert.deepEqual(extractTags({}, '# Titre\n## Sous-titre\nissue #123 #ok'), ['ok']);
});

test('frontmatter invalide : ignoré sans planter', () => {
  const r = parseFrontmatter('---\n: : :\n  - [\n---\ntexte');
  assert.deepEqual(r.data, {});
});
