# API REST

Base : `https://memoire.ton-domaine.fr/api/v1`. La description complète (OpenAPI 3.1) est servie à `/api/v1/openapi.json`, que tu peux ouvrir dans Swagger UI, Bruno, Postman ou donner à un agent.

## Authentification

Chaque requête envoie un jeton créé dans **Réglages → Agents IA → Jetons API** :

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
| `GET /version` | Version installée, dernière version publiée et `update_available` (voir `UPDATE_CHECK`). |
| `POST /version/check` | Relance la recherche de mise à jour tout de suite (administrateur). |
| `GET /screenshot?path=&slide=&device=&width=&full_page=&theme=` | Capture PNG du rendu d'une note, d'une diapo, d'un document, d'une page web… `device` : `ordinateur`, `tablette` ou `telephone`. `503` si le service de rendu n'est pas activé (voir [captures.md](captures.md)). |
| `GET /render` | Le service de rendu est-il activé ; avec `?check=1`, répond-il (`reachable`). |
| `GET /status` | État : nombre de notes, fichiers, liens, numéro de révision (change à chaque modification). |
| `GET /notes?folder=&tag=` | Liste des notes (chemin, titre, tags, taille, date, version). |
| `GET /notes/{chemin}` | Une note : contenu, frontmatter, liens, rétroliens, images, version. En-tête `ETag` = version. Avec `Accept: text/markdown`, renvoie le Markdown brut. |
| `POST /notes` | Crée une note : `{ "path": "...", "content": "...", "overwrite": false }`. |
| `PUT /notes/{chemin}` | Crée ou remplace. Corps JSON `{ "content", "expected_version" }` ou Markdown brut (`Content-Type: text/markdown`) avec `If-Match: "version"`. v0.20 : avec un jeton, remplacer une note existante sans sa version donne `409 version_required` (ou passe `"overwrite": true` exprès). |
| `POST /notes/{chemin}/append` | Ajoute à la fin : `{ "content", "heading" }` ou texte brut. |
| `POST /notes/{chemin}/move` | Déplace ou renomme : `{ "to": "nouveau/chemin.md", "update_links": true }`. |
| `DELETE /notes/{chemin}` | Met la note à la corbeille (option `If-Match`). |
| `GET /notes/{chemin}/backlinks` | Rétroliens avec la ligne du lien. |
| `GET /notes/{chemin}/related?limit=` | Notes proches pas encore reliées (liens à proposer), avec les mots communs et le lien prêt à écrire. Sans IA. |
| `GET /notes/{chemin}/history` | Historique git : auteur, date, message. |
| `GET /search?q=&tag=&folder=&limit=` | Recherche plein texte avec extraits. |
| `GET /graph?center=&depth=&unresolved=&tags=` | Nœuds et liens de la carte. |
| `GET /tags` | Tags et nombre de notes. |
| `GET /folders` | Dossiers (y compris les dossiers vides). |
| `POST /folders` | Crée un dossier : `{ "path": "cours/réseau" }`. `201`, avec `created: false` s'il existait déjà. |
| `DELETE /folders/{chemin}` | Supprime un dossier **vide**. `409 folder_not_empty` s'il contient encore quelque chose, sauf avec `?all=1` : le dossier part entier à la corbeille. |
| `GET /images` | Images du dossier des données. |
| `POST /images?note={chemin}` | Envoie une image (voir plus bas). Avec `insert_into={chemin}` (et `slide=n`), l'image est placée directement dans la note, la diapo ou le document. |
| `GET /files?kind=&folder=` | Fichiers qui ne sont pas des notes : documents, tableurs, code, Office, images. `kind` : `document`, `sheet`, `code`, `text`, `docx`, `xlsx`, `pptx`, `pdf`, `image`… |
| `GET /files/{chemin}` | Contenu d'un fichier texte (`.html`, `.csv`, `.txt`, code) avec sa version. 5 Mo au plus. |
| `PUT /files/{chemin}` | Crée ou remplace un fichier texte : `{ "content", "expected_version" }` ou texte brut avec `If-Match`. Même règle de version avec un jeton (v0.20). |
| `GET /history/version?path=…&hash=…` | Contenu d'une version passée (hash de l'historique). |
| `GET /history/diff?path=…&hash=…` | Ce qui a changé entre cette version et aujourd'hui (format diff). |
| `POST /history/restore` | Remet une version passée : `{ "path", "hash", "expected_version" }`. Crée une nouvelle version. |
| `POST /files?path={chemin}` | Envoie un fichier en corps brut (ou JSON `{ "path", "data_base64" }`). Ne remplace jamais un fichier existant, sauf avec `&overwrite=true` : sinon le nom reçoit « (2) ». |
| `POST /files/{chemin}/move` | Déplace ou renomme : `{ "to": "dossier/nom.ext" }`. |
| `DELETE /files/{chemin}` | Met le fichier à la corbeille. |
| `GET /trash` | Contenu de la corbeille (id, ancien chemin, date, qui a supprimé, nombre d'éléments) et `days`, la durée avant vidage. |
| `POST /trash/{id}/restore` | Remet l'élément à son ancien chemin (ou « nom (2) » si le nom est repris). |
| `GET /files/{chemin}/history` | Historique git du fichier. |

Routes réservées au compte administrateur (session web, pas les jetons d'agents, qui reçoivent `403`) :

| Méthode et route | Rôle |
|---|---|
| `GET /templates` | Structures de mémoire disponibles (id, arborescence). |
| `POST /templates/{id}/apply` | Ajoute les dossiers et notes de départ d'une structure : `{ "lang": "fr", "today": "2026-12-16" }`. Ne remplace rien. Renvoie `{ folders, files, skipped }`. Voir [premier-lancement.md](premier-lancement.md). |
| `GET /tunnel` | État du tunnel Cloudflare : `source` (`app`, `env` ou rien), `state` (`off`, `starting`, `connected`, `error`, `missing`, `external`), `available`. Le jeton n'est jamais renvoyé. |
| `PUT /tunnel` | Enregistre le jeton et lance le tunnel : `{ "token": "eyJ…" }`. `400` si le jeton n'a pas le bon format, `409` si `TUNNEL_TOKEN` est réglé dans le compose. |
| `DELETE /tunnel` | Arrête le tunnel et efface le jeton. |
| `DELETE /trash/{id}` | Supprime définitivement un élément de la corbeille. |
| `DELETE /trash` | Vide la corbeille. |
| `GET /stats?days=7` | Requêtes API et MCP par jour (1 à 90 jours), par agent et par action, avec les erreurs. |
| `DELETE /stats` | Remet les statistiques à zéro. |

Routes de la session web seulement (les jetons d'agents reçoivent `403`) :

| Méthode et route | Rôle |
|---|---|
| `GET /api/auth/profile` | Les infos du profil de la personne connectée : `{ profile: { displayName, pronouns, job, location, website, bio, forAi, status, statusEmoji, interests, languages, banner, aiTone, aiLength, aiAddress, aiEmoji } }` (seulement les champs remplis). `banner` est une couleur `#rrggbb` ; `aiTone` vaut `familier`, `neutre` ou `pro`, `aiLength` `court` ou `detaille`, `aiAddress` `tu` ou `vous`, `aiEmoji` `oui` ou `non`. |
| `PUT /api/auth/profile` | Modifie une ou plusieurs infos : `{ "profile": { "job": "Développeur" } }`. Une valeur vide efface le champ. `400` pour un champ inconnu, trop long ou un site qui n'est pas une adresse web. Le chat de l'appli lit ces infos. |
| `POST /api/v1/ai/compact` | Résume une discussion trop longue : `{ messages: [{ role, content }] }` (au moins 2) → `{ summary, model, messages }`. Le chat de l'appli s'en sert pour « Compacter ». |
| `GET /api/v1/ai/auto-summary` | Réglages des résumés automatiques : `{ enabled, folders, pending, lastRun }`. |
| `PUT /api/v1/ai/auto-summary` | Change ces réglages : `{ enabled: true, folders: ["Voyages"] }`. |
| `POST /api/v1/ai/auto-summary/run` | Écrit tout de suite les résumés en attente (en bas de chaque note, entre `<!-- abm-resume -->` et `<!-- /abm-resume -->`) : `{ done: [chemins], left, errors }` (10 notes par appel, `limit` jusqu’à 50). |
| `POST /api/v1/feedback` | Avis sur l'appli : `{ "score": 0-10, "comment": "…" }` (un avis gardé par compte, le dernier compte). Visible dans Réglages › Stats. |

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

Colle `markdown` ou `wikiEmbed` dans la note, ou laisse l'API le faire : `insert_into` (note `.md`, présentation `.slides.md` avec `slide`, ou document `.html`) et `caption` facultative. La réponse contient alors `inserted`. Formats : png, jpg, gif, webp, avif, svg. Taille max : `MAX_IMAGE_MB` (10 Mo par défaut). Les SVG sont servis avec une politique de sécurité stricte (bac à sable) et nettoyés à l'affichage dans les notes : un script caché dedans ne s'exécute pas.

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
