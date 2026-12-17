// Configuration par variables d'environnement (voir .env.example et docs/configuration.md).
import path from 'node:path';

const bool = (v, d) => (v == null || v === '' ? d : /^(1|true|yes|oui|on)$/i.test(String(v)));
const int = (v, d) => (v == null || v === '' || Number.isNaN(Number(v)) ? d : Number(v));

export function loadConfig(env = process.env) {
  return {
    port: int(env.PORT, 3000),
    host: env.HOST || '0.0.0.0',
    dataDir: path.resolve(env.DATA_DIR || './data'),
    // Derrière Cloudflare Tunnel / un reverse proxy : nombre de proxys de confiance, ou "true"
    trustProxy: env.TRUST_PROXY == null || env.TRUST_PROXY === '' ? 'loopback, linklocal, uniquelocal' : (/^\d+$/.test(env.TRUST_PROXY) ? Number(env.TRUST_PROXY) : bool(env.TRUST_PROXY, false)),
    // "auto" : cookie Secure si la requête arrive en HTTPS (directement ou via X-Forwarded-Proto)
    cookieSecure: env.COOKIE_SECURE || 'auto',
    publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''),
    git: bool(env.GIT_HISTORY, true),
    sessionDays: int(env.SESSION_DAYS, 30),
    maxImageMb: int(env.MAX_IMAGE_MB, 10),
    maxFileMb: int(env.MAX_FILE_MB, 25),
    // La corbeille se vide toute seule après ce nombre de jours
    trashDays: Math.max(1, int(env.TRASH_DAYS, 30)),
    attachmentsDir: env.ATTACHMENTS_DIR || 'attachments',
    setupToken: env.SETUP_TOKEN || null,
    // Autorise le jeton dans l'URL du MCP (/mcp/<jeton>) pour les clients qui ne savent pas envoyer d'en-tête
    mcpTokenInUrl: bool(env.MCP_TOKEN_IN_URL, true),
    logLevel: env.LOG_LEVEL || 'info',
    // Cherche toutes les 6 h si une nouvelle version est sortie (affiche un bandeau dans l'appli)
    updateCheck: bool(env.UPDATE_CHECK, true),
    updateUrl: env.UPDATE_URL || null,
    renderUrl: env.RENDER_URL || null,
    renderAppUrl: env.RENDER_APP_URL || (env.RENDER_URL ? `http://memory:${int(env.PORT, 3000)}` : null),
    // Prédiction de code par IA réglée par le conteneur (sinon : Réglages › Éditeur)
    codeAiEnv: Object.fromEntries(Object.entries(env).filter(([k]) => k.startsWith('CODE_AI_'))),
  };
}
