// Avatars : petites têtes SVG animées (elles clignent des yeux), tirées du nom du compte,
// ou la photo de la personne. Dessinées ici, sans bibliothèque.
//   avatar = null                          → tête « Bulle » tirée du nom
//   avatar = { style, color, seed }        → tête choisie dans Réglages › Mon profil
//   avatar = { photo: 'data:image/…' }     → photo envoyée par la personne
import { T } from './i18n.js';

export const AVATAR_STYLES = [
  { id: 'bulle', name: () => T('Bulle') },
  { id: 'bloc', name: () => T('Bloc') },
  { id: 'pixel', name: () => T('Pixels') },
  { id: 'tampon', name: () => T('Tampon') },
  { id: 'tache', name: () => T('Tache') },
];

// fond, visage, joues/détails, encre (yeux, bouche)
export const AVATAR_COLORS = [
  ['#FFE3A3', '#FFB703', '#FB8500', '#3a2a12'],
  ['#CDEBFF', '#3D9BFF', '#1D5FD6', '#0d2347'],
  ['#D7F5DD', '#3DBE6A', '#1E8A47', '#0e3320'],
  ['#FFD9E4', '#FF6F9C', '#D63A6E', '#46101f'],
  ['#E7DEFF', '#8C6CFF', '#5B3BDB', '#1d1147'],
  ['#FFE0CC', '#FF8A4C', '#D9541A', '#45200b'],
  ['#D6F4F4', '#2FBFB8', '#178A85', '#0b3331'],
  ['#ECE7DE', '#3B3631', '#8A8178', '#F6F1EA'],
];

