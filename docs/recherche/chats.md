# Recherche : la liste des chats

Ce que d'autres applis font, et ce qu'on en a gardé pour la v0.18.6. Documentations lues en décembre 2026.

| Projet | À retenir |
|---|---|
| Open WebUI ([historique](https://docs.openwebui.com/features/chat-conversations/chat-features/history-search.md), [dossiers](https://docs.openwebui.com/features/chat-conversations/chat-features/conversation-organization.md)) | Chats groupés par date, recherche dans les titres et les messages avec un extrait, dossiers, glisser-déposer. |
| LibreChat ([navigation](https://www.librechat.ai/docs/features/navigation), [chat temporaire](https://librechat.ai/docs/features/temporary_chat)) | Épinglés en haut, puis projets ; un chat rangé n'apparaît que dans son projet. Le chat temporaire se choisit avant le premier message, est signalé tout du long, mais reste sur le serveur (30 jours d'origine). |

## Gardé

- L'ordre épinglés, dossiers, dates. Un chat n'est qu'à un seul endroit.
- Le bouton « … » sur chaque ligne : le clic droit et l'appui long restent, mais personne ne les devine.
- Le bouton « Temporaire » visible seulement sur un chat vide, puis le nom « Chat temporaire » dans l'en-tête.

## Fait autrement

- **Rien sur le serveur** pour un chat temporaire : il vit dans la page. Le fournisseur d'IA reçoit quand même les messages, et c'est écrit à l'écran.
- **On peut le garder** après coup, ce que LibreChat ne permet pas.
