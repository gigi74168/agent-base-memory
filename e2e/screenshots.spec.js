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

// Éditeurs (0.2) : fichiers d'exemple créés par l'API, puis captures.
const H = { 'X-ABM': '1' };
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
const put = (request, p, content) => request.put(`/api/v1/files/${enc(p)}`, { headers: H, data: { content } });
const DOC = `<!doctype html><html><head><meta charset="utf-8"><title>Compte rendu</title></head><body>
<h1>Compte rendu de stage</h1>
<p>Semaine du <b>8 décembre</b> : mise en place de la supervision du réseau et des tableaux de bord.</p>
<h2>Ce qui est fait</h2>
<ul><li>Découpage du réseau en VLAN</li><li>Mise à jour du firmware des switchs</li><li>Premier tableau de bord des alertes</li></ul>
<h2>À faire</h2>
<p>Préparer la <i>présentation de l'oral</i> et relire la documentation avec l'équipe.</p>
<table><tr><th>Tâche</th><th>Statut</th></tr><tr><td>VLAN</td><td>Fini</td></tr><tr><td>Supervision</td><td>En cours</td></tr></table>
</body></html>`;
const CSV = '﻿Poste;Janvier;Février;Mars;Total\nLoyer;500;500;500;=SOMME(B2:D2)\nCourses;250,5;231;262,4;=SOMME(B3:D3)\nTransport;60;60;75;=SOMME(B4:D4)\nLoisirs;80;45;120;=SOMME(B5:D5)\nTotal;=SOMME(B2:B5);=SOMME(C2:C5);=SOMME(D2:D5);=SOMME(E2:E5)\nMoyenne;=MOYENNE(B2:B5);=MOYENNE(C2:C5);=MOYENNE(D2:D5);=MOYENNE(E2:E5)\n';
const SLIDES = `---
title: Oral de stage
---
# Oral de stage
Supervision du réseau

---

## Le contexte
- Une entreprise d'hébergement
- 24 ports à superviser
- Des alertes à trier chaque jour

---

## Avant / après
Avant
- Alertes par mail
- Pas de vue d'ensemble
|||
Après
- Un tableau de bord
- Les urgences en premier

---

> Mesurer, c'est déjà comprendre.
`;
const CODE = `# Petit script de sauvegarde
from pathlib import Path
import shutil, datetime

SOURCE = Path("/data")
DEST = Path("/backup")

def sauvegarder(dossier: Path) -> Path:
    """Copie le dossier dans un sous-dossier daté."""
    jour = datetime.date.today().isoformat()
    cible = DEST / f"{dossier.name}-{jour}"
    shutil.copytree(dossier, cible, dirs_exist_ok=True)
    return cible

if __name__ == "__main__":
    for d in SOURCE.iterdir():
        if d.is_dir():
            print("Sauvegardé :", sauvegarder(d))
`;
async function seedEditors(request) {
  await put(request, 'documents/Compte rendu.html', DOC);
  await put(request, 'documents/Budget.csv', CSV);
  await put(request, 'projets/sauvegarde.py', CODE);
  await request.put(`/api/v1/notes/${enc('projets/Oral de stage.slides.md')}`, { headers: H, data: { content: SLIDES } });
}

test('captures éditeurs', async ({ page, request }, info) => {
  test.skip(info.project.name === 'android');
  await seedEditors(request);
  if (info.project.name === 'iphone') {
    await theme(page, 'paul');
    await page.goto(`/file/${encodeURI('documents/Budget.csv')}`); await settle(page);
    await page.screenshot({ path: out('mobile-tableur-paul'), animations: 'disabled' });
    return;
  }
  await theme(page, 'paul', { 'abm-open': ['documents', 'projets'] });
  await page.goto(`/file/${encodeURI('documents/Budget.csv')}`); await settle(page);
  await page.locator('td[data-r="5"][data-c="4"]').click(); await settle(page);
  await page.screenshot({ path: out('ordi-tableur-paul'), animations: 'disabled' });
  await theme(page, 'basique', { 'abm-open': ['documents'] });
  await page.goto(`/file/${encodeURI('documents/Compte rendu.html')}`); await settle(page);
  await page.screenshot({ path: out('ordi-document-basique'), animations: 'disabled' });
  await theme(page, 'obsidian', { 'abm-open': ['projets'], 'abm-mode': 'edit' });
  await page.goto(`/note/${encodeURI('projets/Oral de stage.slides.md')}`); await settle(page);
  await page.screenshot({ path: out('ordi-presentation-obsidian'), animations: 'disabled' });
  await theme(page, 'github', { 'abm-open': ['projets'] });
  await page.goto(`/file/${encodeURI('projets/sauvegarde.py')}`); await settle(page);
  await page.screenshot({ path: out('ordi-code-github'), animations: 'disabled' });
});
