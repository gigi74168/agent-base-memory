# Éditeurs intégrés

Tous les éditeurs sont activés par défaut, sans réglage. Ils tournent entièrement dans ton navigateur : aucun fichier n'est envoyé ailleurs. Comme pour les notes, chaque changement est enregistré tout seul, signé dans l'historique git, et un avertissement s'affiche si un agent a modifié le même fichier pendant que tu travaillais.

Pour les notes, **Réglages → Éditeur** choisit l'ouverture en lecture ou en modification, l'éditeur visuel ou le Markdown brut, et l'aperçu côte à côte (retenu sur chaque appareil).

Pour créer un fichier : bouton **+** (barre de gauche, panneau Fichiers ou barre du bas sur téléphone), puis choisis le type. Pour ajouter des fichiers existants : **Importer des fichiers**.

| Type | Extension | Éditeur |
|---|---|---|
| Note | `.md` | Éditeur visuel (titres, gras, cases à cocher, tableaux modifiables) ou Markdown brut |
| Document | `.html` | Traitement de texte : titres, gras, listes, liens, images, tableaux |
| Page web | `.html` avec scripts ou styles | Aperçu en direct, isolé, plus le code |
| Tableur | `.csv`, `.tsv` | Grille avec formules en français |
| Présentation | `.slides.md` | Diapos 16/9 en Markdown, réglages par diapo, diapos libres en HTML, mode plein écran |
| Code et texte | `.js`, `.py`, `.sh`, `.json`, `.yaml`, `.txt`… | Éditeur de code coloré, numéros de ligne, recherche |
| Word | `.docx` | Lecture et modification du fichier lui-même, qui reste un `.docx` |
| Excel, PowerPoint | `.xlsx`, `.pptx` | Aperçu, puis **Modifier une copie** |
| PDF | `.pdf` | Lecteur (pages, zoom, recherche) et éditeur : dessin, formes, zones de texte, pages |
| Modèle 3D | `.glb`, `.gltf`, `.obj`, `.stl`, `.3mf`, `.ply` | Visionneuse 3D : tourner, zoomer, plein écran |
| Images, autres | | Aperçu ou téléchargement |

## Explorateur de fichiers

Bouton **Explorateur** dans la barre de gauche (ou `Ctrl+Maj+E`), ou **Ouvrir dans l'explorateur** dans le menu d'un dossier. Il prend toute la page, comme l'explorateur de Windows :

- **Grandes icônes** (avec miniatures des images) ou **liste** avec les colonnes Nom, Type, Modifié et Taille (clique sur une colonne pour trier).
- Fil d'Ariane cliquable en haut, bouton du dossier parent, filtre du dossier, tri.
- **Nouveau** : dossier, note, document, tableur, présentation, code, ou importer des fichiers. La fenêtre de création a un **vrai sélecteur de dossier** : l'arborescence de ta base, avec recherche et bouton pour créer un dossier sur place.
- À la souris : clic pour choisir, `Ctrl`+clic ou `Maj`+clic pour en choisir plusieurs, double-clic pour ouvrir, glisser sur un dossier pour déplacer, glisser des fichiers de l'ordinateur pour les importer.
- Au clavier : flèches, `Entrée` pour ouvrir, `Retour arrière` pour remonter, `F2` pour renommer, `Suppr` pour supprimer, `Ctrl+A` pour tout choisir.
- Au doigt : un toucher ouvre, un appui long ouvre le menu.
- Un dossier vide se supprime depuis son menu. Un dossier qui contient encore des fichiers est gardé.

Dans la **liste de gauche** aussi : glisse une note ou un fichier sur un dossier pour l'y ranger, ou lâche des documents de l'ordinateur sur un dossier pour les importer dedans (dans le vide : à la racine). Un dossier fermé s'ouvre si tu restes un instant dessus.

## Menus du clic droit et de l'appui long

Un clic droit (ou un appui long au doigt) sur un fichier, un dossier ou une diapo ouvre ses options, comme sur un ordinateur : ouvrir, ouvrir dans un nouvel onglet, renommer ou déplacer, dupliquer, copier le lien `[[…]]`, télécharger, historique des versions, voir dans le graphe, supprimer. Sur un dossier : ouvrir dans l'explorateur, nouveau dossier ici, supprimer le dossier. Sur une diapo : paramètres de la diapo, ajouter un titre, une liste, une image ou une citation, couper en deux colonnes, nouvelle diapo après, dupliquer, monter, descendre, masquer, présenter à partir d'ici, supprimer.

