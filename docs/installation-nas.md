# Installation sur NAS (UGREEN, ZimaOS…) et autres machines

L'image `ghcr.io/gigi74168/agent-base-memory` existe pour **amd64** (PC, NAS Intel/AMD, ZimaOS, ZimaBoard) et **arm64** (NAS ARM, Raspberry Pi 4/5, Mac M1+ via Docker Desktop). Docker choisit tout seul la bonne version.

Besoin minimum : 1 cœur, ~60 Mo de RAM au repos (limite conseillée 512 Mo), quelques Mo de disque en plus de tes notes.

## Sommaire

1. [Image privée : se connecter à GHCR](#image-privee)
2. [NAS UGREEN (UGOS Pro)](#nas-ugreen-ugos-pro)
3. [ZimaOS / CasaOS](#zimaos--casaos)
4. [N'importe quel Linux avec Docker](#nimporte-quel-linux-avec-docker)
5. [Première connexion](#premiere-connexion)
6. [Mettre à jour, sauvegarder, dépanner](#mettre-a-jour)

<a id="image-privee"></a>
## 1. Image privée : se connecter à GHCR

Tant que le dépôt GitHub est privé, l'image l'est aussi. Il faut que la machine se connecte une fois à GHCR :

1. Sur GitHub : **Settings → Developer settings → Personal access tokens → Tokens (classic) → Generate new token**.
2. Coche seulement **`read:packages`**, mets une date d'expiration, génère, copie le jeton.
3. Sur la machine (en SSH) :

   ```bash
   docker login ghcr.io -u gigi74168
   # colle le jeton quand il demande le mot de passe
   ```

Si un jour tu rends le dépôt public, tu peux aussi rendre le paquet public (GitHub → ton profil → Packages → agent-base-memory → Package settings) et cette étape disparaît.

## 2. NAS UGREEN (UGOS Pro)

1. **Crée le dossier de la base** dans l'appli *Fichiers*, par exemple `/volume1/docker/agent-base-memory/donnees`. C'est là que seront toutes tes notes.
2. **Trouve ton PUID/PGID** : active SSH (*Panneau de configuration → Terminal*), connecte-toi et tape `id`. Note `uid=` (PUID) et `gid=` (PGID).
3. **Connecte GHCR** (section 1), en SSH.
4. Dans l'appli **Docker → Projet → Créer** :
   - Nom : `agent-base-memory`
   - Chemin : `/volume1/docker/agent-base-memory`
   - Colle le contenu de [`docker-compose.yml`](../docker-compose.yml), puis remplace les variables ou crée le fichier `.env` à côté (modèle : [`.env.example`](../.env.example)) avec :

     ```ini
     DOSSIER_DONNEES=/volume1/docker/agent-base-memory/donnees
     PUID=1000
     PGID=10
     PORT_HOTE=3000
     ```
5. **Déployer.** Ouvre ensuite le conteneur → *Journal* pour lire le code d'installation.

## 3. ZimaOS / CasaOS

1. Dans *Fichiers*, crée `/DATA/AppData/agent-base-memory/donnees`.
2. Connecte GHCR en SSH (section 1). Sur ZimaOS, l'utilisateur est souvent `PUID=1000`, `PGID=1000` (vérifie avec `id`).
3. **App Store → ⋯ → Installer une application personnalisée → Importer** et colle le `docker-compose.yml`. Remplace :
   - `${DOSSIER_DONNEES:-./donnees}` par `/DATA/AppData/agent-base-memory/donnees`
   - `${PUID:-1000}` et `${PGID:-1000}` par tes valeurs.
4. Installe, puis ouvre les logs du conteneur pour le code d'installation.

Si l'interface refuse le bloc `deploy:`, supprime-le : il est facultatif. Pour l'accès depuis Internet, le tunnel Cloudflare est déjà dans l'image : il suffit d'ajouter `TUNNEL_TOKEN` (voir [cloudflare.md](cloudflare.md)).

## 4. N'importe quel Linux avec Docker

```bash
mkdir -p ~/agent-base-memory && cd ~/agent-base-memory
curl -fsSLO https://raw.githubusercontent.com/gigi74168/agent-base-memory/main/docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/gigi74168/agent-base-memory/main/.env.example -o .env
nano .env            # PUID, PGID, dossier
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
## 5. Première connexion

1. Ouvre `http://IP-DU-NAS:3000`.
2. Entre le **code d'installation** affiché dans les logs. Il protège la création du compte : sans lui, personne d'autre sur ton réseau ne peut prendre la place.
   - Pour choisir le code toi-même, ajoute `SETUP_TOKEN=ton-code` dans l'environnement.
3. Choisis un identifiant et un mot de passe (10 caractères minimum).
4. Scanne le QR code avec ton appli 2FA et tape le code à 6 chiffres. Garde aussi la clé texte affichée dans un endroit sûr : c'est elle qui te permet de recréer le 2FA sur un nouveau téléphone.
5. Dans **Réglages → Jetons pour les agents**, crée un jeton par agent (voir [mcp.md](mcp.md)).

<a id="mettre-a-jour"></a>
## 6. Mettre à jour, sauvegarder, dépanner

**Mettre à jour**

```bash
docker compose pull && docker compose up -d
```

Pour rester sur une version précise, remplace `:latest` par `:0.1` (correctifs seulement) ou `:0.1.0`.

**Sauvegarder** : copie le dossier des données (par exemple avec Hyper Backup / la sauvegarde du NAS). Il contient tout, historique compris. Le fichier `.agent-base-memory/auth.json` contient ton compte et les jetons (hachés) : garde la sauvegarde en lieu sûr.

**Dépanner**

| Problème | Solution |
|---|---|
| `denied` ou `unauthorized` au téléchargement de l'image | Fais `docker login ghcr.io` (section 1). |
| `permission denied` sur `/data` dans les logs | Mets le bon PUID/PGID, ou donne le dossier à ton utilisateur : `sudo chown -R 1000:1000 donnees`. |
| Code 2FA toujours refusé | Vérifie l'heure du NAS et du téléphone (synchro automatique). |
| Mot de passe ou téléphone perdu | `docker exec -it agent-base-memory abm reset-account` puis redémarre le conteneur : un nouveau code d'installation s'affiche. Les notes et les jetons sont gardés. |
| Créer un jeton sans l'interface | `docker exec -it agent-base-memory abm create-token "Mon agent" write` (marche sans redémarrer). |
| Le port 3000 est déjà pris | Change `PORT_HOTE` dans `.env`. |
| Le NAS refuse `read_only` | Enlève les lignes `read_only: true` et `tmpfs`. L'appli marche pareil, un peu moins protégée. |
