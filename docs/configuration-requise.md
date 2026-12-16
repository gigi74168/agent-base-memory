# Configuration requise

Agent Base Memory tourne sur presque n'importe quelle machine avec Docker : NAS, Raspberry Pi, petit serveur, vieux PC.

Les chiffres de cette page ont été **mesurés** sur la v0.2.1 (Node 22, image Docker officielle), avec des conteneurs limités en mémoire et en processeur par Docker. Ce ne sont pas des estimations.

## En bref

| | Minimum | Conseillé |
|---|---|---|
| **Processeur** | 1 cœur partagé (testé à 0,5 cœur) | 1 cœur |
| **Mémoire vive** | 64 Mo jusqu'à ~1 000 notes, 128 Mo jusqu'à ~10 000 notes | 256 Mo (512 Mo dans les fichiers compose, de la marge pour le tunnel et les gros imports) |
| **Disque** | ~340 Mo pour l'image + la taille de tes notes ×2 environ (historique) | 1 Go libre |
| **Architecture** | amd64 (x86_64) ou arm64 (aarch64) | |
| **Logiciel** | Docker avec Docker Compose (ou Docker Desktop) | |

Exemples de machines qui suffisent largement : NAS UGREEN, ZimaBoard / ZimaOS, Raspberry Pi 4 ou 5, n'importe quel NAS Synology/QNAP récent qui fait tourner Docker, une petite VM.

> Les Raspberry Pi 3 et plus anciens en système 32 bits (armv7) ne sont **pas** pris en charge : l'image n'existe qu'en 64 bits.

## Mémoire vive mesurée

| Situation | Mémoire utilisée |
|---|---|
| Base vide, au repos | 42 Mo |
| 1 000 notes, au repos | ~48 Mo |
| Pic pendant l'écriture de 1 000 notes d'affilée par l'API | 85 Mo |
| 10 000 notes, au repos | 94 à 104 Mo |

La mémoire grimpe surtout avec le **nombre de notes** (l'index de recherche et les liens sont gardés en mémoire pour aller vite), pas avec le nombre d'utilisateurs ou d'agents.

## Vitesse mesurée

Temps de réponse de l'API, médiane sur des notes de ~4 Ko :

| Base | Limites du conteneur | Recherche | Liste des notes | Graphe | 200 recherches dont 50 en même temps |
|---|---|---|---|---|---|
| 1 000 notes | aucune | 8 ms | 3 ms | 3 ms | 1,2 s |
| 1 000 notes | 64 Mo, 0,5 cœur | 13 ms | 4 ms | 4 ms | 4,9 s |
| 1 000 notes | 128 Mo, 0,5 cœur | 19 ms | 4 ms | 4 ms | 5,2 s |
| 10 000 notes | 128 Mo, 0,5 cœur | 262 ms | 57 ms | 105 ms | 48,5 s |

Aucun arrêt par manque de mémoire dans ces tests. Une note s'enregistre en ~29 ms (enregistrement du fichier et de l'historique compris).

**Démarrage** : ~2 s avec 1 000 notes, ~8 s avec 10 000 notes sur 0,5 cœur (le temps de relire toutes les notes pour l'index).

## Processeur

- **Au repos** : ~0 %. L'appli ne fait rien tant que personne ne s'en sert.
- **Gros import** : si tu déposes des milliers de fichiers d'un coup directement dans le dossier de données (par exemple 9 000 notes), le conteneur occupe environ un cœur pendant 4 à 5 minutes, le temps d'indexer et d'enregistrer l'historique, puis redescend à ~0 %. Les imports par l'interface ou l'API d'une note à la fois ne posent pas ce problème.

## Disque

- **Image Docker** : ~87 Mo à télécharger, ~340 Mo une fois installée (dont ~125 Mo pour Node.js et ~39 Mo pour cloudflared).
- **Tes données** : la taille de tes notes et fichiers, plus leur historique (dossier caché `.agent-base-memory`), qui grossit à chaque modification. Pour 1 000 notes de texte, compte quelques Mo seulement. Les images et documents Office prennent la place de leur fichier.
- Un disque dur classique suffit, un SSD rend le démarrage plus rapide sur les très grosses bases.

## Tunnel Cloudflare

Si tu actives le tunnel intégré (`TUNNEL_TOKEN`), le programme `cloudflared` tourne dans le même conteneur. Cloudflare le décrit comme assez léger pour un Raspberry Pi. Sa consommation n'a pas pu être mesurée ici (le banc de test n'a pas accès à Cloudflare) : garde la limite de **512 Mo** des fichiers compose si tu l'utilises, c'est très confortable.

## Navigateurs et appareils

L'interface web est testée à chaque modification sur un ordinateur (Chromium), un iPhone (WebKit, Safari) et un téléphone Android (Chromium). Tout navigateur récent convient : Chrome, Edge, Firefox, Safari, Brave.

## Régler les limites

Les fichiers compose fournis limitent déjà le conteneur à 512 Mo. Pour changer :

```yaml
    deploy:
      resources:
        limits:
          memory: 256m   # 128m suffit jusqu'à ~10 000 notes
          cpus: "1"
```

## Comment ces chiffres ont été mesurés

- Conteneur lancé avec `docker run --memory … --cpus 0.5`, mémoire lue avec `docker stats`.
- Bases générées : 1 000 et 10 000 notes Markdown de ~4 Ko, avec liens entre elles et tags.
- Requêtes envoyées à l'API REST avec un jeton d'agent depuis la même machine (pas de réseau entre les deux).
- Mesures faites en décembre 2026 sur la v0.2.1. Les chiffres peuvent bouger un peu d'une version à l'autre.

Source pour cloudflared : [Cloudflare, System requirements](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/tunnel-availability/system-requirements/).
