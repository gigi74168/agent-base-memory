// Les thèmes de l'appli, côté serveur : la même liste que l'interface (public/js/theme-boot.js).
import '../public/js/theme-boot.js';

export const { defaut: DEFAULT_THEME, resolve: resolveTheme } = globalThis.abmThemes;
export const THEMES = globalThis.abmThemes.liste.map((t) => t.id);
export const BARRE = globalThis.abmThemes.get(DEFAULT_THEME).barre; // barre du navigateur, le temps que theme-boot.js pose le thème choisi