## Note (`.md`)

- **Éditeur visuel** (par défaut) : les titres sont en grand, le gras et l'italique s'affichent, les cases `- [ ]` se cochent d'un clic, les liens `[[…]]` sont soulignés. Les signes Markdown n'apparaissent que sur la ligne où se trouve le curseur.
- **Tableaux** : un tableau Markdown (`| a | b |`) s'affiche en vrai tableau et se modifie case par case, comme dans un tableur. `Tab` passe à la case suivante (et ajoute une ligne à la fin), `Entrée` descend, `Maj+Entrée` va à la ligne dans la case. Au-dessus du tableau : ajouter ou supprimer une ligne ou une colonne, aligner la colonne, et **MD** pour le modifier en Markdown. Le bouton tableau de la barre d'outils en insère un nouveau. Le fichier garde un tableau Markdown, avec des colonnes bien alignées.
- **Markdown brut** : le texte avec tous ses signes. Le bouton en haut passe de l'un à l'autre, et le choix est gardé.
- Le fichier reste du Markdown ordinaire, lisible par les agents et par n'importe quel éditeur.
- Pour montrer une page web ou un modèle 3D dans une note : `![[page.html]]` ou `![[robot.glb]]` (hauteur en pixels possible : `![[robot.glb|400]]`).

## Document (`.html`)

- Barre d'outils : annuler, style du paragraphe (texte, titres, citation, code), gras, italique, barré, couleur, listes, alignement, lien (`Ctrl+K`), image, tableau, ligne, effacer la mise en forme.
- Les images collées ou glissées sont enregistrées dans le dossier des données, comme dans les notes.
- Bouton **Code HTML** / **Mise en page** en haut pour passer d'un mode à l'autre.
- Un fichier HTML qui contient des scripts, des formulaires ou des styles est une **page web** : il s'ouvre en **Aperçu**, en direct, dans un cadre isolé (ses scripts ne peuvent rien lire de ta base). Les onglets **Mise en page** et **Code HTML** restent disponibles, et **Voir la page seule** l'ouvre en plein onglet.
- Une page web doit tenir dans un seul fichier : ses styles et scripts dedans. Les fichiers voisins (`.css`, images de la base) ne sont pas chargés, les adresses `https://` le sont.

## Tableur (`.csv`)

- Clique (ou touche deux fois au doigt) pour modifier une cellule, ou commence à taper. `Entrée`, `Tab`, flèches, `F2`, `Suppr` comme dans un tableur classique.
- Formules qui commencent par `=` : `SOMME`, `MOYENNE`, `MIN`, `MAX`, `NB`, `NBVAL`, `SI`, `ET`, `OU`, `SIERREUR`, `ARRONDI`, `ENT`, `ABS`, `RACINE`, `PUISSANCE`, `MEDIANE`, `CONCAT`, `NBCAR`, `MAJUSCULE`, `MINUSCULE`, `SUPPRESPACE`, `AUJOURDHUI` (les noms anglais marchent aussi). Séparateur `;` et virgule décimale : `=ARRONDI(B2*1,2;2)`.
- Les changements sont animés : le cadre de sélection glisse d'une cellule à l'autre, une cellule modifiée s'allume, une ligne ou une colonne ajoutée apparaît en douceur, une supprimée s'efface, et un tri fait glisser les lignes à leur nouvelle place. Si ton appareil demande moins d'animations, tout s'affiche sans mouvement.
- Sélection à la souris ou au doigt, copier-coller avec Excel ou Google Sheets, `Ctrl+Z` / `Ctrl+Y`, insérer ou supprimer des lignes et colonnes, somme automatique, tri.
- La barre du bas affiche la somme, la moyenne et le nombre de cellules sélectionnées.

## Présentation (`.slides.md`)

Une présentation est une note Markdown : chaque diapo est séparée par une ligne `---`. Un agent peut donc l'écrire ou la modifier comme n'importe quelle note.

```markdown
# Rapport de projet

Camille Martin · mars 2027

---

## Le réseau

- Un réseau séparé pour les tests
- Supervision des serveurs

---

## Avant / après

Ancien switch 24 ports

|||

Nouveau switch 48 ports
```

