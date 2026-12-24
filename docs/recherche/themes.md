# Thèmes : ce qu'on a étudié, gardé et écarté (0.18.5)

La question : qu'est-ce qui fait qu'un thème est vraiment appliqué partout, et lisible partout ?

## Ce qu'on a lu

| Projet ou règle | Ce qu'on y trouve |
|---|---|
| Obsidian, [Colors.md](https://github.com/obsidianmd/obsidian-developer-docs/blob/main/en/Reference/CSS%20variables/Foundations/Colors.md) et [Theme guidelines.md](https://github.com/obsidianmd/obsidian-developer-docs/blob/main/en/Themes/App%20themes/Theme%20guidelines.md) | Une palette de base, puis des variables par usage (fonds, bords, bord au focus, champ). Consigne aux auteurs : surcharger les variables, pas les composants, peu de spécificité, pas de `!important`. |
| Open WebUI, [app.html](https://github.com/open-webui/open-webui/blob/main/src/app.html) et [app.css](https://github.com/open-webui/open-webui/blob/main/src/app.css) | Thème posé dans l'en-tête pour éviter le flash, `theme-color` mis à jour avec. « OLED Dark » n'est plus un thème : l'ancien réglage devient le thème sombre avec un fond noir. Le contraste élevé est une classe à part, avec des dizaines de règles par composant. |
| VS Code, [inputColors.ts](https://github.com/microsoft/vscode/blob/main/src/vs/platform/theme/common/colors/inputColors.ts) et [baseColors.ts](https://github.com/microsoft/vscode/blob/main/src/vs/platform/theme/common/colors/baseColors.ts) | Chaque jeton a une valeur pour clair, sombre, contraste élevé sombre et clair. `contrastBorder` est vide en temps normal et ajoute un trait partout en contraste élevé. |
| Material 3, [color_spec_2021.ts](https://github.com/material-foundation/material-color-utilities/blob/main/typescript/dynamiccolor/color_spec_2021.ts) | Deux traits distincts : `outline` (3:1 visé au contraste normal) et `outlineVariant` (décoratif). Chaque rôle a son « on… », et la couleur est calculée pour atteindre son contraste. |
| Radix Colors, [understanding-the-scale](https://github.com/radix-ui/website/blob/main/data/colors/docs/palette-composition/understanding-the-scale.mdx) | 12 crans par usage : 6 pour les bords décoratifs, 7 et 8 pour les bords interactifs et le focus, 9 pour les fonds pleins, 11 et 12 pour le texte. Donc jamais la même valeur pour un fond plein et pour un texte. |
| GitHub Primer, [control.json5](https://github.com/primer/primitives/blob/main/src/tokens/functional/color/control.json5) | Les contrôles ont leurs propres jetons, dont un bord « emphasis », avec des surcharges pour les thèmes à contraste élevé. |
| WCAG 2.2, [contraste non textuel](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html) et [aspect du focus](https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html) | 3:1 pour ce qui permet de reconnaître un contrôle ou son état. Un bouton avec un texte lisible n'a pas besoin de bord. Un contrôle désactivé est exempté. |
| [forced-colors](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/forced-colors) et [prefers-contrast](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/prefers-contrast) (MDN), [article d'Edge](https://blogs.windows.com/msedgedev/2020/09/17/styling-for-windows-high-contrast-with-new-standards-for-forced-colors/) | En couleurs forcées, ombres et dégradés sont retirés, les couleurs remplacées. Il faut de petites retouches, pas un autre design. |
| [Mise à jour du manifest](https://web.dev/articles/manifest-updates) (Chrome) | Les couleurs du manifest ne changent qu'après fermeture de l'appli installée. Elles ne peuvent pas suivre un thème choisi par appareil. |
| [Un thème sombre pour les iPhone OLED](https://medium.com/lookup-design/designing-a-dark-theme-for-oled-iphones-e13cdfea7ffe) (LookUp) | Le noir pur peut laisser une traînée au défilement, pour un gain d'énergie faible par rapport à un presque noir. C'est l'avis d'un designer, sans mesure publiée. |

## Ce qui était déjà bien

Un seul jeu de variables, complet pour chaque thème ; aucune règle réservée à un thème ; thème posé avant l'affichage ; `color-scheme` et `theme-color` à jour ; textes à 4,5:1.

## Ce qu'on a corrigé

- **Un accent pour le fond, un autre pour le texte** (Radix, Material). Un accent jaune donnait des liens, icônes et anneaux de focus illisibles en Studio clair. Le bouton garde la couleur exacte ; `--accent-ink` est la même teinte, foncée ou éclaircie juste assez pour 4,5:1, recalculée quand le thème change.
- **Bords des champs et des cases** à 3:1 (`--border-strong`). Les cartes et séparateurs gardent leur trait fin, qui est décoratif.
- **Interrupteurs** : bille claire sur piste claire en Studio clair éteint, et allumé dans plusieurs thèmes. Il y a maintenant une couleur de bille pour chaque état.
- **Pastilles d'état** (« chargé », « 2 erreurs trouvées ») : le texte passait sous 4,5:1 sur son fond teinté en Studio clair. La pastille grise n'avait son style que sur les pages partagées.
- **Couleurs forcées de Windows** : focus des champs, élément choisi, interrupteurs, cases et barres retrouvent un trait (`contrast.css`).
- **« Plus de contraste » de l'appareil** : même effet que Réglages › Apparence › Contraste › Renforcé.
- **OLED** : le fond reste noir pur, c'est sa raison d'être. Le texte passe de `#ffffff` à `#ebebeb` (17,6:1) pour moins éblouir.
- **Page de connexion MCP** : elle n'avait pas de `theme-color`.

## Ce qu'on a écarté

- **Un presque noir pour OLED.** Obsidian et Studio sombre jouent déjà ce rôle : qui craint les traînées peut les prendre.
- **Des thèmes « contraste élevé » séparés**, comme VS Code et Primer : dix thèmes à entretenir au lieu de cinq. Le réglage Contraste s'applique par-dessus chaque thème.
- **Générer toute la palette depuis une couleur**, comme Material : on perdrait le caractère de chaque thème. On ne calcule que l'accent choisi à la main.
- **Un manifest par thème** : l'écran d'ouverture de l'appli installée reste sombre, puis la barre prend la couleur du thème.
- **Un bord à 3:1 autour des boutons** : leur texte suffit à les reconnaître, WCAG ne le demande pas.

## Pas vérifié sur un vrai appareil

Le mode de Windows est simulé par Chromium. Les traînées OLED et la barre de Safari n'ont pas été vues sur un téléphone. D'après un [fil du forum Apple](https://developer.apple.com/forums/thread/801239), Safari 26 ignore `theme-color` et prend le fond de la page : c'est la même couleur chez nous.
