# Brancher tes agents IA (MCP)

Le serveur MCP permet à un agent (Claude, ChatGPT, Open WebUI, Cursor, tes scripts…) de **chercher, lire, écrire et lier** des notes, et d'**envoyer des images**. Il utilise le transport **Streamable HTTP** sans session (une requête = une réponse JSON), donc il passe partout, y compris derrière Cloudflare.

## 1. Le plus simple : coller l'adresse, puis valider (comme Home Assistant)

Dans ton client MCP, ajoute un serveur avec **juste l'adresse** `https://memoire.ton-domaine.fr/mcp`, sans jeton.

1. Le client ouvre une page de l'appli dans ton navigateur.
2. Si tu n'es pas connecté, l'appli demande ton mot de passe et ton code à 6 chiffres, puis revient sur la page.
3. La page affiche **« Autoriser Claude ? »** (ou le nom du client), l'accès (*lire et écrire* ou *lire seulement*) et l'adresse où le client reprendra la main.
4. Tu cliques **Autoriser** : le client reçoit son jeton tout seul. Rien à copier.

| Page de validation (ordinateur) | Page de validation (téléphone) |
|---|---|
| ![Page de validation sur ordinateur](screenshots/ordi-validation-mcp.png) | ![Page de validation sur téléphone](screenshots/mobile-validation-mcp.png) |

Le client apparaît ensuite dans **Réglages → Agents IA** avec le badge **connecté**. Tu le coupes comme n'importe quel jeton (corbeille) : il perd l'accès tout de suite, et il devra repasser par la page de validation.

**Claude (claude.ai, appli de bureau, appli mobile)** : *Paramètres → Connecteurs → Ajouter un connecteur personnalisé*, nom au choix, adresse `https://memoire.ton-domaine.fr/mcp`. Laisse les réglages avancés (OAuth Client ID) vides, puis clique **Se connecter**.

**Claude Code**

```bash
claude mcp add --transport http agent-base-memory https://memoire.ton-domaine.fr/mcp
```

Puis, dans Claude Code, tape `/mcp`, choisis `agent-base-memory` et **Authenticate** : ton navigateur s'ouvre sur la page de validation.

**Cursor, VS Code, ChatGPT (mode développeur), MCP Inspector** : même principe, adresse `…/mcp` sans en-tête, authentification **OAuth** si le client demande.

Comment ça marche, pour les curieux : c'est la méthode officielle du protocole MCP (OAuth 2.1). Le client trouve tout seul la page de validation grâce à l'adresse `/.well-known/oauth-protected-resource/mcp`, s'inscrit automatiquement, et l'échange est protégé par PKCE. Les adresses utilisées sont `/oauth/register`, `/oauth/authorize` et `/oauth/token`.