- Un titre `#` seul donne une diapo de titre, une citation `>` donne une grande citation, une ligne `|||` coupe la diapo en deux colonnes.
- Images et SVG comme dans les notes : `![[schema.svg]]`, ou du SVG et du HTML écrits directement dans la diapo.
- Notes de l'orateur : après une ligne `Note:` en bas de la diapo.
- Modèles de diapo, miniatures déplaçables, dupliquer, supprimer, masquer.
- **Réglages de la diapo** (clic droit ou appui long, ou bouton Réglages) : couleur ou image de fond, couleur et police du texte, taille, alignement, diapo masquée. Ils sont écrits en tête de la diapo :

```markdown
<!-- diapo: fond=#0f172a; couleur=#f8fafc; police=serif; taille=120%; align=centre -->
## Ma diapo
```

  `fond` accepte aussi un dégradé (`linear-gradient(135deg, #1e293b, #7c3aed)`). Polices : `sans`, `serif`, `mono`, `arrondie`, `manuscrite`. `texte=clair` ou `texte=sombre` règle le contraste, `cachee` masque la diapo pendant la présentation.
- **Diapo libre** : une diapo qui commence par `<!-- diapo: html -->` contient une vraie page HTML/CSS/JavaScript (dessins SVG, animations, mise en page au pixel), affichée en 1280×720 dans un cadre isolé.
- **Présenter** : plein écran, flèches ou espace pour avancer, clic ou glissement du doigt, `Échap` pour quitter.
- Sur téléphone, un appui long sur une diapo ou une miniature ouvre les mêmes options que le clic droit.

## PDF

Le PDF s'ouvre dans l'appli :

- **Lire** : pages à la suite, numéro de page, zoom (`%` pour revenir à la largeur), recherche dans le texte (`Ctrl+F`), téléchargement.
- **Modifier** (bouton en haut) :
  - outils : sélection, dessin libre, surligneur, rectangle, rond, flèche, zone de texte ;
  - couleur, épaisseur ou taille du texte, annuler (`Ctrl+Z`), supprimer l'élément choisi (`Suppr`) ;
  - en mode sélection, on déplace un élément au doigt ou à la souris ; un deuxième toucher sur une zone de texte la modifie ;
  - sous chaque page : tourner, monter, descendre, ajouter une page blanche, supprimer la page ;
  - menu **Pages** : page blanche à la fin, ou ajouter les pages d'un autre PDF (de la base ou de l'appareil).
- Chaque changement est enregistré tout seul dans le fichier, qui reste un vrai PDF : les formes et le texte ajoutés y sont dessinés, et s'ouvrent pareil dans n'importe quel lecteur.
- Un PDF protégé par un mot de passe ne s'ouvre pas ici : télécharge-le.

## Modèles 3D

`.glb`, `.gltf`, `.obj`, `.stl`, `.3mf` et `.ply` s'affichent en 3D : on tourne autour à la souris ou au doigt, la molette ou deux doigts zooment. La visionneuse n'est chargée qu'à l'ouverture d'un modèle. Un `.gltf` qui dépend de fichiers voisins (textures, `.bin`) a besoin d'eux dans le même dossier ; un `.glb` contient tout.

## Word (`.docx`)

Un `.docx` s'ouvre tel quel, comme une page : taille de page et marges du document, styles (titres, citation…), polices, couleurs, surlignage, listes à puces et numérotées, tableaux (bordures, fond, cellules fusionnées), images, liens, en-tête et pied de page.

- **Modifier** passe en édition ; **Terminé** revient à la lecture. Le fichier est enregistré tout seul, **toujours en `.docx`**, au même endroit : tu peux le rouvrir ensuite dans Word, LibreOffice ou Google Docs.
- Barre d'outils : annuler / rétablir, style du paragraphe, taille, gras, italique, souligné, barré, couleur, surligneur, alignement, puces, numéros, retrait, lien, image, tableau (insérer, ajouter ou supprimer une ligne ou une colonne, supprimer le tableau), saut de page, effacer la mise en forme.
- Comme dans Word : `Tab` décale un point de liste, `Retour arrière` au début d'un point enlève la puce, `Entrée` sur un point vide termine la liste. `Ctrl+B`, `Ctrl+I`, `Ctrl+U` marchent aussi. Un collage arrive en texte simple.
- Zoom `−` / `+`, et le pourcentage remet la page à la largeur de l'écran. Sur téléphone, le texte se remet à la largeur de l'écran pour rester lisible.
- Seuls les paragraphes et tableaux que tu changes sont réécrits : le reste du fichier (styles, numérotation, en-têtes, commentaires, propriétés…) est gardé à l'identique.
- Ce qui reste en lecture seule et n'est jamais abîmé : en-têtes et pieds de page, zones de texte et formes, équations, sommaires et champs, suivi des modifications (un paragraphe avec des modifications suivies ou une équation ne se modifie pas ici).

