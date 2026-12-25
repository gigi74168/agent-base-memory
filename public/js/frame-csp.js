// v0.20 : règles de sécurité (CSP) pour les pages écrites par l'IA, affichées dans un cadre isolé.
// La page peut dessiner et animer, charger des bibliothèques depuis les CDN connus, mais ne peut rien
// envoyer nulle part (pas de fetch, pas de formulaire, pas d'image distante qui ferait fuiter des données).
export const AI_FRAME_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' https://cdn.jsdelivr.net https://unpkg.com https://cdnjs.cloudflare.com https://esm.sh",
  "style-src 'unsafe-inline' https://cdn.jsdelivr.net https://unpkg.com https://cdnjs.cloudflare.com https://fonts.googleapis.com",
  "font-src data: https://fonts.gstatic.com https://cdn.jsdelivr.net",
  'img-src data: blob:',
  'media-src data: blob:',
  "connect-src 'none'",
  "form-action 'none'",
  "frame-src 'none'",
  "base-uri 'none'",
  "worker-src blob:",
].join('; ');

const META = `<meta http-equiv="Content-Security-Policy" content="${AI_FRAME_CSP}">`;

// Place la balise CSP tout en haut du document (après <head> s'il existe), avant tout script.
export function withCsp(html) {
  const s = String(html || '');
  if (/<head[^>]*>/i.test(s)) return s.replace(/<head[^>]*>/i, (m) => `${m}${META}`);
  if (/<html[^>]*>/i.test(s)) return s.replace(/<html[^>]*>/i, (m) => `${m}<head>${META}</head>`);
  if (/^\s*<!doctype[^>]*>/i.test(s)) return s.replace(/^\s*<!doctype[^>]*>/i, (m) => `${m}${META}`);
  return `${META}${s}`;
}

// Sandbox des pages de l'IA : scripts seulement (ni fenêtres, ni formulaires, ni pop-ups).
export const AI_FRAME_SANDBOX = 'allow-scripts';
