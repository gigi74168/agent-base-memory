# syntax=docker/dockerfile:1.7
# Agent Base Memory : image légère multi-architecture (amd64 pour ZimaOS/PC, arm64 pour NAS ARM et Raspberry Pi).

# --- étape 1 : dépendances de production seulement ---
# Elles sont en JavaScript pur : on les installe sur la machine qui construit (sans émulation),
# puis on les copie dans l'image arm64. Plus rapide, et évite les plantages de Node émulé.
FROM --platform=$BUILDPLATFORM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
 && npm cache clean --force \
 # on enlève ce qui ne sert pas à l'exécution (cartes de sources, docs, types, tests)
 && find node_modules -type f \( -name "*.map" -o -name "*.d.ts" -o -name "*.d.mts" -o -name "*.md" -o -name "*.markdown" -o -name "CHANGELOG*" \) -delete \
 && find node_modules -type d \( -name test -o -name tests -o -name __tests__ -o -name docs -o -name example -o -name examples \) -prune -exec rm -rf {} + \
 && find node_modules/@fontsource-variable/sn-pro/files -type f ! -name "*latin*.woff2" -delete

# --- étape 2 : Cloudflare Tunnel (programme officiel, binaire statique amd64/arm64) ---
FROM cloudflare/cloudflared:2026.12.0 AS cloudflared

# --- étape 3 : image finale ---
FROM node:22-alpine
LABEL org.opencontainers.image.title="Agent Base Memory" \
      org.opencontainers.image.description="Base de connaissances Markdown auto-hébergée avec carte des notes, API REST et serveur MCP pour agents IA" \
      org.opencontainers.image.source="https://github.com/gigi74168/agent-base-memory"
# git : historique des notes ; su-exec : lancer avec ton PUID/PGID ; tini : arrêt propre ; tzdata : fuseau TZ
RUN apk add --no-cache git su-exec tini tzdata \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    DATA_DIR=/data \
    PUID=1000 \
    PGID=1000 \
    HOME=/tmp
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY public ./public
COPY --chmod=755 docker/entrypoint.sh /usr/local/bin/abm-entrypoint
COPY --chmod=755 docker/abm.sh /usr/local/bin/abm
# cloudflared ne démarre que si tu fournis TUNNEL_TOKEN (voir docs/cloudflare.md)
COPY --from=cloudflared /usr/local/bin/cloudflared /usr/local/bin/cloudflared
RUN mkdir -p /data
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/healthz" || exit 1
ENTRYPOINT ["/sbin/tini", "-g", "--", "/usr/local/bin/abm-entrypoint"]
CMD ["node", "src/server.js"]
