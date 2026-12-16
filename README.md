<p align="center">
  <img src="public/img/logo.svg" width="96" alt="Logo caillou d'Agent Base Memory">
</p>

<h1 align="center">Agent Base Memory</h1>

<p align="center">
  Ta base de connaissances en Markdown, auto-hébergée, partagée entre toi et tes agents IA.<br>
  Notes liées, carte des notes, API REST, serveur MCP, connexion 2FA. Une image Docker, n'importe quelle machine.
</p>

<p align="center">
  <a href="https://github.com/gigi74168/agent-base-memory/actions/workflows/tests.yml"><img alt="Tests" src="https://github.com/gigi74168/agent-base-memory/actions/workflows/tests.yml/badge.svg"></a>
  <a href="https://github.com/gigi74168/agent-base-memory/actions/workflows/docker.yml"><img alt="Image Docker" src="https://github.com/gigi74168/agent-base-memory/actions/workflows/docker.yml/badge.svg"></a>
  <img alt="Plateformes" src="https://img.shields.io/badge/docker-amd64%20%7C%20arm64-ff9500">
  <img alt="Licence MIT" src="https://img.shields.io/badge/licence-MIT-a3c498">
</p>

![Démo : notes, liens et rétroliens, écriture avec aperçu, recherche, graphe, menu Nouveau, tableur, document, aperçu Word, présentation, code, jetons des agents et thèmes](docs/demo/demo.gif)

*En 1 minute : notes, liens et rétroliens, écriture avec aperçu, recherche, graphe, tableur, document, fichier Word, présentation, code, jetons des agents IA et thèmes.*

## Ce que ça fait

