<p align="center">
  <img src="public/img/logo.svg" width="96" alt="Logo caillou d'Agent Base Memory">
</p>

<h1 align="center">Agent Base Memory</h1>

<p align="center">
  <b>Une mémoire partagée entre toi et tes agents IA.</b><br>
  Base de connaissances en Markdown, auto-hébergée : notes liées, carte des notes, éditeurs intégrés,<br>
  API REST et serveur MCP pour Claude, ChatGPT ou Open WebUI. Une image Docker, n'importe quelle machine.
</p>

<p align="center">
  <a href="https://github.com/gigi74168/agent-base-memory/actions/workflows/tests.yml"><img alt="Tests" src="https://github.com/gigi74168/agent-base-memory/actions/workflows/tests.yml/badge.svg"></a>
  <a href="https://github.com/gigi74168/agent-base-memory/actions/workflows/docker.yml"><img alt="Image Docker" src="https://github.com/gigi74168/agent-base-memory/actions/workflows/docker.yml/badge.svg"></a>
  <a href="https://github.com/gigi74168/agent-base-memory/pkgs/container/agent-base-memory"><img alt="Image ghcr.io" src="https://img.shields.io/badge/ghcr.io-amd64%20%7C%20arm64-c0522a"></a>
  <a href="LICENSE"><img alt="Licence MIT" src="https://img.shields.io/badge/licence-MIT-a3c498"></a>
  <img alt="Langues" src="https://img.shields.io/badge/interface-FR%20%7C%20EN%20%7C%20ES%20%7C%20IT%20%7C%20RU-a78bfa">
</p>

<p align="center">
  <a href="#démarrer-en-2-minutes">Démarrer</a> ·
  <a href="#ce-que-ça-fait">Fonctionnalités</a> ·
  <a href="#lassistant-ia">Assistant IA</a> ·
  <a href="#captures">Captures</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="#in-english">In English</a>
</p>

![Démo : notes, liens et rétroliens, éditeur visuel avec tableau, recherche, graphe, explorateur de fichiers, menu Nouveau, tableur, document, aperçu Word, présentation, réglages des agents IA et thèmes](docs/demo/demo.gif)

## Pourquoi

Tes agents IA oublient tout d'une conversation à l'autre, et chacun garde ses notes dans son coin. Agent Base Memory leur donne **une seule mémoire, chez toi** : des fichiers Markdown ordinaires, que toi tu lis et ranges dans une vraie appli, et que tes agents lisent et complètent par MCP ou par API. Chaque modification est signée dans un historique git, avec le nom de l'agent qui l'a faite.

## Démarrer en 2 minutes

Il faut juste Docker. L'image est publique et toute prête (amd64 et arm64) : pas de compte, pas de `docker login`, rien à construire.

```bash
docker run -d --name agent-base-memory --restart unless-stopped \
  -p 3000:3000 -v "$PWD/donnees:/data" \
  ghcr.io/gigi74168/agent-base-memory:latest

docker logs agent-base-memory   # affiche le code d'installation
```

Ouvre `http://IP-DE-TA-MACHINE:3000` : l'assistant de premier lancement te fait choisir la langue, le thème et la structure de ta mémoire, puis créer ton compte avec la double authentification (Google Authenticator, Aegis, 2FAS, Bitwarden…).

Pour une installation durable, prends plutôt un fichier compose :

| Ta machine | Fichier à coller |
|---|---|
| NAS UGREEN (Docker → Projet → Créer) | [`compose/ugreen.yml`](compose/ugreen.yml) |
| ZimaOS / CasaOS (App Store → Installer une application personnalisée) | [`compose/zimaos.yml`](compose/zimaos.yml) |
| Portainer, Dockge, Linux, Raspberry Pi, autre NAS | [`docker-compose.yml`](docker-compose.yml) + `.env` facultatif |

Mettre à jour : `docker compose pull && docker compose up -d`. L'appli te prévient dans la page quand une nouvelle version sort. `latest` est la dernière version testée ; pour en figer une, remplace `latest` par un numéro comme `0.6.1`. Chaque version a sa page dans les [Releases](https://github.com/gigi74168/agent-base-memory/releases) : ses nouveautés, et les fichiers compose prêts à télécharger.

64 Mo de mémoire vive suffisent pour 1 000 notes ([configuration requise](docs/configuration-requise.md)). Pas à pas : [installation sur NAS et serveur](docs/installation-nas.md).

## Ce que ça fait

