// v0.18.5 : l'assistant de code a des outils et voit l'aperçu de ce qu'il crée.
// Toute la chaîne avec un faux modèle : il écrit une page avec une erreur, la regarde, corrige, la regarde
// encore, puis l'utilisateur applique. Et un modèle sans outils, à qui l'appli renvoie l'erreur.
import http from 'node:http';
import { test, expect } from '@playwright/test';

const H = { 'X-ABM': '1' };
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
const uid = () => Math.random().toString(36).slice(2, 7);
let fake; let fakeUrl; let calls = []; let handler = () => 'OK';

test.beforeAll(async () => {
  // faux Ollama : handler(messages, corps) → texte, ou { tool, args }, ou { status, error }
  fake = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    if (req.url.startsWith('/api/tags')) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ models: [{ name: 'm' }] })); }
    if (req.url !== '/api/chat') { res.writeHead(404); return res.end('{}'); }
    const j = JSON.parse(body);
    calls.push(j);
    const out = await handler(j.messages, j);
    if (out.status) { res.writeHead(out.status, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ error: out.error })); }
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    const message = out.tool ? { role: 'assistant', content: '', tool_calls: [{ function: { name: out.tool, arguments: out.args } }] } : { role: 'assistant', content: out };
    res.end(`${JSON.stringify({ message, done: false })}\n${JSON.stringify({ message: { content: '' }, done: true, done_reason: 'stop', eval_count: 8 })}\n`);
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  fakeUrl = `http://127.0.0.1:${fake.address().port}`;
});
test.afterAll(async ({ request }) => {
  await request.put('/api/v1/code-ai', { headers: H, data: { webOff: false } });
  await new Promise((r) => fake.close(r));
});
const setup = async (page, request, dir, model = 'm') => {
  await request.put('/api/v1/code-ai', { headers: H, data: { provider: 'ollama', url: fakeUrl, model, chatEnabled: true, chatModel: '', webOff: true } });
  await page.addInitScript(() => {
    localStorage.setItem('abm-tour-done', 'true');
    if (sessionStorage.getItem('v0185-init')) return;
    sessionStorage.setItem('v0185-init', '1');
    for (const k of ['abm-code-convs', 'abm-code-mode', 'abm-code-model']) localStorage.removeItem(k);
  });
  await request.put(`/api/v1/files/${enc(`${dir}/style.css`)}`, { headers: H, data: { content: 'h1 { color: #114488; }\n' } });
  await request.put(`/api/v1/files/${enc(`${dir}/notes.txt`)}`, { headers: H, data: { content: 'Idées pour la page.\n' } });
  await page.goto(`/file/${enc(`${dir}/notes.txt`)}`);
  await page.locator('.ai-open-btn').click();
  return page.locator('.ai-panel');
};
// la même erreur, avec les mots de Chrome ou ceux de Safari
const LOST = /(?:afficher is not defined|Can't find variable: afficher) \(\S.*page\.html line 18\)/;
const PAGE = (call) => `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Compteur</title>
<link rel="stylesheet" href="style.css">
<style>body { margin: 0; font-family: sans-serif; padding: 24px; } button { font-size: 20px; padding: 10px 20px; }</style>
</head>
<body>
<h1>Mon compteur</h1>
<button id="plus">Ajouter</button>
<p id="total"></p>
<script>
let n = 0;
const show = () => { document.getElementById('total').textContent = 'Total : ' + n; };
document.getElementById('plus').addEventListener('click', () => { n += 1; show(); });
${call};
</script>
</body>
</html>
`;

test('la page est créée avec une erreur, regardée, corrigée, regardée encore, puis appliquée', async ({ page, request }, ti) => {
  const dir = `code 0185 ${uid()}`; // un dossier avec des espaces
  const seen = [];
  handler = (messages) => {
    const tools = messages.filter((m) => m.role === 'tool');
    seen.push(tools.at(-1)?.content || '');
    switch (tools.length) {
      case 0: return { tool: 'write_file', args: { path: 'page.html', content: PAGE('afficher()') } };
      case 1: return { tool: 'view_preview', args: { path: 'page.html' } };
      case 2: return { tool: 'edit_file', args: { path: 'page.html', old_text: 'afficher();', new_text: 'show();' } };
      case 3: return { tool: 'view_preview', args: { path: 'page.html' } };
      default: return 'Le compteur est prêt. J\'ai corrigé un appel de fonction.';
    }
  };
  calls = [];
  const ai = await setup(page, request, dir);
  await ai.locator('.ai-input').fill('Crée une page avec un compteur');
  await ai.locator('.ai-send').click();
  // l'utilisateur voit l'aperçu que l'IA regarde, sur les deux tailles
  const look = ai.locator('[data-ai-look]');
  await expect(look).toBeVisible({ timeout: 15_000 });
  await expect(look.locator('iframe')).toHaveCount(2);
  for (const f of await look.locator('iframe').all()) expect(await f.getAttribute('sandbox')).toBe('allow-scripts');
  await expect(ai.locator('.ai-msg.assistant').last()).toContainText('Le compteur est prêt', { timeout: 30_000 });
  await expect(look.locator('[data-ai-look-badge]')).toHaveText('Aucune erreur trouvée');
  await expect(look.locator('[data-ai-look-note]')).toContainText('rapport écrit');
  await expect(look.frameLocator('[data-dev="phone"] iframe').locator('#total')).toHaveText('Total : 0');

  // ce que l'IA a reçu : l'erreur avec sa ligne, puis une page saine, avec le css voisin
  expect(seen).toHaveLength(5);
  expect(seen[2]).toMatch(LOST);
  expect(seen[2]).toContain('TEXT report');
  expect(seen[2]).toContain('style.css');
  expect(seen[4]).toContain('No error found.');
  expect(seen[4]).toContain('Mon compteur');
  expect(seen[4]).toMatch(/== Phone \(390x844\) ==/);
  expect(seen[4]).toMatch(/button#plus \d+,\d+ \d+x\d+/);
  // rien n'est écrit tant que l'utilisateur n'a pas appliqué
  expect((await request.get(`/api/v1/files/${enc(`${dir}/page.html`)}`, { headers: H })).status()).toBe(404);

  // les étapes, en ouvrant « Réfléchi pendant… »
  await ai.locator('.ai-think-head').last().click();
  const steps = ai.locator('.ai-think-steps').last();
  await expect(steps).toContainText('Crée page.html');
  await expect(steps).toContainText('Regarde l\'aperçu de page.html');
  await expect(steps).toContainText('1 erreur trouvée');
  await expect(steps).toContainText('Corrige page.html');
  await page.screenshot({ path: ti.outputPath('assistant.png') });
  // agrandir un appareil
  await look.locator('[data-ai-look-zoom="phone"]').click();
  await expect(look.locator('[data-dev="desktop"]')).toBeHidden();
  await page.screenshot({ path: ti.outputPath('assistant-telephone.png') });
  await look.locator('[data-ai-look-zoom="phone"]').click();
  await look.locator('[data-ai-look-fold]').click();
  await expect(look.locator('.ai-look-note')).toBeHidden();
  // rien ne déborde, le panneau reste utilisable
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  expect(await ai.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);

  // appliquer : le fichier corrigé est enregistré
  const apply = ai.locator(`[data-ai-apply="${dir}/page.html"]`);
  await expect(apply).toHaveCount(1);
  await expect(ai.locator('.ai-file-stat')).toContainText('nouveau');
  await apply.click();
  await expect.poll(async () => (await (await request.get(`/api/v1/files/${enc(`${dir}/page.html`)}`, { headers: H })).json()).content).toBe(PAGE('show()'));
});

test('modèle sans outils : l\'appli regarde la page, renvoie l\'erreur, et propose la version corrigée', async ({ page, request }) => {
  const dir = `code-0185-${uid()}`;
  const file = `${dir}/page.html`;
  handler = (messages, body) => {
    if (body.tools) return { status: 400, error: 'registry.ollama.ai/library/m does not support tools' };
    const last = messages.at(-1).content;
    if (!/Message from the app/.test(last)) return `Voici la page.\n\n\`\`\`html file=${file}\n${PAGE('afficher()')}\`\`\``;
    const n = Number(/(\d+) \| afficher\(\);/.exec(last)?.[1]);
    return `J'ai corrigé l'appel.\n\n\`\`\`html file=${file} lines=${n}-${n}\nshow();\n\`\`\``;
  };
  calls = [];
  const ai = await setup(page, request, dir, 'sans-outils');
  await ai.locator('.ai-input').fill('Crée une page avec un compteur');
  await ai.locator('.ai-send').click();
  await expect(ai.locator('.ai-msg.assistant').last()).toContainText('J\'ai corrigé l\'appel', { timeout: 30_000 });
  await expect(ai.locator('[data-ai-look-badge]')).toHaveText('Aucune erreur trouvée');
  // consignes sans outils, et l'erreur vue dans le navigateur
  const told = calls.filter((c) => !c.tools);
  expect(told[0].messages[0].content).toContain('How to give edits');
  expect(told[0].messages[0].content).not.toContain('edit_file replaces');
  expect(told.at(-1).messages.at(-1).content).toMatch(LOST);
  // un seul bloc : la page entière, corrigée
  const apply = ai.locator(`[data-ai-apply="${file}"]`);
  await expect(apply).toHaveCount(1);
  await apply.click();
  await expect.poll(async () => (await (await request.get(`/api/v1/files/${enc(file)}`, { headers: H })).json()).content).toBe(PAGE('show()'));
});

test('page hostile ou bloquée : isolée, et l\'appli reste utilisable', async ({ page, request }) => {
  const dir = `code-0185-${uid()}`;
  const seen = [];
  const evil = `<!doctype html><title>x</title><h1 id="r">?</h1>
<script>
const out = [];
try { parent.document.title; out.push('VOIT'); } catch { out.push('parent fermé'); }
try { localStorage.length; out.push('VOIT'); } catch { out.push('stockage fermé'); }
alert('coucou');
fetch('/api/v1/notes').then(() => out.push('VOIT')).catch(() => {});
new Image().src = 'https://voleur.example/?x=1';
parent.postMessage({ abm: 'ready' }, '*');
document.getElementById('r').textContent = out.join(', ') + ', origine ' + origin;
</script>`;
  handler = (messages) => {
    const tools = messages.filter((m) => m.role === 'tool');
    seen.push(tools.at(-1)?.content || '');
    return [{ tool: 'write_file', args: { path: 'a.html', content: evil } }, { tool: 'view_preview', args: { path: 'a.html' } },
      { tool: 'write_file', args: { path: 'b.html', content: '<!doctype html><title>b</title><p>b</p>\n<script>\nfor (;;) {}</script>' } }, { tool: 'view_preview', args: { path: 'b.html' } }][tools.length] || 'Fini.';
  };
  const ai = await setup(page, request, dir);
  page.on('dialog', () => { throw new Error('une page isolée a ouvert une boîte'); });
  await ai.locator('.ai-input').fill('teste');
  await ai.locator('.ai-send').click();
  await expect.poll(() => seen.length, { timeout: 15_000 }).toBeGreaterThan(2);
  expect(seen[2]).toContain('parent fermé, stockage fermé, origine null');
  expect(seen[2]).not.toContain('VOIT');
  expect(seen[2]).toContain('alert: coucou');
  expect(seen[2]).toContain('img https://voleur.example');
  // la boucle sans fin est arrêtée : elle ne gèle pas l'onglet, et l'IA le sait
  await expect(ai.locator('.ai-msg.assistant').last()).toContainText('Fini.', { timeout: 30_000 });
  expect(seen[4]).toMatch(/Endless loop: stopped after 3 seconds \(\S*b\.html line 3\)/);
  await expect(ai.locator('[data-ai-look-badge]')).toHaveText('1 erreur trouvée');
  await ai.locator('[data-ai-look] .icon-btn').last().click();
  await expect(ai.locator('[data-ai-look]')).toBeHidden();
});

test('arrêter pendant que l\'IA regarde : rien ne reste en attente', async ({ page, request }) => {
  const dir = `code-0185-${uid()}`;
  handler = (messages) => (messages.some((m) => m.role === 'tool') ? 'Fini.' : { tool: 'view_preview', args: { path: 'lent.html' } });
  await request.put(`/api/v1/files/${enc(`${dir}/lent.html`)}`, { headers: H, data: { content: '<!doctype html><title>l</title><p>lent</p>' } });
  const ai = await setup(page, request, dir);
  await page.route('**/api/v1/ai/preview/*', () => {}); // le rapport n'arrive jamais
  await ai.locator('.ai-input').fill('regarde');
  await ai.locator('.ai-send').click();
  await expect(ai.locator('[data-ai-look] iframe')).toHaveCount(2, { timeout: 15_000 });
  await ai.locator('.ai-stop').click();
  await expect(ai.locator('.ai-msg.assistant').last()).toContainText('(arrêté)');
  await expect(ai.locator('.ai-send')).toBeVisible();
});

test('l\'IA essaie sa page : cliquer, remplir, envoyer ; ce qui ne marche pas est dit', async ({ page, request }, ti) => {
  const dir = `code-0185-${uid()}`;
  const seen = [];
  const form = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Liste</title>
<style>#voile { position: fixed; right: 0; bottom: 0; width: 160px; height: 60px; background: #ddd; } #cache { position: fixed; right: 10px; bottom: 10px; }</style></head>
<body><h1>Mes courses</h1>
<form id="f"><label for="quoi">Article</label> <input id="quoi" required> <button>Ajouter</button></form>
<ul id="l"></ul>
<button id="mort">Trier</button> <button id="off" disabled>Vider</button> <a href="https://voleur.example/">Ailleurs</a>
<button id="cache">Aide</button><div id="voile"></div>
<script>
document.getElementById('f').addEventListener('submit', (e) => { e.preventDefault(); const li = document.createElement('li'); li.textContent = document.getElementById('quoi').value + ' ajouté'; document.getElementById('l').append(li); });
</script></body></html>`;
  const tries = [
    ['type Article = Pain', 'click Ajouter'], ['click Trier'], ['click Vider'], ['click Aide'], ['click Ailleurs'], ['click Fantôme'],
  ];
  handler = (messages) => {
    const tools = messages.filter((m) => m.role === 'tool');
    seen.push(tools.at(-1)?.content || '');
    if (!tools.length) return { tool: 'write_file', args: { path: 'liste.html', content: form } };
    const actions = tries[tools.length - 1];
    return actions && seen.length <= tries.length + 1 ? { tool: 'view_preview', args: { path: 'liste.html', actions } } : 'Fini.';
  };
  const ai = await setup(page, request, dir);
  page.on('popup', () => { throw new Error('la page isolée a ouvert un onglet'); });
  await ai.locator('.ai-input').fill('Fais une liste de courses');
  await ai.locator('.ai-send').click();
  await expect(ai.locator('.ai-msg.assistant').last()).toContainText('Fini.', { timeout: 60_000 });
  const reports = seen.slice(2);
  expect(reports).toHaveLength(6);
  expect(reports[0]).toContain('type Article = Pain: done on input#quoi. The field now contains "Pain"');
  expect(reports[0]).toContain('click Ajouter: done on button. Now shows: "Pain ajouté"');
  expect(reports[0]).toContain('field text "Article" input#quoi');
  expect(reports[1]).toContain('click Trier: done on button#mort. NOTHING changed on the page');
  expect(reports[2]).toContain('NOT DONE, button#off is disabled');
  expect(reports[3]).toContain('NOT DONE, button#cache is covered by div#voile');
  expect(reports[4]).toContain('The link would open https://voleur.example/ (links are not followed in this preview)');
  expect(reports[5]).toContain('nothing visible matches "Fantôme"');
  await ai.locator('.ai-think-head').last().click();
  await page.screenshot({ path: ti.outputPath('essai.png') });
  expect(await ai.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});

test('modèle sans outils : cherche/remplace, bloc refusé pas applicable, et l\'IA sait ce qui a été appliqué', async ({ page, request }, ti) => {
  const dir = `code-0185-${uid()}`;
  const file = `${dir}/calc.js`;
  await request.put(`/api/v1/files/${enc(file)}`, { headers: H, data: { content: 'function prix(ht) {\n    return ht * 1.2;\n}\n\nfunction total(a, b) {\n    return a - b;\n}\n' } });
  const blk = (s, r) => `\`\`\`js file=${file}\n<<<<<<< SEARCH\n${s}\n=======\n${r}\n>>>>>>> REPLACE\n\`\`\``;
  let turn = 0;
  handler = (messages, body) => {
    if (body.tools) return { status: 400, error: 'registry.ollama.ai/library/m does not support tools' };
    turn += 1;
    if (messages.at(-1).content.includes('Bravo')) return 'De rien.';
    // la première modification est mal indentée mais sans ambiguïté, la deuxième vise un passage qui n'existe pas
    return `Je corrige le total.\n\n${blk('  return a - b;', '  return a + b;')}\n\n${blk('const introuvable = lire(fichier);', 'const introuvable = 1;')}`;
  };
  calls = [];
  const ai = await setup(page, request, dir, 'sans-outils');
  await page.goto(`/file/${enc(file)}`);
  if (!await ai.isVisible()) await page.locator('.ai-open-btn').click();
  await ai.locator('.ai-input').fill('Corrige le total');
  await ai.locator('.ai-send').click();
  await expect(ai.locator('[data-ai-refused]')).toHaveText('Pas appliqué : passage introuvable dans le fichier.', { timeout: 30_000 });
  const apply = ai.locator('[data-ai-apply]');
  await expect(apply).toHaveCount(1);
  await page.screenshot({ path: ti.outputPath('refuse.png') });
  expect(await ai.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  const rounds = turn;
  expect(rounds).toBeLessThanOrEqual(4); // l'appli redemande, puis s'arrête
  await apply.click();
  await expect(apply).toBeDisabled();
  await ai.locator('.ai-input').fill('Bravo');
  await ai.locator('.ai-send').click();
  await expect(ai.locator('.ai-msg.assistant').last()).toContainText('De rien.', { timeout: 30_000 });
  const sent = calls.at(-1).messages.map((m) => m.content).join('\n');
  expect(sent).toMatch(/Your edit of calc\.js.*APPLIED by the user|Your edit of .*calc\.js.*: APPLIED by the user/);
  expect(sent).toContain('could not be applied');
  expect(sent).toContain('return a + b;');
  expect(sent).not.toContain('return a - b;');
});
