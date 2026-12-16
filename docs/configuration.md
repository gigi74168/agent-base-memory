# Configuration

Tout se règle par variables d'environnement (dans `docker-compose.yml` ou `.env`).

## Docker

| Variable | Défaut | Rôle |
|---|---|---|
| `VERSION` | `latest` | Étiquette de l'image dans `docker-compose.yml` : `latest` ou un numéro comme `0.3.0` (voir [installation](installation-nas.md#image)). |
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
| `ATTACHMENTS_DIR` | `attachments` | Dossier des images envoyées (rangées par mois). |
| `SESSION_DAYS` | `30` | Durée de la connexion web. |
| `MCP_TOKEN_IN_URL` | `true` | Autorise l'adresse `/mcp/<jeton>` (pour les connecteurs qui n'acceptent pas d'en-tête). |
| `TRUST_PROXY` | réseau local | Proxys de confiance pour `X-Forwarded-*`. Par défaut : boucle locale et adresses privées (cloudflared, Nginx Proxy Manager… sur le même réseau). Un nombre (`1`) = nombre de proxys devant l'appli. `false` = aucun. |
| `COOKIE_SECURE` | `auto` | `auto` : cookie `Secure` dès que la requête arrive en HTTPS. `true` / `false` pour forcer. |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error`. |
| `CLOUDFLARED_BIN` | `cloudflared` | Programme lancé pour le tunnel réglé dans l'appli. Déjà dans l'image Docker. |

## Compose (`.env`)

| Variable | Rôle |
|---|---|
| `DOSSIER_DONNEES` | Dossier de la machine monté sur `/data`. |
| `PORT_HOTE` | Port ouvert sur la machine. |
| `TUNNEL_TOKEN` | Jeton du tunnel Cloudflare intégré. Vide = tu peux le régler dans l'appli (Réglages). Rempli = il gagne sur le réglage de l'appli. Voir [cloudflare.md](cloudflare.md). |
| `TUNNEL_TOKEN_FILE` | Chemin d'un fichier qui contient le jeton (secrets Docker), à la place de `TUNNEL_TOKEN`. |

## Commandes de secours

À lancer avec `docker exec -it agent-base-memory abm <commande>` :

| Commande | Rôle |
|---|---|
| `create-token "Nom" [read\|write]` | Crée un jeton (pris en compte sans redémarrer). |
| `list-tokens` | Liste les jetons. |
| `revoke-token <id>` | Révoque un jeton. |
| `reset-account` | Efface le compte (mot de passe + 2FA) en gardant notes et jetons. Redémarre ensuite le conteneur pour avoir un nouveau code d'installation. |
