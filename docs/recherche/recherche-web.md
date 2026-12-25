# Recherche : la recherche web de l'IA

Ce que d'autres projets font, ce qu'on en a gardé pour la v0.18.5, et ce qu'on a écarté. Les idées sont reprises, pas le code (SearXNG est sous AGPL, Open WebUI a sa propre licence). Sources lues en décembre 2026.

## Ce qu'on a lu

| Projet | Fichiers | À retenir |
|---|---|---|
| [SearXNG](https://github.com/searxng/searxng) | [`results.py`](https://github.com/searxng/searxng/blob/master/searx/results.py), [`webapp.py`](https://github.com/searxng/searxng/blob/master/searx/webapp.py), [`limiter.py`](https://github.com/searxng/searxng/blob/master/searx/limiter.py), [`limiter.toml`](https://github.com/searxng/searxng/blob/master/searx/limiter.toml), [`botdetection/`](https://github.com/searxng/searxng/tree/master/searx/botdetection), [`query.py`](https://github.com/searxng/searxng/blob/master/searx/query.py), [API](https://docs.searxng.org/dev/search_api.html) | Voir plus bas. |
| [Open WebUI](https://github.com/open-webui/open-webui) | [`retrieval/web/searxng.py`](https://github.com/open-webui/open-webui/blob/main/backend/open_webui/retrieval/web/searxng.py), [`retrieval/web/utils.py`](https://github.com/open-webui/open-webui/blob/main/backend/open_webui/retrieval/web/utils.py), [`tools/builtin.py`](https://github.com/open-webui/open-webui/blob/main/backend/open_webui/tools/builtin.py), [`utils/middleware.py`](https://github.com/open-webui/open-webui/blob/main/backend/open_webui/utils/middleware.py), [`config.py`](https://github.com/open-webui/open-webui/blob/main/backend/open_webui/config.py) | Écrit 1 à 3 recherches à partir des derniers messages et de la date, lit d'office les pages trouvées, vérifie l'adresse IP au moment de la connexion. Le texte des pages garde menus et pieds de page. |
| [LibreChat](https://github.com/danny-avila/LibreChat) | paquet npm `@librechat/agents` 4.2.41, `src/tools/search/` | Extraits reclassés par un service (Jina, Cohere), élargis jusqu'à une fin de phrase. Budget de texte lié au contexte du modèle. |
| [Vane (ex-Perplexica)](https://github.com/ItzCrazyKns/Vane) | [`searxng.ts`](https://github.com/ItzCrazyKns/Vane/blob/master/src/lib/searxng.ts), [`prompts/search/`](https://github.com/ItzCrazyKns/Vane/tree/master/src/lib/prompts/search) | Réécrit « et pour lui ? » en question complète avant de chercher. |
| [gpt-researcher](https://github.com/assafelovic/gpt-researcher) | paquet PyPI 0.17.0, `context/lexical.py`, `compression.py` | Classe les passages par mots (BM25), sans modèle d'embeddings. |
| [Readability](https://github.com/mozilla/readability) | paquet npm 0.6.0 | Densité de liens, tableau de données ou de mise en page, second essai moins strict. |
| [trafilatura](https://github.com/adbar/trafilatura), [htmldate](https://github.com/adbar/htmldate) | paquets PyPI 2.4.0 et 1.11.0 | Retire les commentaires, trouve les dates écrites en toutes lettres, essaie l'UTF-8 avant de deviner l'encodage. |
| [Tavily](https://docs.tavily.com/documentation/api-reference/endpoint/search) | [mode sans clé](https://docs.tavily.com/documentation/keyless), paquet npm `@tavily/core` | L'en-tête `X-Tavily-Access-Mode: keyless` est officiel. La date ne vient que si on la demande. |

**Ajouté en v0.18.6 : [Keenable](https://docs.keenable.ai/api-reference/search.md).** `POST /v1/search` avec `X-API-Key`, ou `/v1/search/public` sans clé avec `X-Keenable-Title` (nom de l'appli, sinon 400). Ses « cartes » sont coupées (`disable_cards`) : leur adresse expire au bout d'un jour, la source serait morte. `published_after` écarte les pages sans date.

## Ce que dit le code de SearXNG

- Sans `json` dans `search.formats`, il répond **403**. C'est le réglage d'origine.
- Son limiteur répond **429** à qui n'envoie pas `Accept: text/html`, une langue et une compression. Notre ancienne version, avec `Accept: application/json`, était donc toujours bloquée.
- Même poliment, il n'accorde que **4 demandes JSON par heure et par adresse**. Seuls `pass_ip` ou `limiter: false` lèvent cette limite.
- Score = produit des poids des moteurs × nombre de places obtenues, puis somme de ce poids divisé par chaque place. Le JSON est ensuite regroupé par genre : il faut **retrier par score**.
- La réponse porte aussi des fiches, des réponses directes, des corrections et la liste des moteurs en panne.
- `!`, `:` et `<` en début de mot sont des commandes (`!g`, `:fr`, `<3`). Une question qui en contient change de moteur ou de langue.

## Gardé

- **SearXNG** : en-têtes acceptés par le limiteur, tri par score, fiches et réponses directes données à l'IA, commandes retirées des recherches, actualités ajoutées pour ce qui est récent, second essai dans toutes les langues quand il n'y a presque rien.
- **« Tester la recherche »** donne la cause et la solution : `json` absent, limiteur, proxy devant, mauvaise adresse, moteurs en panne.
- **Pages lues d'office** avec le bouton Web : 1, 2 ou 3 selon l'effort (une par site, 8 secondes au plus). Les petits modèles ouvrent rarement une page d'eux-mêmes.
- **Recherches écrites avec la discussion**, pour comprendre « et l'an dernier ? ».
- **Texte adapté au contexte** réel du modèle quand le fournisseur le donne. Sinon, plafonds de l'effort.
- **Passages choisis par mots** (accents et pluriels ignorés), sans second modèle à installer.
- **Pages** : tableaux gardés ligne par ligne, code sans numéros de ligne, prix des fiches produit, commentaires et colonnes de liens retirés, vieux encodages français, dates écrites en toutes lettres.
- **Adresses privées** : permises pour ton SearXNG, jamais pour une page ouverte par l'IA.

## Écarté

- **Embeddings et reclassement par un service** : un modèle ou une clé de plus, et tes questions envoyées ailleurs.
- **Imiter un navigateur** (empreinte TLS de Firefox) pour passer les blocages de DuckDuckGo : on se présente sous notre nom. Si DuckDuckGo bloque ton serveur, prends Tavily ou SearXNG.
- **Navigateur sans écran** pour les pages en JavaScript, et lecture des PDF : trop lourd pour un petit serveur. L'IA dit que la page est illisible.
- **Lire toutes les pages trouvées**, comme Open WebUI le fait d'origine : lent, et trop de texte pour un petit modèle.
- **Trois modes de recherche** à la Vane : l'effort (Rapide, Normal, Poussé) joue déjà ce rôle.

## Pas vérifié en vrai

Tavily, DuckDuckGo, Wikipédia et un vrai SearXNG n'étaient pas joignables pendant ce travail. Tout est testé avec de faux serveurs qui suivent leur documentation et leur code. Les pages d'essai (presse, doc technique, forum, produit, wiki, vieille page française) sont écrites à la main dans `test/pages-web.js`. L'effet des consignes n'a pas été mesuré sur de vrais petits modèles.
