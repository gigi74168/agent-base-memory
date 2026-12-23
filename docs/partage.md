# Partage par lien et modifications en direct

## Modifications en direct

Quand l'appli est ouverte sur plusieurs appareils (ton ordi et ton téléphone, par exemple), ce que tu écris sur l'un apparaît tout seul sur l'autre, en général en moins d'une seconde.

- La note ouverte se met à jour, en lecture comme dans l'éditeur visuel ou le Markdown brut. Le curseur et le défilement ne bougent pas.
- La liste de gauche, la carte et l'explorateur suivent aussi : note créée, renommée, déplacée ou supprimée.
- Les changements faits par un agent IA (MCP, API) ou directement dans le dossier de la machine apparaissent de la même façon.
- En haut de la note, l'état affiche **Mis à jour en direct** quand un changement vient d'arriver.

Ça passe par une connexion ouverte en continu (Server-Sent Events, `GET /api/v1/events`). Si elle coupe (téléphone en veille, réseau qui change), l'appli revérifie toute seule quand tu reviens et se reconnecte.

**Derrière un proxy** (Nginx, Caddy, Traefik), coupe la mise en tampon pour `/api/v1/events` et `/api/share/*/events`, sinon les changements arrivent en retard. Cloudflare Tunnel n'a besoin de rien. L'appli envoie déjà `X-Accel-Buffering: no` et un signe de vie toutes les 25 secondes.

## Partager une note, un fichier ou un dossier

1. Clic droit (ou appui long sur téléphone) sur une note, un fichier ou un dossier, puis **Partager…**. Dans une note ouverte, c'est aussi dans le menu **⋯**.
2. Choisis ce que la personne peut faire :
   - **Lecture seule** : elle voit, sans rien changer ;
   - **Lecture et modification** : elle peut aussi modifier, et créer des notes dans un dossier partagé.
3. Choisis le **code PIN à 4 chiffres** (un code au hasard est proposé) et la **durée de validité** : 1 heure, 1 jour, 7 jours, 30 jours, sans limite, ou jusqu'à une date précise. Puis **Créer le lien**.

Le lien est court, par exemple `https://ton-adresse/s/k7Pq2xZa` : 8 caractères, sans lettres qui se confondent (pas de `0`/`O` ni `1`/`l`/`I`). Une fois la date passée, le lien ne s'ouvre plus et les personnes déjà entrées sont déconnectées ; tu peux le prolonger dans Réglages › Partages.
4. Envoie le lien **et** le code à la personne. Le bouton **Copier le lien et le code** met les deux dans le presse-papiers. Le code n'est plus affiché ensuite : il est enregistré sous forme chiffrée (scrypt), personne ne peut le relire.

Le lien ressemble à `https://memoire.ton-domaine.fr/s/Xy12…`.

### Ce que voit la personne

