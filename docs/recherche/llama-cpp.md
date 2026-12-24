# llama.cpp : l'API de llama-server et la gestion du contexte

Étude faite pour la v0.18.5. Lu : le [README de llama-server](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md) et ses sources ([tools/server](https://github.com/ggml-org/llama.cpp/tree/master/tools/server)), branche master. Essayé : un vrai llama-server (build b1-f5e6915) avec de petits modèles aux poids aléatoires. Ils suffisent pour les comptes, le cache et les erreurs, pas pour juger la qualité des réponses.

## Ce que l'API offre, et ce qu'on en fait

| Point d'accès | À quoi ça sert | Utilisé ? |
|---|---|---|
| `GET /health` | prêt, ou 503 « Loading model » (sans clé) | oui, carte d'état |
| `GET /props` | contexte par slot, gabarit, `modalities.vision`, `chat_template_caps`, veille | oui : jauge, images, outils, réflexion |
| `POST /props` | changer des réglages globaux | non : aucune option modifiable aujourd'hui |
| `GET /slots` | slots occupés, tokens | oui, carte seulement (réveille un modèle en veille) |
| `/slots?action=save`, `restore`, `erase` | garder un cache sur disque | non : demande `--slot-save-path`, et `--cache-ram` garde déjà les prompts récents |
| `GET /metrics` | vitesses moyennes | oui, si `--metrics` |
| `GET /v1/models` | modèles, états en mode routeur | oui |
| `POST /models/load`, `/models/unload` | charger, libérer la mémoire | **oui, nouveau** (propriétaire) |
| `POST /models`, `DELETE /models`, `/models/sse` | télécharger, effacer, suivre | non : effacer des Go depuis un carnet de notes est risqué, et la carte se relit déjà |
| `/v1/chat/completions` | discussion | oui : `timings`, `return_progress`, `chat_template_kwargs`, `tools`, `thinking_budget_tokens` |
| `/v1/chat/completions/input_tokens` | compte exact avant l'envoi | oui |
| `/apply-template`, `/tokenize` | compte sur un serveur plus ancien | oui, en secours |
| `/v1/chat/completions/control` | couper la réflexion en direct | non : le budget suffit, Stop existe déjà |
| `/v1/stream`, `/v1/streams/lookup` | reprendre un flux coupé | non : c'est l'appli qui tient le flux, pas le navigateur |
| `/infill` | code avant et après le curseur | oui, prédiction |
| `/completion`, `/detokenize` | texte brut | non : le chat applique le bon gabarit |
| `/v1/responses`, `/v1/messages`, `count_tokens` | formats OpenAI et Anthropic | non : traduits vers le même moteur |
| `/embeddings`, `/rerank` | recherche par le sens | non : demande un autre modèle chargé (`--embeddings`), à voir à part |
| `/lora-adapters` | adaptateurs | non : réglage du serveur |
| `/tools`, `/cors-proxy` | interface web du serveur | non : la doc dit de ne pas s'en servir ailleurs |

Paramètres laissés de côté : `id_slot` (le serveur choisit déjà le slot qui ressemble le plus), `n_cache_reuse` (coupé par défaut, incompatible avec les images : c'est à celui qui lance le serveur de le choisir), `parallel_tool_calls` (l'appli accepte déjà plusieurs appels).

## Faits qui comptent

- **Contexte occupé** = `cache_n + prompt_n + predicted_n`, réflexion, outils et images compris. La réponse s'arrête à `n_ctx`, avec `finish_reason: "length"`. Un prompt trop long reçoit un 400 `exceed_context_size_error` avec `n_prompt_tokens` et `n_ctx`.
- **Le cache ne sert que pour le début commun.** Un mot changé au début fait tout relire. Les gabarits écrivent les outils au début : changer leur liste a le même effet.
- **Budget de réflexion** : vérifié sur le vrai serveur, la réflexion est coupée puis la réponse commence. Il faut que les balises du gabarit soient reconnues par le modèle ; sinon le paramètre ne fait rien.
- **Images** sans `--mmproj` : erreur 500 « image input is not supported ».

## Comment font les autres

| Projet | Contexte qui se remplit | À retenir |
|---|---|---|
| [Interface de llama.cpp](https://github.com/ggml-org/llama.cpp/tree/master/tools/ui) (`context-stats.svelte.ts`, `compaction.ts`) | seuils à 80 et 95 %, résumé en gardant les 10 dernières étapes et le même début | rend `reasoning_content` au modèle |
| [llama.vscode](https://github.com/ggml-org/llama.vscode) (`llama-agent.ts`, `completion.ts`) | compte exact à chaque tour, réserve pour la réponse, réessaie sur l'erreur de contexte, jamais en boucle | réglages de `/infill` |
| [Continue](https://github.com/continuedev/continue/blob/main/core/llm/countTokens.ts) | retire les plus vieux ; garde consignes, outils et dernier échange d'outils | marge de sécurité |
| [Cline](https://github.com/cline/cline) v3.30 (`ContextManager.ts`) | enlève d'abord les fichiers relus, puis la moitié ou le quart des messages | couper d'un coup, pas un peu à chaque tour |
| [Open WebUI](https://github.com/open-webui/open-webui) (`utils/context_compaction.py`) | résumé par le modèle, coupé par défaut, aussi au milieu des outils | compte `prompt_n + cache_n` |

Pour Open WebUI et les autres, seules les idées sont reprises, aucun code.

## Retenu (`src/context-fit.js`)

1. **Début stable** : les notes trouvées et le fichier ouvert passent devant la question au lieu des consignes. La liste d'outils ne bouge plus pendant une réponse, et les vieux messages partent par 6. Mesuré sur 12 questions avec le vrai serveur : la relecture montait de 800 à plus de 6 500 tokens par message ; elle reste autour de 2 900, sauf quand un bloc de vieux messages part. Sur une discussion très courte, c'est un peu plus qu'avant.
2. **Raccourcir avant de déborder** : vieille réflexion, vieux résultats d'outils, vieux arguments, vieux messages, derniers résultats, puis notes jointes. Jamais les consignes ni la question. On descend à 70 % de la limite pour ne pas recommencer au tour suivant.
3. **Erreur de contexte** : un seul nouvel essai, avec les chiffres du serveur. **Contexte plein en pleine réponse** : l'appli fait de la place et demande la suite, une fois.
4. **Jauge** : ce que les outils ont lu ne revient pas au message suivant, la jauge l'enlève.
5. **Prédiction** : le début envoyé avance par pas de 2 000 caractères, pour que le cache serve pendant que tu tapes.

## Écarté

- **Résumé par le modèle au milieu d'une réponse** : long sur une machine locale et imprévisible. Le bouton Compacter reste là pour une discussion entière.
- **Début stable pour Ollama** : son cache marche pareil, mais ce n'est pas mesuré. À essayer ensuite. Son vrai contexte sert déjà à raccourcir, à partir de 5 000 tokens estimés.
- **Anneau de morceaux de code** (`input_extra` de llama.vscode) : il faudrait envoyer d'autres fichiers à chaque frappe.
