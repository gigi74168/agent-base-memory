# Installation sur NAS (UGREEN, ZimaOS…) et autres machines

L'image `ghcr.io/gigi74168/agent-base-memory` existe pour **amd64** (PC, NAS Intel/AMD, ZimaOS, ZimaBoard) et **arm64** (NAS ARM, Raspberry Pi 4/5, Mac M1+ via Docker Desktop). Docker choisit tout seul la bonne version.

Besoin minimum : 1 cœur, 64 Mo de RAM pour ~1 000 notes (128 Mo pour ~10 000), ~340 Mo de disque pour l'image en plus de tes notes. Tous les chiffres mesurés : [configuration requise](configuration-requise.md).

## Sommaire

1. [L'image toute prête](#image)
2. [NAS UGREEN (UGOS Pro)](#nas-ugreen-ugos-pro)
3. [ZimaOS / CasaOS](#zimaos--casaos)
4. [Portainer](#portainer)
5. [Dockge](#dockge)
6. [N'importe quel Linux avec Docker](#nimporte-quel-linux-avec-docker)
7. [Première connexion](#premiere-connexion)
8. [Mettre à jour, sauvegarder, dépanner](#mettre-a-jour)

<a id="image"></a>
## 1. L'image toute prête

Rien à construire ni à copier sur la machine : Docker télécharge l'image `ghcr.io/gigi74168/agent-base-memory` depuis GitHub. Il suffit de coller un fichier compose.

| Fichier | Pour qui | Besoin d'un `.env` ? |
|---|---|---|
| [`compose/ugreen.yml`](../compose/ugreen.yml) | NAS UGREEN | Non, tout est dedans |
| [`compose/zimaos.yml`](../compose/zimaos.yml) | ZimaOS, CasaOS | Non, tout est dedans |
| [`docker-compose.yml`](../docker-compose.yml) | Portainer, Dockge, Linux, Raspberry Pi, autre NAS | Facultatif (modèle : [`.env.example`](../.env.example)) |

**Quelle version ?** Dans chaque fichier, la ligne `image:` finit par :

| Étiquette | Ce que c'est |
|---|---|
| `latest` | Conseillé. La dernière version testée : mise à jour à chaque version GitHub et à chaque fusion sur `main` (seulement si tous les tests passent). |
| `edge` | Même chose que `latest`, gardé pour les anciens fichiers. |
| `0.5.0`, `0.5`… | Une version précise (`0.5.0`) ou ses correctifs seulement (`0.5`), dès qu'elle est publiée sur GitHub. |

**Image publique.** Aucun compte GitHub, aucun `docker login` : n'importe quelle machine peut télécharger l'appli. Tes notes, elles, ne quittent jamais ta machine.

<a id="nas-ugreen-ugos-pro"></a>
## 2. NAS UGREEN (UGOS Pro)

1. Dans l'appli **Fichiers**, crée le dossier `/volume1/docker/agent-base-memory/donnees`. C'est là que seront toutes tes notes.
2. Vérifie ton PUID/PGID : active SSH (*Panneau de configuration → Terminal*), connecte-toi et tape `id`. Le fichier met `PUID 1000` et `PGID 10` : change-les si `uid=` ou `gid=` sont différents.
3. Dans l'appli **Docker → Projet → Créer** :
   - Nom : `agent-base-memory`
   - Chemin : `/volume1/docker/agent-base-memory`
   - Colle tout le contenu de [`compose/ugreen.yml`](../compose/ugreen.yml).
4. **Déployer.** Docker télécharge l'image tout seul. Ouvre ensuite le conteneur → *Journal* pour lire le code d'installation.

Si ton volume n'est pas `volume1`, change le chemin dans la ligne `volumes:`.

<a id="zimaos--casaos"></a>
## 3. ZimaOS / CasaOS

1. Dans **Fichiers**, crée `/DATA/AppData/agent-base-memory/donnees`.
2. Vérifie ton PUID/PGID avec `id` (souvent `1000` et `1000` sur ZimaOS, déjà mis dans le fichier).
3. **App Store → ⋯ → Installer une application personnalisée → Importer**, et colle tout le contenu de [`compose/zimaos.yml`](../compose/zimaos.yml).
4. Installe. L'appli apparaît sur le tableau de bord ; ouvre ses logs pour le code d'installation.

Pour l'accès depuis Internet, le tunnel Cloudflare est déjà dans l'image : mets ton jeton dans la ligne `TUNNEL_TOKEN` (voir [cloudflare.md](cloudflare.md)).

<a id="portainer"></a>
## 4. Portainer

1. Crée le dossier des données sur la machine, par exemple `/srv/agent-base-memory/donnees` (ou un dossier partagé de ton NAS).
2. Dans Portainer : **Stacks → Add stack**.
   - Name : `agent-base-memory`
   - Build method : **Web editor**, et colle [`docker-compose.yml`](../docker-compose.yml).
3. En bas, **Environment variables → Add an environment variable** (ou *Advanced mode* pour tout coller d'un coup) :

   ```ini
   DOSSIER_DONNEES=/srv/agent-base-memory/donnees
   PUID=1000
   PGID=1000
   VERSION=latest
   ```

   Ajoute `TUNNEL_TOKEN=…` ici si tu utilises le tunnel Cloudflare : Portainer le garde hors du fichier.
4. **Deploy the stack.** Ensuite : **Containers → agent-base-memory → Logs** pour le code d'installation.

Mise à jour : *Stacks → agent-base-memory → Update the stack*, coche **Re-pull image and redeploy**.

<a id="dockge"></a>
## 5. Dockge

1. Dans Dockge : **+ Compose**, nom de la pile `agent-base-memory`.
2. Colle [`docker-compose.yml`](../docker-compose.yml) dans l'éditeur de gauche.
3. Dans la case **.env** juste en dessous, colle [`.env.example`](../.env.example) et adapte `DOSSIER_DONNEES`, `PUID`, `PGID` (et `TUNNEL_TOKEN` si besoin). Un chemin relatif comme `./donnees` va dans le dossier de la pile (souvent `/opt/stacks/agent-base-memory/donnees`).
4. **Déployer.** Le terminal en bas de la page affiche le code d'installation.

Mise à jour : bouton **Mettre à jour** de la pile (télécharge l'image et redémarre).

<a id="nimporte-quel-linux-avec-docker"></a>
## 6. N'importe quel Linux avec Docker

Crée un dossier, mets-y le fichier [`docker-compose.yml`](../docker-compose.yml) (copier-coller dans `nano docker-compose.yml`, ou téléchargement si le dépôt est public), puis :

```bash
mkdir -p ~/agent-base-memory && cd ~/agent-base-memory
nano docker-compose.yml   # colle le fichier
nano .env                 # facultatif : colle .env.example et adapte PUID, PGID, dossier, VERSION
docker compose up -d
docker compose logs memory
```

Sans Compose :

```bash
docker run -d --name agent-base-memory --restart unless-stopped \
  -p 3000:3000 -e PUID=$(id -u) -e PGID=$(id -g) -e TZ=Europe/Paris \
  -v "$PWD/donnees:/data" --read-only --tmpfs /tmp \
  ghcr.io/gigi74168/agent-base-memory:latest
```

<a id="premiere-connexion"></a>
## 7. Première connexion

1. Ouvre `http://IP-DU-NAS:3000`.
2. Entre le **code d'installation** affiché dans les logs. Il protège la création du compte : sans lui, personne d'autre sur ton réseau ne peut prendre la place.
   - Pour choisir le code toi-même, ajoute `SETUP_TOKEN=ton-code` dans l'environnement.
3. Choisis un identifiant et un mot de passe (10 caractères minimum).
4. Scanne le QR code avec ton appli 2FA et tape le code à 6 chiffres. Garde aussi la clé texte affichée dans un endroit sûr : c'est elle qui te permet de recréer le 2FA sur un nouveau téléphone.
5. Dans **Réglages → Jetons pour les agents**, crée un jeton par agent (voir [mcp.md](mcp.md)).

<a id="mettre-a-jour"></a>
## 8. Mettre à jour, sauvegarder, dépanner

**Mettre à jour**

```bash
docker compose pull && docker compose up -d
```

Sur UGREEN : *Docker → Projet → agent-base-memory → Recréer* (avec « télécharger l'image »). Sur ZimaOS : *Paramètres de l'appli → Mettre à jour*.

Pour rester sur une version précise, remplace `latest` par `0.5` (correctifs seulement) ou `0.5.0`.

Quand une nouvelle version sort, l'appli l'annonce en haut de la page (vérification toutes les 6 h ; `UPDATE_CHECK=false` pour couper).

**Captures d'écran pour les agents** (facultatif) : voir [captures.md](captures.md) pour activer le service « rendu ».

**Sauvegarder** : copie le dossier des données (par exemple avec Hyper Backup / la sauvegarde du NAS). Il contient tout, historique compris. Le fichier `.agent-base-memory/auth.json` contient ton compte et les jetons (hachés) : garde la sauvegarde en lieu sûr.

**Dépanner**

| Problème | Solution |
|---|---|
| `denied` ou `unauthorized` au téléchargement de l'image | Vérifie l'adresse exacte : `ghcr.io/gigi74168/agent-base-memory`. Si un ancien `docker login ghcr.io` traîne avec un jeton expiré, fais `docker logout ghcr.io` puis réessaie. |
| `manifest unknown` ou `not found` | L'étiquette n'existe pas (faute de frappe, ou numéro de version pas encore publié) : remets `latest`. |
| `permission denied` sur `/data` dans les logs | Mets le bon PUID/PGID, ou donne le dossier à ton utilisateur : `sudo chown -R 1000:1000 donnees`. |
| Code 2FA toujours refusé | Vérifie l'heure du NAS et du téléphone (synchro automatique). |
| Mot de passe ou téléphone perdu | `docker exec -it agent-base-memory abm reset-account` puis redémarre le conteneur : un nouveau code d'installation s'affiche. Les notes et les jetons sont gardés. |
| Créer un jeton sans l'interface | `docker exec -it agent-base-memory abm create-token "Mon agent" write` (marche sans redémarrer). |
| Le port 3000 est déjà pris | Change `PORT_HOTE` dans `.env`. |
| Le NAS refuse `read_only` | Enlève les lignes `read_only: true` et `tmpfs`. L'appli marche pareil, un peu moins protégée. |
| Le NAS refuse le bloc `deploy:` | Supprime-le : il ne fait que limiter la mémoire à 512 Mo. |
