# Recherche : l'assistant de code (modification et aperçu)

Ce que d'autres projets font, ce qu'on en a gardé pour la v0.18.5, et ce qu'on a écarté. Les idées sont reprises, pas le code. Sources lues en décembre 2026.

## Ce qu'on a lu

| Projet | Fichiers | À retenir |
|---|---|---|
| [Cline](https://github.com/cline/cline) v3.38.0 | [`diff.ts`](https://github.com/cline/cline/blob/v3.38.0/src/core/assistant-message/diff.ts), [`ContextManager.ts`](https://github.com/cline/cline/blob/v3.38.0/src/core/context/context-management/ContextManager.ts), [`browser_action.ts`](https://github.com/cline/cline/blob/v3.38.0/src/core/prompts/system-prompt/tools/browser_action.ts) | Blocs cherche/remplace. Texte exact, puis espaces ignorés, puis première et dernière ligne. Les vieilles lectures de fichier sont retirées du contexte. |
| [Roo Code](https://github.com/RooCodeInc/Roo-Code) | [`multi-search-replace.ts`](https://github.com/RooCodeInc/Roo-Code/blob/main/src/core/diff/strategies/multi-search-replace.ts), [`ToolRepetitionDetector.ts`](https://github.com/RooCodeInc/Roo-Code/blob/main/src/core/tools/ToolRepetitionDetector.ts) | Ressemblance réglable, mais exacte par défaut. Numéro de ligne comme indice. Arrêt après 3 appels identiques. |
| [Continue](https://github.com/continuedev/continue) | [`findSearchMatch.ts`](https://github.com/continuedev/continue/blob/main/core/edit/searchAndReplace/findSearchMatch.ts) | Plusieurs essais du plus strict au plus souple. La recherche approchée y est coupée. |
| [Copilot Chat](https://github.com/microsoft/vscode-copilot-chat) | [`editFileToolUtils.tsx`](https://github.com/microsoft/vscode-copilot-chat/blob/main/src/extension/tools/node/editFileToolUtils.tsx), [`editFileHealing.tsx`](https://github.com/microsoft/vscode-copilot-chat/blob/main/src/extension/tools/node/editFileHealing.tsx) | N'écrit que les lignes vraiment différentes. Renvoie les erreurs apparues après la modification. |
| [Aider](https://github.com/Aider-AI/aider) | [`editblock_coder.py`](https://github.com/Aider-AI/aider/blob/main/aider/coders/editblock_coder.py), [formats](https://aider.chat/docs/unified-diffs.html), [code dans du JSON](https://aider.chat/2024/08/14/code-in-json.html) | Les mesures ci-dessous. Messages « tu voulais dire ces lignes ? », « ne renvoie pas ce qui a marché ». |
| [Codex CLI](https://github.com/openai/codex) | [`seek_sequence.rs`](https://github.com/openai/codex/blob/main/codex-rs/apply-patch/src/seek_sequence.rs) | Tirets et guillemets typographiques ramenés à leur forme simple avant de comparer. |
| [Gemini CLI](https://github.com/google-gemini/gemini-cli) | [`edit.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/tools/edit.ts), [`omissionPlaceholderDetector.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/tools/omissionPlaceholderDetector.ts), [`loopDetectionService.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/services/loopDetectionService.ts) | Refuse « le reste est inchangé ». Répare les échappements en trop. Arrête les boucles. |
| [OpenCode](https://github.com/sst/opencode) v1.0.0 | [`edit.ts`](https://github.com/sst/opencode/blob/v1.0.0/packages/opencode/src/tool/edit.ts) | Neuf façons de retrouver un passage, certaines trop souples. |
| [OpenHands](https://github.com/All-Hands-AI/openhands-aci), [SWE-agent](https://github.com/SWE-agent/SWE-agent) | `editor.py`, `windowed_edit_replace/bin/edit` | Donnent les lignes des passages en double, montrent le résultat, vérifient la syntaxe. |
| Claude Code (code fermé) | [description par un tiers](https://finisky.github.io/en/claude-code-edit-tool), [outil d'édition d'Anthropic](https://platform.claude.com/docs/en/agents-and-tools/tool-use/text-editor-tool.md) | Lire avant de modifier, passage unique obligatoire, garder les guillemets du fichier. |
| [bolt.diy](https://github.com/stackblitz-labs/bolt.diy) | [`webcontainer/index.ts`](https://github.com/stackblitz-labs/bolt.diy/blob/main/app/lib/webcontainer/index.ts), [`ChatAlert.tsx`](https://github.com/stackblitz-labs/bolt.diy/blob/main/app/components/chat/ChatAlert.tsx) | Remonte les erreurs de la page, mais il faut cliquer pour que l'IA les reçoive. |
| [Open WebUI](https://github.com/open-webui/open-webui) v0.6.36, [LibreChat](https://github.com/danny-avila/LibreChat) | `Artifacts.svelte`, `client/src/utils/artifacts.ts` | Aperçu isolé pour l'utilisateur. Dans ce qu'on a lu, rien ne revient au modèle. |
| [Playwright MCP](https://github.com/microsoft/playwright-mcp) | [README](https://github.com/microsoft/playwright-mcp#readme), [`ariaSnapshot.ts`](https://github.com/microsoft/playwright/blob/main/packages/injected/src/ariaSnapshot.ts) | Une liste rôle + nom + état suffit à un modèle pour agir, sans image. Nouveau relevé après chaque action. |
| Lovable (code fermé) | [documentation](https://docs.lovable.dev/features/browser-testing) | Clique, remplit et lit la console dans un navigateur distant. |

Pas vérifié : v0 (rien de précis trouvé), les consignes de Codex (fichiers déplacés).

## Les mesures qui ont décidé du format

- [Classement d'Aider](https://github.com/Aider-AI/aider/blob/main/aider/website/_data/polyglot_leaderboard.yml), Qwen2.5-Coder 32B : réponses bien formées à 71,6 % en cherche/remplace, 99,6 % en fichier entier (8,0 % et 16,4 % d'exercices réussis). Un petit modèle doit donc pouvoir rendre un **petit fichier entier**.
- [Mesures d'Aider sur le contexte](https://github.com/Aider-AI/aider/blob/main/aider/website/_data/quant.yml) : le même modèle dans Ollama avec 2 000 jetons de contexte tombe à 46 % de réponses bien formées, contre environ 90 %. Le contexte étroit abîme plus que le format.
- [Diff-XYZ](https://arxiv.org/abs/2510.12487), écrire un diff exact : Qwen2.5-Coder 7B réussit 0,28 en cherche/remplace contre 0,06 en diff classique ; 32B : 0,68 contre 0,23. Les **numéros de ligne** sont le point faible des petits modèles.
- Aider compte 9 fois plus d'erreurs de modification sans correspondance souple.

Ces chiffres viennent de ces projets. On ne les a pas refaits.

## Gardé

- **Cherche/remplace** aussi pour les modèles sans outils, à la place des numéros de ligne. Fichier entier pour un fichier nouveau ou court. Les anciens blocs `lines=` restent compris.
- **Du plus strict au plus souple** : exact, sans numéros de ligne recopiés, entités HTML et échappements réparés, espaces et signes typographiques, puis ligne de contexte mal recopiée. À chaque étape, le passage doit être **unique**, sinon l'IA reçoit les lignes possibles.
- **Seules les lignes que l'IA change sont écrites.** Le contexte garde son texte d'origine, son indentation et ses fins de ligne.
- **Refus du code coupé** (`...`, « le reste est inchangé »), avec la phrase en cause.
- **Messages qui disent quoi faire** : les lignes les plus proches, avec leur numéro.
- **Arrêt des boucles** : même appel répété ou 8 échecs de suite. L'IA doit alors conclure avec ce qu'elle a.
- **Mémoire juste** : dans la suite de la discussion, chaque ancien bloc devient une ligne « appliqué » ou « pas appliqué par l'utilisateur ». Le fichier envoyé est toujours la version actuelle.
- **Contexte étroit** : le vrai contexte du modèle est demandé au serveur. Le début, la sélection et le plan du fichier passent d'abord ; les vieilles lectures sont raccourcies.
- **Essayer la page** : cliquer, remplir, choisir, appuyer sur une touche. Tout se passe dans le cadre isolé, et le rapport donne rôle, nom et état de chaque bouton, puis ce qui a changé.

## Écarté

- **Première et dernière ligne seulement** (Cline, OpenCode) : le milieu n'est pas comparé, on peut effacer du code sans le savoir.
- **Prendre le premier passage trouvé** (Codex, Cline) : une fonction voisine peut être changée en silence.
- **Appliquer partout où ça ressemble** (Gemini CLI) et **ignorer les majuscules** (Continue) : même risque.
- **Demander à un second modèle de réparer** (Copilot, Gemini CLI) : trop lent sur un modèle local. Un bon message d'erreur coûte moins.
- **Montrer aux modèles un outil à plusieurs modifications par appel** : un JSON plus gros se casse plus souvent, et Aider mesure que le code dans du JSON est moins bon. L'IA peut envoyer plusieurs appels d'un coup. Si elle donne quand même une liste, elle est acceptée.
- **Navigateur distant** (Lovable) et **Playwright** : trop lourd pour une appli à héberger chez soi. Le navigateur de l'utilisateur est déjà là.
- **Cliquer par coordonnées** (Cline) : il faut un modèle qui voit les images.

## Vérifier

`node --test --test-force-exit test/v0185-code-edits.test.js` passe 28 modifications ratées typiques. Avant : 13 bonnes, 10 refusées à tort, 5 écrites au mauvais endroit ou avec un mauvais texte. Maintenant : 28 bonnes. Les cas sont écrits par nous à partir des pannes décrites dans ces projets : ils montrent que ces pannes sont traitées, pas le taux de réussite d'un vrai modèle.
