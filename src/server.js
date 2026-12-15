#!/usr/bin/env node
import { loadConfig } from './config.js';
import { createApp } from './app.js';

const config = loadConfig();
const { app, auth, close } = await createApp(config);
const server = app.listen(config.port, config.host, () => {
  console.log(`[agent-base-memory] prêt sur http://${config.host}:${config.port} — données : ${config.dataDir}`);
  if (!auth.isConfigured()) {
    console.log('');
    console.log('  ┌──────────────────────────────────────────────────────────┐');
    console.log('  │  Première connexion : ouvre l\'appli dans ton navigateur   │');
    console.log(`  │  et entre ce code d'installation : ${auth.setupToken.padEnd(22)}│`);
    console.log('  └──────────────────────────────────────────────────────────┘');
    console.log('');
  }
});
server.keepAliveTimeout = 65000; // plus long que les proxys (Cloudflare : 60 s)
server.headersTimeout = 66000;
const stop = () => { console.log('[agent-base-memory] arrêt…'); close(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 5000).unref(); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
