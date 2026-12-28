<p align="center">
  <img src="public/img/logo.svg" width="96" alt="Logo caillou d'Agent Base Memory">
</p>

<h1 align="center">Agent Base Memory</h1>

<p align="center">
  <b>Une mémoire partagée entre toi et tes agents IA.</b><br>
  Base de connaissances en Markdown, auto-hébergée : notes liées, éditeurs intégrés, assistant IA,<br>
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
  <a href="#pour-tes-agents-ia">Agents et MCP</a> ·
  <a href="#sécurité">Sécurité</a> ·
  <a href="#captures">Captures</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="#in-english">In English</a>
</p>

![Démo : accueil Studio, note avec résumé IA, éditeur visuel avec tableau, assistant IA avec réflexion et recherche web, carte des notes, explorateur de fichiers, tableur, aperçu Word, présentation, réglages des agents IA, statistiques et thèmes](docs/demo/demo.gif)

## Pourquoi

Tes agents IA oublient tout d'une conversation à l'autre, et chacun garde ses notes dans son coin. Agent Base Memory leur donne **une seule mémoire, chez toi** :

- des **fichiers Markdown ordinaires**, dans un dossier de ta machine, que tu lis et ranges dans une vraie appli ;
- que tes agents **lisent et complètent par MCP ou par API**, sans écraser le travail des autres ;
- avec un **historique git** de chaque modification, signée du nom de l'agent, que tu peux comparer et remettre en un clic.

## Démarrer en 2 minutes

Il faut juste Docker. L'image est publique (amd64 et arm64) : pas de compte, pas de `docker login`, rien à construire.

```bash
docker run -d --name agent-base-memory --restart unless-stopped \
  -p 3000:3000 -v "$PWD/donnees:/data" \
  ghcr.io/gigi74168/agent-base-memory:latest

docker logs agent-base-memory   # affiche le code d'installation
```

Ouvre `http://IP-DE-TA-MACHINE:3000` : l'assistant de premier lancement te fait choisir la langue, le thème et la structure de ta mémoire, puis créer ton compte avec la double authentification (Google Authenticator, Aegis, 2FAS, Bitwarden…).

Pour une installation durable, prends un fichier compose :

| Ta machine | Fichier à coller |
|---|---|
| NAS UGREEN (Docker → Projet → Créer) | [`compose/ugreen.yml`](compose/ugreen.yml) |
| ZimaOS / CasaOS (App Store → Installer une application personnalisée) | [`compose/zimaos.yml`](compose/zimaos.yml) |
| Portainer, Dockge, Linux, Raspberry Pi, autre NAS | [`docker-compose.yml`](docker-compose.yml) + `.env` facultatif |

**Mettre à jour** : `docker compose pull && docker compose up -d`. L'appli te prévient quand une version sort. `latest` est la dernière version testée ; pour en figer une, mets un numéro comme `0.21.0`. Chaque version a sa page dans les [Releases](https://github.com/gigi74168/agent-base-memory/releases).

64 Mo de mémoire vive suffisent pour 1 000 notes ([configuration requise](docs/configuration-requise.md)). Pas à pas : [installation sur NAS et serveur](docs/installation-nas.md).

## Ce que ça fait