**Derrière Cloudflare** : ça marche tel quel avec le tunnel. Mets `PUBLIC_URL=https://memoire.ton-domaine.fr` pour que les adresses annoncées soient toujours les bonnes. Si tu as ajouté **Cloudflare Access**, laisse passer `/mcp`, `/oauth/register`, `/oauth/token` et `/.well-known/` (la page `/oauth/authorize` peut rester derrière Access : c'est toi qui l'ouvres). Voir [cloudflare.md](cloudflare.md#6-protéger-avec-cloudflare-access-conseillé).

## 2. Avec un jeton (pour les scripts et les clients sans OAuth)

**Réglages → Agents IA → Créer**. Donne-lui le nom de l'agent (il apparaîtra dans l'historique de chaque note qu'il modifie) et un droit :

- **Lecture** : chercher et lire seulement.
- **Écriture** : tout, sauf gérer les jetons.

Le jeton (`abm_…`) n'est affiché **qu'une fois**. L'écran te donne directement les adresses et les blocs à copier ci-dessous. Un jeton par agent : si l'un fuit, tu le révoques sans toucher aux autres.

| Adresse | Quand l'utiliser |
|---|---|
| `https://memoire.ton-domaine.fr/mcp` + en-tête `Authorization: Bearer abm_…` | Dès que le client permet d'ajouter un en-tête. |
| `https://memoire.ton-domaine.fr/mcp/abm_…` | Vieux clients qui n'acceptent qu'une adresse, sans OAuth. Traite cette adresse comme un mot de passe. |

L'adresse avec jeton peut être coupée avec `MCP_TOKEN_IN_URL=false`.

## 3. Exemples avec un jeton

**Claude Code**

```bash
claude mcp add --transport http agent-base-memory https://memoire.ton-domaine.fr/mcp \
  --header "Authorization: Bearer abm_..."
```

**Claude Desktop, Cursor et autres clients avec fichier JSON**

```json
{
  "mcpServers": {
    "agent-base-memory": {
      "type": "http",
      "url": "https://memoire.ton-domaine.fr/mcp",
      "headers": { "Authorization": "Bearer abm_..." }
    }
  }
}
```

Si ton client ne connaît que les serveurs en ligne de commande, passe par `mcp-remote` :

```json
{
  "mcpServers": {
    "agent-base-memory": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://memoire.ton-domaine.fr/mcp", "--header", "Authorization:Bearer abm_..."]
    }
  }
}
```

**Open WebUI** : *Réglages admin → Outils → Ajouter une connexion*, type **MCP (Streamable HTTP)**, adresse `…/mcp`, authentification *Bearer* avec le jeton.

**Test rapide en ligne de commande**

```bash
curl -s https://memoire.ton-domaine.fr/mcp \
  -H "Authorization: Bearer abm_..." \
  -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## 4. Les outils

Les présentations (`.slides.md`) sont des notes : un agent les écrit avec `write_note`, une diapo par bloc séparé par une ligne `---`. Il peut régler chaque diapo (`<!-- diapo: fond=#0f172a; police=serif; align=centre -->`), y écrire du SVG ou du HTML, ou en faire une diapo libre en HTML/CSS/JS (`<!-- diapo: html -->`). Tout est décrit dans [editeurs.md](editeurs.md#présentation-slidesmd).

| Outil | Droit | Ce qu'il fait |
|---|---|---|
| `search_notes` | lecture | Recherche plein texte (titre, chemin, tags, contenu), avec extraits. |
| `list_notes` | lecture | Liste les notes, filtre par dossier ou tag. |
| `read_note` | lecture | Contenu Markdown, version, liens sortants et rétroliens. Accepte un chemin ou un nom. |
| `get_backlinks` | lecture | Qui pointe vers cette note, avec la ligne du lien. |
| `suggest_links` | lecture | Notes proches pas encore reliées à une note, avec les mots communs et le lien prêt à écrire (`[[Nom]]`). |
| `get_graph` | lecture | Le graphe des notes, ou le voisinage d'une note (`center`, `depth` 1 à 5). |
| `list_tags` | lecture | Tous les tags et leur nombre. |
| `list_folders` | lecture | Tous les dossiers, vides compris (option `under`). |
| `get_history` | lecture | Versions passées d'une note ou d'un fichier (date, auteur, message). |
| `read_version` | lecture | Contenu d'une version passée (hash de get_history), ou avec diff=true ce qui a changé depuis. |
| `restore_version` | écriture | Remet une version passée ; crée une nouvelle version, rien n'est perdu. Demande expected_version. |
| `get_base_info` | lecture | Nombre de notes, fichiers, liens et dossiers, place utilisée et restante, version de l'appli, droits du jeton. |
| `list_files` | lecture | Fichiers qui ne sont pas des notes : documents, pages web, tableurs, code, Word/Excel/PowerPoint, PDF, modèles 3D, images. |
| `read_file` | lecture | Contenu et version d'un document `.html`, d'un tableur `.csv`, d'un fichier de code ou d'un `.txt`. |
| `screenshot` | lecture | Image PNG du rendu d'une note, d'une présentation (`slide` pour une seule diapo), d'un document, d'une page web, d'un tableur ou d'un modèle 3D, sur ordinateur, tablette ou téléphone. L'agent voit ainsi ce qu'il vient d'écrire. Demande le service facultatif « rendu » : voir [captures.md](captures.md). |
| `write_note` | écriture | Crée ou remplace une note. Pour remplacer une note qui existe, `expected_version` est obligatoire (ou `overwrite: true` pour écraser exprès). |
| `edit_note` | écriture | Remplace un passage exact d'une note (`old_text` → `new_text`), sans renvoyer toute la note. |
| `edit_file` | écriture | Pareil pour un document, un tableur, un fichier de code ou un `.txt`. |
| `append_to_note` | écriture | Ajoute à la fin (option `heading` pour ajouter sous un titre). Parfait pour un journal partagé. |
| `move_note` | écriture | Déplace ou renomme, et met à jour les `[[liens]]`. |
| `delete_note` | écriture | Met la note à la corbeille (30 jours pour la récupérer). |
| `move_file` | écriture | Déplace ou renomme n'importe quel fichier (et met à jour les `[[liens]]` si c'est une note). |
| `delete_file` | écriture | Met n'importe quel fichier à la corbeille. |
| `create_folder` | écriture | Crée un dossier (et ses parents). |
| `delete_folder` | écriture | Supprime un dossier vide, ou plein avec `all: true` (tout part à la corbeille). |
| `list_trash` | écriture | Ce qui est dans la corbeille, avec l'id à restaurer. |
| `restore_from_trash` | écriture | Remet un élément de la corbeille à sa place. |
| `write_board` | écriture | Crée ou remplace un tableau de projet (kanban `.board.json`) : colonnes et tickets. |
| `add_board_card` | écriture | Ajoute un ticket dans une colonne. |
| `move_board_card` | écriture | Change un ticket de colonne. |
| `update_board_card` | écriture | Modifie les champs donnés d'un ticket. |
| `delete_board_card` | écriture | Retire un ticket. |
| `upload_image` | écriture | Envoie une image en base64 (png, jpg, gif, webp, avif, svg). Avec `insert_into`, la place directement dans une note, une présentation (`slide` = numéro de la diapo) ou un document `.html`, avec une légende facultative (`caption`). Sinon, renvoie le Markdown et le HTML à coller. |
| `write_file` | écriture | Crée ou remplace un document, un tableur (formules acceptées), un fichier de code ou un `.txt`, avec `expected_version` pour ne rien écraser. |
| `upload_file` | écriture | Dépose un fichier en base64 (docx, xlsx, pptx, pdf, modèles 3D `.glb` `.obj` `.stl`…). Ne remplace jamais : ajoute « (2) » au nom. |
| `upload_chunk` | écriture | Envoie un gros fichier en plusieurs morceaux (texte ou base64), quand il est trop lourd pour un seul appel. Le morceau 1 renvoie `upload_id` ; le fichier est enregistré à l'arrivée du dernier. Un envoi non fini est oublié au bout d'1 h. |

