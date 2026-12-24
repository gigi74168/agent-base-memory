// Les thèmes de l'appli : la liste, le thème par défaut et la reprise des anciens noms.
// Chargé avant l'affichage (index.html, share.html, page de connexion MCP) pour éviter un flash
// de mauvaise couleur ; lu aussi par l'appli (window.abmThemes) et par le serveur (src/themes.js).
// Les couleurs, elles, sont dans public/css/themes.css. Il n'y a plus de thème qui suit l'appareil.
(function (g) {
  // ▼ Le thème d'un appareil qui n'en a jamais choisi. Une seule ligne à changer
  //   (et le bloc « :root, » de themes.css, pour les pages sans JavaScript).
  var DEFAUT = 'studio-sombre';

  // barre : couleur de la barre du navigateur et de l'écran d'ouverture (égale à --bg dans themes.css).
  // loader : l'icône « réfléchit » du thème quand Réglages › Apparence la laisse sur « Selon le thème ».
  var LISTE = [
    { id: 'studio-clair', name: 'Studio clair', desc: 'Gris neutres et verre', dark: false, barre: '#f4f4f5', loader: 'stars' },
    { id: 'studio-sombre', name: 'Studio sombre', desc: 'Anthracite et verre', dark: true, barre: '#121212', loader: 'stars' },
    { id: 'obsidian', name: 'Obsidian', desc: 'Roche noire, lueur violette', dark: true, barre: '#0e0b14', loader: 'orbit' },
    { id: 'oled', name: 'OLED', desc: 'Noir pur, traits fins', dark: true, barre: '#000000', loader: 'pulse' },
    { id: 'galet', name: 'Galet', desc: 'Pierre chaude, vert lichen', dark: true, barre: '#1d1b18', loader: 'wave' },
  ];
  // Thèmes retirés en 0.18.5. « appareil » : clair ou sombre selon l'appareil au moment du passage, puis c'est fixe.
  var ANCIENS = {
    'paul-clair': 'studio-clair', basique: 'studio-clair',
    'paul-sombre': 'studio-sombre', github: 'studio-sombre',
    studio: 'appareil', paul: 'appareil',
  };

  function trouve(id) { for (var i = 0; i < LISTE.length; i++) if (LISTE[i].id === id) return LISTE[i]; return null; }
  // un nom de thème, ancien ou nouveau → un thème qui existe
  function resolve(id) {
    if (trouve(id)) return id;
    var v = Object.prototype.hasOwnProperty.call(ANCIENS, id) ? ANCIENS[id] : DEFAUT;
    if (v !== 'appareil') return v;
    return g.matchMedia && g.matchMedia('(prefers-color-scheme: light)').matches ? 'studio-clair' : 'studio-sombre';
  }
  var D = typeof document === 'undefined' ? null : document;
  // pose le thème sur la page, avec la couleur de la barre du navigateur
  function apply(id) {
    var t = trouve(resolve(id));
    D.documentElement.dataset.theme = t.id;
    var m = D.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute('content', t.barre);
    m = D.querySelector('meta[name="color-scheme"]'); if (m) m.setAttribute('content', t.dark ? 'dark' : 'light');
    return t.id;
  }
  g.abmThemes = { defaut: DEFAUT, liste: LISTE, anciens: ANCIENS, resolve: resolve, apply: apply, get: function (id) { return trouve(resolve(id)); } };
  if (!D) return; // côté serveur, seule la liste sert

  var voulu = null;
  try { voulu = localStorage.getItem('abm-theme'); } catch (e) { /* stockage bloqué */ }
  var pose = apply(voulu);
  // on écrit tout de suite le thème retenu : le passage d'un ancien thème ne se fait qu'une fois
  try { if (voulu !== pose) localStorage.setItem('abm-theme', pose); } catch (e) { /* rien */ }

  // texte lisible sur la couleur d'accent : blanc ou presque noir, le plus contrasté des deux
  function onAccent(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return '#fff';
    var n = parseInt(m[1], 16);
    var c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    var l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    return 1.05 / (l + 0.05) >= (l + 0.05) / 0.0556 ? '#fff' : '#111';
  }
  // Réglages › Apparence : accent, taille, densité, arrondi, police, animations, contraste, interligne…
  // posés par-dessus le thème.
  g.abmApplyLook = function (look) {
    var r = document.documentElement;
    var s = r.style;
    look = look || {};
    var accent = /^#[0-9a-f]{6}$/i.test(look.accent || '') ? look.accent : null;
    ['--accent', '--accent-2', '--accent-soft', '--accent-text', '--link', '--ring', '--focus'].forEach(function (k) { s.removeProperty(k); });
    if (accent) {
      s.setProperty('--accent', accent);
      s.setProperty('--accent-2', 'color-mix(in srgb, ' + accent + ' 88%, ' + (onAccent(accent) === '#fff' ? '#000' : '#fff') + ')'); // survol : on s'éloigne du texte, jamais l'inverse
      s.setProperty('--accent-soft', 'color-mix(in srgb, ' + accent + ' 16%, transparent)');
      s.setProperty('--accent-text', onAccent(accent));
      s.setProperty('--link', 'color-mix(in srgb, ' + accent + ' 70%, var(--text))'); // un accent jaune reste lisible sur fond clair
      s.setProperty('--focus', accent);
      s.setProperty('--ring', 'color-mix(in srgb, ' + accent + ' 30%, transparent)');
    }
    var scale = Number(look.scale) || 1;
    if (scale !== 1) s.setProperty('--ui-scale', String(Math.min(1.4, Math.max(0.8, scale)))); else s.removeProperty('--ui-scale');
    var R = typeof look.radius === 'number' ? look.radius : null;
    var arrondis = { '--radius': 0, '--radius-l': 6, '--radius-s': -3, '--radius-ctl': -1, '--radius-nav': -3 };
    for (var k in arrondis) { if (R === null) s.removeProperty(k); else s.setProperty(k, Math.max(0, R + arrondis[k]) + 'px'); }
    var set = function (k, v, def) { if (v && v !== def) r.setAttribute('data-' + k, v); else r.removeAttribute('data-' + k); };
    set('density', look.density, 'normal');
    set('font', look.font, 'theme');
    set('motion', look.motion, 'normal');
    // v0.17.6
    set('contrast', look.contrast, 'normal');
    set('leading', look.leading, 'normal');
    set('width', look.width, 'normal');
    set('shadow', look.shadow, 'normal');
    set('scroll', look.scroll === true ? 'fin' : '', '');
    set('think-open', look.thinkOpen === true ? 'oui' : '', '');
    set('speed', look.speed === false ? 'non' : '', '');
    set('meter', look.meter === false ? 'non' : '', '');
    set('hold-delete', look.holdDelete === true ? 'oui' : '', '');
  };
  try { g.abmApplyLook(JSON.parse(localStorage.getItem('abm-look') || '{}')); } catch (e) { /* réglages illisibles : par défaut */ }
})(typeof window === 'undefined' ? globalThis : window);
