# Journal des versions

Format inspiré de [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/), numéros en [SemVer](https://semver.org/lang/fr/).

## [0.21.1] - 2026-12-28

### Ajouté
- **Importer un dossier entier**, avec ses sous-dossiers : glisse-le dans la fenêtre « Importer », dans l'explorateur ou dans l'arborescence, ou clique sur « Choisir un dossier ». L'arborescence est recréée dans la base. Les fichiers cachés et les fichiers système (`.DS_Store`, `Thumbs.db`, `desktop.ini`) sont ignorés, et un import s'arrête à 5 000 fichiers.

## [0.21.0] - 2026-12-28

### Ajouté
- **Thème Mistral**, clair et sombre, fait à partir du kit « Style Mistral » : papier chaud ou anthracite, cinq couleurs chaudes (or, orange, braise, rouge, carmin), coins presque droits, boutons sans verre ni ombre, polices **Inter** et **JetBrains Mono** (étiquettes).
- **Pictogrammes en pixels** quand le thème Mistral est actif : les 73 icônes de l'appli, les symboles des barres d'outils (notes, document, Word, tableur, présentation, PDF), les pastilles de fichiers (Word, Excel, PowerPoint, PDF, Markdown, code, tableaux de projet), les 8 animations « l'IA réfléchit » et le logo. Les autres thèmes gardent leurs icônes.
- **Gerbe de pixels chauds** au clic sur un bouton principal, dans le thème Mistral (rien avec « réduire les animations »).
- Trois dessins ajoutés au kit : pastille « code », pastille « tableau de projet » et le caillou de l'appli en pixels.

### Modifié
- Le lien « Aller au contenu » prend la couleur de focus du thème (son contour était trop pâle avec un accent clair).
- Tests navigateur mis à jour pour la v0.20 : menu d'un chat (archiver, exporter) et sons coupés par défaut. Ils bloquaient la publication de la 0.20.0.

## [0.20.0] - 2026-12-25

Version tirée de l'audit critique de la v0.18.6, puis relue trois fois par un deuxième relecteur.

### Ajouté
- **Chat** : relancer ou modifier un message garde l'ancienne version (flèches ‹ 1/2 ›) ; **projets** (un dossier de chats avec ses consignes et ses notes à lire) ; **mémoire de l'IA** d'un chat à l'autre, visible et effaçable ; **archives** ; **export** Markdown ou JSON ; **import** de nos chats, de ChatGPT et de Claude.
- **Pièces jointes du chat** : PDF (200 pages), Word, Excel et PowerPoint, lus dans le navigateur, jusqu'à 25 Mo.
- **Outils MCP pour l'IA** : branche tes propres serveurs MCP (Réglages › IA › Outils MCP), jetons chiffrés, bouton Tester.
- **Fournisseurs** : Claude (Anthropic), Gemini, LM Studio, vLLM et LiteLLM. **Modèle de secours** et **nouveaux essais** automatiques (429, 502, 503, 504, 529, `Retry-After`).
- **Historique** : ouvrir une ancienne version, voir ce qui a changé depuis, et la remettre (appli, API `/history/*`, outils MCP `read_version` et `restore_version`).
- **MCP** : `edit_note`, `edit_file` (modifier un passage), `update_board_card`, `delete_board_card`. 39 outils.
- **Accessibilité** : lien « Aller au contenu », focus gardé dans les fenêtres, focus visible partout, annonces pour lecteurs d'écran.
- Recherche web : SearXNG derrière un proxy protégé (`ABM_SEARXNG_AUTH`), relance sur l'autre moteur principal, DuckDuckGo en deux versions.

### Modifié
- **Un agent doit donner la version lue** pour remplacer, déplacer ou supprimer un fichier existant (MCP et API avec jeton) : sinon `409 version_required`. `overwrite: true` pour le faire exprès.
- **Bruitages coupés par défaut** (les réactiver dans Réglages › Son).
- Animations sans flou animé ; « réduire les animations » respecté partout, carte des notes comprise.
- Tableaux de projet : 30 colonnes au plus, refusé clairement au-delà (avant : coupé sans rien dire).
- Les limites de l'assistant de code se règlent (`ABM_CODE_MAX_FILES`, `ABM_CODE_MAX_TEXT`).
- La corbeille compte dans la place utilisée d'un compte.

### Sécurité
- **Clés chiffrées sur le disque** (AES-256-GCM) : IA, Tavily, Keenable, serveurs MCP. Les anciennes clés en clair sont chiffrées au premier démarrage.
- **Pages de l'IA** (aperçus et documents) : règles CSP qui interdisent tout appel réseau, formulaire et fenêtre.
- **Adresses des services** (IA, SearXNG, serveurs MCP) : métadonnées des hébergeurs, liens locaux et adresses réservées refusés, y compris déguisés en IPv6.
- La recherche web ne peut plus emporter d'adresse, d'e-mail ou de longue suite de chiffres une fois qu'une page a été lue ; l'IA n'écrit rien dans sa mémoire après une page web ou un outil MCP.
- Garde-fous des outils de l'IA : même appel répété, temps total, erreur d'un outil.

### Corrigé
- « Tester la recherche » ignorait la clé Tavily tapée mais pas encore enregistrée ; changer l'adresse SearXNG effaçait la clé Tavily.
- Deux onglets sur le même chat s'écrasaient ; changer de chat coupait la réponse en cours ; rouvrir ce chat montre la réponse qui continue, avec Arrêter.
- Recherche web : `a != b` gardé tel quel, doublons d'un même moteur, pages sans date classées après avec un filtre de période, compteur faux avec plusieurs recherches, quota brûlé par une recherche ou une page qui échoue, logos absents jamais redemandés.
- Le résumé IA d'une note était coupé à toute ligne commençant par « Liens ».
- Fuites : écouteurs et minuteries des animations et de l'IA, connexions MCP jamais fermées.
- Statistiques écrites à moitié en cas d'arrêt brutal ; base d'un compte fermée pendant une requête en cours ; dossier des envois relu à chaque morceau.

## [0.18.6] - 2026-12-25

### Ajouté
- **Keenable** devient un moteur de recherche web, à choisir dans Réglages › IA et chatbot › Moteur de recherche. Il marche sans clé, ou avec une clé gratuite. DuckDuckGo prend le relais s'il ne répond pas, et « Tester la recherche » dit ce qui bloque.
- **Chats temporaires** : jamais enregistrés sur le serveur, absents de la liste, sans note 👍 / 👎. « Garder ce chat » l'ajoute à ta liste, et tu as quelques secondes pour le récupérer en le quittant.
- **Épingler un chat**, et **chercher dans le texte des chats** (accents ignorés), plus seulement dans les titres.
- **« Comment ça marche ? »** en bas de la liste, et quatre façons de commencer sur un chat vide : interroger tes notes, chercher sur internet, créer un document, choisir ce que l'IA lit.
- Raccourci **Ctrl+Maj+O** : nouveau chat.

### Modifié
- **Liste des chats refaite** : un grand bouton « Nouveau chat », puis les épinglés, les dossiers, et le reste par date (Aujourd'hui, Hier, 7 derniers jours…). Chaque chat et chaque dossier a son bouton « … », et un chat se glisse dans un dossier à la souris.
- **Une seule barre en haut du chat** au lieu de trois. Sur ordinateur, la liste des chats prend la place des fichiers (Ctrl+B les montre) et peut se cacher. Sur téléphone, « Nouveau chat » est aussi dans le chat ouvert.
- Renommer, ranger, épingler ou noter un chat ne le fait plus remonter dans la liste.

### Corrigé
- Ouvrir un autre chat pendant une réponse ne perd plus la question ni le début de la réponse.

## [0.18.5] - 2026-12-24

### Ajouté
- **llama.cpp** devient un fournisseur d'IA (Réglages › IA et chatbot) : adresse avec ou sans `/v1`, clé facultative. Une carte montre l'état réel du serveur en direct : modèle, contexte, quantification, slots occupés, capacités, vitesses, et un message clair quand quelque chose manque.
- **Vrai contexte et vraie vitesse** : avec llama.cpp, la jauge du chat et les tok/s sont ceux mesurés par le serveur (lecture du prompt et cache compris). Avec Ollama, la jauge prend le vrai contexte quand il le donne.
- **llama.cpp en mode routeur** : liste des modèles avec leur état, boutons Charger et Décharger.
- **L'IA ouvre et lit les pages web**, dans le chat et l'assistant de code : texte propre, tableaux, prix, date, suite d'une longue page ou passage précis. Avec le bouton Web, elle lit tout de suite les meilleures pages.
- **L'assistant de code voit ce qu'il crée** : il ouvre sa page en taille ordinateur et téléphone, reçoit les erreurs et les défauts d'affichage, clique et remplit des champs pour l'essayer, corrige, puis regarde encore. Tu vois le même aperçu. Rien à installer ; avec le service de rendu et un modèle qui voit les images, il reçoit aussi de vraies captures.
- **Nouveaux outils pour modifier le code** : lire, chercher, remplacer un passage précis, vérifier la syntaxe. Rien n'est enregistré tant que tu n'appliques pas (sauf en mode Auto).
- Docs : `docs/recherche/`, ce qu'on a étudié chez les autres (Open WebUI, SearXNG, Cline, Continue, Copilot, Aider, llama.cpp…) et ce qu'on en a retenu.

### Modifié
- **5 thèmes, appliqués dans toute l'appli** : Studio clair, Studio sombre, Obsidian, OLED et Galet sont refaits, du chat au tableur en passant par la carte, le code et la page de connexion. L'arbre des recherches web s'affiche dans tous.
- **Recherche web** : filtres par date et par site, doublons fondus, meilleur classement, cache de 10 minutes, questions de suite comprises. Les pages lues s'affichent dans l'arbre.
- **SearXNG** : fiches, réponses directes et corrections utilisées ; la recherche passe même avec son limiteur allumé (peu de recherches par heure, sauf si tu ajoutes l'appli à `pass_ip`). « Tester la recherche » dit quels moteurs répondent et quoi changer.
- **Consignes de l'IA réécrites** (chat, recherche, code, résumés) : elle connaît la date, recoupe ses sources et dit ce qu'elle n'a pas trouvé ou pas vérifié.
- **Contexte serré** : l'appli raccourcit d'abord les vieux résultats et messages au lieu d'échouer, et le signale. Avec llama.cpp, le début de la discussion reste identique : le serveur relit moins de texte.
- **Assistant de code** : il retrouve un passage même recopié avec de petites erreurs, ne touche qu'aux lignes à changer et n'écrit rien s'il y a un doute. Il sait ce que tu as appliqué ou non, et accepte des fichiers jusqu'à 400 000 caractères.
- **Prédiction de code avec llama.cpp** : le modèle voit le code avant et après le curseur (`/infill`).

### Retiré
- **Thèmes** Studio auto, Paul (auto, clair, sombre), Basique et GitHub. Si tu en utilisais un, ton appareil passe tout seul au plus proche. Le thème ne suit plus le clair ou sombre de l'appareil.
- **Sons « Machine à écrire »** : il reste Doux et Rétro. Un appareil réglé dessus passe sur Doux, même volume.

### Corrigé
- Une couleur d'accent choisie à la main reste lisible dans tous les thèmes ; champs, interrupteurs et contour de focus plus visibles ; thèmes de contraste de Windows pris en charge.
- Les citations mènent toujours à la bonne source et sont cliquables aussi dans l'assistant de code ; une réponse ne finit plus sur une ligne `@search` brute.
- Le code raccourci par l'IA (« le reste est inchangé ») est refusé au lieu d'effacer ton fichier.
- Boutons géants sous les documents créés par l'IA, « Mes notes » qui débordait sur téléphone, deux appuis longs rapprochés, ombre sur les bords de l'écran, modèles 3D tout noirs en thème clair.

### Sécurité
- Une page web ouverte par l'IA ne peut jamais être une adresse de ton réseau local, et seules s'ouvrent les adresses des résultats, des pages lues ou de ton message : une page piégée ne peut pas glisser tes notes dans une adresse.
- L'aperçu de l'IA s'affiche dans un cadre isolé, avec un accès réseau limité.

## [0.18.1] - 2026-12-23

### Corrigé
- **Images des partages** (liens et partages entre comptes) : une image que tu ajoutes après avoir partagé s'affiche, et les liens créés avant la 0.18 retrouvent les leurs au démarrage (SVG compris). Une image ajoutée par la personne invitée reste refusée, pour qu'elle ne puisse pas ouvrir une photo privée. Nouveau bouton **Actualiser les images** dans Réglages › Partages et Entre comptes, qui accepte tout ce que la note affiche.
- **Diapos HTML** : les SVG et les images de fond (CSS) de la base s'affichent de nouveau.
- **Direct** : une page restée ouverte se met à jour tout de suite après un redémarrage du serveur, et la liste de gauche suit toujours quand le titre change.
- **Recherche** : une note modifiée directement sur le disque est retrouvée avec ses nouveaux mots, et l'index est mis à jour note par note au lieu d'être refait à chaque écriture.
- **Connexion** : quelqu'un qui tape de faux mots de passe sur ton identifiant ne bloque plus ton compte (60 essais en 15 minutes au lieu de 12, et jamais pour une adresse déjà connectée depuis le démarrage).
- **Envois en morceaux** (`upload_chunk`) : des morceaux envoyés en même temps ne créent plus le fichier en plusieurs exemplaires.

### CI
- **Release** : elle attend que tous les tests, navigateur compris, soient verts sur le commit, et ne crée le tag qu'après.
- Test du graphe au doigt : la note est recentrée avant le toucher.

## [0.18.0] - 2026-12-21

### Sécurité
- **Partages et grants (`CAN-SEC-01`, `CAN-SEC-03`, `CAN-SEC-10`)** : `?link=` restreint aux images matricielles réellement intégrées (`embed === true`) avec liste figée des pièces jointes hors-partage (mise à jour uniquement via `refreshAttachments: true`) ; isolation de `base: 'shared'` sur `/api/v1/grants*` et les outils MCP de partage ; passage de `POST`/`PATCH`/`DELETE /api/v1/grants` en `requireScope('session')` ; révocation immédiate des partages/grants lors de la suppression d'un fichier ou dossier, et nettoyage des grants/base ouverte à la suppression d'un membre.
- **Diapositives HTML et `.pptx` (`CAN-SEC-02`)** : `inlineFiles()` limité au DOM (`<img src>` raster uniquement, sans regex sur `<script>`), `connect-src 'none'` sur `/view-frame/slide`, affichage des diapos HTML soumis à un clic explicite dans `doc-preview.js`, et normalisation stricte de `GET /files/*` (`allowMd: false`).
- **Statistiques (`CAN-SEC-05`)** : protection contre la pollution de prototype (`Object.create(null)`/`Map`, liste blanche `provider`, noms interdits) et capture des erreurs dans les hooks `res.on('finish')`.
- **Clé API IA (`CAN-SEC-04`)** : réinitialisation automatique de la clé API sauvegardée lorsque l'URL du fournisseur change (sans bloquer les fournisseurs locaux, LAN ou personnalisés).
- **Authentification et limitation (`CAN-SEC-06`, `CAN-SEC-07`)** : réservation des essais avant `await scrypt` (anti-course PIN partage et login), remplacement du limiteur global `'all'` par une limite par compte, ajout de `abm_setup` (`setupNonce`) et de limites sur `/api/auth/setup/confirm` et `/api/auth/password`.
- **Dépendances & MCP (`CAN-SEC-11`)** : mise à jour de `zod` vers `4.6.7` (0 vulnérabilité `npm audit --omit=dev`) et bornes `.max()` sur les schémas MCP de tableaux et d'envois.

### Corrigé
- **Corbeille (`CORE-05`)** : éléments isolés dans `trash/<id>/payload/<nom>` pour éviter toute collision ou perte lors de la suppression d'un fichier/dossier nommé `meta.json`.
- **Écriture texte & MCP (`CORE-06`)** : prise en charge de `mode: 'update'` dans `NoteStore.writeText()`, aiguillage de `write_shared` selon le type de fichier, et `ensureFresh()` dans `share-api.js`.
- **Persistance JSON (`CORE-07`, `CORE-17`)** : nouveau helper `src/json-file.js` avec file récupérable (`.catch()`) et écritures atomiques en `0600` avec suffixe aléatoire (partages, grants, auth, code-ai, chats, stats, tunnel).
- **Envois découpés (`CORE-09`)** : verrou par `uploadId`, décodage correct des morceaux base64 paddés ou coupés, et suppression du dossier temporaire uniquement après succès de l'écriture finale.
- **Déplacement de notes (`CORE-08`)** : réécriture exacte des `[[wikilinks]]` et liens Markdown résolvant vers la source, hors blocs et spans de code, y compris lors des déplacements inter-dossiers de même nom.
- **Partages tableurs/kanbans & types (`CORE-10`)** : alignement de `public/js/share.js` sur `sheet`/`board` et retour `'other'` par défaut dans `public/js/editors/common.js`.
- **Cookies & sonde santé (`CORE-16`)** : `decodeURIComponent()` protégé par `try/catch` dans `parseCookies()` et `/healthz` monté avant les middlewares d'authentification.

### Performance
- **Index de liens & écritures (`CORE-01`, `CORE-04`)** : résolution `O(1)` via `Map` dans `NoteStore.resolveLink()`/`linkIndex()`, écritures incrémentales avec commits git littéraux et verrous par chemin/dossier hors `withLock()`, cache `scan()` atomique, et propagation de `revision` côté SSE client.
- **Multi-comptes & recherche (`CORE-02`, `CORE-03`)** : éviction LRU dans `Bases`, calcul léger de l'espace disque sur `/api/v1/members` sans ouvrir les `NoteStore`, et index inversé pour `search()`.

### CI/CD & Tests
- **Pipeline Release (`CORE-11`)** : garde `refs/heads/main` pour `workflow_dispatch`, exécution obligatoire de `npm test` et `scripts/docker-smoke.sh` avant publication `:latest`, et séquencement image → GitHub Release (suppression du doublon de tag dans `docker.yml`).
- **Tests (`CAN-TEST-01..03`, `CORE-24`)** : nouvelles suites `p0-security.test.js`, `p0-core.test.js`, `p1-security.test.js` et `p1-core.test.js`, et simulation de `ABM_WEB_DDG_LITE_URL` dans `test/v011.test.js`.

## [0.17.8] - 2026-12-20

### Ajouté
- **Nouvelle zone de message** (chat principal et assistant de code), d'après le design reçu : onglet au-dessus de la carte, bouton « + » (joindre une image, un fichier, un dossier, une note ; créer une page, un tableau…), menu du mode (Rapide / Poussé dans le chat ; Modifier / Auto / Plan / Question dans l'assistant de code), **menu des vrais modèles du fournisseur** (Ollama compris, liste lue sur le serveur), dictée au micro.
- **Envoyer des images dans le chat principal** (bouton, coller, glisser) : elles sont réduites puis envoyées au modèle (Ollama et compatibles OpenAI) et s'affichent dans la discussion.
- **Assistant de code refait** : accès au web (recherche et lecture de pages), nouvelles consignes d'expert, il voit le code avec les numéros de ligne et **ne modifie que les lignes visées** (« Appliquer (lignes 12-18) », Ctrl+Z possible), fichiers épinglés dans le contexte, **gestion des conversations** (historique par dossier, nouvelle, supprimer).
- **Sons de l'interface** : un petit bruitage sur les boutons, interrupteurs, menus, envois et erreurs, avec une section **Réglages › Son** (activer, volume, 3 ambiances : Doux, Rétro, Machine à écrire, et boutons pour écouter).
- **Pouce en l'air / en bas** sur une réponse : une petite boîte demande ton avis (raisons si c'est négatif, note de 0 à 10, puis le commentaire apparaît dès qu'une note est choisie).

### Modifié
- **Résumés automatiques** : dès qu'on les active, toutes les notes des dossiers suivis sont résumées tout de suite en arrière-plan (barre de progression en direct, erreurs listées), puis chaque note est refaite quelques secondes après sa modification. Fini le passage toutes les 30 minutes.
- **Le résumé s'affiche en haut de la note** (juste sous le titre), et aussi dans le panneau « Liens et rétroliens » ; le bouton « Résumer et proposer des liens » l'écrit directement en haut de la note.
- **Réglages › IA et chatbot réorganisé** en parties (Fournisseur, Chatbot et assistant de code, Ce que l'IA sait de toi, Résumés automatiques, Prédiction de code) avec un sommaire ; la partie IA du profil (pour l'IA, ton, longueur, tu/vous, emojis) y a déménagé.
- L'avis 0 à 10 ne s'affiche plus en bas du chat ni dans les réglages : il passe par les pouces.

### Corrigé
- Les onglets de Réglages › Apparence débordaient à droite (coupés) : ils passent à la ligne, et défilent sur téléphone.
- Les résumés automatiques ne s'affichaient pas (ils étaient en bas de la note) et les notes courtes étaient ignorées.

## [0.17.7] - 2026-12-20

### Corrigé
- **Mini page de l'IA sur téléphone** : ses boutons (Agrandir, Code, Copier) passent en icônes pour tenir sur une ligne ; sur iPhone, le bouton « Garder dans ta base » recouvrait « Code ».
- **Mini page de l'IA** : « Code » ne recharge plus la page en revenant (elle garde son état) ; sur iPhone, afficher le code élargissait la carte hors de l'écran (les longues lignes défilent maintenant dans le cadre).
- **Explorateur sur téléphone** : les boutons qui s'ouvrent au survol ne s'ouvrent plus au toucher (ils s'ouvraient et se refermaient en boucle).
- Test des résumés automatiques qui échouait parfois quand l'appli lançait son propre passage en même temps.

## [0.17.6] - 2026-12-20

### Ajouté
- **L'IA pose ses questions** : quand elle hésite, elle envoie un petit questionnaire (choix à cliquer, une ou plusieurs réponses, « Autre ») ; tes réponses partent comme ton message suivant.
- **Mini pages de l'IA** : elle peut montrer une petite page web en direct dans le chat (graphique, tableau, maquette), isolée de l'appli, qu'on agrandit, dont on voit le code et qu'on garde dans la base (`Pages/<titre>.html`).
- **Jauge du contexte complète** : pourcentage, tokens utilisés sur le total, modèle utilisé, une ligne par part (consignes, discussion, fichiers, ton message) avec sa barre et son %, tout passe à l'orange quand c'est presque plein, et **« Compacter »** : l'IA résume les anciens messages, grisés dans la discussion, et ne lit plus que ce résumé.
- **Avis sur l'IA de 0 à 10** : en bas du chat après quelques réponses (une fois par mois au plus), dans Réglages › À propos et dans Réglages › IA et chatbot. Stats : « Avis sur l'IA ».
- **Résumés automatiques** (Réglages › IA et chatbot) : choisis des dossiers, l'IA écrit un petit résumé en bas de chaque note et le refait quand la note change (pendant que l'appli est ouverte, toutes les 30 minutes, ou « Lancer maintenant »).
- **Qui voit la note** : bouton Privé / Équipe / Lien en haut de chaque note (repasser en privé retire les liens et les partages).
- **Archiver une note** (rangée dans `Archives/`, « Annuler » dans la notification, « Désarchiver » ensuite).
- **Maintenir Ctrl** n'importe où : une feuille avec tous les raccourcis clavier.
- **Option « Rester appuyé pour supprimer »** (Apparence › Gestes) : les boutons Supprimer se remplissent pendant qu'on appuie ; « Annuler » reste proposé après.
- **Mon profil** : statut avec emoji, couleur de bandeau, langues, centres d'intérêt, et comment l'IA doit te répondre (ton, longueur, tu ou vous, emojis). Le chat en tient compte.
- **Apparence rangée par catégories** (Couleurs, Texte, Mise en page, Animations, IA, Gestes, Langue) avec un menu qui suit, et de nouvelles options : contraste, interligne, largeur du texte, ombres, défilement du chat, réflexion dépliée, vitesse et jauge affichées ou non, couleur et force des étincelles, animation de réflexion (points qui sautent, égaliseur, pulsation, orbite…).
- **Supprimer un tableau d'un coup** dans l'éditeur : Retour arrière juste après (ou Suppr juste avant) l'efface en entier, et un bouton 🗑 dans sa barre.
- **Code à 6 chiffres animé** (connexion, invitation, mot de passe) : les chiffres se brouillent, se soudent, puis VALIDE en vert ou ERREUR en rouge. **Solidité du mot de passe** aussi à l'invitation.
- **Boutons qui s'ouvrent au survol** dans l'explorateur (Trier, Affichage, Nouveau dossier, Importer).

### Corrigé
- **Réponse de l'IA coupée en plein milieu** : la réflexion mangeait la place de la réponse. La réflexion a sa propre réserve, et une réponse coupée est reprise toute seule là où elle s'arrêtait.
- **Résumé IA d'une note** : il affichait « (rien) » et « Liens proposés · 0 » quand le modèle passait tout son temps à réfléchir ; il est relancé sans réflexion et une vraie erreur s'affiche sinon.
- **Étincelles en tapant** : elles partent au bout du texte (champs, chat, éditeurs), partout, et aussi sur Android.
- **Éditeur** : un clic sous un tableau tombait une ligne trop bas.
- **Avis** : il porte sur l'IA et plus sur l'appli.

## [0.17.5] - 2026-12-20

### Ajouté
- **Recherche web en vrai outil** : l'IA reçoit `web_search` (et `read_file` pour lire une note) par l'appel d'outils natif du fournisseur (format OpenAI et Ollama). Elle réfléchit, cherche, réfléchit encore, recherche… puis répond, en gardant les plafonds de la 0.17.0. Un fournisseur qui refuse les outils repasse tout seul à l'ancien protocole `@search` (et l'appli s'en souvient jusqu'au prochain changement de réglages).
- **Réflexion de l'IA (« Thought Chip »)** : une pastille animée qui montre chaque étape (réflexion, recherche, lecture, écriture) avec sa durée, et la réflexion du modèle **rendue en Markdown** (gras, listes, code). Elle s'affiche dans tous les thèmes, pendant et après la réponse.
- **Mon profil : mes infos**, modifiables sur place (clic, Entrée garde, Échap annule, petite secousse si c'est refusé, ✓ quand c'est enregistré) : nom affiché, pronoms, métier, ville, site web, bio et « Pour l'IA ». Le chat les lit pour mieux te répondre. API `GET/PUT /api/auth/profile`.
- **Apparence refaite** : aperçu en direct, couleur d'accent (10 au choix ou la tienne), taille du texte, police (système, serif, mono), densité, arrondi des coins, animations (vives, normales, calmes, aucune), info-bulles, étincelles en tapant, et « Tout remettre par défaut ». Le changement de thème se fait en fondu.
- **Avis sur l'appli** : Réglages › À propos › « Ton avis », une note de 0 à 10 avec une question qui s'adapte à la note. Le propriétaire voit le score, la moyenne et les commentaires dans Réglages › Stats (`POST /api/v1/feedback`).
- **👎 sous une réponse** : on coche ce qui n'allait pas (faux, pas à jour, hors sujet, incomplet, trop long, mauvaises sources) et on ajoute un mot si on veut.
- **Jauge du contexte** dans la barre du chat : la part de ce que l'IA peut lire d'un coup qu'occupe la discussion, détaillée au clic.
- **Épingler une note** (bouton en haut de la note, petites étoiles) : les notes épinglées passent en haut de l'accueil.
- **Stats** : un graphique d'activité animé (agents et toi) sur les derniers jours.
- **Raccourcis clavier** dans Réglages › À propos : les touches s'enfoncent quand tu les tapes ; les info-bulles montrent aussi les raccourcis.
- **Visite guidée** mise à jour (profil, IA qui réfléchit, apparence), avec une barre de progression et, à la fin, « Par quoi tu veux commencer ? » (écrire une note, parler à l'IA, brancher un agent, personnaliser). L'assistant de premier lancement montre la solidité du mot de passe.

### Changé
- **Réglages sans rechargement** : changer de rubrique ne refait plus toute la page, seule la rubrique glisse, et la pastille du menu suit.
- **Animations plus vives** partout : info-bulles, boutons « maintenir pour confirmer » (déconnecter tous les appareils, révoquer un jeton, vider la corbeille), « Effacer » avec annulation dans la corbeille, solidité du mot de passe, pastilles jointes du chat qui partent en glissant. Tout respecte « animations réduites » de l'appareil et le réglage « Aucune ».

### Corrigé
- **Mon profil** : le grand aperçu de l'avatar s'affichait dans une boîte carrée qui débordait sur le nom (la classe de son animation était aussi celle des menus flottants). Même souci corrigé sur la carte d'accueil de la visite guidée.
- La réflexion du modèle n'apparaissait pas toujours selon le thème pendant les recherches, et montrait le Markdown brut (`**`).

## [0.17.0] - 2026-12-18

### Ajouté
- **Recherche web agentique** : l'IA a un outil de recherche web qu'elle relance elle-même autant de fois qu'il faut (elle cherche, lit, cherche encore avec d'autres mots-clés, puis répond). Plafond par réponse pour ne pas tourner en rond : « Rapide » 4 tours et 8 recherches, « Normal » (API) 8 tours et 20 recherches, « Poussé » 20 tours et 50 recherches. Une recherche déjà faite n'est jamais refaite, et un modèle qui redemande deux fois la même chose perd l'outil pour cette réponse.
- **Thème Studio : la recherche web en arbre** : un titre « Recherche sur le web » qui brille, une branche par recherche (ampoule, mots-clés qui brillent tant qu'elle tourne, nombre de résultats), ses **sources** avec les logos empilés qui s'écartent au survol et une liste qui se déplie en douceur, et en bas « Travail en cours » avec les étoiles et un chrono. Fini : « 3 recherches faites », replié. Les discussions gardent quelle source vient de quelle recherche (jusqu'à 60 recherches gardées par réponse).

### Corrigé
- **Graphe sur téléphone** : la barre du bas (Filtres, Trier, Tags, Recentrer) sortait à droite de l'écran, le bouton Recentrer était coupé. L'animation d'arrivée écrasait le centrage ; la barre est maintenant centrée autrement et reste entière.
- **Tests navigateur** de nouveau au vert : le test du thème attend la terre cuite du « Style Paul » (`#c0522a`), et les tests du graphe sur iPhone/Android touchent le bouton Filtres de la barre du bas. Nouveau test : la barre du bas tient dans l'écran et est centrée.

## [0.16.0] - 2026-12-18

### Ajouté
- **Partage d'un document précis entre deux comptes** du serveur : menu d'une note ou d'un fichier › **Partager avec un compte…**, on choisit la personne et **lecture seule** ou **lecture et modification**. Toi et les personnes invitées pouvez partager (pas depuis l'espace « Partagé », que tout le monde voit déjà).
- La personne le retrouve avec le bouton **Avec moi** (à côté de Ma base / Partagé) et l'ouvre tel quel, sans copie : les modifications arrivent en direct des deux côtés, la deuxième personne qui écrit en même temps est prévenue au lieu d'écraser, et l'historique garde son nom (« lea (partage) »). Elle ne voit rien d'autre de ta base.
- Le partage suit le document s'il est renommé ou déplacé ; supprimé, il apparaît « supprimé » ; il disparaît si l'un des deux comptes est supprimé.
- **Réglages › Entre comptes** : ce que tu partages (changer le droit, ne plus partager) et ce qu'on te partage (ouvrir, enlever de ta liste).
- **Agents IA** : 3 outils MCP, `list_shared_with_me`, `read_shared` et `write_shared` (32 outils en tout). Un agent ne voit que les documents partagés avec son compte et n'écrit que si le partage le permet (et si son jeton n'est pas en lecture seule).
- API : `/api/v1/grants` (voir [docs/partage.md](docs/partage.md)).

## [0.15.0] - 2026-12-18

### Ajouté
- **Résumé IA d'une note et liens proposés** (panneau de droite, bouton « Résumer et proposer des liens ») : l'IA du chatbot résume la note en 2 à 4 phrases, en direct, puis propose jusqu'à 5 notes proches qui ne sont pas encore reliées, chacune avec une phrase qui dit pourquoi. « Relier » ajoute le lien dans une section « Voir aussi » de la note, « Ajouter en haut de la note » met le résumé en citation sous le titre. Marche en lecture, dans l'éditeur visuel et en Markdown brut, sur ordinateur et téléphone.
- Les notes proposées sont d'abord trouvées sans IA (mots les plus fréquents de la note, cherchés dans la base) ; l'IA choisit seulement parmi elles, elle ne peut pas inventer une note.
- **Outil MCP `suggest_links`** (33 outils en tout avec ceux de la 0.16.0) et route `GET /api/v1/notes/{chemin}/related` : les notes proches pas encore reliées, avec les mots communs et le lien prêt à écrire (`[[Nom]]`). Route `POST /api/v1/ai/summary` pour l'appli.

## [0.14.0] - 2026-12-18

### Ajouté
- **Temps de réponse en millisecondes** (Réglages › Stats) : moyenne, 95 % et la plus lente, pour l'API, le MCP, chaque agent et chacune de ses actions, et la liste des dernières requêtes. Pour l'IA : délai avant le premier mot et réponse entière, par modèle. Route `GET /api/v1/stats/latency`.
- **Thème Paul refait avec le design system « Style Paul »** : crème et terre cuite, en clair, en sombre, ou qui suit l'appareil (« Paul (auto) », « Paul clair », « Paul sombre »). Boutons, champs et onglets en capsule, interrupteurs, pas d'ombres portées, effet d'appui, et l'assistant IA aussi (bulle en encre, zone de saisie en capsule). Petites animations : cartes qui montent, bulles qui apparaissent, interrupteurs à ressort (coupées si l'appareil demande moins d'animations).
- **Graphe sur téléphone** : une barre en bas avec Filtres, Trier, Tags et Recentrer. Liste des notes triée (les plus liées, A → Z, par dossier) pour centrer le graphe sur une note, et couleurs par dossier, par tag ou par nombre de liens (aussi sur ordinateur).
- **Outils MCP** : `list_folders`, `create_folder`, `delete_folder`, `move_file`, `delete_file`, `get_history` et `get_base_info` (29 outils en tout). Docs, skill et instructions du serveur à jour.

### Corrigé
- **Barre du bas sur iPhone (appli installée)** : elle restait à une centaine de pixels du bord après le clavier ou un retour dans l'appli. La hauteur est recalculée et le dessous prend la couleur de la barre.
- **Mode réflexion avec ElephantPool + Gemma 4** : l'appli essaie aussi une demande plus légère, la balise de réflexion de Gemma 4, lit les options que le fournisseur dit ignorer, et oublie les anciens refus dès qu'on change de fournisseur, de modèle ou de clé. « Tester » dit quand le modèle n'est pas marqué « Reasoning » chez ElephantPool, avec les modèles qui réfléchissent en ce moment.
- README à jour (assistant IA, stats, thèmes, outils MCP) ; la démo du README montre les stats et les thèmes Paul (`npm run demo` pour la refaire).

## [0.13.5] - 2026-12-18

### Ajouté
- Réglages › IA › **Tester** dit pourquoi il n'y a pas de réflexion : le fournisseur a refusé l'option (avec son message d'erreur), ou il l'a acceptée mais n'a rien renvoyé (il l'ignore pour ce modèle). Il affiche aussi les options envoyées et les champs reçus.
- « Tester » redemande toujours la réflexion, même pour un modèle qui l'avait refusée avant (on ne garde plus le refus jusqu'au redémarrage pour le test).

## [0.13.4] - 2026-12-18

### Ajouté
- **Mode réflexion (think)** pour les modèles qui savent réfléchir avant de répondre (Gemma 4, Qwen 3, DeepSeek R1…), activé par défaut : Réglages › IA et chatbot › « Mode réflexion ». La réflexion du modèle s'affiche en direct dans le chat (étape « Réflexion du modèle ») et reste lisible sous la réponse.
- Marche avec Ollama (`think`), ElephantPool et les passerelles compatibles OpenAI (`reasoning_effort`, `think`, `enable_thinking`), OpenRouter (`reasoning`). Un modèle ou fournisseur qui refuse est relancé sans, sans erreur.
- Réglages › IA › Tester dit si la réflexion arrive (« réflexion reçue » / « pas de réflexion »).
- La réflexion écrite dans le texte (`<think>…</think>`, `<|channel>thought…<channel|>` de Gemma 4) ne se mélange plus à la réponse, même coupée entre deux morceaux.

## [0.13.3] - 2026-12-18

### Corrigé
- **Vitesse délirante sous les réponses** (« 119 800 tok/s ») quand le fournisseur ou sa passerelle envoie toute la réponse d'un bloc au lieu de mot par mot : la vitesse se calcule alors sur la durée totale (≈ 28 tok/s pour 599 tokens en 21,4 s).
- **Mon profil** : le bouton Enregistrer de l'avatar restait actif après l'enregistrement.

## [0.13.2] - 2026-12-18

### Ajouté
- **Barre sous chaque réponse de l'IA** : 👍 / 👎, Relancer (dernière réponse), Copier, et la vitesse (« 40 tok/s · 60 tokens · 1,6 s »). Un 👎 propose de dire ce qui n'allait pas (facultatif). Note et commentaire restent dans la discussion et vont dans les stats.
- **Vrais aperçus des documents écrits par l'IA** dans le chat : diapos (une à la fois, Précédente / Suivante, flèches du clavier), tableur (vrai tableau), tableau de projet (colonnes et tickets), note, page web (en direct, isolée), texte et code (lignes numérotées). Onglets Aperçu / Code.
- **« Modifier avec l'IA »** sur chaque document : le document part avec ton message, l'IA renvoie la nouvelle version, qui montre ce qui a changé (+ / −) et se met à jour dans ta base en un clic.
- **Stats › IA : vitesse et avis** : tok/s par fournisseur et par modèle, appels, tokens écrits, 👍 / 👎 et derniers commentaires. Les fournisseurs qui ne donnent pas leurs tokens sont estimés (≈).
- API : `POST /api/v1/ai/rating`, `GET /api/v1/stats/ai`, et `provider` + `usage` dans le `done` du chat.

### Changé
- **Réglages réorganisés** en groupes (Toi, Intelligence artificielle, Ta base, Serveur, Aide) avec une recherche (« ollama », « tok/s », « mot de passe »… ; Entrée ouvre le premier résultat). « Paramètres supplémentaires » s'appelle maintenant « IA et chatbot ».

## [0.13.0] - 2026-12-18

### Ajouté
- **Avatars personnalisés** (Réglages › Mon profil) : une petite tête SVG animée (elle cligne des yeux, fait un clin d'œil au survol) en 5 styles (Bulle, Bloc, Pixels, Tampon, Tache), 8 couleurs, « Une autre tête » pour en tirer une nouvelle, ou ta photo (recadrée en carré, 200 Ko au plus). Sans réglage, chaque compte a sa tête tirée de son nom.
- L'avatar s'affiche dans la barre de gauche, en haut de l'accueil sur téléphone et dans la liste des comptes.
- API : `PUT /api/auth/avatar` (session de l'appli), et `avatar` dans `/api/auth/status` et `/api/v1/members`.

### Changé
- **Intro refaite** : carte d'accueil avec ton avatar, étapes à jour (créer, chercher, graphe, assistant IA, avatar, réglages), bouton Précédent, flèches du clavier et points de progression.

## [0.12.3] - 2026-12-18

### Corrigé
- **Recherche web qui revenait toujours vide** : DuckDuckGo bloque vite les serveurs (surtout quand l'IA lance beaucoup de recherches d'un coup). Le moteur intégré passe d'abord par **Tavily**, une API de recherche faite pour les IA : elle marche sans compte, et une clé gratuite (1 000 recherches par mois, sans carte) donne plus de marge. Wikipédia reste là, DuckDuckGo devient un secours : une demande à la fois, et une pause s'il dit « trop de demandes ».
- Quand les moteurs refusent, le chat le dit clairement au lieu d'afficher « 0 résultat ».
- 4 recherches en même temps au plus (même en mode Poussé).

### Ajouté
- **Interrupteur « Mes notes »** dans le chat, à côté de Web : coupé, l'IA répond sans fouiller ta base (les notes jointes exprès restent lues).
- **Clé Tavily** (facultative) dans Réglages › IA, gardée sur le serveur ; « Tester la recherche » montre aussi si Tavily répond. Variable `CODE_AI_WEB_KEY` pour la régler dans le conteneur.

## [0.12.2] - 2026-12-17

### Modifié
- **Recherche web en mode Poussé** : l'IA choisit elle-même ses recherches, jusqu'à 25 au total (avant : 3). Pour une question complexe, elle cherche chaque partie à part (chaque option, chaque personne, chaque chiffre), puis relance des recherches tant que des faits manquent. Les modes Rapide et Normal ne changent pas.

### Ajouté
- **Créer : code ou page web** dans le menu + du chat : l'IA écrit une page HTML complète (CSS et JavaScript dedans, comme un artefact) ou un fichier de code. Une fois la page créée dans ta base, le bouton « Aperçu » l'affiche en direct sous le code.

### Corrigé
- 3 tests navigateur de la 0.12.0 (tableau de projet, tableau des comptes, dossier « projets ») : c'était les tests, pas l'appli.

## [0.12.0] - 2026-12-17

### Ajouté
- **Tableaux de projet** (kanban) : un nouveau type de fichier `.board.json`, créé depuis « Nouveau › Tableau de projet » :
  - colonnes Backlog, À faire, En cours, À vérifier, Fait (renommables, déplaçables, on en ajoute) ;
  - tickets avec priorité, domaine, projet, personnes et date ; glisser-déposer à la souris et au doigt, ou flèches gauche/droite au clavier ;
  - recherche, filtres par priorité et projet, tri, vue compacte ;
  - l'IA en crée et les remplit : outils MCP `write_board`, `add_board_card`, `move_board_card`, et le chat peut en proposer un.
- Chat IA, nouvelle barre de saisie :
  - choix de l'effort : **Rapide** (réponse courte et directe) ou **Poussé** (lit plus de fichiers, cherche sur le web, relance ses recherches, réponse complète) ;
  - bouton **+** : joindre un fichier texte (3 au plus, aussi par glisser-déposer), faire lire un dossier ou une note, demander une note, un document, un tableur, une présentation ou un tableau de projet ;
  - plus de choix du modèle dans la barre (il reste dans les Réglages) ;
  - bouton Arrêter pendant la réponse.
- Chat IA : la réflexion montre le plan, puis chaque étape avec les notes lues ; nouvelle icône animée dans le thème Studio, et choix de l'icône dans Réglages › Apparence (Auto, Vague, Rond, Étoiles, Infini).
- Recherche web animée : les recherches lancées, puis les petits logos des sites trouvés (récupérés par ton serveur, jamais par le navigateur), avec la liste des sources.
- Stats : des diagrammes de flux (sankey) à la place des barres : quel agent fait quoi, quel dossier utilise quel tag, quel dossier renvoie vers quel autre.
- Stats : carte **Tokens utilisés** (requêtes MCP comptées en mots, un token par morceau de 3 caractères) avec total, pic, série de jours et moyenne, et une grille par heure, jour ou semaine.
- Réglages › Comptes : les comptes sont dans un tableau avec recherche, filtres (statut, IA), tri par colonne, pages et densité.

### Modifié
- Un message envoyé à l'IA peut être bien plus long (fichiers joints).

## [0.11.2] - 2026-12-17

### Ajouté
- Le chat IA a un vrai **outil de recherche web** :
  - avant de répondre, l'IA choisit elle-même quoi chercher, un sujet à la fois : « Qui est Emmanuel Macron et Loïc Hervé » lance deux recherches, « Emmanuel Macron » puis « Loïc Hervé », au lieu de chercher la phrase entière ;
  - pendant sa réponse, si les résultats ne suffisent pas, elle peut relancer une recherche (2 fois au plus), même sans le bouton Web ;
  - on voit ce qu'elle cherche : « Cherche sur le web : « Emmanuel Macron », « Loïc Hervé » ».
- Wikipédia : la page dont le titre correspond au nom cherché passe en premier.
- Réglages › IA : le bouton « Tester » dit quel moteur répond depuis ton serveur (Wikipédia, DuckDuckGo, DuckDuckGo lite), pour voir si l'un d'eux est bloqué.

### Corrigé
- Chat : une bande vide d'environ 280 px restait à droite de l'écran. Le chat prend maintenant toute la largeur.

## [0.11.1] - 2026-12-17

### Corrigé
- Connexion : en tapant le code à 6 chiffres, la case se transformait en grosse bulle flottante (un nom de style partagé avec les menus de l'éditeur). Les chiffres restent maintenant dans leurs cases.
- Le champ du code est compatible avec le remplissage automatique des gestionnaires de mots de passe (Bitwarden, 1Password…) : il n'est plus masqué pour eux, seulement transparent.
- Recherche web du chat, plus fiable :
  - l'IA ne recopie plus la consigne brute (« [[Web search results…]] ») et ne mélange plus les pages web avec tes notes : les résultats sont joints à ta question, clairement marqués comme venant du web ;
  - elle cite ses sources par numéro, **[1]**, **[2]**… qui deviennent des liens cliquables dans la réponse ;
  - la recherche est nettoyée (« Non Loïc Hervé » cherche « Loïc Hervé ») ;
  - Wikipédia renvoie maintenant un vrai résumé de chaque article, et si DuckDuckGo bloque, sa version légère prend le relais.

### Ajouté
- Chat : **modifier un message déjà envoyé** (crayon sous ta bulle). La suite de la discussion est refaite à partir du message corrigé. Entrée pour envoyer, Échap pour annuler.
- Liste des discussions : **clic droit** (ou **appui long** sur téléphone) sur une discussion pour la **renommer**, la **déplacer** dans un dossier ou la **supprimer**.

## [0.11.0] - 2026-12-17

### Recherche web dans le chat
- Bouton **« Web »** à côté du champ de message : l'IA cherche aussi sur internet avant de répondre (étape « Cherche sur le web » dans « Réfléchit »).
- Les pages qu'elle cite s'affichent sous la réponse (**Sur le web :**), avec leur site.
- **Moteur intégré à l'appli** (DuckDuckGo + Wikipédia) : rien à installer, pas de clé, pas d'autre serveur.
- En option, ton propre **SearXNG** (Réglages › Paramètres supplémentaires › Chatbot IA, bouton **Tester la recherche**) ; on peut aussi couper le bouton « Web ».
- Si la recherche ne répond pas, l'IA le dit et répond quand même.

### L'IA crée des fichiers
- Demande une note, des **diapos**, un **document** ou un **tableur** : l'IA écrit le fichier (`.md`, `.slides.md`, `.html`, `.csv`) et un bouton **Créer dans ta base** l'enregistre, puis **Ouvrir**.
- Rien n'est écrit sans ton clic ; si le fichier existe déjà, l'appli demande avant de le remplacer.

## [0.10.1] - 2026-12-17

### Chat IA
- Sous la réponse, seules les notes vraiment utilisées s'affichent (citées ou lues), 3 au plus avec « +N » pour voir le reste.
- Quand tu choisis un dossier, « ce dossier » le désigne bien (l'IA ne te redemande plus lequel), et elle te tutoie.

## [0.10.0] - 2026-12-17

### Nouveau thème « Studio »
- **Thème par défaut pour tout le monde** : gris neutres, boutons « en verre », champs avec un anneau bleu, cartes à bord fin, barre du haut floutée.
- **Clair et sombre** : « Studio (auto) » suit le réglage de l'appareil, « Studio clair » et « Studio sombre » le forcent.
- À la mise à jour, chaque appareil passe **une fois** sur Studio ; tu peux ensuite rechoisir n'importe quel thème dans Réglages › Apparence, il sera gardé.

### L'IA réfléchit
- Dans le chat et l'assistant de code, un bloc **« Réfléchit »** montre ce que fait l'IA : petite grille de points animée, libellé qui brille, temps qui défile, et les **étapes** (cherche dans ta base, trouve x notes, lit tel fichier, écrit la réponse).
- Une fois la réponse finie, il se replie en **« Réfléchi pendant 3,2 s »** ; un clic rouvre les étapes. C'est **gardé avec la discussion**.
- Les animations s'arrêtent si l'appareil demande moins de mouvement.
- **Les mots de la réponse apparaissent en fondu** : flous et teintés de violet, puis nets, au fil de l'écriture.

### Éditeur IA dans les notes
- Sélectionne du texte dans une note (éditeur visuel) : une **barre** apparaît au-dessus avec **gras, italique, code, lien** et **Demander à l'IA** (ou **Ctrl+K**).
- Demandes toutes prêtes (**Améliorer, Corriger les fautes, Raccourcir, Développer, En liste, En anglais, En français, Continuer**) ou ta propre consigne.
- Le passage reste surligné pendant que l'IA écrit ; tu vois sa version arriver, puis **Remplacer**, **Ajouter dessous**, **Refaire** ou **Annuler**. Le texte changé brille un instant, **Ctrl+Z** annule.
- Seulement pour les comptes qui ont accès à l'IA, avec le chatbot activé.

### Code à 6 chiffres en cases
- Le code de connexion (et ceux de l'invitation, de la première installation et du changement de mot de passe) se tape dans **6 cases** (3 + 3), avec un curseur qui clignote. Le collage et la saisie automatique du code marchent toujours. Un code refusé fait trembler les cases.

### Importer des fichiers
- **Une zone où glisser les fichiers** (ou cliquer pour les choisir), avec un fond à points. Chaque fichier a sa **carte** : pastille Word, Excel, PowerPoint, PDF…, taille, puis « importé » ou l'erreur.

## [0.9.0] - 2026-12-17

### Écran de chat
- **Un vrai écran de discussion** : bouton ✨ (ou **Ctrl+J**), en pleine page. La liste des discussions à gauche, la discussion à droite (sur téléphone : la liste, puis la discussion en plein écran).
- **Les discussions sont gardées** sur le serveur, chacun les siennes. Titre automatique (modifiable), recherche dans la liste, suppression.
- **Dossiers de discussions** : crée un dossier, range une discussion dedans (menu en haut de la discussion), renomme ou supprime le dossier (les discussions passent alors dans « Sans dossier »).
- **Lire un dossier** / **Lire une note** : l'IA répond à partir de ce dossier (et de ses sous-dossiers) ou de ces notes, plutôt que de toute ta base. C'est gardé avec la discussion.

### Assistant de code
- Il travaille sur **le dossier du fichier ouvert** : il voit les fichiers voisins, peut en **lire d'autres** tout seul (« A lu : … »), et propose de **modifier ou créer plusieurs fichiers** d'un coup.
- Pour chaque fichier : le chemin, **nouveau** ou **+x −y lignes**, **Appliquer**, **Voir les changements** (lignes ajoutées et retirées), **Copier**. **Tout appliquer** écrit tous les fichiers. Sur le fichier ouvert, **Ctrl+Z** annule.
- Bouton **Agrandir** pour un panneau plus large.

### Plusieurs comptes
- **Rubrique à part** : Réglages › **Comptes**. La gestion des comptes n'est plus mélangée aux options IA (Paramètres supplémentaires).
- **Interrupteur « IA »** pour chaque compte dans la liste des comptes (et à l'invitation). **Coupé par défaut** : c'est toi qui donnes l'accès au chatbot, à l'assistant de code et à la prédiction IA.
- Tout le monde utilise **le même fournisseur et la même clé** (les tiens). La clé n'est jamais montrée aux autres comptes.

## [0.8.0] - 2026-12-17

### Chatbot IA
- **Pose des questions à tes notes** : bouton ✨ (ou **Ctrl+J**). L'IA cherche dans ta base, répond en direct, et donne les notes qu'elle a lues (cliquables).
- Même fournisseur que la prédiction de code (Ollama, OpenAI, ElephantPool, OpenRouter, OpenCode ou autre), avec un modèle de discussion à part si tu veux. Réglages › Paramètres supplémentaires › **Chatbot IA**.

### Assistant de code
- Dans un fichier de code, l'assistant **explique, corrige ou modifie** le code. Il voit le fichier et ta sélection.
- **Appliquer au fichier** ou **Remplacer la sélection** en un clic, avec le nombre de lignes changées. **Ctrl+Z** annule.

### Plusieurs comptes
- **Inviter quelqu'un** : Réglages › Paramètres supplémentaires › **Plusieurs comptes**. Tu donnes un identifiant, l'appli crée un lien (7 jours, une seule fois). La personne choisit son mot de passe et active son code à 6 chiffres.
- **Une base par personne** : chacun a ses notes, ses agents et ses jetons. Tu ne vois pas sa base, elle ne voit pas la tienne.
- **Espace « Partagé »** commun : en haut de la liste des fichiers, **Ma base** / **Partagé**. Tout le monde y voit et modifie les mêmes documents, et l'historique dit qui a changé quoi. Un jeton d'agent peut viser l'espace partagé.
- **Limite d'espace en Go** par compte, réglable à l'invitation ou plus tard. Au-delà, les nouvelles notes et fichiers sont refusés ; rien n'est effacé. L'espace « Partagé » a sa propre limite, qui vaut pour tout le monde. Chacun voit son espace utilisé dans Réglages › Mémoire.
- **Nouveau lien** (mot de passe et code à refaire) et **Supprimer le compte** (ses notes restent dans le dossier de données).

## [0.7.1] - 2026-12-17

### Corrigé
- **Nouveau › Code ou texte** : le fichier n'apparaissait pas et l'appli disait « Fichier vide ». Un fichier de code ou de texte peut maintenant être créé vide, il s'ouvre tout de suite dans l'éditeur.
- Plus d'extensions reconnues comme du code (.mts, .jsonc, .graphql, .proto, .scala, .ino, .gradle, .lock…). Une extension inconnue donne un message clair.

## [0.7.0] - 2026-12-17

### Prédiction de code
- **Texte grisé de l'IA** dans l'éditeur de code : quand tu t'arrêtes de taper, l'IA propose la suite en gris. **Tab** l'accepte, **Ctrl+→** (⌘+→ sur Mac) prend un seul mot, **Échap** l'ignore. Sur téléphone, touche le texte grisé ou « Accepter ».
- **Fournisseurs au choix** : Ollama (chez toi, rien ne sort de ton réseau, avec le code avant *et* après le curseur pour les modèles de code), OpenAI, ElephantPool, OpenRouter, OpenCode, ou toute autre API compatible OpenAI (LM Studio, LiteLLM…). Bouton **Charger les modèles** et bouton **Tester**.
- La clé API reste sur le serveur (fichier en 600) et ne revient jamais au navigateur. Seul ton compte y a accès, pas les agents.
- **Suggestions des mots du fichier** pendant que tu tapes, sans IA, en plus des mots-clés du langage.
- **Moteur au choix**, sur chaque appareil : les deux (par défaut), IA seulement, sans IA ou désactivée.
- Possible de tout régler par le conteneur : `CODE_AI_PROVIDER`, `CODE_AI_URL`, `CODE_AI_MODEL`, `CODE_AI_KEY` (ou `CODE_AI_KEY_FILE`).

### Réglages
- Nouvelle section **Paramètres supplémentaires** : la prédiction de code, et la place du futur chatbot IA et des comptes multiples.

## [0.6.3] - 2026-12-17

### Modifié
- Tableur : le cadre de sélection porte un petit carré en bas à droite, comme dans un tableur classique.
- Tableur : quand on sélectionne une ligne, une colonne ou une plage, la cellule de départ garde son propre cadre.

## [0.6.2] - 2026-12-17

### Corrigé
- **Réglages › Stats** : le graphe des requêtes par jour restait plat (barres à 2 px) et les mini-graphes par agent aussi. Les requêtes MCP sont bien comptées et affichées.
- **Tableur** : quand on faisait défiler, les en-têtes de la ligne et de la colonne sélectionnées laissaient voir les cellules en dessous. Le tri faisait voyager les lignes sur tout le tableau (trous, cellules décalées de leur numéro) : elles glissent maintenant juste un peu, en fondu.
- Le décalage des dossiers dans le sélecteur de dossier et l'apparition en cascade de la corbeille, qui ne s'appliquaient pas non plus.

## [0.6.1] - 2026-12-17

### Word
- **Vrai lecteur et éditeur de `.docx`** : le fichier s'ouvre tel quel (taille de page, marges, styles, polices, couleurs, listes, tableaux, images, liens, en-tête et pied de page) et se modifie directement. Il est enregistré tout seul et **reste un `.docx`**, qui se rouvre dans Word, LibreOffice ou Google Docs.
- Barre d'outils : style du paragraphe, taille, gras, italique, souligné, barré, couleur, surligneur, alignement, puces, numéros, retrait, lien, image, tableau (lignes, colonnes), saut de page. Seuls les paragraphes changés sont réécrits : le reste du fichier est gardé à l'identique.
- Sur téléphone, le texte se remet à la largeur de l'écran.

### Partage par lien
- **Durée de validité** au choix : 1 heure, 1 jour, 7 jours, 30 jours, sans limite ou jusqu'à une date. Réglages › Partages montre la date et permet de prolonger.
- **Liens courts** : 8 caractères (`/s/k7Pq2xZa`), sans lettres qui se confondent.

### Corbeille
- Ce qui est supprimé (par toi ou par un agent) part à la **corbeille**, avec « Annuler » juste après. Page **Corbeille** : restaurer, supprimer pour de bon, tout vider. Elle se vide seule au bout de 30 jours (`TRASH_DAYS`). Les agents ont `list_trash` et `restore_from_trash` en MCP.

### Réglages › Stats
- Nombre de requêtes API et MCP par jour, **par agent**, et les actions les plus faites, sur 7, 30 ou 90 jours.

### Créer un fichier
- **Vrai sélecteur de dossier** dans la fenêtre de création : l'arborescence de ta base, avec recherche et création de dossier sur place.

### Tableur
- **Animations** : le cadre de sélection glisse, une cellule modifiée s'allume, les lignes et colonnes ajoutées ou supprimées apparaissent et s'effacent en douceur, un tri fait glisser les lignes. Rien ne bouge si l'appareil demande moins d'animations.

### Releases
- Nouveau workflow **Release** : un clic sur « Run workflow » crée le tag, publie l'image Docker de la version et la release GitHub avec ses notes et ses fichiers (compose, exemples NAS, `env.example`, skill des agents, sommes SHA-256).

## [0.6.0] - 2026-12-16

### En direct
- **Modifications en direct entre appareils** : ce que tu écris sur l'ordi apparaît tout seul sur le téléphone (et l'inverse), en lecture, dans l'éditeur visuel et dans le Markdown brut, sans faire sauter le curseur ni le défilement. La liste, la carte et l'explorateur suivent aussi. Les changements des agents IA et ceux faits dans le dossier arrivent de la même façon. Nouvelle adresse `GET /api/v1/events` (Server-Sent Events).

### Partage par lien
- **Partager…** dans le menu d'une note, d'un fichier ou d'un dossier : lien en **lecture seule** ou en **lecture et modification**, protégé par un **code PIN à 4 chiffres** que tu choisis.
- La personne tape son nom et le code. Elle ne voit que ce que tu as partagé (un dossier : tout son contenu, sous-dossiers compris). Ses modifications arrivent chez toi en direct et sont signées à son nom dans l'historique.
- Après **5 codes faux**, le lien se bloque. **Réglages › Partages** liste tes liens avec qui les a ouverts, et permet de les copier, changer le mode ou le code (ce qui déconnecte les personnes déjà entrées), débloquer et supprimer.
- Nouvelle page [docs/partage.md](docs/partage.md).

## [0.5.4] - 2026-12-16

### Carte des notes
- **Plus compacte** : les notes sans lien ne partent plus loin du reste. Une force les ramène vers le centre, et les liens sont plus courts.
- **Curseur « Écartement »** dans les filtres de la carte, pour serrer ou aérer les notes. Le réglage est gardé.
- **Au doigt** : un premier toucher sur une note la met en avant avec ses voisines et affiche une fiche (nom, nombre de liens, bouton **Ouvrir**) ; un second toucher l'ouvre. Toucher le fond referme la fiche. Les notes se touchent plus facilement, et le cadrage laisse moins de marge sur téléphone. Sur téléphone, la légende se limite au nombre de notes pour ne plus cacher de nœuds.

### Téléphone
- **Dock du bas** : sur iPhone (appli ajoutée à l'écran d'accueil), il pouvait flotter au-dessus du bas de l'écran juste après l'ouverture. L'appli est maintenant fixée aux 4 bords de l'écran.

### Documentation
- Nouvelle vidéo de démo du README : éditeur visuel avec tableau, carte des notes, explorateur de fichiers et réglages en rubriques.

## [0.5.3] - 2026-12-16

### Réglages
- **Réglages rangés en 7 rubriques** : Apparence, Éditeur, Mémoire, Accès depuis Internet, Agents IA, Sécurité, À propos. Sur ordinateur, un menu à gauche ; sur téléphone, une liste façon réglages du téléphone, puis une rubrique à la fois avec un bouton retour. Chaque rubrique a sa propre adresse (`/settings/agents`…).
- **Nouvelle rubrique Éditeur** : choisir si une note s'ouvre en lecture ou en modification, l'éditeur visuel ou le Markdown brut, et l'aperçu côte à côte.
- **Captures d'écran dans Agents IA** : l'état (désactivées, prêtes, ne répond pas), un bouton **Tester** et les deux lignes à ajouter au `.env` pour les activer. L'API `GET /api/v1/render?check=1` dit si le navigateur de rendu répond.
- **Mémoire** affiche le nombre de notes, de fichiers et de liens.

## [0.5.2] - 2026-12-16

### Fichiers
- **Glisser-déposer dans la liste de gauche** : une note ou un fichier glissé sur un dossier y est rangé (liens mis à jour), et des documents lâchés depuis l'ordinateur sur un dossier y sont importés.

### Éditeurs
- **Tableaux dans l'éditeur visuel des notes** : un tableau Markdown s'affiche en vrai tableau et se modifie case par case, comme un tableur (`Tab`, `Entrée`, ajouter ou supprimer des lignes et des colonnes, aligner). Un bouton de la barre d'outils insère un nouveau tableau. Le fichier garde un tableau Markdown aux colonnes alignées.
- Les `\` d'échappement (comme `\~`) ne s'affichent plus dans l'éditeur visuel, sauf sur la ligne du curseur.

### Agents IA
- **Gros fichiers par le MCP** : nouvel outil `upload_chunk`. Un agent envoie une page, une note, un PDF ou un modèle 3D trop lourd pour un seul appel en plusieurs morceaux ; le fichier est enregistré à l'arrivée du dernier. Un envoi non fini est oublié au bout d'une heure.

## [0.5.1] - 2026-12-16

### Corrections
- Après une mise à jour, le navigateur (et Cloudflare) pouvaient garder l'ancienne interface jusqu'à une heure. Chaque fichier de l'interface est maintenant revérifié à l'ouverture : la nouvelle version s'affiche tout de suite, et rien n'est retéléchargé quand rien n'a changé.

## [0.5.0] - 2026-12-16

### Fichiers
- **Explorateur de fichiers en grand**, comme sur un ordinateur : grandes icônes ou liste détaillée (nom, type, taille, date), fil d'Ariane, nouveaux dossiers, glisser-déposer pour déplacer, sélection multiple (`Ctrl`+clic, `Maj`+clic), renommer avec `F2`, supprimer avec `Suppr`. Raccourci `Ctrl+Maj+E`.
- **Menus du clic droit** sur les fichiers, les dossiers, les diapos et les notes (ouvrir, renommer, dupliquer, télécharger, supprimer, paramètres de la diapo…), et **appui long** sur mobile pour les mêmes menus.
- Dossiers vides : création et suppression depuis l'appli et l'API (`POST /folders`, `DELETE /folders/{chemin}`).

### Éditeurs
- **Éditeur visuel des notes** : titres, gras, listes, cases à cocher, liens `[[…]]` et images s'affichent en vrai pendant qu'on écrit ; le Markdown brut reste à un clic.
- **Lecteur et éditeur PDF** : lecture page par page, recherche, zoom. Annotations : dessin à main levée, rond, flèche, rectangle, zone de texte, surligneur, 6 couleurs, annuler. Pages : tourner, supprimer, réordonner, ajouter une page blanche, fusionner un autre PDF. Le fichier reste un vrai PDF, enregistré tout seul.
- **Modèles 3D** (.glb, .gltf, .stl, .obj) : visionneuse qui tourne au doigt ou à la souris.
- **Pages web** (.html) : aperçu en direct à côté du code, dans un cadre isolé.
- Présentations : réglages par diapo (fond, couleur, police, taille, alignement, image, diapo cachée), notes de l'orateur, et **diapos libres en SVG ou HTML** (`<!-- diapo: html -->`, 1280 × 720).

### Agents IA
- Outil MCP **`screenshot`** : l'agent demande une image d'une présentation, d'un document ou d'une page pour voir le rendu. Service facultatif « rendu », voir [docs/captures.md](docs/captures.md).
- `upload_image` peut **insérer la photo directement** dans une note, un document ou une diapo (`insert_into`, `slide`, `caption`).
- Les agents peuvent déposer des modèles 3D et des pages web, et reçoivent le mode d'emploi des diapos.

### Connexion
- Case **« Rester connecté »** à la connexion (décochée : 12 h au plus) et **petit œil** pour voir le mot de passe.
- **Annonce des mises à jour** dans la page quand une nouvelle version est publiée (vérifiée toutes les 6 h, `UPDATE_CHECK=false` pour couper).

### Mobile
- La page d'accueil se rouvre depuis le menu, sans recharger l'appli.

### Corrections
- Présentations : correctif de l'affichage des diapos sur iPhone.
- `#4a6fa5` (une couleur) n'est plus pris pour un tag.
- Un fichier rouvert juste après une modification n'affiche plus l'ancienne version.

### Installation
- L'image `latest` suit maintenant `main` (après les tests) : le fichier compose de départ marche sans attendre une version GitHub.
- Tutoriels mis à jour pour l'image publique : plus de `docker login`, dépannage `unauthorized` revu.

### Documentation
- README refait pour le dépôt public, nouvelle politique de sécurité ([SECURITY.md](SECURITY.md)), nouvelle page [docs/captures.md](docs/captures.md), toute la doc et le skill mis à jour.

## [0.3.0] - 2026-12-16

### Premier lancement guidé
- Un assistant remplace l'ancien écran d'installation : bonjour avec les fonctionnalités, choix de la langue, du thème, de la structure de la mémoire, création du compte, 2FA, puis tunnel Cloudflare (facultatif, bouton **Passer**).
- Visite guidée de l'appli juste après, avec **Suivant** et **Tout passer** (ou `Échap`). Elle se relance dans Réglages → Aide.

### Structures de mémoire
- 5 modèles au choix : **Mémoire pour agents** (`memory/core.md`, `facts/` avec `preferences.md`, `materiel.md` et `infra.md`, `projects/`, `journal/` du jour, `inbox/`, `archive/`), **PARA**, **Zettelkasten**, **Simple** et **Vide**.
- Chaque modèle écrit `agents/Règles.md` pour dire aux agents où ranger quoi.
- Réglages → Structure de la mémoire : ajoute une structure à une base existante, sans rien remplacer ni supprimer.
- API : `GET /templates` et `POST /templates/{id}/apply` (administrateur seulement).

### Langues
- L'interface existe en **français, anglais, espagnol, italien et russe**. Elle suit le navigateur, et se change à l'écran de bienvenue ou dans Réglages → Langue. La page de validation MCP suit aussi.

### Cloudflare
- Le jeton du tunnel se colle directement dans l'appli (premier lancement ou Réglages), avec l'état en direct. Il est gardé dans le dossier des données en `600` et jamais réaffiché. `TUNNEL_TOKEN` dans le compose marche toujours et reste prioritaire.
- API : `GET`, `PUT` et `DELETE /tunnel` (administrateur seulement).

### Agents IA
- Nouveau skill `skills/agent-base-memory` : une fiche que Claude (appli ou Claude Code) charge tout seul pour savoir utiliser la base (chercher avant d'écrire, éviter les conflits, liens et tags, journal de l'agent, images et fichiers). Mode d'emploi dans [docs/mcp.md](docs/mcp.md#6-apprendre-à-tes-agents-à-sen-servir-skill).
- Le serveur MCP donne un mode d'emploi plus complet aux agents : lire `agents/Règles.md`, que faire en cas de conflit, tenir son journal, pas de secrets dans les notes.

### Documentation
- Nouvelle page [docs/configuration-requise.md](docs/configuration-requise.md) : mémoire, processeur et disque mesurés (64 Mo de RAM suffisent pour 1 000 notes, 128 Mo pour 10 000).

## [0.2.1] - 2026-12-16

Reprend tout ce qu'apporte la 0.2.0-beta (éditeurs intégrés), avec en plus :

### Agents IA
- Connexion MCP en collant juste l'adresse `https://ton-domaine/mcp`, comme Home Assistant : une page de validation s'ouvre (mot de passe + code à 6 chiffres si besoin), tu cliques **Autoriser**, le client reçoit son jeton tout seul. Méthode officielle du protocole MCP (OAuth 2.1, inscription automatique, PKCE). Marche derrière Cloudflare.
- Les clients connectés de cette façon apparaissent dans Réglages, Agents IA, avec le badge « connecté », et se coupent d'un clic. Les jetons manuels marchent toujours.
- Réglages : l'adresse MCP à copier est affichée en haut de la section Agents IA.

### Installation
- Fichiers compose prêts à coller qui téléchargent l'image toute prête : `compose/ugreen.yml` (NAS UGREEN), `compose/zimaos.yml` (ZimaOS, CasaOS) et `docker-compose.yml` (Portainer, Dockge, ligne de commande), avec le choix de la version (`latest`, `edge` ou un numéro).
- Tutos pas à pas pour l'appli Docker du NAS UGREEN, ZimaOS, Portainer, Dockge et la ligne de commande.

### Corrections
- Image arm64 : les dépendances s'installent sans émulation, ce qui corrige l'échec de publication sur GHCR.

### Documentation
- Nouvelle vidéo de démo d'1 minute qui montre toutes les fonctions.

## [0.2.0-beta] - 2026-12-15

Pré-version : les éditeurs intégrés, activés par défaut. Détails et limites dans [docs/editeurs.md](docs/editeurs.md).

### Éditeurs
- Document (`.html`) façon traitement de texte : titres, gras, italique, barré, couleur, listes, alignement, liens, images, tableaux ; mode code HTML.
- Tableur (`.csv`, `.tsv`) : formules en français (`SOMME`, `MOYENNE`, `SI`, `ARRONDI`…, noms anglais acceptés), copier-coller avec Excel, annuler/rétablir, lignes et colonnes, somme automatique, tri, somme et moyenne de la sélection.
- Présentations (`.slides.md`) : diapos Markdown séparées par `---`, modèles, deux colonnes, miniatures déplaçables, mode plein écran au clavier, au clic ou au doigt.
- Éditeur de code (CodeMirror 6) : coloration pour JavaScript, TypeScript, Python, HTML, CSS, JSON, YAML, SQL, Markdown, shell, Dockerfile, TOML.
- Aperçu des fichiers Word, Excel et PowerPoint dans le navigateur, et bouton « Modifier une copie » (document, tableur ou présentation). L'original n'est jamais modifié.

### Fichiers
- Menu « Nouveau » (note, document, tableur, présentation, code, dossier) et import de fichiers.
- Les fichiers apparaissent dans l'arbre avec une icône par type, dans la palette `Ctrl+K` et sur l'accueil.
- Enregistrement automatique avec détection des modifications faites en même temps par un agent.
- API : routes `/api/v1/files` (lister, lire, écrire, envoyer, déplacer, supprimer, historique). MCP : outils `list_files`, `read_file`, `write_file`, `upload_file`.

### Documentation
- Vidéo de démo animée en tête du README, avec un curseur visible (`npm run demo` la refait).
- Guide des éditeurs (`docs/editeurs.md`) et nouvelles captures.

### Tests
- Tests navigateur des éditeurs sur ordinateur, iPhone et Android ; tests du moteur de formules.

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
- Serveur MCP (Streamable HTTP) avec 11 outils (15 depuis la 0.2), adresse avec en-tête ou avec jeton.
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