Une page web (`.html` complète avec ses scripts) s'écrit avec `write_file` : l'appli l'affiche en direct, isolée. Une note montre une page ou un modèle 3D avec `![[page.html]]` ou `![[robot.glb]]`.

## 5. Plusieurs agents en même temps

- Chaque note a une **version**. `write_note` avec `expected_version` échoue proprement si la note a changé entre-temps : l'agent relit et recommence, rien n'est perdu.
- `append_to_note` n'a jamais de conflit.
- Chaque modification est enregistrée dans git avec le **nom du jeton** comme auteur : tu vois qui a écrit quoi dans *Historique* sur chaque note.

## 6. Apprendre à tes agents à s'en servir (skill)

Le serveur MCP donne déjà un court mode d'emploi à chaque agent qui se connecte. Pour aller plus loin, le dossier [`skills/agent-base-memory`](../skills/agent-base-memory/SKILL.md) contient un **skill** : une fiche que l'agent charge tout seul quand tu lui parles de « ta mémoire » ou de « tes notes ». Il y apprend à chercher avant d'écrire, à compléter une note sans écraser celle d'un autre agent, à bien relier et taguer, à tenir son journal et à ranger images, documents et tableurs.

**Dans l'appli Claude (web, ordinateur, téléphone)**
1. Télécharge le dossier `skills/agent-base-memory` et compresse-le en `.zip` (le zip doit contenir le dossier `agent-base-memory` avec `SKILL.md` dedans).
2. Dans Claude : **Paramètres**, **Capacités**, section **Skills**, **Importer un skill**, choisis le zip.
3. Active-le. Il marche avec le connecteur MCP de la partie 1.

**Dans Claude Code**

```bash
mkdir -p ~/.claude/skills
cp -r skills/agent-base-memory ~/.claude/skills/
```

**Avec un autre agent (ChatGPT, Open WebUI…)** : colle le contenu de `SKILL.md` dans ses instructions personnalisées.

Tu peux aussi mettre une note `agents/Règles.md` dans ta base avec tes propres règles de rangement : le skill et le serveur disent à l'agent de la lire en premier, et elle passe avant le skill.
