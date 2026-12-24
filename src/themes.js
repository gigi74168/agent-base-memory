// Les thèmes de l'appli, côté serveur : la même liste que l'interface (public/js/theme-boot.js).
import '../public/js/theme-boot.js';

export const { defaut: DEFAULT_THEME, resolve: resolveTheme } = globalThis.abmThemes;
export const THEMES = globalThis.abmThemes.liste.map((t) => t.id);
