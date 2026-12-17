# Plusieurs comptes

Depuis la 0.8, tu peux inviter d'autres personnes sur ton serveur.

## Ce que chacun a

| | Toi (propriétaire) | Une personne invitée |
|---|---|---|
| Sa base | le dossier de données | `.agent-base-memory/users/<id>/` |
| Espace « Partagé » | oui | oui |
| Ses jetons et agents MCP | oui | oui, limités à sa base (ou au Partagé) |
| Chatbot et assistant de code | oui | oui, avec le fournisseur que tu as réglé |
| Inviter, limiter l'espace (le sien, celui des autres, le Partagé) | oui | non |
| Accès Internet, partages par lien, mises à jour | oui | non |

Tu ne vois pas la base d'une personne dans l'appli, et elle ne voit pas la tienne. Les deux bases sont dans ton dossier de données : pense à le dire aux personnes que tu invites.

## Inviter

1. Réglages › Paramètres supplémentaires › **Plusieurs comptes**.
2. Tape son identifiant (ex. `lea`) et, si tu veux, une limite en Go. **Inviter**.
3. Envoie-lui le lien affiché. Il marche **7 jours, une seule fois**, et n'est montré qu'une fois.
4. La personne ouvre le lien, choisit son mot de passe, scanne le QR code et tape son code à 6 chiffres.

Mot de passe perdu ou téléphone changé : **Nouveau lien**. Son mot de passe et son code sont à refaire, ses appareils et agents sont déconnectés, ses notes ne bougent pas.

## Espace « Partagé »

En haut de la liste des fichiers : **Ma base** / **Partagé**. Dans le Partagé, tout le monde voit et modifie les mêmes documents. Si deux personnes modifient la même note en même temps, la deuxième est prévenue au lieu d'écraser. L'historique garde le nom de qui a changé quoi.

Pour un agent : Réglages › Agents IA, choisis **Partagé** en créant le jeton.

Le partage par lien (envoyer une note à quelqu'un sans compte) ne marche que depuis ta propre base.

## Limite d'espace

- Se règle à l'invitation, ou plus tard en touchant l'espace utilisé dans la liste des comptes. Vide = sans limite.
- Compte : notes, fichiers et images de la personne (pas sa corbeille). Le Partagé n'est pas compté dans sa limite.
- Le **Partagé** a sa propre limite : la ligne « Partagé » en haut de la liste des comptes. Elle vaut pour tout le monde, toi compris.
- Au-delà : les nouvelles notes et les nouveaux fichiers sont refusés (« Espace plein »). Rien n'est effacé ; la personne peut supprimer des fichiers pour faire de la place.
- Chacun voit son espace utilisé dans Réglages › Mémoire.

## Supprimer un compte

La croix dans la liste. Ses appareils, jetons et agents perdent l'accès tout de suite. Ses notes restent dans `.agent-base-memory/users/<id>/` : à toi de les garder ou de les effacer.