### Tes notes
- **De vrais fichiers `.md`** dans un seul dossier de ta machine, avec de vrais sous-dossiers. Tu peux les ouvrir, les sauvegarder ou les modifier avec n'importe quel éditeur : l'appli voit les changements.
- **Liens `[[Nom de la note]]`**, rétroliens, `#tags` et **carte des notes** interactive : couleurs par dossier, par tag ou par nombre de liens, tags affichés ou non, liste des notes triée (liens, nom, dossier), curseur d'écartement. Sur téléphone, une barre en bas du graphe donne Filtres, Trier, Tags et Recentrer ; un premier toucher montre la note, un second l'ouvre.
- **Éditeur visuel** : les titres, le gras et les cases à cocher s'affichent pendant que tu écris, sans perdre le Markdown. Ou le Markdown brut, au choix.
- **Images** collées ou glissées, SVG, pages web et modèles 3D affichés directement dans une note (`![[robot.glb]]`).
- **Explorateur de fichiers** en grand, comme sur un ordinateur : grandes icônes ou liste, tri, sélection multiple, glisser-déposer, clic droit.
- **En direct** : ce que tu écris sur l'ordi apparaît tout de suite sur ton téléphone, et inversement. Pareil pour ce qu'écrivent tes agents.
- **Partage par lien** d'une note, d'un fichier ou d'un dossier entier, en lecture seule ou en modification. La personne donne son nom et un code PIN à 4 chiffres que tu choisis ; le lien se bloque après 5 codes faux. Le lien est court (8 caractères) et tu choisis combien de temps il reste valable. Voir [docs/partage.md](docs/partage.md).
- **Corbeille** : ce que tu supprimes (toi ou un agent) part à la corbeille, avec « Annuler » tout de suite après. Tu restaures ou vides depuis la page Corbeille ; elle se vide seule au bout de 30 jours.
- **Statistiques** : Réglages › Stats montre combien de requêtes API et MCP arrivent chaque jour, de quel agent et pour quoi faire, **le temps de réponse en millisecondes** (moyenne, 95 %, la plus lente) par agent, par action et pour chaque requête récente, et pour l'IA le délai avant le premier mot, la réponse entière et les tokens par seconde de chaque modèle.
- **Word** : un `.docx` s'ouvre et se modifie tel quel, et reste un `.docx`.

