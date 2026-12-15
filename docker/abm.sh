#!/bin/sh
# Outil en ligne de commande dans le conteneur : docker exec -it agent-base-memory abm <commande>
if [ "$(id -u)" = "0" ]; then exec su-exec "${PUID:-1000}:${PGID:-1000}" node /app/src/cli.js "$@"; fi
exec node /app/src/cli.js "$@"