## Prédiction de code

Dans l'éditeur de code (`.js`, `.py`, `.json`…) :

- **Suggestions des mots du fichier** : un menu propose les mots déjà écrits et les mots-clés du langage. Entrée pour choisir.
- **Texte grisé de l'IA** : quand tu t'arrêtes de taper en fin de ligne, l'IA propose la suite en gris. **Tab** l'accepte, **Ctrl+→** (⌘+→ sur Mac) prend un seul mot, **Échap** l'ignore. Sur téléphone, touche le texte grisé ou « Accepter ».

Réglages › **Paramètres supplémentaires** : fournisseur (Ollama, llama.cpp, OpenAI, ElephantPool, OpenRouter, OpenCode ou une autre API compatible OpenAI), adresse, clé, modèle, **Charger les modèles** et **Tester**. Le **moteur** se choisit au même endroit, pour chaque appareil : **Les deux** (par défaut), **IA seulement**, **Sans IA** (gratuit et instantané) ou **Désactivée**.

| Fournisseur | Adresse par défaut | Clé |
|---|---|---|
| Ollama | `http://ollama:11434` | non |
| llama.cpp | `http://llamacpp:8080` | seulement avec `--api-key` |
| OpenAI | `https://api.openai.com/v1` | oui |
| ElephantPool | `https://app.elephantpool.ai/api/gateway/v1` | oui |
| OpenRouter | `https://openrouter.ai/api/v1` | oui |
| OpenCode | `https://opencode.ai/inference/openai/v1` | oui |
| Autre | celle que tu donnes (finit par `/v1`) | si l'API en demande une |

