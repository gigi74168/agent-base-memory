# Éditeurs intégrés (depuis la v0.2)

Tous les éditeurs sont activés par défaut, sans réglage. Ils tournent entièrement dans ton navigateur : aucun fichier n'est envoyé ailleurs. Comme pour les notes, chaque changement est enregistré tout seul, signé dans l'historique git, et un avertissement s'affiche si un agent a modifié le même fichier pendant que tu travaillais.

Pour créer un fichier : bouton **+** (barre de gauche, panneau Fichiers ou barre du bas sur téléphone), puis choisis le type. Pour ajouter des fichiers existants : **Importer des fichiers**.

| Type | Extension | Éditeur |
|---|---|---|
| Note | `.md` | Éditeur Markdown (inchangé) |
| Document | `.html` | Traitement de texte : titres, gras, listes, liens, images, tableaux |
| Tableur | `.csv`, `.tsv` | Grille avec formules en français |
| Présentation | `.slides.md` | Diapos 16/9 en Markdown, mode plein écran |
| Code et texte | `.js`, `.py`, `.sh`, `.json`, `.yaml`, `.txt`… | Éditeur de code coloré, numéros de ligne, recherche |
| Word, Excel, PowerPoint | `.docx`, `.xlsx`, `.pptx` | Aperçu, puis **Modifier une copie** |
| PDF, images, autres | | Ouvrir ou télécharger |

## Document (`.html`)

- Barre d'outils : annuler, style du paragraphe (texte, titres, citation, code), gras, italique, barré, couleur, listes, alignement, lien (`Ctrl+K`), image, tableau, ligne, effacer la mise en forme.
- Les images collées ou glissées sont enregistrées dans le dossier des données, comme dans les notes.
- Bouton **Code HTML** / **Mise en page** en haut pour passer d'un mode à l'autre.
- Un fichier HTML qui contient des scripts, des formulaires ou des styles s'ouvre directement en mode code, pour ne rien abîmer.

## Tableur (`.csv`)

- Clique (ou touche deux fois au doigt) pour modifier une cellule, ou commence à taper. `Entrée`, `Tab`, flèches, `F2`, `Suppr` comme dans un tableur classique.
- Formules qui commencent par `=` : `SOMME`, `MOYENNE`, `MIN`, `MAX`, `NB`, `NBVAL`, `SI`, `ET`, `OU`, `SIERREUR`, `ARRONDI`, `ENT`, `ABS`, `RACINE`, `PUISSANCE`, `MEDIANE`, `CONCAT`, `NBCAR`, `MAJUSCULE`, `MINUSCULE`, `SUPPRESPACE`, `AUJOURDHUI` (les noms anglais marchent aussi). Séparateur `;` et virgule décimale : `=ARRONDI(B2*1,2;2)`.
- Sélection à la souris ou au doigt, copier-coller avec Excel ou Google Sheets, `Ctrl+Z` / `Ctrl+Y`, insérer ou supprimer des lignes et colonnes, somme automatique, tri.
- La barre du bas affiche la somme, la moyenne et le nombre de cellules sélectionnées.

## Présentation (`.slides.md`)

Une présentation est une note Markdown : chaque diapo est séparée par une ligne `---`. Un agent peut donc l'écrire ou la modifier comme n'importe quelle note.

```markdown
# Mon oral de stage

Paul · janvier 2027

---

## Le réseau

- VLAN 17 pour l'IA
- Supervision Grafana

---

## Avant / après

Ancien switch 24 ports

|||

Nouveau switch 48 ports
```

- Un titre `#` seul donne une diapo de titre, une citation `>` donne une grande citation, une ligne `|||` coupe la diapo en deux colonnes.
- Images et SVG comme dans les notes : `![[schema.svg]]`.
- Modèles de diapo, miniatures déplaçables, dupliquer, supprimer.
- **Présenter** : plein écran, flèches ou espace pour avancer, clic ou glissement du doigt, `Échap` pour quitter.

## Word, Excel, PowerPoint

Ces fichiers s'affichent en aperçu. Le bouton **Modifier une copie** crée à côté un fichier modifiable :

| Fichier | Copie | Ce qui est repris | Ce qui ne l'est pas |
|---|---|---|---|
| `.docx` | Document `.html` | Titres, paragraphes, gras, italique, listes, tableaux, liens | Marges, polices exactes, en-têtes et pieds de page, commentaires |
| `.xlsx` | Tableur `.csv` (feuille affichée) | Valeurs calculées de chaque cellule | Formules, couleurs, largeurs, dates mises en forme (affichées en nombre), autres feuilles |
| `.pptx` | Présentation `.slides.md` | Titres et textes de chaque diapo | Images, couleurs, mise en page, animations, notes de l'orateur |

L'original n'est jamais modifié.

## Limites à connaître

- Un `.csv` ne garde que du texte : les formules sont enregistrées telles quelles (`=SOMME(B2:B5)`), mais pas les couleurs ni les largeurs de colonnes.
- Le tableur affiche au plus 3 000 lignes ; au-delà, ouvre le fichier dans l'éditeur de code.
- Les fichiers texte de plus de 5 Mo ne s'ouvrent pas dans les éditeurs (ils restent téléchargeables).
- Les anciens formats (`.doc`, `.xls`, `.ppt`) et OpenDocument (`.odt`, `.ods`, `.odp`) n'ont pas d'aperçu : enregistre-les d'abord en `.docx`, `.xlsx` ou `.pptx`.
- Le PDF s'ouvre dans un nouvel onglet avec le lecteur de ton navigateur.

## Pour les agents

Les agents utilisent les mêmes fichiers :

- API : `GET /api/v1/files`, `GET` / `PUT /api/v1/files/{chemin}` pour les fichiers texte, `POST /api/v1/files?path=` pour envoyer un fichier (voir [api.md](api.md)).
- MCP : outils `list_files`, `read_file`, `write_file` et `upload_file` (voir [mcp.md](mcp.md)).
- Les présentations `.slides.md` passent par les outils des notes (`write_note`, `read_note`).
