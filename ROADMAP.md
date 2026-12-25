# Pour plus tard

Repris de l'audit de la v0.18.6 : ce que la v0.20 n'a pas encore fait.

- **Exécuter du code** (Python, JS) dans un bac à sable pour l'assistant de code et le chat ; `check_file` reste une vérification de syntaxe.
- **Assistant de code** : supprimer et déplacer des fichiers, refuser une modification morceau par morceau.
- **API natives** Anthropic, Gemini et OpenAI Responses (réflexion de Claude, cache des prompts) : aujourd'hui Claude et Gemini passent par leur accès compatible OpenAI.
- **Recherche dans les notes par le sens** (embeddings) en plus des mots.
- **Lecture web** des pages qui ont besoin de JavaScript (sites « appli ») et des PDF en ligne.
- **Formules et schémas** dans les réponses (KaTeX, Mermaid).
- **Coût et quotas** de l'IA par compte.
- **Partager un chat par lien** ; bibliothèque de consignes avec « / » ; lecture à voix haute.
- **Hors ligne** (Service Worker) ; sauvegarde vers un autre endroit (git distant, S3, WebDAV, zip).
- Découper `public/js/app.js` et `public/css/app.css`.
