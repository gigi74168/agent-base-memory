// Notes d'exemple (aussi utilisées pour les captures du README).
import fs from 'node:fs/promises';
import path from 'node:path';

const NOTES = {
  'Bienvenue.md': `---
tags: [accueil]
---
# Bienvenue

Ceci est ta **mémoire partagée** : toi et tes agents IA écrivez dans les mêmes notes Markdown.

Pour commencer : [[Projet Grafana]], [[Idées en vrac]] et [[Réseau du stage]].

## À faire
- [ ] tester sur iPhone
- [x] créer le dépôt

#accueil #todo

<svg width="160" height="48" viewBox="0 0 160 48" xmlns="http://www.w3.org/2000/svg"><rect width="160" height="48" rx="14" fill="#ff9500"/><text x="80" y="30" text-anchor="middle" font-size="16" font-family="sans-serif" fill="#111">SVG intégré</text></svg>
`,
  'projets/Projet Grafana.md': `# Projet Grafana

Tableau de bord pour la supervision. Lié à [[Bienvenue]] et [[Réseau du stage]]. #stage #grafana

\`\`\`js
const panneaux = ['alertes', 'tickets'];
console.log(panneaux.length);
\`\`\`

> Penser à faire des captures pour l'oral.
`,
  'projets/Réseau du stage.md': `# Réseau du stage

VLAN 17 pour l'IA, réseau de test séparé. Voir [[Projet Grafana]] et [[Plan d'adressage]]. #stage #reseau

| VLAN | Usage |
|------|-------|
| 10 | Admin |
| 17 | IA |
`,
  'perso/Idées en vrac.md': `# Idées en vrac

- une appli de notes pour mes agents → [[Bienvenue]]
- domotique : [[Home Assistant]]

#idees
`,
  'perso/Home Assistant.md': `# Home Assistant

Automatisations à réparer. Voir [[Idées en vrac]]. #maison
`,
  'agents/Journal de Claude.md': `---
auteur: claude
---
# Journal de Claude

Note écrite par un agent via MCP. Elle parle de [[Projet Grafana]] et de [[Bienvenue]]. #agent
`,
  'agents/Journal de ChatGPT.md': `# Journal de ChatGPT

Résumé des échanges, lié à [[Idées en vrac]]. #agent
`,
};

export async function seed(dir) {
  for (const [rel, content] of Object.entries(NOTES)) {
    const abs = path.join(dir, rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, content);
  }
}
