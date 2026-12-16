# Sécurité

## Ce qui protège ta base

**Connexion web**
- Mot de passe (10 caractères min.) haché avec **scrypt**, jamais stocké en clair.
- **2FA obligatoire** : code TOTP à 6 chiffres (RFC 6238), un code déjà utilisé est refusé (pas de rejeu).
- Le premier compte ne peut être créé qu'avec le **code d'installation** affiché dans les logs.
- Limite d'essais : 8 tentatives ratées par adresse IP en 15 minutes, et une limite globale.
- Session dans un cookie signé (HMAC) `HttpOnly`, `SameSite=Lax`, `Secure` en HTTPS. « Déconnecter partout » invalide toutes les sessions d'un coup, tout comme un changement de mot de passe.
- Toute action d'écriture faite depuis le navigateur exige un en-tête spécial : un autre site ne peut pas agir à ta place (protection CSRF).

**Agents**
- Un jeton par agent, **lecture** ou **écriture**, révocable à tout moment. Seule son empreinte SHA-256 est stockée.
- Les jetons ne peuvent pas gérer les autres jetons ni le compte.
- Chaque écriture est signée dans git avec le nom du jeton.
- Connexion d'un client MCP par la page de validation (OAuth 2.1) : rien ne se passe sans ta connexion (mot de passe + 2FA) **et** ton clic sur **Autoriser**. PKCE obligatoire, code à usage unique valable 5 minutes, adresses de retour vérifiées (https, `localhost` ou appli), formulaire signé contre le CSRF, jeton révocable dans les réglages comme les autres.

**Contenu**
- Le Markdown est affiché après nettoyage (DOMPurify) : pas de script, pas d'`<iframe>`, pas de formulaire. Le SVG est autorisé mais nettoyé.
- Politique de sécurité du contenu stricte (pas de script externe ni en ligne) et en-têtes `nosniff`, `X-Frame-Options`, `Referrer-Policy`.
- Les fichiers du dossier (`/files/…`) sont servis dans un bac à sable : un SVG ou un HTML piégé ne peut pas lire ta session.
- Impossible de sortir du dossier des données (`../`), les dossiers cachés (`.git`, `.agent-base-memory`) ne sont pas servis.

**Conteneur**
- Tourne avec ton utilisateur (PUID/PGID), jamais en root une fois démarré.
- Système de fichiers en lecture seule (`read_only`), `no-new-privileges`, limite mémoire, `tini` pour un arrêt propre.
- Image minimale (Node 22 Alpine, sans npm), healthcheck intégré.

## Bonnes pratiques

- Ne publie pas le port 3000 directement sur Internet : passe par Cloudflare Tunnel (voir [cloudflare.md](cloudflare.md)) ou un VPN (Tailscale, WireGuard).
- Le jeton du tunnel Cloudflare est un secret : garde-le dans `.env` (`chmod 600 .env`) et régénère-le s'il a fuité (voir [cloudflare.md](cloudflare.md#5-régénérer-le-jeton-sil-a-fuité)).
- Garde la **clé 2FA** affichée à l'installation dans ton gestionnaire de mots de passe.
- Préfère l'en-tête `Authorization` à l'adresse `/mcp/<jeton>` quand le client le permet, et coupe-la (`MCP_TOKEN_IN_URL=false`) si tu ne t'en sers pas.
- Sauvegarde le dossier des données, mais protège la sauvegarde : `auth.json` contient le secret 2FA.
- Mets à jour l'image régulièrement (`docker compose pull`).

## Signaler un problème

Ne l'écris pas dans une issue publique : utilise **Security → Report a vulnerability** sur la page du dépôt (signalement privé). Détails dans [SECURITY.md](../SECURITY.md).
