// v0.18.5 : cinq thèmes, un seul jeu de variables. Ce test échoue si un thème oublie une variable, si une
// feuille de style ou un script lit une variable qui n'existe nulle part, si une couleur est écrite en dur
// dans un composant, ou si un contraste passe sous 4,5:1. Et il vérifie la reprise des anciens thèmes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { THEMES, DEFAULT_THEME, resolveTheme } from '../src/themes.js';
import { startServer } from './helpers.js';

const root = new URL('../', import.meta.url).pathname;
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const walk = (d) => fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (['vendor', 'i18n'].includes(e.name) ? [] : walk(`${d}/${e.name}`)) : [`${d}/${e.name}`]));
const noComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
const KEPT = ['studio-clair', 'studio-sombre', 'obsidian', 'oled', 'galet', 'mistral-clair', 'mistral-sombre'];
const GONE = ['studio', 'paul', 'paul-clair', 'paul-sombre', 'basique', 'github'];

// ---------- lecture de themes.css ----------
const css = noComments(read('public/css/themes.css'));
const declarations = (body) => Object.fromEntries([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const blocks = Object.fromEntries([...css.matchAll(/(?::where\(:root\),\s*)?\[data-theme="([\w-]+)"\]\s*\{([^}]*)\}/g)].map((m) => [m[1], declarations(m[2])]));
const constants = declarations(/(?:^|\n):root\s*\{([^}]*)\}/.exec(css)[1]);

