# Accès depuis Internet avec Cloudflare

Le plus simple et le plus sûr : **Cloudflare Tunnel**. Tu n'ouvres aucun port sur ta box, Cloudflare fournit le HTTPS, et tu peux ajouter **Cloudflare Access** pour une couche de protection en plus du 2FA de l'appli.

**Le tunnel est déjà dans l'image.** Le programme officiel `cloudflared` est inclus : tu n'as rien à installer, juste à donner ton jeton de tunnel. Sans jeton, il reste éteint et rien ne change.

L'appli est faite pour ça :

- elle lit `X-Forwarded-Proto` / `X-Forwarded-For` des proxys de ton réseau local (dont le tunnel intégré), donc le cookie de session passe en **`Secure`** tout seul en HTTPS et la limite d'essais voit la vraie adresse IP ;
- le serveur MCP répond en JSON simple, sans connexion longue : il passe sans souci dans le tunnel ;
- l'API et la connexion envoient `Cache-Control: no-store`, rien de privé n'est mis en cache par Cloudflare.
- les fichiers de l'interface envoient `Cache-Control: no-cache` : après une mise à jour, Cloudflare et le navigateur prennent tout de suite la nouvelle version.

## 1. Créer le tunnel et récupérer le jeton

1. Tableau de bord Cloudflare → **Networking → Tunnels** → **Create Tunnel**.
2. Donne un nom (ex. `nas`), puis **Create Tunnel** encore.
3. Sur l'écran **Setup Environment**, choisis **Docker**. Ne lance pas la commande affichée : copie seulement le **jeton**, la longue suite après `--token` (il commence par `eyJ`).

   Si tu l'as fermé : **Networking → Tunnels** → ton tunnel → onglet **Overview** → carte **Tunnel token** → affiche-le et copie-le.

## 2. Donner le jeton à l'appli

### Le plus simple : dans l'appli (v0.3)

Colle le jeton à la dernière étape du premier lancement, ou plus tard dans **Réglages → Accès depuis Internet (Cloudflare)**, puis **Enregistrer**. La commande entière (`cloudflared service install eyJ…`) marche aussi : l'appli garde seulement le jeton.

- Le jeton est rangé dans le dossier des données, dans `.agent-base-memory/tunnel.token`, lisible par toi seul (droits `600`). L'appli ne le réaffiche jamais.
- L'état s'affiche en direct : *Connexion à Cloudflare…*, puis *Connecté à Cloudflare*. Si Cloudflare refuse le jeton, l'appli le dit.
- **Arrêter le tunnel** coupe le tunnel et efface le jeton. Seul le compte administrateur voit ce réglage, pas les jetons d'agents.

Si `TUNNEL_TOKEN` est aussi rempli dans le compose, c'est lui qui gagne : l'appli l'affiche et ne propose pas de le changer.

### Ou : dans le docker compose

Dans le fichier `.env` à côté de `docker-compose.yml` :

```ini
TUNNEL_TOKEN=eyJ...ton-jeton...
PUBLIC_URL=https://memoire.ton-domaine.fr
```

Puis relance :

```bash
docker compose up -d
docker compose logs memory   # tu dois voir « [tunnel] démarrage de Cloudflare Tunnel »
```

Selon ton gestionnaire Docker :

| Gestionnaire | Où mettre le jeton |
|---|---|
| Ligne de commande, Dockge | Dans `.env` (Dockge : la case `.env` sous le compose), comme ci-dessus. |
| Portainer | *Stack → Environment variables* : `TUNNEL_TOKEN`. |
| NAS UGREEN, ZimaOS | Dans la ligne `TUNNEL_TOKEN: ""` de [`compose/ugreen.yml`](../compose/ugreen.yml) ou [`compose/zimaos.yml`](../compose/zimaos.yml), entre les guillemets. Ne partage plus ce fichier ensuite. |

Puis redéploie le projet ou la pile.

`PUBLIC_URL` sert à afficher les bonnes adresses MCP et API dans les réglages.

Le tunnel tourne dans le même conteneur que l'appli, avec ton utilisateur (`PUID`/`PGID`). S'il s'arrête (coupure Internet, jeton refusé), il redémarre tout seul toutes les 10 secondes. L'appli ne voit pas le jeton, et il n'apparaît ni dans les journaux ni dans la liste des processus.

## 3. Relier ton adresse à l'appli

Dans **Networking → Tunnels** → ton tunnel :

