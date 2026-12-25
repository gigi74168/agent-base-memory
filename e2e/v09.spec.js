// v0.9.0 : l'écran de chat (discussions gardées, rangées dans des dossiers, « Lire un dossier »),
// l'assistant de code qui crée et modifie plusieurs fichiers, et l'interrupteur « IA » par compte.
// Faux fournisseur Ollama qui répond en flux.
import http from 'node:http';
import { test, expect } from '@playwright/test';
import { totp } from '../src/totp.js';

const H = { 'X-ABM': '1' };
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');

let fake;
let fakeUrl;
const seen = [];
test.beforeAll(async () => {
  fake = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const json = body ? JSON.parse(body) : null;
    seen.push({ url: req.url, body: json });
    if (req.url === '/api/tags') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ models: [{ name: 'llama3.1:8b' }] })); }
    if (req.url === '/api/chat') {
      const sys = json.messages[0].content;
      const last = json.messages.at(-1).content;
      let pieces;
      if (sys.includes('coding agent') && last.includes('plusieurs')) {
        pieces = ['Je sors le calcul dans util.js :\n\n',
          '```js file=util.js\n', 'export const double = (n) => n * 2;\n', '```\n\n',
          '```js file=main.js\n', 'import { double } from \'./util.js\';\n', 'console.log(double(2));\n', '```\n'];
      } else if (sys.includes('coding agent')) {
        pieces = ['Ok.'];
      } else {
        pieces = ['D\'après ta note [[Inventaire]], ', 'il reste **12 câbles**.'];
      }
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      for (const p of pieces) { res.write(`${JSON.stringify({ message: { role: 'assistant', content: p }, done: false })}\n`); await new Promise((r) => setTimeout(r, 20)); }
      return res.end(`${JSON.stringify({ message: { content: '' }, done: true })}\n`);
    }
    res.writeHead(404); res.end('{}');
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  fakeUrl = `http://127.0.0.1:${fake.address().port}`;
});
test.afterAll(async () => { await new Promise((r) => fake.close(r)); });

const chatOn = (request) => request.put('/api/v1/code-ai', { headers: H, data: { provider: 'ollama', url: fakeUrl, model: 'qwen2.5-coder:1.5b', chatEnabled: true, chatModel: 'llama3.1:8b' } });

