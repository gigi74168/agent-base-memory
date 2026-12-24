# Premier lancement et structures de mémoire

Au premier lancement, l'appli te guide en 6 étapes. Tout se refait plus tard dans **Réglages**.

| Étape | Ce que tu fais |
|---|---|
| 1. Bonjour | Les fonctionnalités en bref, et le choix de la **langue** : français, anglais, espagnol, italien ou russe. |
| 2. Thème | Un des 5 thèmes, avec aperçu. Il ne suit pas l'appareil : il reste celui que tu as choisi. |
| 3. Structure de la mémoire | Comment ranger tes notes (voir plus bas). Si ton dossier contient déjà des notes, elles sont gardées. |
| 4. Compte | Code d'installation (affiché dans les logs du conteneur), identifiant et mot de passe. |
| 5. Double authentification | QR code à scanner, puis le code à 6 chiffres. |
| 6. Accès depuis Internet | Facultatif : colle ton jeton de tunnel Cloudflare (voir [cloudflare.md](cloudflare.md)). Bouton **Passer** sinon. |

Ensuite, une **visite guidée** montre où sont les fichiers, la création, la recherche, le graphe, l'assistant IA, ton profil et les réglages. Une barre en haut montre où tu en es ; la dernière carte propose un premier pas (écrire une note, parler à l'IA, brancher un agent, personnaliser l'appli). Le bouton **Tout passer** la ferme, `Échap` aussi. Elle se relance dans **Réglages → À propos → Revoir la visite guidée**.

**Réglages → Mon profil** : ton avatar et tes infos (nom affiché, pronoms, métier, ville, site, bio, « Pour l'IA »), modifiables sur place. Le chat de l'appli les lit pour mieux te répondre. **Réglages → Apparence** : thème, couleur d'accent, taille du texte, police, densité, arrondi, animations, info-bulles. **Réglages → IA et chatbot → Ton avis sur l'IA** : une note de 0 à 10 sur l'assistant, visible par le propriétaire dans **Stats**.

| Bienvenue | Structure de la mémoire |
|---|---|
| ![Écran de bienvenue](screenshots/ordi-assistant-bienvenue.png) | ![Choix de la structure](screenshots/ordi-assistant-structure.png) |
| **Tunnel Cloudflare** | **Visite guidée** |
| ![Jeton du tunnel Cloudflare](screenshots/ordi-assistant-cloudflare.png) | ![Visite guidée](screenshots/ordi-visite-guidee.png) |

Aux connexions suivantes, coche **Rester connecté** pour ne pas retaper ton mot de passe pendant 30 jours (`SESSION_DAYS`) ; décochée, la connexion s'arrête à la fermeture du navigateur (12 h au plus). Le petit œil dans le champ affiche le mot de passe.

Si la page se recharge pendant l'étape 6, l'appli y revient toute seule : le compte est déjà créé.

## Les structures de mémoire

Une structure, c'est juste des dossiers et quelques notes de départ. Chacune ajoute aussi `agents/Règles.md`, qui explique aux agents IA où ranger quoi : ils la lisent avant d'écrire (le [skill](../skills/agent-base-memory/SKILL.md) et le serveur MCP le leur demandent). Les notes sont écrites dans la langue choisie.

### Mémoire pour agents (conseillée)

```
memory/
├── core.md          # l'essentiel sur toi, 2 000 caractères max, lu en premier
├── facts/           # 1 fichier = 1 sujet
│   ├── preferences.md
│   ├── materiel.md
│   └── infra.md     # IP, domaines, serveurs…
├── projects/        # 1 projet = 1 fichier : état, décisions, prochaines étapes
├── journal/
│   └── 2026-12-16.md   # notes brutes du jour, on ajoute seulement
├── inbox/           # à valider avant d'entrer dans facts/
└── archive/         # infos périmées
agents/
└── Règles.md
```

Pas besoin de `.index/memory.db` : l'appli tient déjà son propre index (recherche, liens, tags, graphe) en mémoire et le reconstruit au démarrage à partir des fichiers `.md`.

### Les autres

| Structure | Dossiers créés |
|---|---|
| **PARA** | `Projects/`, `Areas/`, `Resources/`, `Archives/` |
| **Zettelkasten** | `inbox/`, `notes/`, `sources/` et une note `Index.md` |
| **Simple** | `notes/`, `journal/`, `agents/` avec `Journal de Claude.md` |
| **Vide** | rien : tu ranges tout toi-même |

### Changer ou ajouter une structure plus tard

**Réglages → Mémoire → Ajouter cette structure.** L'appli crée seulement ce qui manque : aucune note n'est remplacée ni supprimée. Tu peux donc ajouter la structure pour agents à une base qui existe déjà.

Par l'API (compte administrateur seulement, pas les jetons d'agents) : `GET /api/v1/templates` puis `POST /api/v1/templates/agent/apply` avec `{ "lang": "fr" }`. Voir [api.md](api.md).

## Langues

L'appli suit la langue de ton navigateur (anglais si elle n'est pas dans la liste). Pour la changer : le sélecteur de l'écran de bienvenue, ou **Réglages → Apparence → Langue**. Le choix est gardé dans ce navigateur, et la page de validation MCP (OAuth) le suit aussi.

Les notes déjà écrites ne sont jamais traduites : seule l'interface change.