### Tes notes
- **De vrais fichiers `.md`** dans un seul dossier, avec de vrais sous-dossiers. Ouvre-les, sauvegarde-les ou modifie-les avec n'importe quel éditeur : l'appli voit les changements.
- **Liens `[[Nom de la note]]`**, rétroliens, `#tags` et **carte des notes** interactive (couleurs par dossier, tag ou nombre de liens ; tri ; sur téléphone : Filtres, Trier, Tags, Recentrer).
- **Éditeur visuel** : titres, gras et cases à cocher s'affichent pendant que tu écris, sans perdre le Markdown. Ou le Markdown brut, au choix.
- **Historique des versions** : chaque note ou fichier texte garde ses versions. Ouvre-en une pour **voir ce qui a changé depuis** (en vert / en rouge) et **la remettre** : la version actuelle reste dans l'historique, rien n'est perdu.
- **Images** collées ou glissées, SVG, pages web et modèles 3D affichés dans une note (`![[robot.glb]]`).
- **Explorateur de fichiers** comme sur un ordinateur : grandes icônes ou liste, tri, sélection multiple, glisser-déposer, clic droit.
- **En direct** : ce que tu écris sur l'ordi apparaît tout de suite sur ton téléphone, et pareil pour ce qu'écrivent tes agents.
- **Partage par lien** (note, fichier ou dossier), en lecture seule ou en modification, protégé par le nom du visiteur et un code PIN. Voir [docs/partage.md](docs/partage.md).
- **Corbeille** avec « Annuler » tout de suite après, restauration, vidage automatique au bout de 30 jours. Elle compte dans la place utilisée.
- **Tableaux de projet** (kanban `.board.json`), jusqu'à 30 colonnes.
- **Statistiques** : requêtes API et MCP par jour, par agent et par action, **temps de réponse en millisecondes**, et pour l'IA le délai avant le premier mot et les tokens par seconde de chaque modèle.

