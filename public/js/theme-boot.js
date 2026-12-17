// Applique le thème avant l'affichage (évite un flash de mauvaise couleur).
// v0.10 : le thème « Studio » (clair/sombre auto) devient celui de tout le monde, une fois ;
// on peut ensuite rechoisir n'importe quel thème dans les Réglages.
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
})();
