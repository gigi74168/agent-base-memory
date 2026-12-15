#!/bin/sh
# Lance l'appli avec l'utilisateur du NAS (PUID/PGID) pour que les fichiers du dossier de données t'appartiennent.
set -eu
PUID="${PUID:-1000}"
PGID="${PGID:-1000}"
DATA="${DATA_DIR:-/data}"
UMASK_VALUE="${UMASK:-002}"
umask "$UMASK_VALUE"

mkdir -p "$DATA"
if [ "$(id -u)" = "0" ]; then
  # le dossier racine et le dossier caché de l'appli doivent être à toi ; tes notes ne sont pas touchées
  if [ "$(stat -c %u "$DATA")" != "$PUID" ] || [ "$(stat -c %g "$DATA")" != "$PGID" ]; then
    chown "$PUID:$PGID" "$DATA" || echo "[entrypoint] impossible de changer le propriétaire de $DATA (montage en lecture seule ?)"
  fi
  if [ -d "$DATA/.agent-base-memory" ]; then chown -R "$PUID:$PGID" "$DATA/.agent-base-memory" || true; fi
  if [ -d "$DATA/.git" ]; then chown -R "$PUID:$PGID" "$DATA/.git" || true; fi
  exec su-exec "$PUID:$PGID" "$@"
fi
# déjà lancé sans root (ex : user: "1000:1000" dans le compose)
exec "$@"
