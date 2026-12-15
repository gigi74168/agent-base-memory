// Attend que le serveur de test ait écrit la session (le serveur démarre avant ce fichier).
import fs from 'node:fs/promises';

export default async function globalSetup() {
  for (let i = 0; i < 100; i++) {
    try { await fs.access('e2e/.auth/state.json'); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error('Le serveur de test n\'a pas écrit e2e/.auth/state.json');
}
