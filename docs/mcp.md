# Brancher tes agents IA (MCP)

Le serveur MCP permet à un agent (Claude, ChatGPT, Open WebUI, Cursor, tes scripts…) de **chercher, lire, écrire et lier** des notes, et d'**envoyer des images**. Il utilise le transport **Streamable HTTP** sans session (une requête = une réponse JSON), donc il passe partout, y compris derrière Cloudflare.

## 1. Créer un jeton

**Réglages → Jetons pour les agents → Nouveau jeton**. Donne-lui le nom de l'agent (il apparaîtra dans l'historique de chaque note qu'il modifie) et un droit :

- **Lecture** : chercher et lire seulement.
- **Écriture** : tout, sauf gérer les jetons.

Le jeton (`abm_…`) n'est affiché **qu'une fois**. L'écran te donne directement les adresses et les blocs à copier ci-dessous. Un jeton par agent : si l'un fuit, tu le révoques sans toucher aux autres.

## 2. Deux adresses possibles

| Adresse | Quand l'utiliser |
|---|---|
| `https://memoire.ton-domaine.fr/mcp` + en-tête `Authorization: Bearer abm_…` | Dès que le client permet d'ajouter un en-tête. **À préférer.** |
| `https://memoire.ton-domaine.fr/mcp/abm_…` | Clients qui n'acceptent qu'une adresse (connecteurs web de claude.ai ou ChatGPT). Traite cette adresse comme un mot de passe. |

L'adresse avec jeton peut être coupée avec `MCP_TOKEN_IN_URL=false`.

## 3. Exemples par client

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

**claude.ai (connecteur personnalisé)** : *Paramètres → Connecteurs → Ajouter un connecteur personnalisé*, adresse `https://memoire.ton-domaine.fr/mcp/abm_...`. Le serveur doit être joignable depuis Internet (voir [cloudflare.md](cloudflare.md)).

**ChatGPT (mode développeur, connecteurs)** : même adresse avec jeton, authentification « aucune ».

**Open WebUI** : *Réglages admin → Outils → Ajouter une connexion*, type **MCP (Streamable HTTP)**, adresse `…/mcp`, authentification *Bearer* avec le jeton.

**Test rapide en ligne de commande**

```bash
curl -s https://memoire.ton-domaine.fr/mcp \
  -H "Authorization: Bearer abm_..." \
  -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## 4. Les outils

Les présentations (`.slides.md`) sont des notes : un agent les écrit avec `write_note`, une diapo par bloc séparé par une ligne `---` (voir [editeurs.md](editeurs.md)).

| Outil | Droit | Ce qu'il fait |
|---|---|---|
| `search_notes` | lecture | Recherche plein texte (titre, chemin, tags, contenu), avec extraits. |
| `list_notes` | lecture | Liste les notes, filtre par dossier ou tag. |
| `read_note` | lecture | Contenu Markdown, version, liens sortants et rétroliens. Accepte un chemin ou un nom. |
| `get_backlinks` | lecture | Qui pointe vers cette note, avec la ligne du lien. |
| `get_graph` | lecture | Le graphe des notes, ou le voisinage d'une note (`center`, `depth` 1 à 5). |
| `list_tags` | lecture | Tous les tags et leur nombre. |
| `list_files` | lecture | Fichiers qui ne sont pas des notes : documents, tableurs, code, Word/Excel/PowerPoint, PDF, images. |
| `read_file` | lecture | Contenu et version d'un document `.html`, d'un tableur `.csv`, d'un fichier de code ou d'un `.txt`. |
| `write_note` | écriture | Crée ou remplace une note. Passe `expected_version` pour ne pas écraser le travail d'un autre agent. |
| `append_to_note` | écriture | Ajoute à la fin (option `heading` pour ajouter sous un titre). Parfait pour un journal partagé. |
| `move_note` | écriture | Déplace ou renomme, et met à jour les `[[liens]]`. |
| `delete_note` | écriture | Supprime (récupérable dans l'historique git). |
| `upload_image` | écriture | Envoie une image en base64 (png, jpg, gif, webp, avif, svg) et renvoie le Markdown à coller dans la note. |
| `write_file` | écriture | Crée ou remplace un document, un tableur (formules acceptées), un fichier de code ou un `.txt`, avec `expected_version` pour ne rien écraser. |
| `upload_file` | écriture | Dépose un fichier en base64 (docx, xlsx, pptx, pdf…). Ne remplace jamais : ajoute « (2) » au nom. |

## 5. Plusieurs agents en même temps

- Chaque note a une **version**. `write_note` avec `expected_version` échoue proprement si la note a changé entre-temps : l'agent relit et recommence, rien n'est perdu.
- `append_to_note` n'a jamais de conflit.
- Chaque modification est enregistrée dans git avec le **nom du jeton** comme auteur : tu vois qui a écrit quoi dans *Historique* sur chaque note.

## 6. Conseil pour tes agents

Tu peux mettre une note `agents/Règles.md` qui explique comment ranger les notes, et dire à l'agent de la lire au début (« lis d'abord la note agents/Règles »).
