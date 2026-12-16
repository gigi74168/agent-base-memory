// Génère public/vendor/papicons.svg (sprite SVG) à partir du paquet MIT @getpapillon/papicons.
// Usage : npm run icons   (seulement quand on met à jour le paquet d'icônes)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const dir = path.join(root, 'node_modules/@getpapillon/papicons/lib/module/icons-web');

// Icônes utilisées par l'appli (nom Papicons -> identifiant du sprite)
const WANTED = [
  'Search', 'Plus', 'Add', 'Folder', 'Paper', 'Pen', 'Eye', 'EyeOff', 'Trash', 'Link', 'Tag', 'Globe', 'Gears', 'Palette',
  'ColorTheme', 'Moon', 'Sun', 'Sidebar', 'Menu', 'Cross', 'Check', 'CheckCircle', 'ChevronDown', 'ChevronRight', 'ChevronLeft',
  'ArrowLeft', 'Upload', 'Download', 'Gallery', 'Camera', 'Lock', 'Unlock', 'Logout', 'Login', 'User', 'Users', 'Copy', 'Clock',
  'Info', 'AlertTriangle', 'Sparkles', 'Bolt', 'Code', 'Filter', 'DotsHorizontal', 'Butterfly', 'Books', 'Bookmark', 'Star',
  'ExternalLink', 'QrCode', 'Password', 'Grid', 'List', 'DotList', 'ArrowUp', 'ArrowRight', 'Compass', 'Lightbulb', 'Archive', 'Home', 'Cloud', 'MultiplesScreens', 'Pillar',
];

function toAttrs(props) {
  return Object.entries(props)
    .filter(([k, v]) => k !== 'children' && v != null && typeof v !== 'object')
    .map(([k, v]) => `${k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}="${String(v).replace(/"/g, '&quot;')}"`)
    .join(' ');
}

function render(node) {
  if (node == null || node === false) return '';
  if (Array.isArray(node)) return node.map(render).join('');
  if (typeof node !== 'object') return '';
  const children = render(node.props.children);
  return `<${node.type} ${toAttrs(node.props)}${children ? `>${children}</${node.type}>` : '/>'}`;
}

let out = '<svg xmlns="http://www.w3.org/2000/svg" style="display:none">\n<!-- Icônes Papicons (c) 2025 Association Papillon, licence MIT : https://github.com/PapillonApp/papicons -->\n';
for (const name of WANTED) {
  const file = path.join(dir, `${name}.js`);
  if (!fs.existsSync(file)) { console.warn('icône absente :', name); continue; }
  const src = fs.readFileSync(file, 'utf8')
    .replace(/^.*import .*$/gm, '')
    .replace(/^"use strict";/m, '')
    .replace(/export default \w+;/, '')
    .replace(/\/\/# sourceMappingURL.*$/m, '');
  const fn = new Function('_jsx', '_jsxs', 'React', `${src}; return ${/const (Svg\w+)/.exec(src)[1]};`);
  const jsx = (type, props) => ({ type, props });
  const tree = fn(jsx, jsx, {})({});
  const inner = render(tree.props.children);
  const id = name.replace(/[A-Z]/g, (c, i) => (i ? '-' : '') + c.toLowerCase());
  out += `<symbol id="i-${id}" viewBox="${tree.props.viewBox || '0 0 24 24'}">${inner}</symbol>\n`;
}
out += '</svg>\n';
fs.writeFileSync(path.join(root, 'public/vendor/papicons.svg'), out);
fs.copyFileSync(path.join(root, 'node_modules/@getpapillon/papicons/LICENSE'), path.join(root, 'public/vendor/PAPICONS-LICENSE.txt'));
console.log('sprite écrit :', WANTED.length, 'icônes');
