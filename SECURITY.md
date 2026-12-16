# Sécurité

## Signaler une faille

N'ouvre pas d'issue publique. Sur la page du dépôt, va dans **Security → Report a vulnerability** : le signalement reste privé entre toi et le mainteneur.

Indique la version (`Réglages → À propos`, ou l'étiquette de l'image Docker), ce que tu as fait et ce qui s'est passé. Une réponse arrive en général sous une semaine ; la correction sort dans une nouvelle version, et le CHANGELOG cite la faille une fois corrigée.

## Versions suivies

Seule la dernière version (`latest`) reçoit les correctifs. Mets à jour avec `docker compose pull && docker compose up -d`.

## Ce qui est déjà en place

Mot de passe et code à 6 chiffres, cookies sécurisés, protection CSRF, limite d'essais, jetons par agent révocables, pages web et SVG isolés. Détails dans [docs/securite.md](docs/securite.md).

---

*English: please report vulnerabilities privately through **Security → Report a vulnerability** on the repository page, not in a public issue.*