### Éditeurs intégrés
- **Documents** façon traitement de texte et **pages web** en direct (isolées).
- **Tableur** avec formules en français ou en anglais.
- **Présentations** en Markdown : réglages par diapo (fond, police, couleurs), diapos libres en HTML/SVG, mode présentateur.
- **PDF** : lecture, recherche, et modification (dessin, rectangle, rond, flèche, surligneur, zones de texte, pages à tourner, déplacer, ajouter ou supprimer). Le fichier reste un vrai PDF.
- **Code** coloré avec **prédiction de code** (suggestions des mots du fichier et texte grisé d'une IA : Ollama, OpenAI, ElephantPool, OpenRouter, OpenCode…), **modèles 3D** (glb, obj, stl…), **Word** ouvert et modifié tel quel, aperçu **Excel, PowerPoint** avec copie modifiable.
- **Assistant IA** : voir [plus bas](#lassistant-ia).

Tout est détaillé dans [docs/editeurs.md](docs/editeurs.md).

### Pour tes agents IA
- **Serveur MCP** : pour Claude, colle juste `https://ton-domaine/mcp`, une page de validation s'ouvre, tu cliques **Autoriser**. Les autres clients passent par un jeton.
- **33 outils** : chercher, lire, écrire sans écraser le travail d'un autre agent, relier, ranger les notes, les fichiers et les dossiers, corbeille, historique des versions, tableaux de projet (kanban), envoyer des images directement dans une note ou une diapo, écrire documents et tableurs, gros fichiers en morceaux, infos sur la base, et **voir le rendu en capture d'écran**. La liste complète est dans [docs/mcp.md](docs/mcp.md#4-les-outils).
- **API REST** documentée (OpenAPI), un jeton par agent, en lecture seule ou en écriture.
- **Historique git** : chaque écriture est signée du nom de l'agent, tout se récupère.
- Un [skill prêt à l'emploi](skills/agent-base-memory/SKILL.md) apprend aux agents à bien s'en servir.

### Partout et en sécurité
- **Plusieurs comptes** : une base par personne, un espace « Partagé » commun, une limite d'espace en Go par compte. Voir [docs/comptes.md](docs/comptes.md).
- **Partage entre comptes** : partage une note ou un fichier précis avec un autre compte du serveur, en lecture ou en modification. La personne le retrouve dans « Avec moi » (ses agents IA aussi), et vous travaillez sur le même document, en direct.
- **Mot de passe + code à 6 chiffres (2FA)**, « rester connecté » au choix, protection CSRF, limite d'essais, jetons révocables. Voir [docs/securite.md](docs/securite.md).
- **Pensé pour le téléphone** : barre du bas collée au bord de l'écran (même en appli installée sur iPhone), appui long pour les menus, installable en appli (PWA). Testé en boucle sur iPhone et Android simulés.
- **Tunnel Cloudflare intégré** : colle ton jeton de tunnel dans l'appli, elle est en ligne en HTTPS sans ouvrir de port.
- **5 langues** (français, anglais, espagnol, italien, russe) et **11 thèmes**, dont **Studio** (par défaut) et **Paul** (crème et terre cuite, boutons en capsule, petites animations), chacun en clair, en sombre ou qui suit l'appareil.
- **Avatars personnalisés** pour chaque compte.
- **Docker léger** multi-architecture : NAS, Raspberry Pi, serveur, PC.

## L'assistant IA

Branche ton IA dans Réglages › Assistant IA : **Ollama** sur ta machine, ou un service compatible OpenAI (**OpenAI, ElephantPool, OpenRouter, OpenCode**…). La clé reste sur le serveur, jamais dans le navigateur.

- **Chat sur tes notes** : réponses en direct mot à mot, discussions gardées et rangées en dossiers, choix d'un dossier précis à lire, message modifiable après envoi, 👍 / 👎 et copie sous chaque réponse.
- **Mode réflexion** : pour les modèles qui savent réfléchir (Qwen 3, DeepSeek R1, Gemma 4…), on voit le raisonnement dans un bloc repliable. Le bouton **Tester** dit si le modèle réfléchit vraiment, et sinon pourquoi (paramètre ignoré par le fournisseur, modèle qui ne réfléchit pas chez lui, avec la liste de ceux qui le font).
- **Recherche web intégrée** : Tavily si tu as une clé, sinon Wikipédia et DuckDuckGo, rien à installer. Un interrupteur « Mes notes » pour chercher aussi dans ta base.
- **Elle crée pour toi** : notes, présentations, documents, tableurs et pages HTML, avec un aperçu et un bouton « Modifier avec l'IA ».
- **Assistant de code** : il lit le dossier, propose ses changements fichier par fichier, et la **prédiction de code** grise la suite pendant que tu tapes.
- Dans une note, sélectionne un passage et demande à l'IA de le réécrire.
- Par compte : l'IA est coupée par défaut pour les invités, tu l'actives pour qui tu veux.

## Captures

| Carte des notes | Éditeur avec aperçu |
|---|---|
| ![Carte des notes](docs/screenshots/ordi-graphe-obsidian.png) | ![Éditeur](docs/screenshots/ordi-editeur-paul.png) |
| **Tableur avec formules** | **Présentation** |
| ![Tableur](docs/screenshots/ordi-tableur-paul.png) | ![Éditeur de présentation](docs/screenshots/ordi-presentation-obsidian.png) |
| **Document** | **Premier lancement** |
| ![Document](docs/screenshots/ordi-document-basique.png) | ![Choix de la structure de la mémoire](docs/screenshots/ordi-assistant-structure.png) |
| **Brancher un agent (MCP)** | **Réglages** |
| ![Page de validation MCP](docs/screenshots/ordi-validation-mcp.png) | ![Réglages](docs/screenshots/ordi-reglages-basique.png) |

Sur téléphone :

| Note | Fichiers | Carte | Éditeur | Tableur |
|---|---|---|---|---|
| ![Note sur téléphone](docs/screenshots/mobile-note-oled.png) | ![Fichiers sur téléphone](docs/screenshots/mobile-fichiers-paul.png) | ![Carte sur téléphone](docs/screenshots/mobile-graphe-obsidian.png) | ![Éditeur sur téléphone](docs/screenshots/mobile-editeur-github.png) | ![Tableur sur téléphone](docs/screenshots/mobile-tableur-paul.png) |

## Documentation

| Sujet | Page |
|---|---|
| Installer (UGREEN, ZimaOS, Portainer, Dockge, ligne de commande) | [installation-nas.md](docs/installation-nas.md) |
| Premier lancement et structures de mémoire | [premier-lancement.md](docs/premier-lancement.md) |
| Configuration requise | [configuration-requise.md](docs/configuration-requise.md) |
| Accès depuis Internet avec Cloudflare | [cloudflare.md](docs/cloudflare.md) |
| Brancher tes agents IA (MCP) | [mcp.md](docs/mcp.md) |
| Captures d'écran pour les agents | [captures.md](docs/captures.md) |
| API REST | [api.md](docs/api.md) |
| Éditeurs, explorateur, PDF, présentations | [editeurs.md](docs/editeurs.md) |
| Partage par lien et modifications en direct | [partage.md](docs/partage.md) |
| Plusieurs comptes, espace partagé, limite d'espace | [comptes.md](docs/comptes.md) |
| Toutes les options | [configuration.md](docs/configuration.md) |
| Sécurité | [securite.md](docs/securite.md) |
| Développement et tests | [developpement.md](docs/developpement.md) |
| Ce qui change à chaque version | [CHANGELOG.md](CHANGELOG.md) |

## Le dossier des données

Tout est dans le dossier monté sur `/data` :

```
donnees/
├── Bienvenue.md
├── projets/
│   └── Serveur maison.md
├── attachments/2026-12/        ← images envoyées par l'appli ou les agents
├── .agent-base-memory/         ← compte et jetons (fichier en 600, ne le partage pas)
└── .git/                       ← historique de chaque modification
```

Sauvegarder la base = copier ce dossier. Les fichiers qui commencent par un point sont cachés dans l'appli mais restent dans le dossier.

## Raccourcis clavier

| Raccourci | Action |
|---|---|
| `Ctrl/Cmd + K` ou `Ctrl/Cmd + O` | Chercher et ouvrir une note |
| `Ctrl/Cmd + Maj + E` | Explorateur de fichiers |
| `N` | Nouvelle note |
| `E` | Basculer lecture / édition |
| `G` | Carte des notes |
| `B` | Afficher ou masquer le panneau de gauche |
| `[[` dans l'éditeur | Proposer une note à lier |
| `Ctrl/Cmd + S` | Enregistrer tout de suite (sinon c'est automatique) |
| `F2`, `Suppr`, `Retour arrière` | Renommer, supprimer, remonter d'un dossier dans l'explorateur |
| Flèches, `Espace`, `Échap` | Avancer, reculer, quitter une présentation |

## In English

**Agent Base Memory** is a self-hosted Markdown knowledge base shared between you and your AI agents. Your notes are plain `.md` files in one folder on your machine, with wikilinks, backlinks, tags and an interactive note graph. A built-in AI assistant (Ollama or any OpenAI-compatible provider) chats over your notes, shows its reasoning, searches the web and writes notes, slides, documents and spreadsheets for you. A built-in web app (English, French, Spanish, Italian, Russian) adds a visual Markdown editor, a file explorer, a spreadsheet, a document editor, Markdown slides, a PDF reader and editor, a 3D model viewer, a Word (.docx) reader and editor, and Excel/PowerPoint previews. Agents connect through an **MCP server** with 33 tools (OAuth sign-in for Claude, or tokens) or a **REST API**, and every change is signed in a git history. Edits show up live on your other devices, and you can share a note, a file or a folder by link, read-only or editable, protected by the visitor's name and a 4-digit PIN. Login uses a password plus a 6-digit 2FA code. It ships as one small multi-arch Docker image (amd64, arm64) and runs on a NAS, a Raspberry Pi or any Linux server:

```bash
docker run -d --name agent-base-memory -p 3000:3000 -v "$PWD/data:/data" ghcr.io/gigi74168/agent-base-memory:latest
docker logs agent-base-memory   # prints the setup code
```

Then open `http://YOUR-MACHINE:3000` and pick English on the welcome screen. The documentation is in French for now.

## Contribuer

Les issues et les pull requests sont bienvenues. Avant d'envoyer du code, lis [docs/developpement.md](docs/developpement.md) : `npm test` et les tests de bout en bout (ordinateur, iPhone et Android simulés) doivent passer. Pour une faille de sécurité, n'ouvre pas d'issue publique : voir [SECURITY.md](SECURITY.md).

## Licence

[MIT](LICENSE). Icônes [Papicons](https://github.com/PapillonApp/papicons) (MIT), police SN Pro (OFL), et les autres composants listés dans [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).

Ce projet n'est affilié à aucun éditeur de logiciel de notes ni à aucun fournisseur d'IA : certains thèmes s'inspirent seulement de leurs couleurs.
