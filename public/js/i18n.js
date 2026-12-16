// Traductions de l'interface. Le texte source est le français : T('Accueil') renvoie la
// traduction de la langue choisie, ou le français s'il manque une traduction.
// Variables : T('Diapo {n}', { n: 3 }).
export const LANGS = [
  { id: 'fr', name: 'Français', locale: 'fr-FR' },
  { id: 'en', name: 'English', locale: 'en-GB' },
  { id: 'es', name: 'Español', locale: 'es-ES' },
  { id: 'it', name: 'Italiano', locale: 'it-IT' },
  { id: 'ru', name: 'Русский', locale: 'ru-RU' },
];
const IDS = LANGS.map((l) => l.id);

export function detectLang() {
  try {
    const saved = localStorage.getItem('abm-lang');
    if (saved && IDS.includes(saved)) return saved;
  } catch { /* stockage indisponible */ }
  for (const l of navigator.languages || [navigator.language || '']) {
    const id = String(l).slice(0, 2).toLowerCase();
    if (IDS.includes(id)) return id;
  }
  return 'en';
}

export const LANG = detectLang();
export const LOCALE = LANGS.find((l) => l.id === LANG).locale;
const dict = LANG === 'fr' ? {} : (await import(`./i18n/${LANG}.js`)).default;
document.documentElement.lang = LANG;

const fill = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] ?? m)) : s);

// Messages du serveur avec une partie variable (« Note introuvable : projets/x ») :
// on les reconnaît grâce aux clés à trous comme « Note introuvable : {x} ».
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const patterns = Object.keys(dict).filter((k) => k.includes('{')).map((k) => {
  const names = [];
  const src = k.split(/\{(\w+)\}/).map((part, i) => (i % 2 ? (names.push(part), '(.+?)') : esc(part))).join('');
  return { re: new RegExp(`^${src}$`, 's'), names, key: k };
});

export function T(fr, vars) {
  if (fr == null) return '';
  fr = String(fr);
  if (dict[fr] !== undefined) return fill(dict[fr], vars);
  if (!vars && LANG !== 'fr') {
    for (const p of patterns) {
      const m = p.re.exec(fr);
      if (m) return fill(dict[p.key], Object.fromEntries(p.names.map((n, i) => [n, m[i + 1]])));
    }
  }
  return fill(fr, vars);
}

// Change la langue et recharge la page (tous les textes sont redessinés).
export function setLang(id) {
  if (!IDS.includes(id)) return;
  try { localStorage.setItem('abm-lang', id); } catch { /* rien */ }
  document.cookie = `abm-lang=${id}; path=/; max-age=31536000; samesite=lax`;
  location.reload();
}
