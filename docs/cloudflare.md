# Accès depuis Internet avec Cloudflare

Le plus simple et le plus sûr : **Cloudflare Tunnel**. Tu n'ouvres aucun port sur ta box, Cloudflare fournit le HTTPS, et tu peux ajouter **Cloudflare Access** pour une couche de protection en plus du 2FA de l'appli.

L'appli est faite pour ça :

- elle lit `X-Forwarded-Proto` / `X-Forwarded-For` des proxys de ton réseau local (dont le conteneur `cloudflared`), donc le cookie de session passe en **`Secure`** tout seul en HTTPS et la limite d'essais voit la vraie adresse IP ;
- le serveur MCP répond en JSON simple, sans connexion longue : il passe sans souci dans le tunnel ;
- l'API et la connexion envoient `Cache-Control: no-store`, rien de privé n'est mis en cache par Cloudflare.

## 1. Créer le tunnel

1. Tableau de bord Cloudflare → **Zero Trust → Réseaux → Tunnels → Créer un tunnel** → type *Cloudflared*.
2. Donne un nom (ex. `nas`), puis copie le **jeton** affiché dans la commande d'installation (la longue suite après `--token`).
3. Dans ton `.env` :

   ```ini
   TUNNEL_TOKEN=le-jeton-copié
   PUBLIC_URL=https://memoire.ton-domaine.fr
   ```
4. Démarre avec le profil Cloudflare :

   ```bash
   docker compose --profile cloudflare up -d
   ```
5. Dans le tunnel → **Nom d'hôte public → Ajouter** :
   - Sous-domaine : `memoire`, domaine : `ton-domaine.fr`
   - Type : `HTTP`, URL : `memory:3000` (le nom du service dans le compose)

   Si `cloudflared` tourne ailleurs (autre machine, appli du NAS), mets plutôt `IP-DU-NAS:3000`.

`PUBLIC_URL` sert à afficher les bonnes adresses MCP et API dans les réglages.

## 2. Protéger avec Cloudflare Access (conseillé)

Access demande une connexion Cloudflare (code par mail, Google…) **avant** d'arriver sur l'appli. Mais un agent IA ne sait pas faire cette connexion. Il faut donc laisser passer les chemins des agents, qui restent protégés par leurs jetons :

1. **Zero Trust → Accès → Applications → Ajouter → Auto-hébergée**, domaine `memoire.ton-domaine.fr`, politique **Autoriser** ton adresse mail.
2. Ajoute une **deuxième application** sur le même domaine avec les chemins `mcp`, `mcp/*` et `api/v1/*`, et une politique d'action **Contourner (Bypass)** pour *Tout le monde*.

Résultat :

| Chemin | Qui peut entrer |
|---|---|
| `/`, `/note/…`, `/api/auth/…`, `/files/…` | Toi, après Access **et** mot de passe + 2FA |
| `/mcp`, `/mcp/<jeton>` | Les agents avec un jeton valide |
| `/api/v1/…` | Les agents avec un jeton valide |

**Variante plus stricte** : au lieu du *Bypass*, utilise des **jetons de service** Access (*Accès → Authentification de service*) avec la politique *Service Auth*. L'agent doit alors envoyer en plus les en-têtes `CF-Access-Client-Id` et `CF-Access-Client-Secret`. Ça marche avec les clients qui acceptent des en-têtes perso (Claude Code, Claude Desktop via `mcp-remote`, Open WebUI, scripts), mais pas avec le connecteur web de claude.ai ni celui de ChatGPT.

## 3. Réglages Cloudflare à vérifier

| Réglage | Valeur conseillée | Pourquoi |
|---|---|---|
| SSL/TLS | **Complet** (le tunnel s'en charge) | HTTPS de bout en bout |
| Toujours utiliser HTTPS | Activé | Le cookie de session est `Secure` |
| Rocket Loader, Email obfuscation | **Désactivés** | Ils modifient le JavaScript et cassent l'interface |
| Taille d'envoi | 100 Mo max (offre gratuite) | Bien au-dessus de `MAX_IMAGE_MB=10` |
| Délai de réponse | 100 s (fixe) | Les requêtes de l'appli durent moins d'une seconde |
| Bot Fight Mode | Désactivé, ou exclure `/mcp` et `/api/v1` | Sinon les agents peuvent être bloqués |

## 4. Autres reverse proxys

Même principe avec Nginx Proxy Manager, Traefik ou Caddy : transmets `X-Forwarded-Proto` et `X-Forwarded-For`. Par défaut l'appli fait confiance aux proxys du réseau local. Si ton proxy est ailleurs, règle `TRUST_PROXY` (voir [configuration.md](configuration.md)).

## Ce qui n'a pas été testé en vrai

Les tests automatiques simulent le proxy (en-têtes `X-Forwarded-*`), mais le tunnel et Access eux-mêmes n'ont pas pu être testés sur un vrai compte Cloudflare. Si quelque chose coince, ouvre une issue avec les logs du conteneur.