// ---------- couleurs ----------
const parse = (c) => {
  let m = /^#([0-9a-f]{6})$/i.exec(c);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)).concat(1);
  m = /^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/.exec(c);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
  if (c === 'transparent') return [0, 0, 0, 0];
  return null;
};
function color(vars, value) {
  let v = value.replace(/var\((--[\w-]+)\)/g, (_, n) => { assert.ok(vars[n], `${n} inconnue`); return vars[n]; });
  while (/var\(/.test(v)) v = v.replace(/var\((--[\w-]+)\)/g, (_, n) => vars[n]);
  const mix = /^color-mix\(in srgb, (.+?) ([\d.]+)%, (.+)\)$/.exec(v);
  if (!mix) { const c = parse(v); assert.ok(c, `couleur illisible : ${value}`); return c; }
  const a = parse(mix[1]); const b = parse(mix[3]); const p = Number(mix[2]) / 100;
  const alpha = a[3] * p + b[3] * (1 - p);
  return [0, 1, 2].map((i) => (a[i] * a[3] * p + b[i] * b[3] * (1 - p)) / (alpha || 1)).concat(alpha);
}
const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
const lum = (c) => { const [r, g, b] = c.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('les 7 thèmes (5 gardés + Mistral clair et sombre en v0.21), et le même jeu complet de variables pour chacun', () => {
  assert.deepEqual(THEMES, KEPT);
  assert.deepEqual(Object.keys(blocks).sort(), [...KEPT].sort());
  assert.ok(KEPT.includes(DEFAULT_THEME));
  const all = new Set(Object.values(blocks).flatMap((b) => Object.keys(b)));
  assert.ok(all.size > 60);
  for (const [id, vars] of Object.entries(blocks)) {
    assert.deepEqual([...all].filter((v) => !(v in vars)), [], `variables oubliées par ${id}`);
  }
  // rien d'autre que des variables : aucun composant réservé à un thème, aucun thème qui suit l'appareil
  for (const f of walk('public').filter((x) => x.endsWith('.css'))) {
    const t = noComments(read(f));
    assert.ok(!/prefers-color-scheme/.test(t), f);
    assert.ok(!/data-theme[\^$*~|]?=/.test(f.endsWith('themes.css') ? t.replace(/(?::where\(:root\),\s*)?\[data-theme="[\w-]+"\]\s*\{/g, '') : t), `${f} : style réservé à un thème`);
  }
  // sans JavaScript, la page prend le bloc du thème par défaut ; la barre du navigateur prend le fond du thème
  assert.match(css, new RegExp(`:where\\(:root\\), \\[data-theme="${DEFAULT_THEME}"\\]`));
  for (const t of globalThis.abmThemes.liste) { assert.equal(t.barre, blocks[t.id]['--bg'], t.id); assert.equal(t.relief, blocks[t.id]['--bg-3'], t.id); }
  const bar = blocks[DEFAULT_THEME]['--bg'];
  for (const f of ['public/index.html', 'public/share.html']) assert.ok(read(f).includes(`name="theme-color" content="${bar}"`), f);
  assert.equal(JSON.parse(read('public/manifest.webmanifest')).theme_color, bar);
});

test('toute variable CSS lue est définie quelque part', () => {
  const files = [...walk('public'), 'src/oauth.js'].filter((f) => /\.(css|js|html)$/.test(f));
  const defined = new Set([...Object.keys(constants), ...Object.keys(blocks['studio-clair'])]);
  const used = new Map();
  for (const f of files) {
    const t = f.endsWith('.css') ? noComments(read(f)) : read(f);
    for (const m of t.matchAll(/(?:^|[\s{;(["'`])(--[a-z][\w-]*)['"]?\s*[:,]/gim)) if (!/var\(\s*$/.test(t.slice(0, m.index + 1).slice(-6))) defined.add(m[1]);
    for (const m of t.matchAll(/var\(\s*(--[\w-]+)/g)) used.set(m[1], f);
    for (const m of t.matchAll(/cssVar\('(--[\w-]+)'\)/g)) used.set(m[1], f);
  }
  assert.deepEqual([...used].filter(([v]) => !defined.has(v)), []);
});

test('aucune couleur écrite en dur dans les composants', () => {
  // ce qui a le droit : le papier d'une page Word, l'arc-en-ciel du choix d'accent, les ombres « Marquées », un masque
  const allowed = [/^editors\.css:.*color-scheme: light/, /^motion\.css:\.accent-swatch\.auto/, /^motion\.css::root\[data-shadow="fortes"\]/, /^motion\.css:.*mask-image/];
  const bad = [];
  for (const f of walk('public').filter((x) => x.endsWith('.css') && !x.endsWith('themes.css'))) {
    for (const l of noComments(read(f)).split('\n')) {
      if (!/#[0-9a-f]{3,8}\b|\brgba?\(|:\s*(white|black)\b/i.test(l.replace(/url\("[^"]*"\)/g, ''))) continue;
      const id = `${path.basename(f)}:${l.trim()}`;
      if (!allowed.some((r) => r.test(id))) bad.push(id.slice(0, 140));
    }
  }
  assert.deepEqual(bad, []);
});

test('contraste : tous les textes à 4,5:1 au moins, dans chaque thème', () => {
  const FONDS = ['--bg', '--bg-2', '--surface', '--rail-bg', '--field-bg'];
  const SYN = Object.keys(blocks.galet).filter((v) => v.startsWith('--syn-'));
  assert.equal(SYN.length, 9);
  const low = [];
  for (const [id, vars] of Object.entries(blocks)) {
    const c = (n) => color(vars, vars[n]);
    const page = c('--bg');
    // [texte, fond, fond posé dessous quand le premier est translucide]
    const pairs = [
      ...['--text', '--text-2', '--text-3', '--link', '--danger', '--ok', '--warn', '--info', '--ai', '--accent'].flatMap((t) => FONDS.map((b) => [t, b])),
      ...['--text', '--text-2'].map((t) => [t, '--bg-3']), ...['--text', '--text-2'].map((t) => [t, '--code-bg']),
      ...SYN.flatMap((t) => [[t, '--bg'], [t, '--code-bg']]),
      ...['--text', '--text-2', '--text-3'].flatMap((t) => [[t, '--hover', '--surface'], [t, '--hover', '--bg-2']]),
      ...['--text', '--link', '--accent'].map((t) => [t, '--accent-soft', '--surface']),
      ['--text', '--btn-bg'], ['--text', '--btn-bg-hover'], ['--danger', '--btn-bg'],
      ['--accent-text', '--accent'], ['--accent-text', '--accent-2'], ['--on-ink', '--ink'],
      ['--chip-text', '--chip-bg', '--surface'], ['--chip-text', '--chip-bg', '--bg-2'],
      ['--nav-on-text', '--nav-on-bg', '--bg-2'], ['--bubble-text', '--bubble-bg'], ['--text', '--bar-bg', '--bg'], ['--text-2', '--dock-bg'], ['--text-3', '--dock-bg'],
      ...['--danger', '--ok', '--warn', '--info'].map((b) => ['--on-tone', b]),
    ];
    // pastilles d'état : le texte de l'état, tiré vers --text, sur son propre fond teinté (.badge.ok, .badge.err…)
    for (const tone of ['--ok', '--danger']) for (const under of ['--bg', '--bg-2', '--surface']) {
      const r = ratio(color(vars, `color-mix(in srgb, var(${tone}) 75%, var(--text))`), over([...c(tone).slice(0, 3), 0.16], c(under)));
      if (r < 4.5) low.push(`${id} : pastille ${tone} sur ${under} = ${r.toFixed(2)}`);
    }
    for (const [t, b, under] of pairs) {
      const bg = over(over(c(b), under ? over(c(under), page) : page), page);
      const r = ratio(over(c(t), bg), bg);
      if (r < 4.5) low.push(`${id} : ${t} sur ${b}${under ? ` (${under})` : ''} = ${r.toFixed(2)}`);
    }
  }
  assert.deepEqual(low, []);
  for (const f of ['word', 'excel', 'ppt', 'pdf', 'code', 'md', 'board']) assert.ok(ratio(color(constants, constants['--on-file']), color(constants, constants[`--file-${f}`])) >= 4.5, f);
});

test('contraste : bords de champ, focus, accent, interrupteurs et icônes à 3:1 au moins (WCAG 1.4.11)', () => {
  const low = [];
  for (const [id, vars] of Object.entries(blocks)) {
    const c = (n) => color(vars, vars[n]);
    const need = (what, a, b) => { const r = ratio(a, b); if (r < 3) low.push(`${id} : ${what} = ${r.toFixed(2)}`); };
    for (const b of ['--bg', '--bg-2', '--surface', '--rail-bg', '--field-bg']) {
      // --text-2 et --text-3 portent aussi les icônes
      for (const t of ['--border-strong', '--focus', '--accent-ink', '--text-2', '--text-3']) need(`${t} sur ${b}`, c(t), c(b));
      need(`interrupteur allumé sur ${b}`, c('--switch-on'), c(b));
      // éteint, il se voit par sa piste ou par sa bille
      need(`interrupteur éteint sur ${b}`, ratio(c('--switch-off'), c(b)) >= 3 ? c('--switch-off') : c('--knob'), c(b));
    }
    need('bille éteinte', c('--knob'), c('--switch-off'));
    need('bille allumée', c('--knob-on'), c('--switch-on'));
  }
  assert.deepEqual(low, []);
});

test('une couleur d\'accent choisie à la main reste lisible dans tous les thèmes', () => {
  const picks = ['#6d5dfc', '#3b6ef5', '#0ea5e9', '#14b8a6', '#22c55e', '#eab308', '#f97316', '#ef4444', '#ec4899', '#a855f7', // les pastilles
    '#ffffff', '#000000', '#ffff00', '#00ff00', '#0000ff', '#808080', '#7a7a7a', '#f4f4f5', '#121212', '#a00000'];
  const low = [];
  for (const [id, vars] of Object.entries(blocks)) {
    const b = boot({ saved: { 'abm-theme': id } });
    for (const accent of picks) {
      b.look({ accent });
      const v = { ...vars, ...b.props };
      assert.equal(v['--accent'], accent, 'le bouton garde la couleur choisie');
      const c = (n) => (/^#...$/.test(v[n]) ? color(v, v[n].replace(/[0-9a-f]/gi, '$&$&')) : color(v, v[n].replace('#fff)', '#ffffff)').replace('#000)', '#000000)')));
      const need = (t, bg, min, what) => { const r = ratio(t, bg); if (r < min) low.push(`${id} ${accent} : ${what} = ${r.toFixed(2)}`); };
      need(c('--accent-text'), c('--accent'), 4.5, 'texte du bouton');
      need(c('--accent-text'), c('--accent-2'), 4.5, 'texte du bouton survolé');
      for (const bg of ['--bg', '--bg-2', '--bg-3', '--surface']) {
        need(c('--link'), c(bg), 4.5, `lien sur ${bg}`);
        need(c('--accent-ink'), over(c('--accent-soft'), c(bg)), 4.5, `icône sur accent doux (${bg})`);
        need(c('--focus'), c(bg), 3, `focus sur ${bg}`);
        need(c('--switch-on'), c(bg), 3, `interrupteur sur ${bg}`);
      }
      need(c('--knob-on'), c('--switch-on'), 3, 'bille');
    }
    // changer de thème recalcule l'accent ; revenir à « celle du thème » enlève tout
    b.look({ accent: '#eab308' });
    const before = b.props['--link'];
    b.themes.apply(globalThis.abmThemes.get(id).dark ? 'studio-clair' : 'oled'); // v0.21 : vers un thème de l'autre famille (clair ↔ sombre)
    assert.notEqual(b.props['--link'], before);
    b.look({});
    assert.deepEqual(Object.keys(b.props), []);
  }
  assert.deepEqual(low, []);
});

// joue theme-boot.js dans une fausse page
function boot({ saved = {}, light = false, blocked = false } = {}) {
  const props = {};
  const store = { ...saved }; const writes = [];
  const html = { dataset: {}, style: { setProperty(k, v) { props[k] = v; }, removeProperty(k) { delete props[k]; } }, setAttribute() {}, removeAttribute() {} };
  const metas = { 'meta[name="theme-color"]': {}, 'meta[name="color-scheme"]': {} };
  for (const m of Object.values(metas)) m.setAttribute = (k, v) => { m[k] = v; };
  const window = { matchMedia: (q) => ({ matches: q.includes('light') ? light : !light }) };
  const localStorage = { getItem: (k) => { if (blocked) throw new Error('bloqué'); return store[k] ?? null; }, setItem: (k, v) => { if (blocked) throw new Error('bloqué'); writes.push([k, v]); store[k] = String(v); } };
  vm.runInNewContext(read('public/js/theme-boot.js'), { window, localStorage, document: { documentElement: html, querySelector: (s) => metas[s] } });
  return { theme: html.dataset.theme, store, writes, bar: metas['meta[name="theme-color"]'].content, scheme: metas['meta[name="color-scheme"]'].content, props, look: window.abmApplyLook, themes: window.abmThemes };
}

test('un appareil réglé sur un thème retiré passe une seule fois à son remplaçant', () => {
  const to = (id, light) => boot({ saved: { 'abm-theme': id, 'abm-theme-v10': '1' }, light }).theme;
  for (const light of [true, false]) {
    assert.equal(to('paul-clair', light), 'studio-clair');
    assert.equal(to('basique', light), 'studio-clair');
    assert.equal(to('paul-sombre', light), 'studio-sombre');
    assert.equal(to('github', light), 'studio-sombre');
    for (const auto of ['studio', 'paul']) assert.equal(to(auto, light), light ? 'studio-clair' : 'studio-sombre');
    for (const id of KEPT) assert.equal(to(id, light), id);
    for (const id of ['nimporte', '', 'constructor', '__proto__']) assert.equal(to(id, light), DEFAULT_THEME, id);
    assert.equal(boot({ light }).theme, DEFAULT_THEME);
  }
  // ensuite c'est fixe : l'appareil qui repasse en sombre ne change plus rien, et plus rien n'est réécrit
  const first = boot({ saved: { 'abm-theme': 'studio' }, light: true });
  assert.deepEqual(first.writes, [['abm-theme', 'studio-clair']]);
  assert.equal(first.scheme, 'light');
  assert.equal(first.bar, blocks['studio-clair']['--bg']);
  const second = boot({ saved: first.store, light: false });
  assert.equal(second.theme, 'studio-clair');
  assert.deepEqual(second.writes, []);
  // stockage bloqué (navigation privée stricte) : le thème par défaut, sans erreur
  assert.equal(boot({ blocked: true }).theme, DEFAULT_THEME);
  // plus aucune trace des thèmes retirés dans la liste
  for (const id of GONE) assert.ok(!first.themes.liste.some((t) => t.id === id) && KEPT.includes(resolveTheme(id)), id);
});

test('le thème est posé avant l\'affichage sur toutes les pages, connexion MCP comprise', async () => {
  for (const f of ['public/index.html', 'public/share.html']) {
    const html = read(f);
    assert.ok(html.indexOf('/js/theme-boot.js') < html.indexOf('</head>') && !/theme-boot\.js" (defer|async)/.test(html), f);
    assert.ok(!/data-theme=/.test(html), `${f} : le thème par défaut n'est écrit qu'à un endroit`);
  }
  const s = await startServer();
  try {
    const r = await fetch(`${s.base}/oauth/authorize?client_id=inconnu`);
    const html = await r.text();
    assert.match(html, new RegExp(`data-theme="${DEFAULT_THEME}"`));
    assert.match(html, /<script src="\/js\/theme-boot\.js"><\/script>/);
    assert.ok(html.includes(`name="theme-color" content="${blocks[DEFAULT_THEME]['--bg']}"`));
  } finally { await s.close(); }
});

test('outil MCP screenshot : la description liste les 5 thèmes, un ancien nom ne plante pas', async () => {
  const s = await startServer({ env: { RENDER_URL: '' } });
  try {
    const tok = (await s.req('POST', '/api/v1/tokens', { body: { name: 'agent', scope: 'read' } })).json.token;
    const c = new Client({ name: 'test', version: '1' });
    await c.connect(new StreamableHTTPClientTransport(new URL(`${s.base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${tok}` } } }));
    const { tools } = await c.listTools();
    const theme = tools.find((t) => t.name === 'screenshot').inputSchema.properties.theme;
    for (const id of KEPT) assert.ok(theme.description.includes(id), id);
    assert.ok(!/paul|basique|github/.test(theme.description));
    for (const id of [...GONE, 'galet', 'inconnu']) {
      const out = await c.callTool({ name: 'screenshot', arguments: { path: 'a.md', theme: id } });
      assert.match(out.content[0].text, /RENDER_URL/, id); // arrêté faute de service, pas à cause du thème
    }
    await c.close();
  } finally { await s.close(); }
});
