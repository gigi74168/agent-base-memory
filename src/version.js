// Version de l'appli, lue une seule fois dans package.json (copié dans l'image Docker).
import { readFileSync } from 'node:fs';

export const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
