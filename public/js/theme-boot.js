// Les thèmes de l'appli : la liste, le thème par défaut et la reprise des anciens noms.
// Chargé avant l'affichage (index.html, share.html, page de connexion MCP) pour éviter un flash
// de mauvaise couleur ; lu aussi par l'appli (window.abmThemes) et par le serveur (src/themes.js).
// Les couleurs, elles, sont dans public/css/themes.css. Il n'y a plus de thème qui suit l'appareil.
(function (g) {
  // ▼ Le thème d'un appareil qui n'en a jamais choisi. Une seule ligne à changer
  //   (et le bloc « :root, » de themes.css, pour les pages sans JavaScript).
  var DEFAUT = 'studio-sombre';

  // barre : couleur de la barre du navigateur et de l'écran d'ouverture (égale à --bg dans themes.css).
  // relief : la surface du thème la plus proche du texte (égale à --bg-3), sur laquelle on vérifie un accent choisi à la main.
  // loader : l'icône « réfléchit » du thème quand Réglages › Apparence la laisse sur « Selon le thème ».
  var LISTE = [
    { id: 'studio-clair', name: 'Studio clair', desc: 'Gris neutres et verre', dark: false, barre: '#f4f4f5', relief: '#e9e9ec', loader: 'stars' },
    { id: 'studio-sombre', name: 'Studio sombre', desc: 'Anthracite et verre', dark: true, barre: '#121212', relief: '#262626', loader: 'stars' },
    { id: 'obsidian', name: 'Obsidian', desc: 'Roche noire, lueur violette', dark: true, barre: '#0e0b14', relief: '#251e35', loader: 'orbit' },
    { id: 'oled', name: 'OLED', desc: 'Noir pur, traits fins', dark: true, barre: '#000000', relief: '#1a1a1a', loader: 'pulse' },
    { id: 'galet', name: 'Galet', desc: 'Pierre chaude, vert lichen', dark: true, barre: '#1d1b18', relief: '#38332c', loader: 'wave' },
    // v0.21 : thème Mistral (kit de Paul, dessins originaux inspirés du style de Mistral AI), pictogrammes en pixels
    { id: 'mistral-clair', name: 'Mistral clair', desc: 'Papier chaud, braise orange, pixels', dark: false, barre: '#fbfbf8', relief: '#ebe9e0', loader: 'wave' },
    { id: 'mistral-sombre', name: 'Mistral sombre', desc: 'Anthracite, ambre, pixels', dark: true, barre: '#1a1a1e', relief: '#2a2a2f', loader: 'wave' },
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
    if (look) poseAccent(); // un accent choisi à la main se recalcule pour le nouveau fond
    return t.id;
  }
  var look; // les réglages d'Apparence posés en ce moment
  g.abmThemes = { defaut: DEFAUT, liste: LISTE, anciens: ANCIENS, resolve: resolve, apply: apply, get: function (id) { return trouve(resolve(id)); } };
  if (!D) return; // côté serveur, seule la liste sert

  var voulu = null;
  try { voulu = localStorage.getItem('abm-theme'); } catch (e) { /* stockage bloqué */ }
  var pose = apply(voulu);
  // on écrit tout de suite le thème retenu : le passage d'un ancien thème ne se fait qu'une fois
  try { if (voulu !== pose) localStorage.setItem('abm-theme', pose); } catch (e) { /* rien */ }

  // ---- couleur d'accent choisie à la main : le bouton garde la couleur exacte, tout le reste reste lisible ----
  function rgb(hex) { var n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  function hex(c) { return '#' + c.map(function (v) { return ('0' + Math.round(v).toString(16)).slice(-2); }).join(''); }
  function melange(a, b, part) { return a.map(function (v, i) { return v * part + b[i] * (1 - part); }); }
  function lum(c) {
    var l = c.map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
  }
  function contraste(a, b) { var x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
  // texte posé sur l'accent : blanc ou presque noir, le plus contrasté des deux (noir franc si aucun ne suffit)
  function onAccent(accent) {
    var c = rgb(accent); var blanc = contraste(c, [255, 255, 255]); var noir = contraste(c, [17, 17, 17]);
    return Math.max(blanc, noir) < 4.5 ? '#000' : blanc >= noir ? '#fff' : '#111';
  }
  // L'accent employé comme texte, icône, trait ou anneau de focus : la même teinte, foncée (thème clair) ou
  // éclaircie (thème sombre) juste ce qu'il faut pour 4,5:1 sur toutes les surfaces du thème, accent doux compris.
  function encre(accent, t) {
    var c = rgb(accent); var fond = rgb(t.relief); var bout = t.dark ? [255, 255, 255] : [0, 0, 0];
    var doux = melange(c, fond, 0.16);
    for (var p = 100; p > 0; p -= 4) {
      var e = rgb(hex(melange(c, bout, p / 100)));
      if (contraste(e, fond) >= 4.5 && contraste(e, doux) >= 4.5) return hex(e);
    }
    return hex(bout);
  }
  function poseAccent() {
    var s = D.documentElement.style;
    var accent = /^#[0-9a-f]{6}$/i.test(look.accent || '') ? look.accent : null;
    ['--accent', '--accent-2', '--accent-ink', '--accent-soft', '--accent-text', '--link', '--ring', '--focus'].forEach(function (k) { s.removeProperty(k); });
    if (!accent) return;
    var texte = onAccent(accent); var e = encre(accent, trouve(D.documentElement.dataset.theme));
    s.setProperty('--accent', accent);
    s.setProperty('--accent-2', 'color-mix(in srgb, ' + accent + ' 88%, ' + (texte === '#fff' ? '#000' : '#fff') + ')'); // survol : on s'éloigne du texte, jamais l'inverse
    s.setProperty('--accent-ink', e);
    s.setProperty('--accent-soft', 'color-mix(in srgb, ' + accent + ' 16%, transparent)');
    s.setProperty('--accent-text', texte);
    s.setProperty('--link', e);
    s.setProperty('--focus', e);
    s.setProperty('--ring', 'color-mix(in srgb, ' + accent + ' 30%, transparent)');
  }
  // Réglages › Apparence : accent, taille, densité, arrondi, police, animations, contraste, interligne…
  // posés par-dessus le thème.
  g.abmApplyLook = function (choix) {
    var r = document.documentElement;
    var s = r.style;
    look = choix || {};
    poseAccent();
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
