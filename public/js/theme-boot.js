// Applique le thème avant l'affichage (évite un flash de mauvaise couleur).
// v0.10 : le thème « Studio » (clair/sombre auto) devient celui de tout le monde, une fois ;
// on peut ensuite rechoisir n'importe quel thème dans les Réglages.
// v0.17.5 : et la personnalisation d'Apparence (accent, taille, densité, arrondi, police, animations).
// v0.17.6 : contraste, interligne, largeur de lecture, ombres, barres de défilement, réglages du chat.
(function () {
  try {
    var t = localStorage.getItem('abm-theme');
    if (!localStorage.getItem('abm-theme-v10')) {
      t = 'studio';
      localStorage.setItem('abm-theme', t);
      localStorage.setItem('abm-theme-v10', '1');
    }
    document.documentElement.dataset.theme = t || 'studio';
  } catch (e) { document.documentElement.dataset.theme = 'studio'; }

  // texte lisible sur la couleur d'accent : blanc ou presque noir
  function onAccent(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return '#fff';
    var n = parseInt(m[1], 16);
    var c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    var l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    return l > 0.45 ? '#111' : '#fff';
  }
  window.abmApplyLook = function (look) {
    var r = document.documentElement;
    var s = r.style;
    look = look || {};
    var accent = /^#[0-9a-f]{6}$/i.test(look.accent || '') ? look.accent : null;
    ['--accent', '--accent-2', '--accent-soft', '--accent-text', '--link', '--ring'].forEach(function (k) { s.removeProperty(k); });
    if (accent) {
      s.setProperty('--accent', accent);
      s.setProperty('--accent-2', 'color-mix(in srgb, ' + accent + ' 85%, #000)');
      s.setProperty('--accent-soft', 'color-mix(in srgb, ' + accent + ' 16%, transparent)');
      s.setProperty('--accent-text', onAccent(accent));
      s.setProperty('--link', accent);
      s.setProperty('--ring', 'color-mix(in srgb, ' + accent + ' 30%, transparent)');
    }
    var scale = Number(look.scale) || 1;
    if (scale !== 1) s.setProperty('--ui-scale', String(Math.min(1.4, Math.max(0.8, scale)))); else s.removeProperty('--ui-scale');
    if (typeof look.radius === 'number') { s.setProperty('--radius', look.radius + 'px'); s.setProperty('--radius-l', (look.radius + 6) + 'px'); } else { s.removeProperty('--radius'); s.removeProperty('--radius-l'); }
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
  try { window.abmApplyLook(JSON.parse(localStorage.getItem('abm-look') || '{}')); } catch (e) { /* réglages illisibles : par défaut */ }
})();
