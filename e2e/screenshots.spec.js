// Captures pour le README (lancées seulement avec SCREENSHOTS=1).
import { test } from '@playwright/test';
import { seedEditors } from './demo-content.mjs';

test.skip(!process.env.SCREENSHOTS, 'captures du README : SCREENSHOTS=1');
const out = (n) => `docs/screenshots/${n}.png`;
const theme = (page, t, extra = {}) => page.addInitScript(([th, ex]) => {
  localStorage.setItem('abm-theme', th);
  for (const [k, v] of Object.entries(ex)) localStorage.setItem(k, JSON.stringify(v));
}, [t, extra]);
// les captures de téléphone viennent de l'iPhone simulé ; PHONE=android quand WebKit n'est pas installé
const PHONE = process.env.PHONE || 'iphone';
const settle = (page) => page.waitForTimeout(900);

test('captures ordinateur', async ({ page }, info) => {
  test.skip(info.project.name !== 'ordinateur');
  await theme(page, 'obsidian', { 'abm-open': ['projets', 'perso', 'agents'], 'abm-mode': 'read' });
  await page.goto('/note/Bienvenue.md'); await settle(page);
  await page.screenshot({ path: out('ordi-note-obsidian'), animations: 'disabled' });
  await page.goto('/graph'); await page.waitForTimeout(3500);
  await page.screenshot({ path: out('ordi-graphe-obsidian'), animations: 'disabled' });
  await theme(page, 'galet', { 'abm-open': ['projets', 'perso', 'agents'], 'abm-mode': 'edit', 'abm-split': true });
  await page.goto('/note/projets/R%C3%A9seau%20du%20stage.md'); await settle(page);
  await page.screenshot({ path: out('ordi-editeur-galet'), animations: 'disabled' });
  await theme(page, 'studio-clair', { 'abm-open': ['projets'] });
  await page.goto('/settings/agents'); await settle(page);
  await page.screenshot({ path: out('ordi-reglages-studio'), animations: 'disabled' });
  await theme(page, 'studio-sombre', { 'abm-open': ['projets'] });
  await page.goto('/settings/apparence'); await settle(page);
  await page.screenshot({ path: out('ordi-apparence-studio'), animations: 'disabled' });
  await theme(page, 'galet', { 'abm-open': ['projets', 'perso'] });
  await page.goto('/'); await settle(page);
  await page.screenshot({ path: out('ordi-accueil-galet'), animations: 'disabled' });
});

test('captures téléphone', async ({ page }, info) => {
  test.skip(info.project.name !== PHONE);
  await theme(page, 'oled', { 'abm-mode': 'read' });
  await page.goto('/note/Bienvenue.md'); await settle(page);
  await page.screenshot({ path: out('mobile-note-oled'), animations: 'disabled' });
  await theme(page, 'galet', { 'abm-open': ['projets', 'agents'] });
  await page.goto('/'); await settle(page);
  await page.locator('.bottom-nav [data-nav="files"]').tap(); await settle(page);
  await page.screenshot({ path: out('mobile-fichiers-galet'), animations: 'disabled' });
  await theme(page, 'obsidian');
  await page.goto('/graph'); await page.waitForTimeout(3500);
  await page.screenshot({ path: out('mobile-graphe-obsidian'), animations: 'disabled' });
  await theme(page, 'studio-sombre', { 'abm-mode': 'edit' });
  await page.goto('/note/perso/Id%C3%A9es%20en%20vrac.md'); await settle(page);
  await page.screenshot({ path: out('mobile-editeur-studio'), animations: 'disabled' });
});

// Éditeurs (0.2) : fichiers d'exemple créés par l'API, puis captures.
test('captures éditeurs', async ({ page, request }, info) => {
  test.skip(!['ordinateur', PHONE].includes(info.project.name));
  await seedEditors(request);
  if (info.project.name === PHONE) {
    await theme(page, 'studio-clair');
    await page.goto(`/file/${encodeURI('documents/Budget.csv')}`); await settle(page);
    await page.screenshot({ path: out('mobile-tableur-studio'), animations: 'disabled' });
    return;
  }
  await theme(page, 'studio-clair', { 'abm-open': ['documents', 'projets'] });
  await page.goto(`/file/${encodeURI('documents/Budget.csv')}`); await settle(page);
  await page.locator('td[data-r="5"][data-c="4"]').click(); await settle(page);
  await page.screenshot({ path: out('ordi-tableur-studio'), animations: 'disabled' });
  await theme(page, 'studio-sombre', { 'abm-open': ['documents'] });
  await page.goto(`/file/${encodeURI('documents/Compte rendu.html')}`); await settle(page);
  await page.screenshot({ path: out('ordi-document-studio'), animations: 'disabled' });
  await theme(page, 'obsidian', { 'abm-open': ['projets'], 'abm-mode': 'edit' });
  await page.goto(`/note/${encodeURI('projets/Oral de stage.slides.md')}`); await settle(page);
  await page.screenshot({ path: out('ordi-presentation-obsidian'), animations: 'disabled' });
  await theme(page, 'oled', { 'abm-open': ['projets'] });
  await page.goto(`/file/${encodeURI('projets/sauvegarde.py')}`); await settle(page);
  await page.screenshot({ path: out('ordi-code-oled'), animations: 'disabled' });
});
