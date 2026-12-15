# Journal des versions

Format inspiré de [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/), numéros en [SemVer](https://semver.org/lang/fr/).

## [0.1.0] - 2026-12-15

Première version : le cœur de la base de connaissances.

### Notes et liens
- Notes Markdown en vrais fichiers dans un seul dossier, avec sous-dossiers, frontmatter YAML et `#tags`.
- Liens `[[note]]`, `[[note|texte]]`, rétroliens avec la ligne du lien, liens vers des notes pas encore créées.
- Carte des notes interactive (couleurs par dossier, filtres, tags, notes orphelines) et mini-carte à côté de chaque note.
- Recherche plein texte avec extraits surlignés, palette `Ctrl+K`.
- Images dans les notes (`![]()`, `![[image|largeur]]`), collées, glissées ou envoyées ; SVG affiché et nettoyé.
- Historique git de chaque modification, avec le nom de l'auteur (toi, l'agent ou « hote »).
- Les changements faits directement dans le dossier sont détectés.

### Interface
- Disposition façon Obsidian : arbre des fichiers, note, panneau des liens.
- Éditeur Markdown avec aperçu côte à côte, barre d'outils, suite des listes, enregistrement automatique, gestion des conflits.
- Cases à cocher cliquables en lecture.
- Pensée pour le téléphone : barre du bas, tiroir au doigt, zones tactiles de 44 px, appli installable (PWA).
- 6 thèmes : Obsidian, Paul, Basique, OLED, GitHub, Galet. Icônes Papicons, police SN Pro, logo caillou.

### Agents IA
- API REST documentée (OpenAPI) avec un jeton par agent, lecture ou écriture.
- Serveur MCP (Streamable HTTP) avec 11 outils, adresse avec en-tête ou avec jeton.
- Envoi d'images par l'API et le MCP (base64).
- Écritures sans conflit grâce aux versions de note.

### Sécurité
- Mot de passe + 2FA (TOTP) obligatoire, code d'installation, limite d'essais, protection CSRF.
- Compatible Cloudflare Tunnel et Access (cookies `Secure`, vraie IP, pas de cache).

### Docker
- Image Node 22 Alpine légère, amd64 + arm64, utilisateur PUID/PGID, système en lecture seule, healthcheck.
- `docker-compose.yml` prêt pour NAS (UGREEN, ZimaOS).
- Tunnel Cloudflare intégré à l'image (`cloudflared` 2026.12.0) : il démarre seulement si `TUNNEL_TOKEN` est fourni, et l'appli ne voit pas le jeton.

[0.1.0]: https://github.com/gigi74168/agent-base-memory/releases/tag/v0.1.0