function hash(s) {
  let x = 2166136261;
  for (const ch of String(s)) { x ^= ch.codePointAt(0); x = Math.imul(x, 16777619); }
  return x >>> 0;
}
function rng(seed) {
  let a = hash(seed) || 1;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const r1 = (n) => Math.round(n * 10) / 10;

// Ce qu'on dessine pour un compte : son choix, sinon une Bulle tirée du nom.
export function avatarSpec(name, avatar) {
  const a = avatar && typeof avatar === 'object' ? avatar : {};
  const style = AVATAR_STYLES.some((s) => s.id === a.style) ? a.style : 'bulle';
  const seed = typeof a.seed === 'string' && a.seed ? a.seed : String(name || '?');
  const color = Number.isInteger(a.color) && a.color >= 0 && a.color < AVATAR_COLORS.length ? a.color : hash(seed) % AVATAR_COLORS.length;
  return { style, seed, color };
}

// Les yeux (et la bouche) ; « wink » = l'œil droit, qui fait un clin d'œil au survol.
function eyes(R, ink, { x1, x2, y, rx, ry, square = false }) {
  const one = (x, cls) => (square
    ? `<rect class="${cls}" x="${r1(x - rx)}" y="${r1(y - ry)}" width="${r1(rx * 2)}" height="${r1(ry * 2)}" rx="1.5" fill="${ink}"/>`
    : `<ellipse class="${cls}" cx="${r1(x)}" cy="${r1(y)}" rx="${r1(rx)}" ry="${r1(ry)}" fill="${ink}"/>`);
  return `<g class="av-eyes">${one(x1, 'av-eye')}${one(x2, 'av-eye av-wink')}</g>`;
}
function mouth(R, ink, cx, y, w) {
  const kind = Math.floor(R() * 4);
  if (kind === 0) return `<path d="M${r1(cx - w)} ${r1(y)} Q${r1(cx)} ${r1(y + w * 0.9)} ${r1(cx + w)} ${r1(y)}" fill="none" stroke="${ink}" stroke-width="3.2" stroke-linecap="round"/>`;
  if (kind === 1) return `<path d="M${r1(cx - w)} ${r1(y)} Q${r1(cx)} ${r1(y + w * 1.1)} ${r1(cx + w)} ${r1(y)} Z" fill="${ink}"/>`;
  if (kind === 2) return `<ellipse cx="${r1(cx)}" cy="${r1(y + 2)}" rx="${r1(w * 0.45)}" ry="${r1(w * 0.55)}" fill="${ink}"/>`;
  return `<path d="M${r1(cx - w * 0.8)} ${r1(y + 2)} H${r1(cx + w * 0.8)}" stroke="${ink}" stroke-width="3.2" stroke-linecap="round"/>`;
}
function blob(R, cx, cy, rad, n, wobble) {
  const pts = [];
  const off = R() * Math.PI * 2;
  for (let i = 0; i < n; i++) {
    const a = off + (i / n) * Math.PI * 2;
    const rr = rad * (1 - wobble / 2 + R() * wobble);
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  // courbe douce qui passe par le milieu de chaque côté
  const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  let d = `M${r1(mid(pts[n - 1], pts[0])[0])} ${r1(mid(pts[n - 1], pts[0])[1])}`;
  for (let i = 0; i < n; i++) {
    const p = pts[i]; const m = mid(p, pts[(i + 1) % n]);
    d += ` Q${r1(p[0])} ${r1(p[1])} ${r1(m[0])} ${r1(m[1])}`;
  }
  return d + 'Z';
}

const DRAW = {
  bulle(R, [bg, face, det, ink]) {
    const cx = 50 + (R() - 0.5) * 6; const cy = 54 + (R() - 0.5) * 6;
    const gap = 11 + R() * 5; const ey = cy - 6 + R() * 4;
    return `<rect width="100" height="100" fill="${bg}"/>`
      + `<path class="av-body" d="${blob(R, cx, cy, 34, 7, 0.22)}" fill="${face}"/>`
      + `<ellipse cx="${r1(cx - gap - 6)}" cy="${r1(ey + 11)}" rx="5" ry="3" fill="${det}" opacity=".45"/>`
      + `<ellipse cx="${r1(cx + gap + 6)}" cy="${r1(ey + 11)}" rx="5" ry="3" fill="${det}" opacity=".45"/>`
      + eyes(R, ink, { x1: cx - gap, x2: cx + gap, y: ey, rx: 3.6, ry: 4.6 + R() * 1.5 })
      + mouth(R, ink, cx, ey + 13, 6 + R() * 3);
  },
  bloc(R, [bg, face, det, ink]) {
    const rot = r1((R() - 0.5) * 14); const w = 56 + R() * 10; const hgt = 52 + R() * 10;
    const x = 50 - w / 2; const y = 56 - hgt / 2;
    const hat = R() > 0.4 ? `<rect x="${r1(50 - w / 4)}" y="${r1(y - 12)}" width="${r1(w / 2)}" height="14" rx="3" fill="${det}"/>` : '';
    return `<rect width="100" height="100" fill="${bg}"/>`
      + `<g transform="rotate(${rot} 50 56)" class="av-body">${hat}<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(hgt)}" rx="10" fill="${face}"/>`
      + eyes(R, ink, { x1: 50 - w / 5, x2: 50 + w / 5, y: y + hgt * 0.4, rx: 4, ry: 4.5, square: true })
      + mouth(R, ink, 50, y + hgt * 0.62, 7) + '</g>';
  },
  pixel(R, [bg, face, det, ink]) {
    const N = 8; const s = 9; const o = (100 - N * s) / 2;
    let cells = '';
    for (let yy = 0; yy < N; yy++) {
      for (let xx = 0; xx < N / 2; xx++) {
        const edge = yy === 0 || yy === N - 1 || xx === 0;
        const on = edge ? R() > 0.45 : R() > 0.12;
        if (!on) continue;
        const fill = R() > 0.85 ? det : face;
        cells += `<rect x="${o + xx * s}" y="${o + yy * s}" width="${s}" height="${s}" fill="${fill}"/>`;
        cells += `<rect x="${o + (N - 1 - xx) * s}" y="${o + yy * s}" width="${s}" height="${s}" fill="${fill}"/>`;
      }
    }
    const ex1 = o + 2 * s; const ex2 = o + 5 * s; const ey = o + 3 * s;
    return `<rect width="100" height="100" fill="${bg}"/><g class="av-body">${cells}</g>`
      + `<g class="av-eyes"><rect class="av-eye" x="${ex1}" y="${ey}" width="${s}" height="${s}" fill="${ink}"/><rect class="av-eye av-wink" x="${ex2}" y="${ey}" width="${s}" height="${s}" fill="${ink}"/></g>`
      + `<rect x="${o + 3 * s}" y="${o + 5 * s}" width="${s * 2}" height="${s * (R() > 0.5 ? 1 : 0.5)}" fill="${ink}"/>`;
  },
  tampon(R, [bg, face, det, ink]) {
    const teeth = 14 + Math.floor(R() * 6);
    let ring = '';
    for (let i = 0; i < teeth; i++) {
      const a = (i / teeth) * Math.PI * 2;
      ring += `<circle cx="${r1(50 + Math.cos(a) * 38)}" cy="${r1(50 + Math.sin(a) * 38)}" r="4.5" fill="${det}"/>`;
    }
    return `<rect width="100" height="100" fill="${bg}"/>`
      + `<g class="av-ring">${ring}</g><circle cx="50" cy="50" r="36" fill="${det}"/><circle class="av-body" cx="50" cy="50" r="30" fill="${face}"/>`
      + eyes(R, ink, { x1: 40, x2: 60, y: 46, rx: 3.5, ry: 4.5 })
      + mouth(R, ink, 50, 58, 6);
  },
  tache(R, [bg, face, det, ink]) {
    let drops = '';
    for (let i = 0; i < 5; i++) {
      const a = R() * Math.PI * 2; const d = 36 + R() * 8;
      drops += `<circle cx="${r1(50 + Math.cos(a) * d)}" cy="${r1(52 + Math.sin(a) * d)}" r="${r1(2.5 + R() * 4)}" fill="${face}"/>`;
    }
    const big = R() > 0.5;
    return `<rect width="100" height="100" fill="${bg}"/>${drops}`
      + `<path class="av-body" d="${blob(R, 50, 52, 31, 10, 0.42)}" fill="${face}"/>`
      + (big
        ? `<g class="av-eyes"><circle cx="50" cy="47" r="10" fill="#fff"/><circle class="av-eye" cx="${r1(48 + R() * 4)}" cy="47" r="5" fill="${ink}"/></g>`
        : eyes(R, ink, { x1: 41, x2: 59, y: 47, rx: 3.6, ry: 4.6 }))
      + mouth(R, ink, 50, 61, 6) + `<circle cx="${r1(62 + R() * 6)}" cy="${r1(62 + R() * 4)}" r="3" fill="${det}" opacity=".5"/>`;
  },
};

export function avatarSvg(name, avatar) {
  const { style, seed, color } = avatarSpec(name, avatar);
  const R = rng(`${style}:${seed}`);
  const pal = AVATAR_COLORS[color];
  const delay = (hash(seed) % 40) / 10; // chaque tête cligne à son rythme
  return `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false" class="av-svg av-${style}" style="--av-delay:${delay}s">${DRAW[style](R, pal)}</svg>`;
}

// <span class="avatar"> prêt à poser n'importe où ; size en pixels.
export function avatarEl({ name = '', avatar = null, size = 32, cls = '', label = null } = {}) {
  const el = document.createElement('span');
  el.className = `avatar${cls ? ` ${cls}` : ''}`;
  el.style.setProperty('--av-size', `${size}px`);
  if (label) { el.setAttribute('role', 'img'); el.setAttribute('aria-label', label); } else el.setAttribute('aria-hidden', 'true');
  if (avatar && typeof avatar.photo === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(avatar.photo)) {
    const img = document.createElement('img');
    img.src = avatar.photo; img.alt = ''; img.decoding = 'async';
    el.append(img);
  } else {
    el.innerHTML = avatarSvg(name, avatar);
  }
  return el;
}

// Une photo choisie par la personne → carré de 192 px en JPEG (léger), pour l'envoyer au serveur.
export function photoToDataUrl(file, px = 192) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\//.test(file.type)) { reject(new Error(T('Choisis une image.'))); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(img.naturalWidth, img.naturalHeight);
      const c = document.createElement('canvas');
      c.width = px; c.height = px;
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, px, px);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(T('Image illisible.'))); };
    img.src = url;
  });
}

export const randomSeed = () => Math.random().toString(36).slice(2, 10);
