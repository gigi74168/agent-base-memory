# Développement et tests

## Lancer en local

```bash
npm ci
DATA_DIR=./data-dev SETUP_TOKEN=dev npm run dev   # http://localhost:3000, code d'installation : dev
```

Pas de build : le serveur est en Node 22 (ESM, Express), l'interface en JavaScript sans framework dans `public/`.

```
src/        serveur : notes (store.js), liens (markdown.js), git, auth + 2FA, API, MCP
public/     interface : app.js, md.js (rendu Markdown), thèmes, icônes Papicons, logo
test/       tests unitaires et HTTP (node --test)
e2e/        tests navigateur (Playwright) : ordi, iPhone (WebKit), Android (Chromium)
docker/     script de démarrage du conteneur (PUID/PGID)
scripts/    icônes, test de fumée de l'image Docker
```

## Tests

| Commande | Ce qui est testé |
|---|---|
| `npm test` | Notes, liens, rétroliens, conflits de version, git, images, 2FA, sessions, CSRF, proxy Cloudflare, API, MCP. |
| `npm run test:e2e` | L'interface dans 3 navigateurs : ordi (1440×900), iPhone 14 (WebKit), Pixel 7 (Chromium). Navigation, édition, `[[` auto-complétion, cases à cocher, envoi d'image, recherche, carte, thèmes, jetons, conflit, barre du bas, tiroir, taille des zones tactiles (44 px). |
| `npm run test:e2e:docker` | Pareil, dans l'image officielle Playwright (si les navigateurs ne s'installent pas sur ta machine). |
| `npm run screenshots` | Refait les captures du README (`docs/screenshots`). |
| `npm run demo` | Refait la vidéo du README avec son curseur (`docs/demo/demo.gif`). Il faut ffmpeg. |
| `scripts/docker-smoke.sh <image>` | Lance l'image comme sur un NAS (root + PUID/PGID, lecture seule) et vérifie API, MCP, images, git, healthcheck. |

Les tests navigateur tournent **à chaque push et chaque pull request** (GitHub Actions, workflow *Tests*). L'image Docker est construite et testée à chaque fois aussi (workflow *Image Docker*).

## Publier une version

1. Mettre à jour `version` dans `package.json` et ajouter la section dans `CHANGELOG.md`.
2. Pousser sur `main`, attendre que les tests soient verts.
3. Sur GitHub : **Actions → Release → Run workflow** (laisser la version vide). Le workflow crée le tag `vX.Y.Z` sur `main`, publie l'image `ghcr.io/gigi74168/agent-base-memory` en `X.Y.Z`, `X.Y` et `latest` (amd64 et arm64), puis la release avec les notes du `CHANGELOG.md` et ces fichiers joints : `docker-compose.yml`, les variantes NAS (UGREEN, ZimaOS), `env.example`, le skill des agents en `.zip` et `SHA256SUMS.txt`.

Autre façon : pousser un tag `vX.Y.Z` (ou créer une release depuis l'interface GitHub) ; le même workflow complète la release. Pour une version déjà taguée, **Run workflow** avec ce numéro republie ses notes et ses fichiers.

Les images `latest` et `edge` suivent aussi `main` à chaque push (le workflow ne publie qu'après les tests de l'image).

**Visibilité de l'image.** Rendre le dépôt public ne rend pas l'image publique : sur GitHub, le paquet garde sa propre visibilité. À faire une fois par le propriétaire : profil GitHub → **Packages → agent-base-memory → Package settings → Danger Zone → Change visibility → Public**. Test sans compte : `docker logout ghcr.io && docker pull ghcr.io/gigi74168/agent-base-memory:latest`.

## Règles du projet

- Les notes restent de simples fichiers `.md` lisibles par n'importe quel éditeur.
- Pas de logo ni de fichier repris d'Obsidian, de GitHub ou d'un fournisseur d'IA : les thèmes reprennent seulement l'esprit des couleurs.
- Tout ce qui touche au téléphone est testé dans les tests navigateur.
