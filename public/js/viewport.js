// v0.14 : garde le dock collé au bas de l'écran sur iPhone (appli d'écran d'accueil).
// Bug d'iOS : après le premier clavier (et parfois à l'ouverture), la hauteur de la page reste plus petite
// que l'écran, et tout ce qui est fixé en bas flotte au-dessus d'une bande vide. On mesure la plus grande
// hauteur vue (ou celle de l'écran), on la donne à l'appli (--app-h), et on force iOS à re-mesurer
// quand le clavier se ferme. Hors appli d'écran d'accueil, rien ne change (l'appli suit les 4 bords).
const editable = (el) => !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

export function standalone() {
  return window.navigator.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches || window.matchMedia?.('(display-mode: fullscreen)').matches;
}

export function keepViewport(app, { win = window, doc = document } = {}) {
  if (!app) return () => {};
  app.classList.add('vh-unknown');
  if (!standalone()) return () => {};
  const portrait = () => (win.matchMedia?.('(orientation: portrait)').matches ?? win.innerHeight >= win.innerWidth);
  const screenH = () => {
    const s = win.screen || {};
    const a = Math.max(s.width || 0, s.height || 0);
    const b = Math.min(s.width || 0, s.height || 0);
    return portrait() ? a : b;
  };
  let full = { p: 0, l: 0 };
  const apply = () => {
    const key = portrait() ? 'p' : 'l';
    const now = Math.round(win.visualViewport?.height || win.innerHeight);
    full[key] = Math.max(full[key], win.innerHeight, now);
    // clavier ouvert : l'appli suit la partie visible (la zone de saisie reste au-dessus du clavier)
    // l'écran entier ne compte que si la fenêtre fait toute la largeur de l'écran (pas d'iPad en fenêtre partagée)
    const sw = portrait() ? Math.min(win.screen?.width || 0, win.screen?.height || 0) : Math.max(win.screen?.width || 0, win.screen?.height || 0);
    const whole = Math.abs(sw - win.innerWidth) <= 2 ? screenH() : 0;
    const hgt = editable(doc.activeElement) ? now : Math.max(full[key], Math.min(whole, full[key] + 120));
    if (!(hgt > 200)) { app.classList.add('vh-unknown'); return; }
    app.classList.remove('vh-unknown');
    app.style.setProperty('--app-h', `${hgt}px`);
  };
  // re-mesure forcée : cacher puis remontrer un élément de la hauteur de l'écran (sans perdre le défilement)
  const remeasure = () => {
    if (editable(doc.activeElement)) return apply();
    const sc = [...app.querySelectorAll('.main, .doc, .editor, .chat-scroll')].map((el) => [el, el.scrollTop]);
    app.style.display = 'none';
    void app.offsetHeight;
    app.style.display = '';
    for (const [el, top] of sc) el.scrollTop = top;
    apply();
  };
  const onBlur = () => setTimeout(remeasure, 140);
  const onRotate = () => { setTimeout(apply, 60); setTimeout(apply, 400); };
  const onShow = () => setTimeout(remeasure, 60);
  win.addEventListener('resize', apply);
  win.visualViewport?.addEventListener('resize', apply);
  win.addEventListener('orientationchange', onRotate);
  win.addEventListener('pageshow', onShow);
  // v0.20 : écouteurs nommés, retirés au nettoyage (avant, deux fonctions anonymes restaient)
  const onVis = () => { if (!doc.hidden) onShow(); };
  const onFocusIn = () => setTimeout(apply, 60);
  doc.addEventListener('visibilitychange', onVis);
  doc.addEventListener('focusout', onBlur, true);
  doc.addEventListener('focusin', onFocusIn, true);
  apply();
  return () => {
    win.removeEventListener('resize', apply);
    win.visualViewport?.removeEventListener('resize', apply);
    win.removeEventListener('orientationchange', onRotate);
    win.removeEventListener('pageshow', onShow);
    doc.removeEventListener('visibilitychange', onVis);
    doc.removeEventListener('focusout', onBlur, true);
    doc.removeEventListener('focusin', onFocusIn, true);
  };
}
