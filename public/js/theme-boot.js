// Applique le thème avant l'affichage (évite un flash de mauvaise couleur).
(function () {
  try {
    var t = localStorage.getItem('abm-theme') || 'obsidian';
    document.documentElement.dataset.theme = t;
  } catch (e) { /* stockage indisponible */ }
})();