- **Des notes en vrais fichiers `.md`.** Toute la base vit dans un seul dossier de ta machine, avec de vrais sous-dossiers. Tu peux l'ouvrir, la sauvegarder ou la modifier directement : l'appli voit les changements.
- **Des liens entre notes** avec `[[Nom de la note]]`, les rétroliens (« qui parle de cette note ? »), les `#tags` et une **carte des notes** interactive.
- **Des images dans les notes** : `![](image.png)` ou `![[image.png|300]]`, collées, glissées ou envoyées par un agent. Le **SVG** s'affiche aussi, en fichier ou directement dans la note (nettoyé pour la sécurité).
- **Pour les agents IA** : une **API REST** avec un jeton par agent et un **serveur MCP** (Claude, ChatGPT, Open WebUI…). Pour brancher Claude, tu colles juste `https://ton-domaine/mcp` : une page de validation s'ouvre, tu cliques **Autoriser**, c'est branché. Chaque changement est signé dans l'**historique git** avec le nom de l'agent. Un [skill prêt à l'emploi](skills/agent-base-memory/SKILL.md) leur apprend à bien s'en servir.
- **Sécurisé** : mot de passe + **code à 6 chiffres (2FA)**, cookies sécurisés, protection CSRF, limite d'essais, jetons révocables.
- **Pensé pour le téléphone** : barre du bas, tiroir de fichiers au doigt, zones tactiles de 44 px, installable en appli (PWA). Testé en boucle sur iPhone et Android simulés.
- **Éditeurs intégrés** (v0.2, activés par défaut) : document façon traitement de texte, **tableur** avec formules en français, **présentations** avec mode plein écran, **éditeur de code** coloré. Les fichiers **Word, Excel et PowerPoint** s'affichent en aperçu et se transforment en copie modifiable en un clic. Voir [docs/editeurs.md](docs/editeurs.md).
- **Premier lancement guidé** (v0.3) : présentation, langue, thème, **structure de la mémoire**, compte et 2FA, tunnel Cloudflare, puis une visite guidée (avec **Tout passer**). Voir [docs/premier-lancement.md](docs/premier-lancement.md).
- **Structures de mémoire prêtes** : « Mémoire pour agents » (`memory/core.md`, `facts/`, `projects/`, `journal/`, `inbox/`, `archive/`), PARA, Zettelkasten, Simple ou Vide. Ajoutables plus tard sans rien écraser.
- **5 langues** : français, anglais, espagnol, italien et russe.
- **6 thèmes** : Obsidian (noir et violet), Paul (orange), Basique, OLED, GitHub et Galet.
- **Docker léger multi-architecture** (amd64 + arm64) : NAS UGREEN, ZimaOS, Raspberry Pi, serveur, PC.
- **Tunnel Cloudflare intégré** : colle ton jeton de tunnel dans l'appli (ou dans `.env`) et elle est en ligne en HTTPS, sans ouvrir de port. Compatible Cloudflare Access.

## Captures

Le premier lancement (v0.3) :

| Bienvenue | Structure de la mémoire | Visite guidée |
|---|---|---|
| ![Écran de bienvenue](docs/screenshots/ordi-assistant-bienvenue.png) | ![Choix de la structure de la mémoire](docs/screenshots/ordi-assistant-structure.png) | ![Visite guidée](docs/screenshots/ordi-visite-guidee.png) |

| Carte des notes (Obsidian) | Éditeur avec aperçu (Paul) |
|---|---|
| ![Carte des notes](docs/screenshots/ordi-graphe-obsidian.png) | ![Éditeur en thème Paul](docs/screenshots/ordi-editeur-paul.png) |
| **Accueil (Galet)** | **Réglages (Basique)** |
| ![Accueil en thème Galet](docs/screenshots/ordi-accueil-galet.png) | ![Réglages en thème Basique](docs/screenshots/ordi-reglages-basique.png) |
| **Note (GitHub)** | **Éditeur de code (GitHub)** |
| ![Note en thème GitHub](docs/screenshots/ordi-note-github.png) | ![Éditeur de code en thème GitHub](docs/screenshots/ordi-code-github.png) |

Les éditeurs intégrés (v0.2) :

| Tableur (Paul) | Document (Basique) |
|---|---|
| ![Tableur avec formules en thème Paul](docs/screenshots/ordi-tableur-paul.png) | ![Document en thème Basique](docs/screenshots/ordi-document-basique.png) |
| **Présentation (Obsidian)** | **Note (Obsidian)** |
| ![Éditeur de présentation en thème Obsidian](docs/screenshots/ordi-presentation-obsidian.png) | ![La note « Bienvenue » en thème Obsidian](docs/screenshots/ordi-note-obsidian.png) |

Sur téléphone :

| Note (OLED) | Fichiers (Paul) | Carte (Obsidian) | Éditeur (GitHub) | Tableur (Paul) |
|---|---|---|---|---|
| ![](docs/screenshots/mobile-note-oled.png) | ![](docs/screenshots/mobile-fichiers-paul.png) | ![](docs/screenshots/mobile-graphe-obsidian.png) | ![](docs/screenshots/mobile-editeur-github.png) | ![](docs/screenshots/mobile-tableur-paul.png) |

## Installation rapide

Il faut Docker. L'image est téléchargée toute prête depuis GitHub (amd64 et arm64) : rien à construire. 64 Mo de mémoire vive suffisent pour 1 000 notes ([configuration requise](docs/configuration-requise.md)).

| Ta machine | Fichier à coller |
|---|---|
| NAS UGREEN (Docker → Projet → Créer) | [`compose/ugreen.yml`](compose/ugreen.yml) |
| ZimaOS / CasaOS (App Store → Installer une application personnalisée) | [`compose/zimaos.yml`](compose/zimaos.yml) |
| Portainer, Dockge, Linux, Raspberry Pi, autre NAS | [`docker-compose.yml`](docker-compose.yml) + `.env` facultatif |

Sur un Linux en ligne de commande :

```bash
mkdir agent-base-memory && cd agent-base-memory
nano docker-compose.yml        # colle le fichier
docker compose up -d
docker compose logs memory     # affiche le code d'installation
```

Ouvre `http://IP-DE-TA-MACHINE:3000`, entre le code d'installation, choisis ton identifiant et ton mot de passe, puis scanne le QR code avec ton appli 2FA (Google Authenticator, Aegis, 2FAS, Bitwarden…).

> Pas besoin de compte GitHub ni de `docker login` : l'image est publique. `latest` est la dernière version testée ; pour figer une version, remplace `latest` par un numéro comme `0.3.0` ([détails](docs/installation-nas.md#image)).

Guides détaillés :

- [Configuration requise (mémoire, processeur, disque mesurés)](docs/configuration-requise.md)
- [Installation pas à pas : UGREEN, ZimaOS, Portainer, Dockge, ligne de commande](docs/installation-nas.md)
- [Accès depuis Internet avec Cloudflare](docs/cloudflare.md)
- [Brancher tes agents IA (MCP)](docs/mcp.md)
- [API REST](docs/api.md)
- [Toutes les options](docs/configuration.md)
- [Sécurité](docs/securite.md)
- [Développement et tests](docs/developpement.md)

## Le dossier des données

Tout est dans le dossier monté sur `/data` (par défaut `./donnees`) :

```
donnees/
├── Bienvenue.md
├── projets/
│   └── Projet Grafana.md
├── attachments/2026-12/        ← images envoyées par l'appli ou les agents
├── .agent-base-memory/         ← compte et jetons (fichier en 600, ne le partage pas)
└── .git/                       ← historique de chaque modification
```

- Les dossiers et fichiers qui commencent par un point sont cachés dans l'appli mais restent dans le dossier.
- Tu peux écrire des notes avec n'importe quel éditeur (même Obsidian) : l'appli les voit tout de suite, et l'historique les enregistre sous le nom « hote ».
- Sauvegarder la base = copier ce dossier.

## Raccourcis clavier

| Raccourci | Action |
|---|---|
| `Ctrl/Cmd + K` ou `Ctrl/Cmd + O` | Chercher et ouvrir une note |
| `N` | Nouvelle note |
| `E` | Basculer lecture / édition |
| `G` | Carte des notes |
| `B` | Afficher ou masquer le panneau de gauche |
| `[[` dans l'éditeur | Proposer une note à lier |
| `Ctrl/Cmd + S` | Enregistrer tout de suite (sinon c'est automatique) |
| Flèches, `Espace`, `Échap` | Avancer, reculer, quitter une présentation |

## Versions

Chaque version a son tag git, sa page de version GitHub, son image Docker (`ghcr.io/gigi74168/agent-base-memory:0.1.0`, `:0.1`, `:latest`) et sa ligne dans le [CHANGELOG](CHANGELOG.md). Les images `:latest` et `:edge` suivent aussi la branche `main`, une fois les tests passés.

La version 0.3.0 ajoute le premier lancement guidé, les structures de mémoire, les 5 langues et le réglage du tunnel Cloudflare dans l'appli. Ce qui est prévu plus tard est dans la [ROADMAP](ROADMAP.md).

## Licence

[MIT](LICENSE). Icônes [Papicons](https://github.com/PapillonApp/papicons) (MIT), police SN Pro (OFL). Détails dans [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).

Ce projet n'est affilié ni à Obsidian, ni à GitHub, ni à aucun fournisseur d'IA : les thèmes s'inspirent seulement de leurs couleurs.