- Elle ouvre le lien, tape **son nom** et **le code PIN**. Son nom est retenu sur son appareil pour la prochaine fois, et elle reste connectée à ce lien 30 jours (ou jusqu'à ce que tu changes le code).
- Pour un **fichier** : seulement ce fichier.
- Pour un **dossier** : tout ce qu'il contient, sous-dossiers compris, et rien d'autre. Les liens `[[…]]` vers une note du dossier s'ouvrent dans le partage ; les liens vers le reste de ta base s'affichent comme du simple texte.
- Les images d'une note partagée s'affichent, même rangées dans `attachments/` hors du dossier, mais seulement celles que la note affiche vraiment. Celles que tu ajoutes ensuite suivent toutes seules ; celles ajoutées par la personne invitée restent masquées tant que tu ne cliques pas sur **Actualiser les images**.
- Elle voit tes changements en direct, et toi les siens. Ses modifications sont enregistrées dans l'historique git **à son nom**, suivi de « (partage) ».
- Si vous modifiez le même fichier au même moment, rien n'est écrasé : elle voit un message et peut recharger.

### Gérer ses liens

**Réglages › Partages** liste tous tes liens, avec qui les a ouverts. Pour chacun :

- **Copier le lien** ;
- **Modifier le lien** : passer de lecture à modification (ou l'inverse) et mettre un **nouveau code PIN**. Un nouveau code déconnecte tout de suite les personnes qui avaient déjà ouvert le lien ;
- **Actualiser les images** : la personne voit toutes les images que la note affiche maintenant ;
- **Débloquer** ;
- **Supprimer le lien** : il ne marche plus pour personne. Tes fichiers ne bougent pas.

## Sécurité

- **5 codes PIN faux** et le lien se bloque. La personne voit combien d'essais il lui reste. Tu le débloques dans Réglages › Partages.
- En plus, une même adresse IP est limitée à 20 essais de code en 15 minutes, tous liens confondus.
- Le lien donne accès à **un seul fichier ou dossier**. Le serveur vérifie chaque demande : la personne ne peut ni remonter dans les dossiers parents, ni ouvrir le reste de ta base, ni toucher aux réglages, aux jetons ou à l'API.
- Le cookie du lien est `HttpOnly`, propre à ce lien, et toute écriture demande l'en-tête anti-CSRF `X-ABM: 1`.
- Un dossier partagé ne montre jamais le dossier `.agent-base-memory/` ni les fichiers cachés (ceux qui commencent par un point).
- Les liens sont gardés dans `.agent-base-memory/shares.json` (code PIN chiffré, jamais en clair). Supprimer ce fichier supprime tous les liens.
- Un code à 4 chiffres est court : partage plutôt en lecture ce qui est sensible, et supprime les liens dont tu n'as plus besoin.

## API

| Méthode | Adresse | Rôle |
|---|---|---|
| `GET` | `/api/v1/events` | Flux en direct des changements (session du propriétaire) |
| `GET` | `/api/v1/shares` | Liste des liens |
| `POST` | `/api/v1/shares` | Créer un lien : `{ "path": "projets", "type": "folder", "mode": "edit", "pin": "4827", "expiresAt": "2027-01-12T18:00:00Z" }` (`expiresAt` : date ISO, ou `null` pour sans limite) |
| `PATCH` | `/api/v1/shares/:id` | Changer `mode`, `pin`, `expiresAt`, `unlock: true` ou `refreshAttachments: true` (actualiser les images) |
| `DELETE` | `/api/v1/shares/:id` | Supprimer un lien |

Ces adresses demandent ta session dans l'appli (pas un jeton d'agent). Les adresses `/api/share/:id/…` servent la page du lien et ne marchent qu'avec le cookie obtenu par le nom et le code PIN.

## Partage entre deux comptes du serveur (0.16)

Pour une personne qui a déjà un compte sur ton serveur, pas besoin de lien ni de code : menu d'une note ou d'un fichier › **Partager avec un compte…** (voir [comptes.md](comptes.md)). Elle l'ouvre avec le bouton **Avec moi**, à l'adresse `/g/<id>`, connectée avec son propre compte.

- Le partage porte sur **un seul document**, en lecture ou en modification. Le serveur vérifie à chaque demande que le document est bien partagé avec ce compte ; le reste de la base reste invisible.
- Retirer le partage, changer le droit ou supprimer un des deux comptes coupe l'accès tout de suite (le direct se coupe aussi).
- Les partages sont gardés dans `.agent-base-memory/grants.json`.

| Méthode | Adresse | Rôle |
|---|---|---|
| `GET` | `/api/v1/grants/people` | Les autres comptes du serveur, à qui partager |
| `GET` | `/api/v1/grants` | `{ out, in }` : ce que tu partages, ce qu'on te partage (`?path=` : les partages d'un document) |
| `POST` | `/api/v1/grants` | Partager : `{ "path": "projets/Recette.md", "to": "lea", "mode": "edit" }` (repartager avec la même personne change seulement le droit) |
| `PATCH` | `/api/v1/grants/:id` | Changer `mode`, avec `refreshAttachments: true` pour actualiser les images (seulement la personne qui partage) |
| `DELETE` | `/api/v1/grants/:id` | Ne plus partager (ou, pour celle qui reçoit, l'enlever de sa liste) |
| `GET` | `/api/v1/grants/:id/info`, `/items`, `/note`, `/text`, `/raw`, `/events` | Ouvrir le document partagé avec toi (mêmes réponses que `/api/share/:id/…`) |
| `PUT` | `/api/v1/grants/:id/note`, `/text` | Le modifier, avec `expected_version` (si le partage le permet) |

Ces adresses marchent avec la session de l'appli et avec un jeton d'agent du compte (`read` pour lire, `write` pour modifier un document) ; créer, changer ou retirer un partage demande la session.
