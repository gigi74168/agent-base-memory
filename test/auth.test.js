import test from 'node:test';
import assert from 'node:assert/strict';

test('les jetons créés par un autre processus sont pris en compte sans redémarrage', async () => {
  const { mkdtemp } = await import('node:fs/promises');
  const os = await import('node:os');
  const { join } = await import('node:path');
  const { AuthStore } = await import('../src/auth.js');
  const dir = await mkdtemp(join(os.tmpdir(), 'abm-reload-'));
  const serveur = await new AuthStore(dir, { setupToken: 'x' }).init();
  const cli = await new AuthStore(dir).init();
  await new Promise((r) => setTimeout(r, 20));
  const t = await cli.createToken({ name: 'depuis-cli', scope: 'read' });
  assert.equal(serveur.verifyToken(t.token), null);
  assert.equal(await serveur.reloadIfChanged(), true);
  assert.equal(serveur.verifyToken(t.token)?.name, 'depuis-cli');
});
