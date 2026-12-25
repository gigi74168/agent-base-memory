# Configuration

Tout se règle par variables d'environnement (dans `docker-compose.yml` ou `.env`).

## Docker

| Variable | Défaut | Rôle |
|---|---|---|
| `VERSION` | `latest` | Étiquette de l'image dans `docker-compose.yml` : `latest` ou un numéro comme `0.5.0` (voir [installation](installation-nas.md#image)). |
| `PUID` / `PGID` | `1000` / `1000` | Utilisateur et groupe qui possèdent les fichiers dans le dossier des données (commande `id` sur la machine). |
| `TZ` | `UTC` | Fuseau horaire (dates de l'historique). |
| `UMASK` | `002` | Droits des nouveaux fichiers (`002` : ton groupe peut aussi écrire ; `022` : toi seul). |

Si tu lances le conteneur directement avec `--user 1000:1000`, PUID/PGID sont ignorés : c'est ton `--user` qui compte.

## Application

| Variable | Défaut | Rôle |
|---|---|---|
| `PORT` | `3000` | Port dans le conteneur (change plutôt `PORT_HOTE` dans `.env`). |
| `HOST` | `0.0.0.0` | Adresse d'écoute. |
| `DATA_DIR` | `/data` | Dossier de la base dans le conteneur. |
| `PUBLIC_URL` | vide | Adresse publique (ex. `https://memoire.ton-domaine.fr`), pour afficher les bonnes adresses MCP/API. |
| `SETUP_TOKEN` | aléatoire | Code d'installation du premier compte. Aléatoire et affiché dans les logs s'il est vide. |
| `GIT_HISTORY` | `true` | Historique git de chaque modification (dans `.git` du dossier). |
| `MAX_IMAGE_MB` | `10` | Taille max d'une image envoyée. |
| `TRASH_DAYS` | `30` | Les éléments de la corbeille sont supprimés pour de bon au bout de ce nombre de jours. |
| `ATTACHMENTS_DIR` | `attachments` | Dossier des images envoyées (rangées par mois). |
| `SESSION_DAYS` | `30` | Durée de la connexion web quand « Rester connecté » est coché. Décoché, la connexion s'arrête à la fermeture du navigateur (12 h au plus). |
| `MCP_TOKEN_IN_URL` | `true` | Autorise l'adresse `/mcp/<jeton>` (pour les connecteurs qui n'acceptent pas d'en-tête). |
| `TRUST_PROXY` | réseau local | Proxys de confiance pour `X-Forwarded-*`. Par défaut : boucle locale et adresses privées (cloudflared, Nginx Proxy Manager… sur le même réseau). Un nombre (`1`) = nombre de proxys devant l'appli. `false` = aucun. |
| `COOKIE_SECURE` | `auto` | `auto` : cookie `Secure` dès que la requête arrive en HTTPS. `true` / `false` pour forcer. |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error`. |
| `CLOUDFLARED_BIN` | `cloudflared` | Programme lancé pour le tunnel réglé dans l'appli. Déjà dans l'image Docker. |
| `UPDATE_CHECK` | `true` | Regarde toutes les 6 h si une nouvelle version existe et l'annonce dans la page (bandeau et Réglages → À propos). Une simple lecture du numéro de version publié, rien n'est envoyé. `false` pour couper. |
| `UPDATE_URL` | dépôt public | Adresse d'un `package.json` à lire pour la recherche de mise à jour (pour un miroir ou une copie du dépôt). |
| `RENDER_URL` | vide | Service de rendu pour les captures d'écran des agents (outil MCP `screenshot`), ex. `http://rendu:9222`. Vide = captures coupées. Voir [captures.md](captures.md). |
| `CODE_AI_PROVIDER` | vide | Règle la prédiction de code par le conteneur au lieu de l'appli : `ollama`, `llamacpp`, `lmstudio`, `vllm`, `litellm`, `openai`, `anthropic` (Claude), `gemini`, `elephantpool`, `openrouter`, `opencode` ou `custom`. Vide = réglage dans l'appli (Réglages › Paramètres supplémentaires). |
| `CODE_AI_URL` | selon le fournisseur | Adresse de l'API (ex. `http://ollama:11434`, `http://llamacpp:8080`, ou une adresse qui finit par `/v1` pour `custom`). |
| `CODE_AI_MODEL` | vide | Modèle, ex. `qwen2.5-coder:1.5b`. |
| `CODE_AI_KEY` / `CODE_AI_KEY_FILE` | vide | Clé API (ou fichier qui la contient). Jamais renvoyée au navigateur. |
| `CODE_AI_MAX_TOKENS` | `128` | Longueur maximale d'une proposition. |
| `CODE_AI_CHAT` | `true` | Chatbot IA et assistant de code. `false` pour les couper. |
| `CODE_AI_CHAT_MODEL` | vide | Modèle de discussion (vide = le même que la prédiction). Ex. `llama3.1:8b`. |
| `CODE_AI_WEB` | `on` | Bouton « Web » du chat. `off` pour le couper. |
| `CODE_AI_WEB_URL` | vide | Facultatif : ton SearXNG (format JSON activé, voir [plus bas](#utiliser-ton-searxng)). Vide = moteur intégré (Tavily, Wikipédia, DuckDuckGo), rien à installer. |
| `CODE_AI_WEB_ENGINE` | vide | `keenable` pour chercher avec Keenable au lieu de Tavily (passe aussi avant `CODE_AI_WEB_URL`). |
| `CODE_AI_KEENABLE_KEY` | vide | Facultatif : ta clé Keenable. |
| `CODE_AI_WEB_KEY` | vide | Facultatif : ta clé Tavily. |
| `CODE_AI_CHAT_MAX_TOKENS` | `2048` | Longueur maximale d'une réponse du chatbot. |
| `CODE_AI_CHAT_FALLBACK_MODEL` | vide | v0.20 : modèle de secours, chez le même fournisseur, si le premier est surchargé ou en panne avant d'avoir écrit. |
| `ABM_AI_RETRIES` | `2` | v0.20 : nouveaux essais quand le fournisseur répond 429, 502, 503, 504 ou 529 (avec `Retry-After`). |
| `ABM_AI_RETRY_MAX_MS` | `20000` | Attente maximale entre deux essais. |
| `ABM_AI_TOOL_BUDGET_MS` | `600000` | Temps total permis aux outils de l'IA pour une réponse. |
| `ABM_SECRET_KEY` / `ABM_SECRET_KEY_FILE` | vide | v0.20 : clé qui chiffre les clés d'IA, de recherche et des serveurs MCP sur le disque. Vide = un fichier `secret.key` (mode 600) créé à côté des données. **Mets-la ailleurs que les données** si tu sauvegardes ce dossier hors de chez toi. |
| `ABM_SEARXNG_AUTH` | vide | v0.20 : en-tête `Authorization` envoyé à ton SearXNG s'il est derrière un proxy protégé (`Basic …` ou `Bearer …`). |
| `ABM_CODE_MAX_FILES` / `ABM_CODE_MAX_TEXT` | `30` / `400000` | v0.20 : fichiers modifiés par réponse de l'assistant de code, et taille d'un fichier (caractères). |
| `ABM_BASE_CLOSE_DELAY_MS` | `900000` | v0.20 : délai avant de fermer la base d'un compte inactif (les requêtes en cours finissent). |
| `RENDER_APP_URL` | `http://memory:3000` | Adresse où le service de rendu joint l'appli. À changer seulement si le service de l'appli ne s'appelle pas `memory` dans ton compose. |

### Recherche web de l'IA

Le chat et l'assistant de code ont deux outils : **chercher** (mots-clés, avec un filtre de date ou de site) et **ouvrir une page** pour en lire le texte. Ils marchent aussi avec les modèles qui ne savent pas appeler d'outils. Plafonds par réponse :

| Effort | Recherches | Pages lues | Dont lues d'office avec le bouton Web |
|---|---|---|---|
| Rapide | 8 | 3 | 1 |
| Normal | 20 | 8 | 2 |
| Poussé | 50 | 20 | 3 |

Avec le bouton Web, le serveur cherche puis lit tout de suite les meilleures pages : même un petit modèle qui n'ouvre rien de lui-même répond avec du vrai texte. Si le fournisseur donne la taille du contexte du modèle, le texte du web est réduit pour y tenir. Avec un contexte de 4 096 tokens, attends-toi à peu de pages.

Une même recherche ou une même page redemandée dans les 10 minutes vient de la mémoire du serveur. Si tu écris une adresse dans ton message avec le bouton Web allumé, l'IA ouvre cette page directement. Les PDF et les pages qui n'affichent rien sans JavaScript ne sont pas lus. Ce que le serveur refuse d'ouvrir : voir [securite.md](securite.md).

#### Choisir le moteur

**Réglages › IA et chatbot › Moteur de recherche** :

| Moteur | Clé | Limites annoncées (décembre 2026) |
|---|---|---|
| Intégré : Tavily et Wikipédia | facultative | sans clé : vite limité ; clé gratuite : 1 000 recherches par mois |
| Keenable et Wikipédia | facultative | sans clé : 1 000 demandes par heure et par adresse IP ; clé gratuite : 100 000 par mois, puis 4 $ les 1 000 ([tarifs](https://keenable.ai/pricing)) |
| Mon SearXNG | aucune | celles de ton serveur |

Avec les deux premiers, DuckDuckGo prend le relais si le moteur ne répond pas. Tes recherches (pas tes notes) sont envoyées au moteur choisi. **Tester la recherche** dit lequel répond depuis ton serveur, même avec une clé pas encore enregistrée.

#### Utiliser ton SearXNG

Choisis « Mon SearXNG » et mets son adresse dans **Réglages › IA et chatbot** (par exemple `http://searxng:8080`). Une adresse de ton réseau est acceptée. Deux réglages à faire chez lui :

```yaml
# settings.yml : sans « json », SearXNG répond 403
search:
  formats:
    - html
    - json
```

```toml
# limiter.toml : seulement si « limiter: true ». Sinon, 4 recherches JSON par heure et par adresse, puis 429.
[botdetection.ip_lists]
pass_ip = ["172.18.0.5"]   # l'adresse IP de l'appli, vue par SearXNG
```

Redémarre SearXNG, puis clique sur **Tester la recherche** : l'appli dit quels moteurs ont répondu, lesquels sont en panne et ce qu'il faut changer.


## Compose (`.env`)

| Variable | Rôle |
|---|---|
| `DOSSIER_DONNEES` | Dossier de la machine monté sur `/data`. |
| `PORT_HOTE` | Port ouvert sur la machine. |
| `TUNNEL_TOKEN` | Jeton du tunnel Cloudflare intégré. Vide = tu peux le régler dans l'appli (Réglages). Rempli = il gagne sur le réglage de l'appli. Voir [cloudflare.md](cloudflare.md). |
| `TUNNEL_TOKEN_FILE` | Chemin d'un fichier qui contient le jeton (secrets Docker), à la place de `TUNNEL_TOKEN`. |
| `COMPOSE_PROFILES` | `captures` démarre aussi le service `rendu` (navigateur sans écran pour les captures). Avec `RENDER_URL=http://rendu:9222`. |
| `RENDER_URL` / `UPDATE_CHECK` | Transmis à l'appli (voir plus haut). |

## Commandes de secours

À lancer avec `docker exec -it agent-base-memory abm <commande>` :

| Commande | Rôle |
|---|---|
| `create-token "Nom" [read\|write]` | Crée un jeton (pris en compte sans redémarrer). |
| `list-tokens` | Liste les jetons. |
| `revoke-token <id>` | Révoque un jeton. |
| `reset-account` | Efface le compte (mot de passe + 2FA) en gardant notes et jetons. Redémarre ensuite le conteneur pour avoir un nouveau code d'installation. |