### Éditeurs intégrés
- **Documents** façon traitement de texte et **pages web** en direct (isolées).
- **Tableur** avec formules en français ou en anglais.
- **Présentations** en Markdown : réglages par diapo, diapos libres en HTML/SVG, mode présentateur.
- **PDF** : lecture, recherche, dessin, formes, surligneur, zones de texte, pages à tourner, déplacer, ajouter ou supprimer. Le fichier reste un vrai PDF.
- **Word** (`.docx`) ouvert et modifié tel quel, aperçu **Excel** et **PowerPoint** avec copie modifiable.
- **Code** coloré avec **prédiction de code** (mots du fichier, et suite grisée proposée par l'IA), **modèles 3D** (glb, obj, stl…).

Tout est détaillé dans [docs/editeurs.md](docs/editeurs.md).

## L'assistant IA

Branche ton IA dans Réglages › IA et chatbot. La clé reste sur le serveur, **chiffrée** sur le disque, et n'est jamais renvoyée au navigateur.

| Sur ta machine | En ligne |
|---|---|
| **Ollama**, **llama.cpp** (contexte et vitesses réels), **LM Studio**, **vLLM**, **LiteLLM** | **OpenAI**, **Claude** (Anthropic), **Gemini** (Google), **ElephantPool**, **OpenRouter**, **OpenCode**, ou tout service compatible OpenAI |

- **Chat sur tes notes** : réponses mot à mot, chats épinglés, rangés en dossiers et par date, recherche dans leur texte, **chats temporaires** jamais enregistrés, 👍 / 👎 et copie sous chaque réponse.
- **Rien ne se perd** : relancer ou modifier un message garde l'ancienne version (flèches ‹ 1/2 ›) ; une réponse continue si tu changes de chat ; deux onglets sur le même chat ne s'écrasent plus.
- **Projets** : fais d'un dossier de chats un projet, avec ses consignes pour l'IA et les notes qu'elle lit d'office.
- **Mémoire de l'IA** : elle retient d'un chat à l'autre ce que tu lui dis d'utile (« A retenu : … »). Tu vois tout, tu ajoutes, tu effaces. Elle n'écrit rien dans sa mémoire après avoir lu une page web ou un outil externe.
- **Pièces jointes** : PDF (200 pages), Word, Excel, PowerPoint, texte et code, lus dans ton navigateur, jusqu'à 25 Mo.
- **Exporter et importer** : un chat en Markdown ou en JSON ; importe tes chats d'Agent Base Memory, de **ChatGPT** (`conversations.json`) ou de **Claude**.
- **Mode réflexion** : le raisonnement des modèles qui réfléchissent (Qwen 3, DeepSeek R1, gpt-oss…) dans un bloc repliable. **Tester** dit si le modèle réfléchit vraiment, et sinon pourquoi.
- **Recherche web intégrée** : Tavily, [Keenable](https://keenable.ai) (sans clé ou clé gratuite), Wikipédia, DuckDuckGo en secours (deux versions), ou ton SearXNG. L'IA **ouvre et lit les pages**, filtre par date ou par site, et cite ses sources. Un interrupteur « Mes notes » cherche aussi dans ta base.
- **Outils MCP** : branche tes propres serveurs MCP (Home Assistant, GitHub…) dans Réglages › IA › Outils MCP ; l'IA s'en sert quand ta question en a besoin.
- **Solide** : relances automatiques quand le fournisseur est surchargé (429, 503, `Retry-After`), **modèle de secours** si le premier ne répond pas, garde-fous contre les boucles d'outils.
- **Elle crée pour toi** : notes, présentations, documents, tableurs et pages HTML, avec un aperçu isolé et un bouton « Modifier avec l'IA ».
- **Assistant de code** : il lit le dossier, propose ses changements fichier par fichier, regarde l'aperçu de sa page, essaie ses boutons et corrige ses erreurs.
- Par compte : l'IA est coupée par défaut pour les invités, tu l'actives pour qui tu veux.

## Pour tes agents IA

- **Serveur MCP** : pour Claude, colle `https://ton-domaine/mcp`, clique **Autoriser** sur la page qui s'ouvre. Les autres clients passent par un jeton.
- **39 outils** : chercher, lire, écrire, **modifier un passage** (`edit_note`, `edit_file`), relier, ranger notes, fichiers et dossiers, corbeille, **historique et remise d'une version**, tableaux de projet (ajouter, déplacer, modifier, retirer un ticket), images dans une note ou une diapo, gros fichiers en morceaux, infos sur la base, et **capture d'écran du rendu**. Liste complète : [docs/mcp.md](docs/mcp.md#4-les-outils).
- **Personne n'écrase personne** : pour remplacer un fichier qui existe, un agent doit donner la version qu'il a lue (sinon `409 version_required`, ou `overwrite: true` exprès). Pareil pour déplacer et supprimer.
- **API REST** documentée (OpenAPI), un jeton par agent, en lecture seule ou en écriture. Voir [docs/api.md](docs/api.md).
- Un [skill prêt à l'emploi](skills/agent-base-memory/SKILL.md) apprend aux agents à bien s'en servir.

## Sécurité

- **Mot de passe + code à 6 chiffres (2FA)**, protection CSRF, limite d'essais, jetons révocables.
- **Clés chiffrées** (AES-256-GCM) : clés d'IA, de recherche web et des serveurs MCP. Clé de chiffrement dans `ABM_SECRET_KEY`, `ABM_SECRET_KEY_FILE`, ou à côté des données.
- **Pages de l'IA isolées** : bac à sable et règles de sécurité (CSP) qui leur interdisent tout appel réseau, formulaire ou fenêtre.
- **Adresses protégées** : l'appli refuse de contacter les métadonnées d'un hébergeur cloud (y compris déguisées en IPv6) ; les pages ouvertes par l'IA ne vont jamais sur ton réseau local.
- **Plusieurs comptes** : une base par personne, un espace « Partagé », une limite d'espace par compte, et le partage d'un document précis entre comptes. Voir [docs/comptes.md](docs/comptes.md).
- **Tunnel Cloudflare intégré** : en ligne en HTTPS sans ouvrir de port.

Détails : [docs/securite.md](docs/securite.md).

## Partout

- **Pensé pour le téléphone** : barre du bas collée au bord, appui long pour les menus, installable en appli (PWA).
- **Accessible** : navigation au clavier, focus visible, « Aller au contenu », annonces pour les lecteurs d'écran, contrastes vérifiés, et l'option « réduire les animations » respectée partout.
- **5 langues** (français, anglais, espagnol, italien, russe) et **7 thèmes** : Studio clair, Studio sombre, Obsidian, OLED, Galet, et **Mistral** clair et sombre, avec ses pictogrammes en pixels colorés et ses polices Inter et JetBrains Mono. Bruitages discrets, coupés par défaut.
- **Avatars personnalisés** pour chaque compte.
- **Docker léger** multi-architecture : NAS, Raspberry Pi, serveur, PC.

## Captures

| Assistant IA · Studio | Note et résumé IA · Studio |
|---|---|
| ![Assistant IA avec réflexion, recherche web et nouvelle zone de message](docs/screenshots/ordi-chat-studio.png) | ![Note Markdown avec carte de résumé IA, carte locale et rétroliens](docs/screenshots/ordi-note-studio.png) |
| **Carte des notes · Obsidian** | **Éditeur visuel · Galet** |
| ![Carte des notes](docs/screenshots/ordi-graphe-obsidian.png) | ![Éditeur visuel](docs/screenshots/ordi-editeur-galet.png) |
| **Tableur avec formules · Studio clair** | **Présentation · Obsidian** |
| ![Tableur](docs/screenshots/ordi-tableur-studio.png) | ![Présentation](docs/screenshots/ordi-presentation-obsidian.png) |
| **Document · Studio sombre** | **Éditeur de code · OLED** |
| ![Document](docs/screenshots/ordi-document-studio.png) | ![Éditeur de code](docs/screenshots/ordi-code-oled.png) |
| **Explorateur de fichiers · Studio** | **Apparence et 5 thèmes · Studio sombre** |
| ![Explorateur de fichiers](docs/screenshots/ordi-explorateur-studio.png) | ![Réglages Apparence et 5 thèmes](docs/screenshots/ordi-apparence-studio.png) |
| **Statistiques et latence · Studio** | **Agents IA et MCP · Studio clair** |
| ![Statistiques API, MCP et temps de réponse](docs/screenshots/ordi-stats-studio.png) | ![Réglages des agents IA et jetons MCP](docs/screenshots/ordi-reglages-studio.png) |
| **Premier lancement · Studio** | **Brancher un agent (MCP) · Studio** |
| ![Choix de la structure de la mémoire](docs/screenshots/ordi-assistant-structure.png) | ![Page de validation MCP OAuth 2.1](docs/screenshots/ordi-validation-mcp.png) |

Sur téléphone :

| Note · OLED | Fichiers · Galet | Carte · Obsidian | Éditeur · Studio sombre | Tableur · Studio clair |
|---|---|---|---|---|
| ![Note sur téléphone](docs/screenshots/mobile-note-oled.png) | ![Fichiers sur téléphone](docs/screenshots/mobile-fichiers-galet.png) | ![Carte sur téléphone](docs/screenshots/mobile-graphe-obsidian.png) | ![Éditeur sur téléphone](docs/screenshots/mobile-editeur-studio.png) | ![Tableur sur téléphone](docs/screenshots/mobile-tableur-studio.png) |

## Cartographie de l'infrastructure

Agent Base Memory repose sur **un conteneur principal léger** (Node 22 Alpine, sans base de données externe) et, en option, un second conteneur sans port exposé pour les captures d'écran demandées par les agents IA.

```mermaid
flowchart TB
  subgraph CLIENTS["Clients et acteurs"]
    WEB["Navigateur / PWA (ordi, iPhone, Android)"]
    GUEST["Visiteur externe (lien /s/:id + PIN 4 chiffres)"]
    MCP["Agents IA MCP (Claude, ChatGPT, Open WebUI, Cursor)"]
    API["Scripts / clients API REST"]
  end

  subgraph EDGE["Exposition et accès (au choix)"]
    CF["Cloudflare Tunnel / Access (HTTPS sans port ouvert)"]
    RP["Reverse proxy local (Nginx, Traefik, Caddy)"]
    LAN["Réseau local / VPN (Tailscale, WireGuard)"]
  end

  subgraph DOCKER["Pile Docker (docker-compose.yml / ugreen.yml / zimaos.yml)"]
    subgraph MEM["Conteneur agent-base-memory (amd64 + arm64, read_only, 512 Mo)"]
      CFD["cloudflared embarqué (optionnel, TUNNEL_TOKEN)"]
      SRV["Serveur HTTP Node 22 / Express (port 3000)"]
      AUTH["Auth + 2FA TOTP / OAuth 2.1 PKCE"]
      ENDPOINTS["API REST /api/v1 · MCP /mcp · SSE /events"]
      SHARE["Partages /s/:id et entre comptes /g/:id"]
      STORE["Moteur multi-bases, index mémoire, corbeille et Git"]
      AI["Assistant IA, Code AI, résumés auto, recherche web"]
      UI["Interface web statique (public/) et bac à sable CSP"]
      STATS["Stats, latence ms et vérif. mises à jour"]
    end

    RENDU["Conteneur optionnel agent-base-memory-rendu (chromedp/headless-shell, profil captures, 768 Mo)"]
  end

  subgraph DATA["Volume persistant /data (PUID:PGID)"]
    OWNER["Base propriétaire : *.md, pièces jointes, attachments/, .git/"]
    META[".agent-base-memory/ : auth.json, tunnel.token, code-ai.json, shares.json, grants.json, stats.json, chats/, trash/, uploads/"]
    SHARED[".agent-base-memory/shared/ (espace Partagé + .git/)"]
    USERS[".agent-base-memory/users/{id}/ (bases isolées + .git/)"]
  end

  subgraph EXT["Services externes sortants (optionnels)"]
    LLM["Fournisseur IA (Ollama ou llama.cpp local, ou API OpenAI-compatible)"]
    SEARCH["Recherche web (Tavily / Keenable / Wikipédia / DuckDuckGo ou SearXNG)"]
    UPD["Lecture numéro de version (GitHub package.json)"]
  end

  WEB --> CF & RP & LAN
  GUEST --> CF & RP & LAN
  MCP --> CF & RP & LAN
  API --> CF & RP & LAN

  CF -.-> CFD
  CFD --> SRV
  RP --> SRV
  LAN --> SRV

  SRV --> AUTH & ENDPOINTS & SHARE & UI & STATS
  ENDPOINTS --> STORE
  SHARE --> STORE
  UI --> AI
  AI --> STORE

  STORE <--> OWNER
  STORE <--> META
  STORE <--> SHARED
  STORE <--> USERS

  SRV -- "RENDER_URL http://rendu:9222 (CDP)" --> RENDU
  RENDU -- "RENDER_APP_URL http://memory:3000 (session lecture seule)" --> SRV

  AI -. "HTTPS / LAN (clé serveur)" .-> LLM
  AI -. "HTTPS / LAN" .-> SEARCH
  STATS -. "toutes les 6 h (UPDATE_CHECK)" .-> UPD
```

### Composants et exposition réseau

| Composant | Rôle | Image / modules principaux | Réseau / port | Sécurité / persistance |
|---|---|---|---|---|
| `memory` (`agent-base-memory`) | Application web, API REST, serveur MCP (39 outils), client MCP, SSE, OAuth 2.1, IA, Git | `ghcr.io/gigi74168/agent-base-memory:latest` (`src/server.js`, `src/app.js`, `public/`) | `3000/tcp` (configurable via `PORT_HOTE`), `GET /healthz` | `read_only: true`, `tmpfs /tmp`, `no-new-privileges`, `tini`, `su-exec PUID:PGID`, limite `512m` |
| `cloudflared` (embarqué) | Tunnel sortant Cloudflare HTTPS sans ouverture de port sur la box | `cloudflare/cloudflared:2026.12.0` (`docker/entrypoint.sh`, `src/tunnel.js`) | Sortant uniquement → `http://127.0.0.1:3000` | Inactif sans jeton ; `tunnel.token` en mode `600`, jeton retiré de l'environnement de Node |
| `rendu` (`agent-base-memory-rendu`) | Navigateur sans écran pour l'outil MCP `screenshot` (facultatif) | `chromedp/headless-shell:latest` (`src/render.js`, profil `captures`) | Interne Compose uniquement : `rendu:9222` (aucun port hôte) | `shm_size: 256m`, limite `768m`, session éphémère en lecture seule |
| Stockage `/data` | Source de vérité en fichiers Markdown + métadonnées + historique Git | `src/store.js`, `src/bases.js`, `src/git.js`, `src/uploads.js` | Volume local monté sur `/data` | Dossier caché `.agent-base-memory/` jamais servi par HTTP, droits `PUID:PGID` |
| Fournisseur IA (externe) | Chat, réflexion, recherche web agentique, résumés auto, assistant & prédiction de code | `src/codeai.js`, `src/llamacpp.js`, `src/context-fit.js`, `src/assistant.js`, `src/autosum.js`, `src/websearch.js`, `src/searxng.js`, `src/web-tools.js`, `src/web-page.js`, `src/web-guard.js` | Sortant vers Ollama ou API OpenAI-compatible (+ Tavily/Wikipédia/DuckDuckGo ou SearXNG) | Clé stockée côté serveur (`code-ai.json` ou `CODE_AI_KEY`), jamais exposée au navigateur |

### Flux clés et cloisonnement

- **Utilisateurs web (`/`, `/note/*`, `/file/*`, `/chat/*`, `/graph`, `/settings/*`)** : mot de passe (`scrypt`) + 2FA TOTP obligatoire, cookie signé `HttpOnly` (`SameSite=Lax`, `Secure` en HTTPS), protection anti-CSRF (`X-ABM: 1`) et limite d'essais par IP.
- **Temps réel (`GET /api/v1/events`, `/api/share/:id/events`)** : flux Server-Sent Events avec `X-Accel-Buffering: no` et keep-alive toutes les 25 s ; fonctionne nativement derrière Cloudflare Tunnel et reverse proxys sans buffering.
- **Agents IA (`/mcp`, `/mcp/<jeton>`, `/api/v1/*`)** : découverte OAuth 2.1 (`/.well-known/oauth-protected-resource/mcp`), échange `/oauth/register` → `/oauth/authorize` → `/oauth/token` avec PKCE, ou jeton Bearer (`abm_…`, empreinte SHA-256 uniquement), limité en `read` ou `write`.
- **Contenus rendus (`/files/*`, `/view/*`, `/view-frame/slide`)** : servis avec une CSP stricte en bac à sable opaque (les scripts d'une page HTML ou d'un SVG ne peuvent ni lire les cookies ni appeler l'API).
- **Partages externes (`/s/:id`) et entre comptes (`/g/:id`)** : lien court (8 caractères) + PIN chiffré `scrypt` bloqué après 5 échecs ; partage ciblé d'un seul document entre comptes du serveur, avec propagation en direct.

### Pipeline CI/CD (GitHub Actions)

| Workflow | Déclencheur | Ce qu'il vérifie / produit |
|---|---|---|
| [`tests.yml`](.github/workflows/tests.yml) | Push `main`, PR, manuel | Tests unitaires/HTTP (`npm test` avec `chromedp/headless-shell`) et tests navigateur Playwright sur ordinateur, iPhone 14 (WebKit) et Pixel 7 (Chromium) |
| [`docker.yml`](.github/workflows/docker.yml) | Push `main`, tags `v*`, PR | Build `amd64` + smoke test (`scripts/docker-smoke.sh` en lecture seule/`PUID:PGID`), puis publication multi-arch `linux/amd64` + `linux/arm64` sur `ghcr.io` |
| [`release.yml`](.github/workflows/release.yml) | Tags `v*`, manuel | Tag Git, image GHCR (`X.Y.Z`, `X.Y`, `latest`), notes du `CHANGELOG.md` et artefacts (`docker-compose.yml`, `compose/*.yml`, `.env.example`, skill `.zip`, `SHA256SUMS.txt`) |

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
| Ce qui reste à faire | [ROADMAP.md](ROADMAP.md) |

## Le dossier des données

Tout est dans le dossier monté sur `/data` :

```
donnees/
├── Bienvenue.md
├── projets/
│   └── Serveur maison.md
├── attachments/2026-12/        ← images envoyées par l'appli ou les agents
├── .git/                       ← historique git de la base propriétaire
└── .agent-base-memory/         ← métadonnées internes (jamais servies par HTTP)
    ├── auth.json               ← comptes, secrets 2FA, empreintes SHA-256 des jetons (mode 600)
    ├── tunnel.token            ← jeton Cloudflare Tunnel si réglé dans l'appli (mode 600)
    ├── code-ai.json            ← fournisseur IA ; clés chiffrées (AES-256-GCM) depuis la v0.20
    ├── secret.key              ← clé de chiffrement des clés (mode 600) ; ou ABM_SECRET_KEY
    ├── mcp-servers.json        ← serveurs MCP branchés à l'IA (jetons chiffrés)
    ├── autosum.json            ← dossiers suivis pour les résumés automatiques
    ├── shares.json             ← liens de partage courts (PIN chiffré scrypt)
    ├── grants.json             ← partages de documents entre comptes
    ├── stats.json              ← statistiques API / MCP / IA et latences (90 jours)
    ├── chats/                  ← discussions, projets et mémoire de l'IA (propriétaire)
    ├── trash/                  ← corbeille (purge auto après 30 jours)
    ├── uploads/                ← transferts de gros fichiers en morceaux
    ├── shared/                 ← espace « Partagé » (ses notes, sa corbeille, son .git/)
    └── users/<id>/             ← base isolée de chaque compte invité (notes, chats/, .git/)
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
| `Ctrl/Cmd + Maj + O` | Nouveau chat |
| `F2`, `Suppr`, `Retour arrière` | Renommer, supprimer, remonter d'un dossier dans l'explorateur |
| Flèches, `Espace`, `Échap` | Avancer, reculer, quitter une présentation |

## In English

**Agent Base Memory** is a self-hosted Markdown knowledge base shared between you and your AI agents. Your notes are plain `.md` files in one folder on your machine, with wikilinks, backlinks, tags and an interactive note graph. A built-in AI assistant (Ollama, llama.cpp, LM Studio, vLLM, LiteLLM, OpenAI, Claude, Gemini or any OpenAI-compatible provider) chats over your notes, shows its reasoning, searches the web and writes notes, slides, documents and spreadsheets for you. A built-in web app (English, French, Spanish, Italian, Russian) adds a visual Markdown editor, a file explorer, a spreadsheet, a document editor, Markdown slides, a PDF reader and editor, a 3D model viewer, a Word (.docx) reader and editor, and Excel/PowerPoint previews. Agents connect through an **MCP server** with 39 tools (OAuth sign-in for Claude, or tokens) or a **REST API**; agents must send the version they read before replacing a file, and every change is signed in a git history you can browse and restore. The assistant itself can use your own MCP servers, read attached PDF, Word, Excel and PowerPoint files, keep chat projects and a memory you control, and import your ChatGPT or Claude chats. Edits show up live on your other devices, and you can share a note, a file or a folder by link, read-only or editable, protected by the visitor's name and a 4-digit PIN. Login uses a password plus a 6-digit 2FA code. It ships as one small multi-arch Docker image (amd64, arm64) and runs on a NAS, a Raspberry Pi or any Linux server:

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
