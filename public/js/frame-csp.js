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

// Place la balise CSP au tout début du document (après un éventuel <!doctype>) : le navigateur la range dans
// l'en-tête implicite, avant tout script. (v0.20 : chercher « <head » attrapait aussi <header> ou un commentaire,
// et la balise finissait dans le corps, où elle ne compte pas.)
export function withCsp(html) {
  const s = String(html || '');
  const m = /^\uFEFF?\s*<!doctype[^>]*>/i.exec(s);
  return m ? `${m[0]}${META}${s.slice(m[0].length)}` : `${META}${s}`;
}

// Sandbox des pages de l'IA : scripts seulement (ni fenêtres, ni formulaires, ni pop-ups).
export const AI_FRAME_SANDBOX = 'allow-scripts';