1. Sous **Routes**, **Add route** → **Published application**.
2. **Hostname** : sous-domaine `memoire`, domaine `ton-domaine.fr`.
3. **Service URL** : `http://127.0.0.1:3000` (le tunnel est dans le conteneur, donc l'appli est « à côté »).
4. **Add route**. Cloudflare crée l'enregistrement DNS tout seul.

Si tu as changé `PORT` dans la config, remplace `3000` par ce port.

## 4. Garder le jeton secret

Le jeton suffit pour faire passer ton tunnel par n'importe quelle machine. Traite-le comme un mot de passe :

- mets-le **seulement** dans `.env`, jamais dans `docker-compose.yml` si tu le partages ou le mets sur GitHub ;
- protège le fichier : `chmod 600 .env` ;
- ne le colle pas dans une capture d'écran, un ticket ou une discussion.

Attention : quelqu'un qui a accès à Docker sur ton NAS peut le lire avec `docker inspect`. Garde l'accès SSH et Docker du NAS pour toi.

**Variante avec un fichier** (secrets Docker) : à la place de `TUNNEL_TOKEN`, mets le jeton dans un fichier et donne son chemin dans `TUNNEL_TOKEN_FILE`.

## 5. Régénérer le jeton s'il a fuité

1. **Networking → Tunnels** → ton tunnel → onglet **Overview** → carte **Tunnel token** → **Rotate token**.
2. Coche **Also disconnect existing replicas** (ça coupe aussi la personne qui aurait l'ancien jeton), puis **Rotate token**.
3. Copie le nouveau jeton, remplace-le dans `.env`, puis `docker compose up -d`.

Entre l'étape 2 et l'étape 3, ton adresse ne répond plus : c'est normal.

## Garder un cloudflared séparé

Si tu as déjà `cloudflared` ailleurs (autre conteneur, appli du NAS), laisse `TUNNEL_TOKEN` vide et pointe ta route vers `http://IP-DU-NAS:3000`.

## 6. Protéger avec Cloudflare Access (conseillé)

Access demande une connexion Cloudflare (code par mail, Google…) **avant** d'arriver sur l'appli. Mais un agent IA ne sait pas faire cette connexion. Il faut donc laisser passer les chemins des agents, qui restent protégés par leurs jetons :

1. **Zero Trust → Accès → Applications → Ajouter → Auto-hébergée**, domaine `memoire.ton-domaine.fr`, politique **Autoriser** ton adresse mail.
2. Ajoute une **deuxième application** sur le même domaine avec les chemins `mcp`, `mcp/*`, `api/v1/*`, `oauth/register`, `oauth/token` et `.well-known/*`, et une politique d'action **Contourner (Bypass)** pour *Tout le monde*.

Résultat :

| Chemin | Qui peut entrer |
|---|---|
| `/`, `/note/…`, `/api/auth/…`, `/files/…` | Toi, après Access **et** mot de passe + 2FA |
| `/mcp`, `/mcp/<jeton>` | Les agents avec un jeton valide |
| `/api/v1/…` | Les agents avec un jeton valide |
| `/oauth/register`, `/oauth/token`, `/.well-known/…` | Les clients MCP qui se connectent par la page de validation : ils n'obtiennent un jeton qu'après ton clic sur **Autoriser** |
| `/oauth/authorize` (la page de validation) | Toi, après Access **et** mot de passe + 2FA |

**Variante plus stricte** : au lieu du *Bypass*, utilise des **jetons de service** Access (*Accès → Authentification de service*) avec la politique *Service Auth*. L'agent doit alors envoyer en plus les en-têtes `CF-Access-Client-Id` et `CF-Access-Client-Secret`. Ça marche avec les clients qui acceptent des en-têtes perso (Claude Code, Claude Desktop via `mcp-remote`, Open WebUI, scripts), mais pas avec le connecteur web de claude.ai ni celui de ChatGPT.

## 7. Réglages Cloudflare à vérifier

| Réglage | Valeur conseillée | Pourquoi |
|---|---|---|
| SSL/TLS | **Complet** (le tunnel s'en charge) | HTTPS de bout en bout |
| Toujours utiliser HTTPS | Activé | Le cookie de session est `Secure` |
| Rocket Loader, Email obfuscation | **Désactivés** | Ils modifient le JavaScript et cassent l'interface |
| Taille d'envoi | 100 Mo max (offre gratuite) | Bien au-dessus de `MAX_IMAGE_MB=10` |
| Délai de réponse | 100 s (fixe) | Les requêtes de l'appli durent moins d'une seconde |
| Bot Fight Mode | Désactivé, ou exclure `/mcp` et `/api/v1` | Sinon les agents peuvent être bloqués |

## 8. Autres reverse proxys

Même principe avec Nginx Proxy Manager, Traefik ou Caddy : transmets `X-Forwarded-Proto` et `X-Forwarded-For`. Par défaut l'appli fait confiance aux proxys du réseau local. Si ton proxy est ailleurs, règle `TRUST_PROXY` (voir [configuration.md](configuration.md)).

## Ce qui n'a pas été testé en vrai

Les tests automatiques simulent le proxy (en-têtes `X-Forwarded-*`) et vérifient que le tunnel intégré démarre avec un jeton, reste caché à l'appli et éteint sans jeton. Mais le tunnel et Access n'ont pas pu être testés avec un vrai compte Cloudflare. Si quelque chose coince, ouvre une issue avec les logs du conteneur.