- Avec Ollama, rien ne sort de ton réseau. Un **modèle de code** (`qwen2.5-coder`, `codellama`, `starcoder2`…) voit le code avant **et** après le curseur ; un modèle de discussion marche aussi, un peu moins bien.
- Avec les autres, le code autour du curseur (jusqu'à 6 000 caractères avant, 2 000 après) est envoyé au fournisseur.
- La clé reste sur le serveur, dans `.agent-base-memory/code-ai.json` (mode 600), et ne revient jamais au navigateur. Les agents (jetons, MCP) n'y ont pas accès.

### llama.cpp (llama-server)

```yaml
services:
  llamacpp:
    image: ghcr.io/ggml-org/llama.cpp:server
    volumes: ["./modeles:/models"]
    command: -m /models/mon-modele.gguf -c 16384 -np 1 --metrics --host 0.0.0.0 --port 8080
```

- **Adresse** avec ou sans `/v1`. Si l'appli n'est pas sur le même réseau Docker, donne l'adresse de la machine (lancé à la main, llama-server récent écoute sur le port 9931).
- **Carte d'état** dans Réglages › IA et chatbot : contexte réel par discussion (`-c` partagé entre les slots `-np`), contexte d'entraînement, quantification, taille, slots occupés, ce que le modèle sait faire et vitesses moyennes. Elle se met à jour toutes les 5 secondes, 5 minutes au plus sans y toucher.
- **Dans le chat** : la jauge utilise le vrai contexte et les tokens comptés par le serveur ; la vitesse sous la réponse est la sienne. Ouvre la jauge pour voir la lecture du prompt et la part reprise du cache. Une réponse arrêtée parce que le contexte est plein le dit.
- **Prédiction de code** : `/infill` (code avant et après le curseur) avec un modèle qui sait le faire (Qwen Coder…), sinon par la discussion.
- **Mode routeur** (llama-server lancé sans modèle) : la carte et le menu des modèles montrent lesquels sont chargés ; un modèle se charge à la première demande. **Charger** le prépare d'avance, **Décharger** libère sa mémoire (propriétaire seulement).
- **Contexte qui se remplit** : l'appli raccourcit d'abord les vieux résultats d'outils et les vieux messages, jamais ta question. La réponse affiche alors « Contexte serré : raccourci ». Si ça arrive souvent, augmente `-c`.
- **Réflexion** : elle s'arrête à temps pour laisser de la place à la réponse (serveur récent).
- **Images** : lance le serveur avec le fichier `--mmproj` du modèle, sinon il les refuse.
- **Vitesse** : l'appli garde le début de la discussion identique d'un message à l'autre, le serveur ne relit que la fin. `--cache-ram` règle la mémoire gardée pour les discussions récentes.
- `/slots` coupé (`--no-slots`) ou `/metrics` absent (il faut `--metrics`) : la carte le dit, le reste marche.
- Avec `--sleep-idle-seconds`, laisser la carte ouverte retarde la mise en veille (lire `/slots` compte comme une demande) ; une fois en veille, elle ne réveille pas le modèle.

Détails et choix : [recherche/llama-cpp.md](recherche/llama-cpp.md).

La jauge utilise aussi le vrai contexte d'**Ollama** : celui du modèle chargé (`/api/ps`), sinon le `num_ctx` de son Modelfile.

## Assistant de code

Dans un fichier de code, bouton **Assistant** (ou ✨, ou **Ctrl+J**) : l'assistant travaille sur **le dossier du fichier ouvert**.

- Il voit le fichier (ou ta sélection), la liste des fichiers du dossier et les petits fichiers voisins.
- Il a des **outils** : lire un fichier (ou quelques lignes), chercher un texte dans le dossier, modifier un passage, créer un fichier, vérifier la syntaxe (HTML et ses scripts, JavaScript, JSON, CSS, YAML, SVG, sans exécuter le code) et **regarder l'aperçu**. Il reste dans le dossier du fichier ouvert, plus les fichiers que tu ajoutes.
- **Rien n'est enregistré sans toi** : il travaille sur une copie en mémoire. À la fin, chaque changement a son cadre : le chemin, **nouveau** ou **+x −y** lignes, **Appliquer**, **Voir les changements**, **Copier**. **Tout appliquer** fait tout d'un coup, et le mode **Auto** applique tout seul.
- Si tu as modifié le fichier pendant qu'il travaillait, ses changements retrouvent leur place. Si les lignes visées ont changé, l'appli refuse au lieu d'écrire au mauvais endroit.
- Sur le fichier ouvert, la modification passe par l'éditeur : **Ctrl+Z** annule. Avec une sélection, **Remplacer la sélection**.
- Un passage recopié avec de petites erreurs (espaces, guillemets, numéros de ligne) est retrouvé s'il n'y a qu'un endroit possible. Sinon rien n'est changé, et l'IA doit préciser. Du code raccourci (`...`, « le reste est inchangé ») est refusé.
- Un bloc marqué **Pas appliqué** n'a pas de bouton : l'IA n'a pas retrouvé le passage. Tu peux le copier, ou lui redemander.
- Il sait ce que tu as **appliqué** ou laissé de côté dans la discussion.
- **Gros fichier** (jusqu'à 400 000 caractères) ou petit modèle : il reçoit le début, ta sélection et le plan du fichier, puis lit le reste par morceaux. Sélectionne le passage qui t'intéresse pour aller plus vite.
- S'il tourne en rond, l'appli l'arrête et il conclut avec ce qu'il a.
- En **Plan d'abord** et **Question**, il n'a pas les outils pour modifier.
- Il ne supprime jamais de fichier. **Agrandir** donne un panneau plus large.

### Il voit ce qu'il crée

Quand il travaille sur une page (`.html`, `.svg`, `.md`, ou un `.css` / `.js` qu'une page utilise), ton navigateur affiche sa version de travail dans le panneau, en taille **ordinateur** et **téléphone** (touche un nom pour agrandir). L'IA reçoit un **rapport** : erreurs JavaScript avec leur ligne, fichiers qui ne chargent pas, texte visible, place et taille des éléments, débordements, contrastes trop faibles, zones vides. Elle corrige, puis regarde encore (6 fois au plus par réponse). Si elle oublie de regarder, l'appli vérifie à sa place et lui renvoie les erreurs.

- Il peut **essayer la page** : cliquer sur un bouton, remplir un champ, choisir dans une liste, appuyer sur une touche. Il apprend ce qui a changé, ou pourquoi ça n'a pas marché (bouton désactivé, caché, recouvert). Les liens vers d'autres sites ne sont pas suivis.
- Ça marche **sans rien installer**. Avec le service [rendu](captures.md) et un modèle qui voit les images, l'IA reçoit en plus de vraies **captures**. Le panneau dit toujours ce qu'elle a eu : captures, ou rapport écrit.
- Les fichiers voisins (css, js, images) sont inclus dans cet aperçu. L'aperçu normal d'une page dans l'appli, lui, ne les charge pas : pour une page à garder dans l'appli, mets tout dans le `.html`.
- La page est isolée : pas d'accès à l'appli, à ta session ni à tes notes. Elle ne peut charger que des bibliothèques, polices et images de quelques sites connus (jsDelivr, unpkg, cdnjs, Google Fonts, Unsplash…) et n'envoie rien ailleurs. Une page qui interroge une API affichera donc une erreur ici, sans que ce soit un bug.
- Si l'onglet dort ou répond trop tard, l'IA continue et te dit qu'elle n'a pas vérifié la page.
- Un modèle **sans outils** marche aussi : il écrit ses changements dans sa réponse (texte à chercher, texte à mettre), et l'appli lui renvoie les erreurs de la page.

Comment les autres font, et pourquoi on a choisi ça : [recherche](recherche/assistant-code.md).

## Écran de chat

Hors d'un fichier de code, ✨ (ou **Ctrl+J**) ouvre l'écran **Assistant** (`/chat`) : l'IA répond à partir de tes notes et cite celles qu'elle a lues.

- Les discussions sont **gardées** (une liste par compte), avec un titre automatique que tu peux changer.
- **Dossiers** : bouton dossier en haut de la liste, ou menu en haut d'une discussion pour la ranger. Renommer ou supprimer un dossier ne supprime pas ses discussions.
- **Lire un dossier** / **Lire une note** : l'IA lit en priorité ce dossier (et ses sous-dossiers) ou ces notes. La croix sur l'étiquette arrête.
- **Éditeur IA** : dans une note, sélectionne du texte puis **Demander à l'IA** (ou Ctrl+K) dans la petite barre. Choisis une demande toute prête ou écris la tienne, puis **Remplacer** ou **Ajouter dessous**. Ctrl+Z annule.
- **Réfléchit** : pendant qu'elle travaille, l'IA montre ses étapes (cherche, trouve, lit, écrit) et le temps passé. À la fin, ça se replie en « Réfléchi pendant x s » ; un clic rouvre les étapes. Même chose dans l'assistant de code.

Réglages › Paramètres supplémentaires › **Chatbot IA** : activer, choisir un modèle de discussion, **Tester**.

## Excel, PowerPoint

Ces fichiers s'affichent en aperçu. Le bouton **Modifier une copie** crée à côté un fichier modifiable :

| Fichier | Copie | Ce qui est repris | Ce qui ne l'est pas |
|---|---|---|---|
| `.xlsx` | Tableur `.csv` (feuille affichée) | Valeurs calculées de chaque cellule | Formules, couleurs, largeurs, dates mises en forme (affichées en nombre), autres feuilles |
| `.pptx` | Présentation `.slides.md` | Titres et textes de chaque diapo | Images, couleurs, mise en page, animations, notes de l'orateur |

L'original n'est jamais modifié.

## Limites à connaître

- Un `.csv` ne garde que du texte : les formules sont enregistrées telles quelles (`=SOMME(B2:B5)`), mais pas les couleurs ni les largeurs de colonnes.
- Le tableur affiche au plus 3 000 lignes ; au-delà, ouvre le fichier dans l'éditeur de code.
- Les fichiers texte de plus de 5 Mo ne s'ouvrent pas dans les éditeurs (ils restent téléchargeables).
- Les anciens formats (`.doc`, `.xls`, `.ppt`) et OpenDocument (`.odt`, `.ods`, `.odp`) n'ont pas d'aperçu : enregistre-les d'abord en `.docx`, `.xlsx` ou `.pptx`.
- L'éditeur PDF ajoute des dessins et du texte par-dessus les pages : il ne modifie pas le texte d'origine du PDF, et les formulaires PDF ne se remplissent pas encore.
- Le texte ajouté dans un PDF utilise une police standard : les lettres hors de l'alphabet latin (cyrillique, emoji…) y sont remplacées par `?`.

## Pour les agents

Les agents utilisent les mêmes fichiers :

- API : `GET /api/v1/files`, `GET` / `PUT /api/v1/files/{chemin}` pour les fichiers texte, `POST /api/v1/files?path=` pour envoyer un fichier (voir [api.md](api.md)).
- MCP : outils `list_files`, `read_file`, `write_file` et `upload_file` (voir [mcp.md](mcp.md)).
- Les présentations `.slides.md` passent par les outils des notes (`write_note`, `read_note`).
- `upload_image` avec `insert_into` (et `slide` pour une présentation) place une image directement dans une note, une diapo ou un document.
- L'outil `screenshot` renvoie une image du rendu, pour qu'un agent vérifie sa présentation ou sa page (voir [captures.md](captures.md)).
