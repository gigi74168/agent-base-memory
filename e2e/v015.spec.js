// v0.15 : résumé d'une note par l'IA et liens proposés (panneau de droite).
// L'IA est simulée : on intercepte /api/v1/ai et /api/v1/ai/summary.
import { test, expect } from '@playwright/test';

const uid = () => Math.random().toString(36).slice(2, 7);

test('résumer une note, relier une note proposée, ajouter le résumé en haut', async ({ page, request }, testInfo) => {
  const name = `Résumé ${uid()}`;
  const path = `tests/${name}.md`;
  const r = await request.post('/api/v1/notes', { headers: { 'X-ABM': '1' }, data: { path, content: `# ${name}\n\nSupervision avec Grafana pendant le stage.\n` } });
  expect(r.status()).toBe(201);
  await page.route('**/api/v1/ai', (route) => route.fulfill({ json: { chat: true } }));
  let asked = null;
  await page.route('**/api/v1/ai/summary', (route) => {
    asked = route.request().postDataJSON();
    const lines = [
      { type: 'meta', model: 'test', candidates: 1 },
      { type: 'delta', text: 'Une note sur la **supervision**.\n\nLINKS:\n' },
      { type: 'delta', text: '1 | Même projet de stage.' },
      { type: 'done', summary: 'Une note sur la **supervision**.', links: [{ path: 'projets/Projet Grafana.md', title: 'Projet Grafana', why: 'Même projet de stage.', link: '[[Projet Grafana]]' }] },
    ];
    route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: lines.map((l) => JSON.stringify(l)).join('\n') + '\n' });
  });
  await page.goto(`/note/${encodeURIComponent(path).replace(/%2F/g, '/')}`);
  await expect(page.locator('article.md h1')).toHaveText(name);
  if (testInfo.project.name !== 'ordinateur') await page.getByRole('button', { name: 'Liens et rétroliens' }).tap();
  const box = page.locator('.sidebar.right [data-slot="note-ai"]');
  await box.locator('[data-note-ai="run"]').click();
  await expect(box.locator('[data-note-ai="summary"] strong')).toHaveText('supervision');
  expect(asked).toEqual({ path, save: true });
  const link = box.locator('[data-note-ai-link="projets/Projet Grafana.md"]');
  await expect(link).toContainText('Même projet de stage.');
  await link.locator('[data-note-ai="link"]').click();
  await expect(link.locator('[data-note-ai="link"]')).toBeDisabled();
  await box.locator('[data-note-ai="insert"]').click();
  await expect(box.locator('[data-note-ai="insert"]')).toBeDisabled();
  await expect.poll(async () => (await (await request.get(`/api/v1/notes/${encodeURIComponent(path)}`, { headers: { 'X-ABM': '1' } })).json()).content)
    .toBe(`# ${name}\n\n> **Résumé** : Une note sur la **supervision**.\n\nSupervision avec Grafana pendant le stage.\n\n## Voir aussi\n\n- [[Projet Grafana]]\n`);
  await expect(page.locator('article.md blockquote')).toContainText('Résumé');
  await request.delete(`/api/v1/notes/${encodeURIComponent(path)}`, { headers: { 'X-ABM': '1' } });
});
