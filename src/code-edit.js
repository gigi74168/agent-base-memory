// Assistant de code : fonctions sur le texte, sans état ni disque.
// - replaceText (code-match.js) : remplace un passage, ou explique clairement pourquoi c'est impossible ;
// - proposalBlocks : la différence entre l'original et la copie de travail, en blocs « file= lines= »
//   que l'interface sait déjà afficher et appliquer ;
// - checkText : vérifie la syntaxe (JSON, JS, HTML, CSS, YAML, SVG/XML) sans exécuter le code.
import { spawn } from 'node:child_process';
import YAML from 'yaml';
import { lineSum } from '../public/js/line-edits.js';
import { splitLines, lineAt, hunksOf } from './code-match.js';

export { splitLines, hunksOf };
export { replaceText, leftOut } from './code-match.js';

export const extOf = (p) => (/\.([a-z0-9]+)$/i.exec(p)?.[1] || '').toLowerCase();

// ---------- différence → propositions ----------
const LANG = { js: 'js', mjs: 'js', cjs: 'js', htm: 'html', md: 'markdown', py: 'python', yml: 'yaml' };
const fenceFor = (body) => '`'.repeat(Math.max(3, ...[...String(body).matchAll(/`{3,}/g)].map((m) => m[0].length + 1)));
const block = (path, attrs, body) => {
  const f = fenceFor(body);
  const file = /[\s']/.test(path) ? `"${path}"` : path;
  return `${f}${LANG[extOf(path)] || extOf(path) || 'text'} file=${file}${attrs}\n${body}${body === '' ? '' : '\n'}${f}`;
};
export function proposalBlocks(path, before, after) {
  const whole = () => [block(path, '', String(after).replace(/\n$/, ''))];
  if (before == null || !before.trim()) return whole();
  const a = splitLines(before); const b = splitLines(after);
  let hunks = hunksOf(a, b);
  if (!hunks.length) return [];
  const size = hunks.reduce((n, h) => n + Math.max(h.a1 - h.a0, h.b1 - h.b0), 0);
  if (hunks.length > 10 || (size > 0.6 * Math.max(a.length, b.length) && b.length < 400 && size > 8)) return whole();
  // un bloc ne peut pas finir par une ligne vide (elle se perdrait) : on prend la ligne suivante avec
  const out = [];
  for (let k = 0; k < hunks.length; k++) {
    const h = { ...hunks[k] };
    for (;;) {
      const next = hunks[k + 1];
      if (next && h.a1 >= next.a0) { h.a1 = next.a1; h.b1 = next.b1; k++; continue; } // touche le morceau suivant : réunis
      if (h.b1 === h.b0 || b[h.b1 - 1].trim()) break;
      if (h.b1 >= b.length) return whole();
      h.a1++; h.b1++;
    }
    out.push(h);
  }
  hunks = out;
  return hunks.map((h) => {
    const body = b.slice(h.b0, h.b1).join('\n');
    if (h.a0 === h.a1) return block(path, ` after=${h.a0} sum=${h.a0 ? lineSum([a[h.a0 - 1]]) : 'top'}`, body);
    return block(path, ` lines=${h.a0 + 1}-${h.a1} sum=${lineSum(a.slice(h.a0, h.a1))}`, body);
  });
}

// ---------- vérifier sans exécuter ----------
// → { kind, problems: [{ line, text }] } ; kind null : type de fichier qu'on ne sait pas vérifier.
export async function checkText(path, text, { exists = () => true } = {}) {
  const ext = extOf(path);
  if (['json', 'webmanifest', 'gltf'].includes(ext)) return { kind: 'JSON', problems: checkJson(text) };
  if (['js', 'mjs', 'cjs'].includes(ext)) return { kind: 'JavaScript', problems: await checkJs(text, { module: ext === 'mjs' ? true : ext === 'cjs' ? false : isModule(text) }) };
  if (ext === 'css') return { kind: 'CSS', problems: checkCss(text) };
  if (ext === 'yml' || ext === 'yaml') return { kind: 'YAML', problems: checkYaml(text) };
  if (ext === 'html' || ext === 'htm') return { kind: 'HTML', problems: await checkHtml(text, { exists }) };
  if (ext === 'svg' || ext === 'xml') return { kind: ext.toUpperCase(), problems: balance(scanTags(text), { xml: true }) };
  return { kind: null, problems: [] };
}
export const isModule = (t) => /^\s*(?:import\s*(?:["'{*]|[\w$]+\s*(?:,|from\b))|export\s+(?:default|const|let|var|function|class|async|\{|\*))/m.test(t);

function checkJson(text) {
  try { JSON.parse(text.replace(/^\uFEFF/, '')); return []; } catch (e) {
    const pos = Number(/position (\d+)/.exec(e.message)?.[1]);
    const line = Number(/line (\d+)/.exec(e.message)?.[1]) || (Number.isFinite(pos) ? lineAt(text, pos) : splitLines(text).length);
    return [{ line, text: e.message.replace(/\s+/g, ' ').slice(0, 200) }];
  }
}
function checkYaml(text) {
  try {
    return YAML.parseAllDocuments(text.slice(0, 300_000)).flatMap((d) => d.errors || []).slice(0, 5)
      .map((e) => ({ line: e.linePos?.[0]?.line || 1, text: String(e.message).split('\n')[0].slice(0, 200) }));
  } catch (e) { return [{ line: 1, text: String(e.message).slice(0, 200) }]; }
}
// « node --check » dans un petit processus à part : il lit la syntaxe et n'exécute rien.
export function checkJs(text, { module = false, timeoutMs = 5000 } = {}) {
  return new Promise((resolve) => {
    if (text.length > 1_000_000) return resolve([]);
    let err = '';
    let p;
    try {
      p = spawn(process.execPath, ['--max-old-space-size=128', '--check', ...(module ? ['--input-type=module'] : []), '-'], { env: {}, stdio: ['pipe', 'ignore', 'pipe'], timeout: timeoutMs });
    } catch { return resolve([]); }
    p.on('error', () => resolve([]));
    p.stderr.on('data', (d) => { if (err.length < 20_000) err += d; });
    p.stdin.on('error', () => {});
    p.on('close', (code) => {
      const what = /^(\w*Error: .+)$/m.exec(err)?.[1];
      if (code !== 1 || !what) return resolve([]);
      resolve([{ line: Number(/:(\d+)\s*$/m.exec(err)?.[1]) || 1, text: what.slice(0, 200) }]);
    });
    p.stdin.end(text);
  });
}
function checkCss(text) {
  const open = [];
  let line = 1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\n') line++;
    else if (c === '/' && text[i + 1] === '*') {
      const e = text.indexOf('*/', i + 2);
      if (e === -1) return [{ line, text: 'comment /* never closed' }];
      for (let k = i; k < e; k++) if (text[k] === '\n') line++;
      i = e + 1;
    } else if (c === '"' || c === "'") {
      let k = i + 1;
      while (k < text.length && text[k] !== c && text[k] !== '\n') k += text[k] === '\\' ? 2 : 1;
      if (text[k] !== c) return [{ line, text: `string ${c} never closed` }];
      i = k;
    } else if (c === '{') open.push(line);
    else if (c === '}') { if (!open.length) return [{ line, text: 'unexpected }' }]; open.pop(); }
  }
  return open.length ? [{ line: open[open.length - 1], text: '{ never closed' }] : [];
}

// ---------- HTML ----------
// Lecteur de balises en une passe (pas un vrai navigateur, mais assez pour les oublis et pour l'aperçu) :
// [{ name, close, self, attrs: [{ name, value, start, end }], start, end, line, body: [début, fin] }]
const RAW = new Set(['script', 'style', 'textarea', 'title']);
export function scanTags(text) {
  const out = [];
  const lower = text.toLowerCase();
  let line = 1; let seen = 0;
  const lineOf = (pos) => { for (; seen < pos; seen++) if (text.charCodeAt(seen) === 10) line++; return line; };
  let i = 0;
  while ((i = text.indexOf('<', i)) !== -1) {
    if (text.startsWith('<!--', i)) { const e = text.indexOf('-->', i + 4); if (e === -1) { out.broken = { line: lineOf(i), text: 'comment <!-- never closed' }; break; } i = e + 3; continue; }
    if (text.startsWith('<![CDATA[', i)) { const e = text.indexOf(']]>', i); if (e === -1) break; i = e + 3; continue; }
    const m = /^<(\/?)([a-zA-Z][\w:.-]*)/.exec(text.slice(i, i + 80));
    if (!m) { i++; continue; }
    const t = { name: m[2].toLowerCase(), close: !!m[1], self: false, attrs: [], start: i, line: lineOf(i) };
    let k = i + m[0].length;
    let ok = false;
    while (k < text.length) {
      const c = text[k];
      if (c === '>') { ok = true; break; }
      if (/[\s/]/.test(c)) { t.self = c === '/' ; k++; continue; }
      t.self = false;
      const a = { name: '', value: null, start: k, end: k };
      while (k < text.length && !/[\s/>=]/.test(text[k])) k++;
      if (k === a.start) { k++; continue; }
      a.name = text.slice(a.start, k).toLowerCase();
      let q = k;
      while (q < text.length && /\s/.test(text[q])) q++;
      if (text[q] === '=') {
        q++;
        while (q < text.length && /\s/.test(text[q])) q++;
        const quote = text[q] === '"' || text[q] === "'" ? text[q] : null;
        const s = quote ? q + 1 : q;
        let e = s;
        if (quote) { e = text.indexOf(quote, s); if (e === -1) { k = text.length; break; } } else while (e < text.length && !/[\s>]/.test(text[e])) e++;
        a.value = text.slice(s, e);
        a.vstart = q; a.vend = quote ? e + 1 : e;
        k = a.vend;
      } else if (q > k) k = q;
      a.end = k;
      t.attrs.push(a);
    }
    if (!ok) { out.broken = { line: t.line, text: `<${t.close ? '/' : ''}${t.name} is never finished (missing > or quote)` }; break; }
    t.end = k + 1;
    out.push(t);
    i = t.end;
    if (!t.close && !t.self && RAW.has(t.name)) {
      const e = lower.indexOf(`</${t.name}`, i);
      if (e === -1) { out.broken = { line: t.line, text: `<${t.name}> is never closed` }; break; }
      t.body = [i, e];
      i = e;
    }
  }
  return out;
}
export const attr = (t, name) => t.attrs.find((a) => a.name === name);
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const LAZY = new Set(['p', 'li', 'td', 'tr', 'th', 'thead', 'tbody', 'tfoot', 'option', 'optgroup', 'dt', 'dd', 'html', 'head', 'body', 'colgroup', 'rt', 'rp']);
function balance(tags, { xml = false } = {}) {
  const out = [];
  const stack = [];
  let foreign = 0; // dans <svg> ou <math>, « /> » ferme vraiment la balise
  for (const t of tags) {
    if (out.length >= 8 || stack.length > 2000) break;
    if (!xml && VOID.has(t.name)) continue;
    if (!t.close) {
      if (t.self && (xml || foreign || t.name === 'svg')) continue;
      stack.push(t);
      if (t.name === 'svg' || t.name === 'math') foreign++;
      continue;
    }
    let k = stack.length - 1;
    while (k >= 0 && stack[k].name !== t.name) k--;
    if (k < 0) { if (!(t.name === 'p' && !xml)) out.push({ line: t.line, text: `</${t.name}> closes nothing` }); continue; }
    for (const x of stack.splice(k)) {
      if (x.name === 'svg' || x.name === 'math') foreign--;
      if (x !== stack[k] && x.name !== t.name && (xml || !LAZY.has(x.name))) out.push({ line: x.line, text: `<${x.name}> is not closed before </${t.name}> (line ${t.line})` });
    }
  }
  for (const x of stack) if (out.length < 8 && (xml || !LAZY.has(x.name))) out.push({ line: x.line, text: `<${x.name}> is never closed` });
  if (tags.broken) out.push(tags.broken);
  return out;
}
export const isLocal = (u) => !!u && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#|\?)/i.test(u.trim()) && !!u.trim();
async function checkHtml(text, { exists }) {
  const tags = scanTags(text);
  const out = balance(tags);
  const ids = new Map();
  let scripts = 0;
  for (const t of tags) {
    if (t.close) continue;
    const id = attr(t, 'id')?.value;
    if (id) { if (ids.has(id)) out.push({ line: t.line, text: `id "${id.slice(0, 60)}" is already used line ${ids.get(id)}` }); else ids.set(id, t.line); }
    const ref = t.name === 'link' ? (/stylesheet/i.test(attr(t, 'rel')?.value || '') ? attr(t, 'href') : null) : ['script', 'img', 'source', 'video', 'audio'].includes(t.name) ? attr(t, 'src') : null;
    if (ref && isLocal(ref.value) && !exists(ref.value)) out.push({ line: t.line, text: `file not found: ${ref.value.slice(0, 120)}` });
    if (t.name !== 'script' || !t.body || attr(t, 'src')) continue;
    const type = (attr(t, 'type')?.value || '').toLowerCase();
    const code = text.slice(...t.body);
    if (!code.trim() || ++scripts > 12) continue;
    const base = t.line + (text.slice(t.start, t.end).split('\n').length - 1) - 1;
    const errs = /json|importmap/.test(type) ? checkJson(code) : !type || /javascript|^module$/.test(type) ? await checkJs(code, { module: type === 'module' }) : [];
    for (const e of errs) out.push({ line: base + e.line, text: `${e.text} (in <script>)` });
  }
  return out.slice(0, 12);
}
export const problemsText = (c) => c.problems.map((p) => `- line ${p.line}: ${p.text}`).join('\n');
