# API REST

Base : `https://memoire.ton-domaine.fr/api/v1`. La description complète (OpenAPI 3.1) est servie à `/api/v1/openapi.json`, que tu peux ouvrir dans Swagger UI, Bruno, Postman ou donner à un agent.

## Authentification

Chaque requête envoie un jeton créé dans **Réglages → Jetons pour les agents** :

```
Authorization: Bearer abm_...
```

- Jeton **lecture** : toutes les routes `GET`.
- Jeton **écriture** : en plus, créer, modifier, déplacer, supprimer, envoyer des images.
- La gestion des jetons (`/tokens`) ne marche qu'avec la session web (toi, connecté avec ton 2FA).

Les chemins de notes sont relatifs au dossier des données, avec l'extension : `projets/Projet Grafana.md`. Encode les caractères spéciaux dans l'URL (`projets%2FProjet%20Grafana.md` ou `projets/Projet%20Grafana.md`).

## Routes

| Méthode et route | Rôle |
|---|---|
| `GET /status` | État : nombre de notes, fichiers, liens, numéro de révision (change à chaque modification). |
| `GET /notes?folder=&tag=` | Liste des notes (chemin, titre, tags, taille, date, version). |
| `GET /notes/{chemin}` | Une note : contenu, frontmatter, liens, rétroliens, images, version. En-tête `ETag` = version. Avec `Accept: text/markdown`, renvoie le Markdown brut. |
| `POST /notes` | Crée une note : `{ "path": "...", "content": "...", "overwrite": false }`. |
| `PUT /notes/{chemin}` | Crée ou remplace. Corps JSON `{ "content", "expected_version" }` ou Markdown brut (`Content-Type: text/markdown`) avec `If-Match: "version"`. |
| `POST /notes/{chemin}/append` | Ajoute à la fin : `{ "content", "heading" }` ou texte brut. |
| `POST /notes/{chemin}/move` | Déplace ou renomme : `{ "to": "nouveau/chemin.md", "update_links": true }`. |
| `DELETE /notes/{chemin}` | Supprime (option `If-Match`). |
| `GET /notes/{chemin}/backlinks` | Rétroliens avec la ligne du lien. |
| `GET /notes/{chemin}/history` | Historique git : auteur, date, message. |
| `GET /search?q=&tag=&folder=&limit=` | Recherche plein texte avec extraits. |
| `GET /graph?center=&depth=&unresolved=&tags=` | Nœuds et liens de la carte. |
| `GET /tags` | Tags et nombre de notes. |
| `GET /folders` | Dossiers. |
| `GET /images` | Images du dossier des données. |
| `POST /images?note={chemin}` | Envoie une image (voir plus bas). |
| `GET /files?kind=&folder=` | Fichiers qui ne sont pas des notes : documents, tableurs, code, Office, images. `kind` : `document`, `sheet`, `code`, `text`, `docx`, `xlsx`, `pptx`, `pdf`, `image`… |
| `GET /files/{chemin}` | Contenu d'un fichier texte (`.html`, `.csv`, `.txt`, code) avec sa version. 5 Mo au plus. |
| `PUT /files/{chemin}` | Crée ou remplace un fichier texte : `{ "content", "expected_version" }` ou texte brut avec `If-Match`. |
| `POST /files?path={chemin}` | Envoie un fichier en corps brut (ou JSON `{ "path", "data_base64" }`). Ne remplace jamais un fichier existant, sauf avec `&overwrite=true` : sinon le nom reçoit « (2) ». |
| `POST /files/{chemin}/move` | Déplace ou renomme : `{ "to": "dossier/nom.ext" }`. |
| `DELETE /files/{chemin}` | Supprime. |
| `GET /files/{chemin}/history` | Historique git du fichier. |

Routes réservées au compte administrateur (session web, pas les jetons d'agents, qui reçoivent `403`) :

| Méthode et route | Rôle |
|---|---|
| `GET /templates` | Structures de mémoire disponibles (id, arborescence). |
| `POST /templates/{id}/apply` | Ajoute les dossiers et notes de départ d'une structure : `{ "lang": "fr", "today": "2026-12-16" }`. Ne remplace rien. Renvoie `{ folders, files, skipped }`. Voir [premier-lancement.md](premier-lancement.md). |
| `GET /tunnel` | État du tunnel Cloudflare : `source` (`app`, `env` ou rien), `state` (`off`, `starting`, `connected`, `error`, `missing`, `external`), `available`. Le jeton n'est jamais renvoyé. |
| `PUT /tunnel` | Enregistre le jeton et lance le tunnel : `{ "token": "eyJ…" }`. `400` si le jeton n'a pas le bon format, `409` si `TUNNEL_TOKEN` est réglé dans le compose. |
| `DELETE /tunnel` | Arrête le tunnel et efface le jeton. |

Les fichiers bruts (images, PDF, Office…) se lisent à `/files/{chemin}` avec la session ou le jeton. Les présentations `.slides.md` sont des notes : elles passent par `/notes`. Détails des éditeurs : [editeurs.md](editeurs.md).

## Conflits entre agents

Chaque note a une `version` (empreinte de son contenu). Si tu envoies `expected_version` (ou `If-Match`) et que la note a changé depuis ta lecture, la réponse est **409** avec la version actuelle : relis, fusionne, renvoie. Sans version, l'écriture remplace la note.

## Envoyer une image

Deux façons :

```bash
# 1. corps brut
curl -X POST "https://memoire.ton-domaine.fr/api/v1/images?note=projets/Projet%20Grafana.md" \
  -H "Authorization: Bearer abm_..." -H "Content-Type: image/png" \
  -H "X-Filename: capture.png" --data-binary @capture.png

# 2. JSON base64 (pratique pour les agents)
curl -X POST "https://memoire.ton-domaine.fr/api/v1/images" \
  -H "Authorization: Bearer abm_..." -H "Content-Type: application/json" \
  -d '{"filename":"schema.svg","data_base64":"PHN2Zy...","note_path":"projets/Réseau du stage.md"}'
```

Réponse :

```json
{
  "path": "attachments/2026-12/capture-1a2b3c4d.png",
  "markdown": "![capture](../attachments/2026-12/capture-1a2b3c4d.png)",
  "wikiEmbed": "![[capture-1a2b3c4d.png]]",
  "url": "/files/attachments/2026-12/capture-1a2b3c4d.png"
}
```

Colle `markdown` ou `wikiEmbed` dans la note. Formats : png, jpg, gif, webp, avif, svg. Taille max : `MAX_IMAGE_MB` (10 Mo par défaut). Les SVG sont servis avec une politique de sécurité stricte (bac à sable) et nettoyés à l'affichage dans les notes : un script caché dedans ne s'exécute pas.

## Erreurs

Toujours en JSON : `{ "error": "code_court", "message": "Explication en français" }`.

| Code HTTP | Exemple |
|---|---|
| 400 | Chemin invalide, contenu vide, image illisible |
| 401 | Jeton absent ou révoqué |
| 403 | Jeton lecture sur une route d'écriture |
| 404 | Note introuvable |
| 409 | Conflit de version, note déjà existante |
| 413 | Requête trop grosse (le corps dépasse la limite) ; une image trop lourde renvoie 400 `too_large` |
| 429 | Trop d'essais de connexion |
