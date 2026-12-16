// Construit public/vendor/editors.js (CodeMirror 6 + fflate), public/vendor/viewer3d.js (three.js) et copie mammoth (lecture .docx).
// À relancer après une mise à jour de ces paquets : npm run build:editors
import { build } from 'esbuild';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'public/vendor');
await fs.mkdir(out, { recursive: true });
await build({
  entryPoints: [path.join(root, 'scripts/vendor-src/editors-entry.js')],
  bundle: true, format: 'esm', minify: true, target: 'es2020', legalComments: 'none',
  outfile: path.join(out, 'editors.js'),
  banner: { js: '/* Agent Base Memory : CodeMirror 6 (MIT) + fflate (MIT). Généré par scripts/build-editors.mjs, ne pas modifier. */' },
});
await build({
  entryPoints: [path.join(root, 'scripts/vendor-src/viewer3d-entry.js')],
  bundle: true, format: 'esm', minify: true, target: 'es2020', legalComments: 'none',
  outfile: path.join(out, 'viewer3d.js'),
  banner: { js: '/* Agent Base Memory : visionneuse 3D, three.js (MIT, © three.js authors). Généré par scripts/build-editors.mjs, ne pas modifier. */' },
});
await fs.copyFile(path.join(root, 'node_modules/mammoth/mammoth.browser.min.js'), path.join(out, 'mammoth.browser.min.js'));
const st = await fs.stat(path.join(out, 'editors.js'));
console.log(`editors.js : ${Math.round(st.size / 1024)} Ko`);
console.log(`viewer3d.js : ${Math.round((await fs.stat(path.join(out, 'viewer3d.js'))).size / 1024)} Ko`);
