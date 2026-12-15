// Captures pour le README (lancées seulement avec SCREENSHOTS=1).
import { test } from '@playwright/test';

test.skip(!process.env.SCREENSHOTS, 'captures du README : SCREENSHOTS=1');
const out = (n) => `docs/screenshots/${n}.png`;
const theme = (page, t, extra = {}) => page.addInitScript(([th, ex]) => {
  localStorage.setItem('abm-theme', th);
  for (const [k, v] of Object.entries(ex)) localStorage.setItem(k, JSON.stringify(v));
}, [t, extra]);
const settle = (page) => page.waitForTimeout(900);

test('captures ordinateur', async ({ page }, info) => {
  test.skip(info.project.name !== 'ordinateur');
  await theme(page, 'obsidian', { 'abm-open': ['projets', 'perso', 'agents'], 'abm-mode': 'read' });
  await page.goto('/note/Bienvenue.md'); await settle(page);
  await page.screenshot({ path: out('ordi-note-obsidian'), animations: 'disabled' });
  await page.goto('/graph'); await page.waitForTimeout(3500);
  await page.screenshot({ path: out('ordi-graphe-obsidian'), animations: 'disabled' });
  await theme(page, 'paul', { 'abm-open': ['projets', 'perso', 'agents'], 'abm-mode': 'edit', 'abm-split': true });
  await page.goto('/note/projets/R%C3%A9seau%20du%20stage.md'); await settle(page);
  await page.screenshot({ path: out('ordi-editeur-paul'), animations: 'disabled' });
  await theme(page, 'github', { 'abm-open': ['projets'], 'abm-mode': 'read' });
  await page.goto('/note/projets/Projet%20Grafana.md'); await settle(page);
  await page.screenshot({ path: out('ordi-note-github'), animations: 'disabled' });
  await theme(page, 'basique', { 'abm-open': ['projets'] });
  await page.goto('/settings'); await settle(page);
  await page.screenshot({ path: out('ordi-reglages-basique'), animations: 'disabled' });
  await theme(page, 'galet', { 'abm-open': ['projets', 'perso'] });
  await page.goto('/'); await settle(page);
  await page.screenshot({ path: out('ordi-accueil-galet'), animations: 'disabled' });
});

test('captures téléphone', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone');
  await theme(page, 'oled', { 'abm-mode': 'read' });
  await page.goto('/note/Bienvenue.md'); await settle(page);
  await page.screenshot({ path: out('mobile-note-oled'), animations: 'disabled' });
  await theme(page, 'paul', { 'abm-open': ['projets', 'agents'] });
  await page.goto('/'); await settle(page);
  await page.locator('.bottom-nav [data-nav="files"]').tap(); await settle(page);
  await page.screenshot({ path: out('mobile-fichiers-paul'), animations: 'disabled' });
  await theme(page, 'obsidian');
  await page.goto('/graph'); await page.waitForTimeout(3500);
  await page.screenshot({ path: out('mobile-graphe-obsidian'), animations: 'disabled' });
  await theme(page, 'github', { 'abm-mode': 'edit' });
  await page.goto('/note/perso/Id%C3%A9es%20en%20vrac.md'); await settle(page);
  await page.screenshot({ path: out('mobile-editeur-github'), animations: 'disabled' });
});
