#!/bin/sh
# Lance l'image en root avec PUID/PGID comme sur un NAS et vérifie qu'elle marche.
# Usage : scripts/docker-smoke.sh <image>
set -eu
IMAGE="${1:-agent-base-memory:test}"
DATA="$(mktemp -d)"
NAME="abm-smoke-$$"
cleanup() {
  docker logs "$NAME" 2>&1 | tail -20 || true
  docker rm -f "$NAME" "$NAME-tunnel" >/dev/null 2>&1 || true
}
trap cleanup EXIT
mkdir -p "$DATA/Dossier avec espace"
printf '# Note de l\x27hôte\n\nVoir [[agents/smoke]].\n' > "$DATA/Dossier avec espace/hôte.md"
docker run -d --name "$NAME" -p 3456:3000 -e PUID=1234 -e PGID=1234 -e SETUP_TOKEN=ci-setup \
  --read-only --tmpfs /tmp --security-opt no-new-privileges -v "$DATA:/data" "$IMAGE" >/dev/null
i=0; until curl -fs http://127.0.0.1:3456/healthz >/dev/null; do i=$((i+1)); [ $i -gt 30 ] && { echo "pas de réponse"; exit 1; }; sleep 1; done
SETUP_TOKEN=ci-setup node scripts/docker-smoke.mjs http://127.0.0.1:3456
owner="$(docker exec "$NAME" stat -c '%u:%g' /data/agents/smoke.md)"
[ "$owner" = "1234:1234" ] || { echo "propriétaire inattendu : $owner"; exit 1; }
docker exec -u 1234:1234 "$NAME" git -C /data log --oneline | head -5
[ "$(docker exec -u 1234:1234 "$NAME" git -C /data log --oneline | wc -l)" -ge 1 ] || { echo "pas d'historique git"; exit 1; }
docker exec "$NAME" abm list-tokens >/dev/null
s=0; until [ "$(docker inspect -f '{{.State.Health.Status}}' "$NAME")" = healthy ]; do s=$((s+1)); [ $s -gt 60 ] && { echo "healthcheck KO"; exit 1; }; sleep 1; done

# Tunnel Cloudflare intégré : présent, éteint sans jeton, lancé (et caché à l'appli) avec un jeton
docker exec "$NAME" cloudflared --version
if docker exec "$NAME" pgrep -f cloudflared >/dev/null; then echo "cloudflared tourne sans jeton"; exit 1; fi
FAUX_JETON="faux-jeton-de-test-$$"
docker run -d --name "$NAME-tunnel" -e PUID=1234 -e PGID=1234 -e TUNNEL_TOKEN="$FAUX_JETON" \
  --read-only --tmpfs /tmp --security-opt no-new-privileges -v "$(mktemp -d):/data" "$IMAGE" >/dev/null
t=0; until docker logs "$NAME-tunnel" 2>&1 | grep -q "\[tunnel\] démarrage"; do t=$((t+1)); [ $t -gt 20 ] && { echo "le tunnel ne démarre pas"; exit 1; }; sleep 1; done
t=0; until docker exec "$NAME-tunnel" wget -q -O /dev/null http://127.0.0.1:3000/healthz; do t=$((t+1)); [ $t -gt 30 ] && { echo "appli KO avec tunnel"; exit 1; }; sleep 1; done
NODE_PID="$(docker exec "$NAME-tunnel" pgrep -x node | head -1)"
[ -n "$NODE_PID" ] || { echo "processus node introuvable"; exit 1; }
if docker exec "$NAME-tunnel" cat "/proc/$NODE_PID/environ" | tr '\0' '\n' | grep -q TUNNEL_TOKEN; then echo "le jeton est visible par l'appli"; exit 1; fi
if docker exec "$NAME-tunnel" ps -o args | grep -q "$FAUX_JETON"; then echo "le jeton est dans la ligne de commande"; exit 1; fi
if docker logs "$NAME-tunnel" 2>&1 | grep -q "$FAUX_JETON"; then echo "le jeton est dans les journaux"; exit 1; fi
docker rm -f "$NAME-tunnel" >/dev/null

echo "Image OK : PUID/PGID, système en lecture seule, API, MCP, images, git, healthcheck, tunnel Cloudflare"
