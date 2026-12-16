#!/bin/sh
# Lance l'appli avec l'utilisateur du NAS (PUID/PGID) pour que les fichiers du dossier de données t'appartiennent.
# Si TUNNEL_TOKEN (ou TUNNEL_TOKEN_FILE) est fourni, lance aussi le tunnel Cloudflare intégré.
set -eu
PUID="${PUID:-1000}"
PGID="${PGID:-1000}"
DATA="${DATA_DIR:-/data}"
UMASK_VALUE="${UMASK:-002}"
umask "$UMASK_VALUE"

AS_USER=""
if [ "$(id -u)" = "0" ]; then
  AS_USER="su-exec $PUID:$PGID"
fi

# Tunnel Cloudflare : rien ne se passe sans jeton. Le jeton reste dans l'environnement,
# il n'apparaît ni dans la ligne de commande ni dans les journaux.
start_tunnel() {
  echo "[tunnel] démarrage de Cloudflare Tunnel (le site doit pointer vers http://127.0.0.1:${PORT:-3000})"
  while true; do
    # shellcheck disable=SC2086
    $AS_USER cloudflared tunnel --no-autoupdate run || true
    echo "[tunnel] cloudflared s'est arrêté, nouvel essai dans 10 secondes"
    sleep 10
  done
}
if [ -n "${TUNNEL_TOKEN:-}" ] || [ -n "${TUNNEL_TOKEN_FILE:-}" ]; then
  if [ "${1:-}" = "node" ]; then
    start_tunnel &
  fi
  # l'appli affiche alors le tunnel comme réglé par le conteneur et ne lance pas le sien
  export ABM_TUNNEL_ENV=1
fi
# l'appli n'a pas besoin du jeton : on le retire de son environnement
unset TUNNEL_TOKEN TUNNEL_TOKEN_FILE 2>/dev/null || true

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
