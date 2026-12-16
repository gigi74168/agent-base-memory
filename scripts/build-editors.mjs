// Construit public/vendor/editors.js (CodeMirror 6 + fflate), public/vendor/viewer3d.js (three.js), public/vendor/pdflib.js (pdf-lib),
// et copie mammoth (lecture .docx) et pdf.js (lecteur PDF : public/vendor/pdfjs/).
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
await build({
  entryPoints: [path.join(root, 'scripts/vendor-src/pdflib-entry.js')],
  bundle: true, format: 'esm', minify: true, target: 'es2020', legalComments: 'none',
  outfile: path.join(out, 'pdflib.js'),
  banner: { js: '/* Agent Base Memory : éditeur PDF, pdf-lib (MIT, © Andrew Dillon). Généré par scripts/build-editors.mjs, ne pas modifier. */' },
});
await fs.copyFile(path.join(root, 'node_modules/mammoth/mammoth.browser.min.js'), path.join(out, 'mammoth.browser.min.js'));
// pdf.js (Apache-2.0, Mozilla) : lecteur, polices standard, tables de caractères et décodeurs d'images
const pdfjs = path.join(root, 'node_modules/pdfjs-dist');
const pdfOut = path.join(out, 'pdfjs');
await fs.rm(pdfOut, { recursive: true, force: true });
await fs.mkdir(path.join(pdfOut, 'wasm'), { recursive: true });
await fs.copyFile(path.join(pdfjs, 'build/pdf.min.mjs'), path.join(pdfOut, 'pdf.min.js'));
await fs.copyFile(path.join(pdfjs, 'build/pdf.worker.min.mjs'), path.join(pdfOut, 'pdf.worker.min.js'));
await fs.copyFile(path.join(pdfjs, 'LICENSE'), path.join(pdfOut, 'LICENSE'));
await fs.cp(path.join(pdfjs, 'cmaps'), path.join(pdfOut, 'cmaps'), { recursive: true });
await fs.cp(path.join(pdfjs, 'standard_fonts'), path.join(pdfOut, 'standard_fonts'), { recursive: true });
for (const f of await fs.readdir(path.join(pdfjs, 'wasm'))) {
  if (/^(openjpeg|jbig2|qcms|LICENSE_(OPENJPEG|JBIG2|QCMS|PDFJS_OPENJPEG|PDFJS_JBIG2|PDFJS_QCMS))/.test(f)) await fs.copyFile(path.join(pdfjs, 'wasm', f), path.join(pdfOut, 'wasm', f));
}
const st = await fs.stat(path.join(out, 'editors.js'));
console.log(`editors.js : ${Math.round(st.size / 1024)} Ko`);
console.log(`pdflib.js : ${Math.round((await fs.stat(path.join(out, 'pdflib.js'))).size / 1024)} Ko`);
console.log(`viewer3d.js : ${Math.round((await fs.stat(path.join(out, 'viewer3d.js'))).size / 1024)} Ko`);