test('chat : dossier de discussions, « Lire un dossier », la discussion est gardée', async ({ page, request }, ti) => {
  const pn = ti.project.name;
  const stage = `stage-${pn}`;
  const box = `Projets ${pn}`;
  await chatOn(request);
  await request.put(`/api/v1/notes/${enc(`${stage}/Inventaire.md`)}`, { headers: H, data: { content: '# Inventaire\n\nInventaire : 12 câbles RJ45 et 3 switchs.' } });
  await request.put(`/api/v1/notes/${enc(`ailleurs-${pn}/Autre.md`)}`, { headers: H, data: { content: '# Autre\n\nRien à voir : 99 ballons rouges.' } });

  await page.goto('/chat/new');
  await expect(page.locator('.chat-main')).toBeVisible();
  await expect(page.locator('.chat-context')).toBeHidden();

  // un chat commencé dans un dossier (« + » du dossier)
  await request.post('/api/v1/chat-folders', { headers: H, data: { name: box } });
  await page.goto(`/chat/new?folder=${encodeURIComponent(box)}`);
  await expect(page.locator('[data-chat-in-folder]')).toHaveText(box);

  // l'IA lit seulement le dossier « stage »
  await page.locator('[data-chat-start="read"]').click();
  await page.getByRole('menuitem', { name: 'Lire un dossier' }).click();
  await page.locator(`.modal [data-folder="${stage}"]`).click();
  await page.locator('.modal').getByRole('button', { name: 'Lire ce dossier' }).click();
  await expect(page.locator(`.chat-ctx-chip[data-ctx="${stage}"]`)).toBeVisible();
  await expect(page.locator('.chat-context')).toContainText('L\'IA lit seulement :');

  await page.locator('.chat-input').fill('Combien de câbles il reste ?');
  await page.locator('.chat-send').click();
  await expect(page.locator('.chat-msg.assistant').last()).toContainText('il reste 12 câbles');
  await expect(page).toHaveURL(/\/chat\/[a-f0-9]{16}$/);
  const sys = seen.filter((x) => x.url === '/api/chat').at(-1).body.messages[0].content;
  expect(sys).toContain('12 câbles RJ45');
  expect(sys).not.toContain('99 ballons');
  await expect(page.locator('.chat-msg.assistant .ai-sources')).toContainText('Inventaire');

  // gardée sur le serveur, avec son dossier et ce qu'elle lit
  const id = page.url().split('/').pop();
  await expect.poll(async () => {
    const list = await (await request.get('/api/v1/chats', { headers: H })).json();
    return list.chats.find((c) => c.id === id)?.folder;
  }).toBe(box);
  await page.reload();
  await expect(page.locator('.chat-msg')).toHaveCount(2);
  await expect(page.locator('[data-chat-in-folder]')).toHaveText(box);
  await expect(page.locator(`.chat-ctx-chip[data-ctx="${stage}"]`)).toBeVisible();

  // on ne lit plus le dossier
  await page.locator(`.chat-ctx-chip[data-ctx="${stage}"] .chip-x`).click();
  await expect(page.locator('.chat-context')).toBeHidden();

  // la liste : la discussion est dans son dossier
  if (pn !== 'ordinateur') await page.locator('.chat-back').click();
  const group = page.locator(`.chat-group[data-chat-folder="${box}"]`);
  await expect(group.locator(`.chat-item[data-chat="${id}"]`)).toBeVisible();

  if (pn === 'ordinateur') {
    // renommer puis supprimer le dossier : le chat revient dans la liste
    await group.locator('[data-chat-folder-more]').click();
    await page.getByRole('menuitem', { name: 'Renommer le dossier' }).click();
    await page.locator('.modal input').fill(`${box} bis`);
    await page.locator('.modal input').press('Enter');
    await expect(page.locator('[data-chat-in-folder]')).toHaveText(`${box} bis`);
    const g2 = page.locator(`.chat-group[data-chat-folder="${box} bis"]`);
    await g2.locator('[data-chat-folder-more]').click();
    await page.getByRole('menuitem', { name: 'Supprimer le dossier' }).click();
    await page.locator('.modal').getByRole('button', { name: 'Supprimer le dossier' }).click();
    await expect(g2).toHaveCount(0);
    await expect(page.locator('[data-chat-in-folder]')).toBeHidden();
    // supprimer la discussion
    await page.locator('[data-chat-more]').click();
    await page.getByRole('menuitem', { name: 'Supprimer' }).click();
    await page.locator('.modal [data-confirm-delete]').click();
    await expect(page).toHaveURL(/\/chat$/);
    await expect(page.locator(`.chat-item[data-chat="${id}"]`)).toHaveCount(0);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test('assistant de code : il crée et modifie plusieurs fichiers, « Tout appliquer » écrit tout', async ({ page, request }, ti) => {
  const dir = `app-${ti.project.name}-${Date.now()}`;
  await chatOn(request);
  await request.put(`/api/v1/files/${enc(`${dir}/main.js`)}`, { headers: H, data: { content: 'console.log(2 * 2);\n' } });
  await request.put(`/api/v1/files/${enc(`${dir}/notes.txt`)}`, { headers: H, data: { content: 'Le projet affiche un nombre.\n' } });
  await page.goto(`/file/${encodeURI(`${dir}/main.js`)}`);
  await expect(page.locator('.cm-line').first()).toHaveText('console.log(2 * 2);');
  await page.locator('.ai-open-btn').click();
  await expect(page.locator('.ai-panel .ai-sub')).toContainText(dir);
  await page.locator('.ai-input').fill('Découpe en plusieurs fichiers');
  await page.locator('.ai-send').click();

  const heads = page.locator('.ai-panel .ai-file-head');
  await expect(heads).toHaveCount(2);
  await expect(page.locator(`.ai-file-head[data-ai-file="${dir}/util.js"]`)).toContainText('nouveau');
  await expect(page.locator(`.ai-file-head[data-ai-file="${dir}/main.js"] .ai-file-stat`)).toContainText('+2');
  const sys = seen.filter((x) => x.url === '/api/chat').at(-1).body.messages[0].content;
  expect(sys).toContain(`Workspace folder: ${dir}`);
  expect(sys).toContain(`${dir}/notes.txt`);

  // voir les changements du fichier ouvert
  await page.locator('.ai-panel [data-ai-diff]').last().click();
  await expect(page.locator('.ai-panel .ai-diff .ai-diff-line.add').first()).toBeVisible();
  await expect(page.locator('.ai-panel .ai-diff .ai-diff-line.del')).toContainText('console.log(2 * 2);');

  await page.locator('.ai-panel [data-ai-apply-all]').click();
  await expect(page.locator('.toast').last()).toContainText('2 fichiers enregistrés');
  await expect(page.locator('.ai-panel [data-ai-apply-all]')).toHaveCount(0);
  await expect(page.locator(`.ai-panel [data-ai-apply="${dir}/util.js"]`)).toHaveText('Appliqué');
  const util = await (await request.get(`/api/v1/files/${enc(`${dir}/util.js`)}`, { headers: H })).json();
  expect(util.content).toBe('export const double = (n) => n * 2;\n');
  // le fichier ouvert passe par l'éditeur, puis s'enregistre
  if (ti.project.name !== 'ordinateur') await page.locator('.ai-panel').getByRole('button', { name: 'Fermer l\'assistant' }).click();
  await expect(page.locator('.cm-content')).toContainText('console.log(double(2));');
  await expect.poll(async () => (await (await request.get(`/api/v1/files/${enc(`${dir}/main.js`)}`, { headers: H })).json()).content, { timeout: 10_000 })
    .toBe('import { double } from \'./util.js\';\nconsole.log(double(2));\n');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test('comptes : l\'IA est coupée par défaut, le propriétaire la donne avec l\'interrupteur « IA »', async ({ page, browser }, ti) => {
  test.skip(ti.project.name !== 'ordinateur', 'gestion des comptes : un seul appareil suffit');
  await chatOn(page.request);
  const who = `ia-${Date.now().toString(36)}`;
  await page.goto('/settings/comptes');
  await expect(page.locator('.settings-nav [data-section="plus"]')).toBeVisible();
  await page.locator('#member-name').fill(who);
  await page.getByRole('button', { name: 'Inviter' }).click();
  const link = (await page.locator('.invite-link').textContent()).trim();
  const row = page.locator(`.member-row[data-member="${who}"]`);
  const sw = row.locator(`[data-member-ai="${who}"]`);
  await expect(sw).not.toBeChecked();

  // la personne arrive : pas d'IA pour elle
  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 1280, height: 800 } });
  const p2 = await ctx.newPage();
  await p2.goto(link);
  await p2.locator('#password').fill('mot-de-passe-ia-123');
  await p2.getByRole('button', { name: 'Continuer' }).click();
  const secret = (await p2.locator('.secret').textContent()).trim();
  await p2.getByLabel('Code à 6 chiffres').fill(totp(secret));
  await expect(p2).toHaveURL(/\/$/);
  await p2.goto('/chat');
  await expect(p2.locator('.chat-blocked')).toContainText('L\'IA n\'est pas activée pour ton compte');
  expect((await p2.request.get('/api/v1/chats', { headers: H })).status()).toBe(403);

  // le propriétaire coche « IA »
  await sw.check();
  await expect(page.locator('.toast').last()).toContainText(`IA activée pour ${who}`);
  await p2.reload();
  await expect(p2.locator('.chat-main')).toBeVisible();
  await p2.locator('[data-chat-new]').click();
  await p2.locator('.chat-input').fill('Salut');
  await p2.locator('.chat-send').click();
  await expect(p2.locator('.chat-msg.assistant').last()).toContainText('12 câbles');
  // la clé et le fournisseur ne sont jamais montrés à la personne
  const st = await (await p2.request.get('/api/v1/code-ai', { headers: H })).json();
  expect(JSON.stringify(st)).not.toContain(fakeUrl);
  await ctx.close();

  // ménage
  await row.getByRole('button', { name: `Supprimer le compte de ${who}` }).click();
  await page.locator('.modal').getByRole('button', { name: 'Supprimer', exact: true }).click();
  await expect(row).toHaveCount(0);
});
