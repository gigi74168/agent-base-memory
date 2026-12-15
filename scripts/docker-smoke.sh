#!/bin/sh
# Lance l'image en root avec PUID/PGID comme sur un NAS et vérifie qu'elle marche.
# Usage : scripts/docker-smoke.sh <image>
set -eu
IMAGE="${1:-agent-base-memory:test}"
DATA="$(mktemp -d)"
NAME="abm-smoke-$$"
cleanup() { docker logs "$NAME" 2>&1 | tail -20 || true; docker rm -f "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT
mkdir -p "$DATA/Dossier avec espace"
printf '# Note de l\x27hôte\n\nVoir [[agents/smoke]].\n' > "$DATA/Dossier avec espace/hôte.md"
docker run -d --name "$NAME" -p 3456:3000 -e PUID=1234 -e PGID=1234 -e SETUP_TOKEN=ci-setup \
  --read-only --tmpfs /tmp --security-opt no-new-privileges -v "$DATA:/data" "$IMAGE" >/dev/null
i=0; until curl -fs http://127.0.0.1:3456/healthz >/dev/null; do i=$((i+1)); [ $i -gt 30 ] && { echo "pas de réponse"; exit 1; }; sleep 1; done
SETUP_TOKEN=ci-setup node scripts/docker-smoke.mjs http://127.0.0.1:3456
owner="$(stat -c '%u:%g' "$DATA/agents/smoke.md" 2>/dev/null || stat -c '%u:%g' "$DATA/agents")"
[ "$owner" = "1234:1234" ] || { echo "propriétaire inattendu : $owner"; exit 1; }
docker exec "$NAME" git -C /data log --oneline | head -5
[ "$(docker exec "$NAME" git -C /data log --oneline | wc -l)" -ge 1 ] || { echo "pas d'historique git"; exit 1; }
docker exec "$NAME" abm list-tokens >/dev/null
s=0; until [ "$(docker inspect -f '{{.State.Health.Status}}' "$NAME")" = healthy ]; do s=$((s+1)); [ $s -gt 60 ] && { echo "healthcheck KO"; exit 1; }; sleep 1; done
echo "Image OK : PUID/PGID, système en lecture seule, API, MCP, images, git, healthcheck"
