# Captures d'écran pour les agents

Un agent qui écrit une présentation ou une page ne voit que du texte. Avec le service facultatif **rendu**, il peut demander une **image du résultat** (outil MCP `screenshot`, ou `GET /api/v1/screenshot`) et corriger ce qui dépasse, ce qui est illisible ou mal aligné.

Le service « rendu » est un navigateur sans écran ([chromedp/headless-shell](https://github.com/chromedp/docker-headless-shell), environ 150 Mo d'image, 200 à 400 Mo de mémoire pendant une capture). Il est **coupé par défaut** : sans lui, tout le reste marche, et l'outil `screenshot` répond simplement que les captures ne sont pas activées.

## L'activer

### Avec `docker-compose.yml` et `.env`

Dans le fichier `.env` à côté du compose, enlève les `#` de ces deux lignes :

```bash
COMPOSE_PROFILES=captures
RENDER_URL=http://rendu:9222
```

Puis :

```bash
docker compose up -d
```

Le conteneur `agent-base-memory-rendu` démarre à côté de l'appli.

### Avec `compose/ugreen.yml` ou `compose/zimaos.yml`

1. Mets `RENDER_URL: "http://rendu:9222"` dans le bloc `environment` de l'appli.
2. Enlève les `#` du bloc `rendu:` en bas du fichier.
3. Redéploie le projet.

### Vérifier

Dans l'appli, **Réglages → Agents IA → Captures d'écran** indique si elles sont actives ; le bouton **Tester** vérifie que le navigateur de rendu répond (badge **prêtes**, ou **ne répond pas** si le conteneur `rendu` est arrêté). Par l'API : `GET /api/v1/render` répond `{ "enabled": true }`, et `GET /api/v1/render?check=1` ajoute `"reachable": true` ou `false`.

## Ce que l'agent peut demander

| Paramètre | Rôle |
|---|---|
| `path` | Note, présentation, document `.html`, page web, tableur, modèle 3D… |
| `slide` | Une seule diapo d'une présentation (1 = la première). Sans lui : toutes les diapos visibles à la suite. |
| `device` | `ordinateur` (1280 px, par défaut), `tablette` ou `telephone`. |
| `width` | Largeur exacte en pixels (320 à 2560), à la place de `device`. |
| `full_page` | Toute la hauteur (par défaut) ou seulement le premier écran. |
| `theme` | Thème à utiliser pour la capture (`studio-clair`, `studio-sombre`, `obsidian`, `oled`, `galet`). Sans lui : le thème par défaut. Un nom d'avant la v0.18.5 (`paul`, `basique`, `github`…) donne le thème le plus proche. |

```bash
curl -H "Authorization: Bearer abm_..." \
  "https://memoire.ton-domaine.fr/api/v1/screenshot?path=cours/oral.slides.md&slide=2" -o diapo2.png
```

## Avec l'assistant de code

L'[assistant de code](editeurs.md#assistant-de-code) regarde l'aperçu de ses pages même sans ce service. S'il est activé et que le modèle accepte les images, il reçoit en plus des captures de sa version de travail, avant qu'elle soit enregistrée. La page est servie par une adresse à jeton secret, valable une minute et quelques lectures, sans session, dans un cadre isolé.

## Sécurité

- Le service « rendu » n'ouvre **aucun port** vers l'extérieur : seule l'appli lui parle, sur le réseau interne du compose.
- Pour chaque capture, l'appli crée une session de rendu **en lecture seule** et de courte durée. Elle ne peut rien modifier, ne donne pas accès aux réglages, et ne sert à rien en dehors du navigateur de rendu.
- Un jeton en lecture seule suffit pour demander une capture.

## Variables

| Variable | Rôle |
|---|---|
| `RENDER_URL` | Adresse du service de rendu, `http://rendu:9222`. Vide = captures coupées. |
| `RENDER_APP_URL` | Adresse où le navigateur de rendu joint l'appli. Par défaut `http://memory:3000` ; à changer seulement si le service de l'appli porte un autre nom dans ton compose. |
| `COMPOSE_PROFILES` | `captures` démarre le service `rendu` avec `docker-compose.yml`. |

## Si ça ne marche pas

| Message | Cause |
|---|---|
| « Les captures d'écran ne sont pas activées » | `RENDER_URL` est vide : voir plus haut. |
| « service de rendu injoignable » ou délai dépassé | Le conteneur `agent-base-memory-rendu` n'est pas démarré (`docker ps`), ou il n'est pas dans le même compose que l'appli. |
| Page blanche ou « connexion requise » sur l'image | Le service de l'appli ne s'appelle pas `memory` : règle `RENDER_APP_URL` (ex. `http://agent-base-memory:3000`). |
| Le conteneur s'arrête tout seul | Pas assez de mémoire : il lui faut environ 400 Mo pendant une capture. |
