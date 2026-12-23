// v0.18.1 : diapos HTML avec des images de la base, bouton « Actualiser les images » des partages.
import { test, expect } from '@playwright/test';

const H = { 'X-ABM': '1' };
const uid = () => Math.random().toString(36).slice(2, 8);
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="red"/></svg>';

test('diapo HTML : SVG et image de fond de la base affichés', async ({ page, request }) => {
  const id = uid();
  await request.post(`/api/v1/files?path=${encodeURIComponent(`img-${id}/logo.svg`)}`, { headers: { ...H, 'Content-Type': 'application/octet-stream' }, data: Buffer.from(SVG) });
  const url = `/files/img-${id}/logo.svg`;
  const html = `<!doctype html><html><head><style>#fond{background:url(${url});width:40px;height:40px}</style></head><body><img id="logo" src="${url}"><div id="fond"></div><div id="attr" style="background-image:url('${url}')"></div><script>window.ref="${url}"</script></body></html>`;
  await request.put(`/api/v1/notes/img-${id}/Diapos.slides.md`, { headers: H, data: { content: `---\ntype: presentation\n---\n\n<!-- diapo: html -->\n${html}\n` } });
  await page.goto(`/note/img-${id}/Diapos.slides.md`);
  const frame = page.frameLocator('iframe.slide-frame').first();
  await expect.poll(() => frame.locator('#logo').evaluate((el) => el.naturalWidth)).toBe(40);
  for (const sel of ['#fond', '#attr']) await expect.poll(() => frame.locator(sel).evaluate((el) => getComputedStyle(el).backgroundImage)).toContain('data:image/svg+xml');
  expect(await frame.locator('#logo').evaluate(() => window.ref), 'les scripts ne sont pas touchés').toBe(url);
});

test('réglages : actualiser les images d\'un lien', async ({ page, request }) => {
  const id = uid();
  await request.put(`/api/v1/notes/part-${id}.md`, { headers: H, data: { content: '# Partagée\n' } });
  const share = await (await request.post('/api/v1/shares', { headers: H, data: { path: `part-${id}.md`, type: 'file', mode: 'read', pin: '4821' } })).json();
  await page.goto('/settings/partages');
  const row = page.locator(`[data-share="${share.id}"]`);
  await row.getByRole('button', { name: 'Actualiser les images' }).click();
  await expect(page.getByText('Images du partage actualisées')).toBeVisible();
  await expect.poll(() => row.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'les boutons tiennent dans la ligne').toBe(true);
  await request.delete(`/api/v1/shares/${share.id}`, { headers: H });
});
