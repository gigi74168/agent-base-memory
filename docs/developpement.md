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

## Thèmes

Sept thèmes, tous dans `public/css/themes.css` : `studio-clair`, `studio-sombre`, `obsidian`, `oled`, `galet`, `mistral-clair`, `mistral-sombre`. Un thème est un seul bloc de variables ; aucune autre feuille de style ne contient de couleur en dur ni de règle pour un thème précis. `test/v0185-themes.test.js` échoue si un thème oublie une variable, si une variable utilisée n'existe nulle part, si une couleur est écrite en dur ou si un texte passe sous 4,5:1 (3:1 pour un bord de champ, un interrupteur, une icône ou l'anneau de focus). `e2e/v0185-themes.spec.js` parcourt les écrans dans les sept thèmes et repère les surfaces et textes qui n'ont pas suivi (`SHOTS=dossier` garde les captures).

Quand tu ajoutes un élément, prends ses couleurs ici :

| Pour | Variables |
|---|---|
| Fonds | `--bg` (page), `--bg-2` (panneau), `--bg-3` (creux), `--surface` (carte, menu, fenêtre), `--hover` |
| Texte | `--text`, `--text-2` (secondaire), `--text-3` (discret), `--link` |
| Traits | `--border` (carte, séparateur : décoratif), `--border-strong` (bord d'un champ ou d'une case, 3:1 garanti), `--focus` |
| Accent, en fond plein | `--accent`, `--accent-2` (survol), `--accent-text` (texte posé dessus), `--accent-soft` (fond léger) |
| Accent, en texte, icône, trait, point ou barre | `--accent-ink`, jamais `--accent` : la couleur choisie dans Apparence peut être illisible sur le fond, celle-ci est corrigée |
| États | `--ok`, `--warn`, `--danger`, `--info`, et `--on-tone` pour le texte posé sur ces couleurs pleines |
| IA | `--ai` |
| Surface inversée (message, info-bulle) | `--ink`, `--on-ink` |
| Boutons, champs, pastilles | `--btn-*`, `--field-*`, `--chip-*` ; prends plutôt les classes `.btn`, `.input`, `.chip` |
| Élément choisi dans une liste | `--nav-on-bg`, `--nav-on-text`, `--nav-on-shadow` |
| Chat | `--bubble-bg`, `--bubble-text` |
| Formes | `--radius-s`, `--radius`, `--radius-l`, `--radius-ctl` (bouton, champ), `--shadow-s`, `--shadow`, `--shadow-l` |
| Écriture | `--font`, `--font-title`, `--font-mono`, `--title-weight`, `--label-font` |
| Code | `--code-bg` et `--syn-*` |
| Graphiques | `--cat-1` à `--cat-6` |
| Teinte calculée (initiales, sites) | `hsl(H var(--tint-bg))`, `hsl(H var(--tint-text))`, `hsl(H var(--tint-dot))` |
| Papier d'un document (toujours blanc) | `--paper`, `--on-paper`, `--paper-line` |

Pour une nuance, mélange : `color-mix(in srgb, var(--accent) 12%, transparent)`. Dans un canvas, lis la variable avec `getComputedStyle`.

Texte d'un état sur son propre fond teinté : `color-mix(in srgb, var(--ok) 75%, var(--text))`, sinon il passe sous 4,5:1.

`public/css/contrast.css`, chargée en dernier, gère ce que l'appareil demande : « plus de contraste » et les couleurs forcées de Windows. Là, ombres et dégradés disparaissent : si un état n'est montré que par une ombre ou un fond, ajoute-lui un trait dans ce fichier.

Pictogrammes en pixels (v0.21) : `ico()` pose deux dessins dans chaque icône, celui de Papicons et celui de `public/vendor/mistral-pictos.svg` (même nom) ; `swap(élément, id)` et `glyph(libellé)` (barres d'outils) font de même pour les autres dessins (`m-…`). Le thème choisit avec ses variables `--px-plain` / `--px-art` (`contents` ou `none`) et `--px-use-plain` / `--px-use-art` (`inline` ou `none`). Un nouveau dessin : son `<symbol>` dans le sprite, rien d'autre.

Ajouter un thème : son bloc complet dans `themes.css`, une ligne dans la liste de `public/js/theme-boot.js` (`barre` = son `--bg`, `relief` = son `--bg-3` ; la seule liste, le serveur et les outils MCP la lisent aussi), son nom et sa description dans les traductions. Retirer ou renommer un thème : ajoute son ancien nom à la table `ANCIENS` du même fichier. Le thème des nouveaux appareils est la constante `DEFAUT`.

## Publier une version

1. Mettre à jour `version` dans `package.json` et ajouter la section dans `CHANGELOG.md`.
2. Pousser sur `main`, attendre que les tests soient verts.
3. Sur GitHub : **Actions → Release → Run workflow** (laisser la version vide). Le workflow crée le tag `vX.Y.Z` sur `main`, publie l'image `ghcr.io/gigi74168/agent-base-memory` en `X.Y.Z`, `X.Y` et `latest` (amd64 et arm64), puis la release avec les notes du `CHANGELOG.md` et ces fichiers joints : `docker-compose.yml`, les variantes NAS (UGREEN, ZimaOS), `env.example`, le skill des agents en `.zip` et `SHA256SUMS.txt`.

Autre façon : pousser un tag `vX.Y.Z` (ou créer une release depuis l'interface GitHub) ; le même workflow complète la release. Pour une version déjà taguée, **Run workflow** avec ce numéro republie ses notes et ses fichiers.

Les images `latest` et `edge` suivent aussi `main` à chaque push (le workflow ne publie qu'après les tests de l'image).

**Visibilité de l'image.** Rendre le dépôt public ne rend pas l'image publique : sur GitHub, le paquet garde sa propre visibilité. À faire une fois par le propriétaire : profil GitHub → **Packages → agent-base-memory → Package settings → Danger Zone → Change visibility → Public**. Test sans compte : `docker logout ghcr.io && docker pull ghcr.io/gigi74168/agent-base-memory:latest`.

## Règles du projet

- Les notes restent de simples fichiers `.md` lisibles par n'importe quel éditeur.
- Pas de logo ni de fichier repris d'Obsidian ou d'un fournisseur d'IA : les thèmes reprennent seulement l'esprit des couleurs.
- Tout ce qui touche au téléphone est testé dans les tests navigateur.
