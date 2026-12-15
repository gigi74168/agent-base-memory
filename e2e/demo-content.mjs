// Fichiers d'exemple des éditeurs, utilisés pour les captures et la vidéo du README.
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
export async function seedEditors(request) {
  await put(request, 'documents/Compte rendu.html', DOC);
  await put(request, 'documents/Budget.csv', CSV);
  await put(request, 'projets/sauvegarde.py', CODE);
  await request.put(`/api/v1/notes/${enc('projets/Oral de stage.slides.md')}`, { headers: H, data: { content: SLIDES } });
}

