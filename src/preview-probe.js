// Sonde de l'aperçu de l'IA : cette fonction ne tourne JAMAIS sur le serveur. Son texte est glissé au tout
// début de la page montrée dans le cadre isolé (voir draft-preview.js). Elle note les erreurs, puis
// mesure la page une fois affichée et envoie un rapport à la fenêtre parente. Elle ne dépend de rien d'extérieur.
export function probe() {
  const W = window; const D = document;
  const up = W.parent; const post = up.postMessage.bind(up);
  const later = W.setTimeout.bind(W); const css = W.getComputedStyle.bind(W);
  const errors = []; const failed = []; const blocked = []; const logs = [];
  const cut = (v, n) => { try { return String(v).replace(/\s+/g, ' ').trim().slice(0, n); } catch { return ''; } };
  const add = (list, item, max) => { const k = JSON.stringify(item); if (list.length < max && !list.some((x) => JSON.stringify(x) === k)) list.push(item); };
  const show = (v) => { try { return v instanceof Error ? `${v.name}: ${v.message}` : typeof v === 'object' && v ? JSON.stringify(v).slice(0, 200) : String(v); } catch { return Object.prototype.toString.call(v); } };
  // ligne d'une erreur attrapée dans une promesse : on la lit dans la pile
  const where = (e) => { const m = /((?:data:|blob:|https?:|abm-line-)[^\s)]*?):(\d+):\d+/.exec(String(e?.stack || '')); return m ? { file: m[1].slice(0, 300), line: Number(m[2]) } : {}; };
  W.addEventListener('error', (e) => {
    const t = e.target;
    if (t && t !== W && t.tagName) {
      const url = t.currentSrc || t.src || t.href?.baseVal || t.href || '';
      return add(failed, { tag: t.tagName.toLowerCase(), url: String(url).slice(0, 300) }, 12);
    }
    add(errors, { text: cut(e.error ? show(e.error) : e.message, 300), file: String(e.filename || '').slice(0, 300), line: e.lineno || 0 }, 12);
  }, true);
  W.addEventListener('unhandledrejection', (e) => add(errors, { text: cut(`Unhandled promise: ${show(e.reason)}`, 300), ...where(e.reason) }, 12));
  D.addEventListener('securitypolicyviolation', (e) => add(blocked, { what: String(e.effectiveDirective || '').replace(/-src.*$/, ''), url: String(e.blockedURI || '').slice(0, 160) }, 8));
  for (const kind of ['error', 'warn', 'log', 'info']) {
    const old = console[kind]?.bind(console);
    console[kind] = (...a) => { add(logs, { kind, text: cut(a.map(show).join(' '), 200) }, kind === 'error' ? 10 : 7); old?.(...a); };
  }
  for (const f of ['alert', 'confirm', 'prompt']) W[f] = (m) => { add(logs, { kind: f, text: cut(m, 200) }, 8); return f === 'confirm' ? true : f === 'prompt' ? '' : undefined; };
  // appelé par chaque boucle (voir loop-guard.js) : une boucle de plus de 3 s sans rendre la main est arrêtée
  let began = 0; let turns = 0; const now = Date.now;
  Object.defineProperty(W, 'abmTick', { value: () => {
    if (began && ++turns % 256) return;
    if (!began) { began = now(); later(() => { began = 0; }, 0); } else if (now() - began > 3000) { began = now(); throw new Error('Endless loop: stopped after 3 seconds'); }
  } });
  // pas de connexion directe vers l'extérieur depuis un aperçu que personne n'a demandé
  for (const f of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport']) { try { delete W[f]; W[f] = undefined; } catch { /* absent */ } }

  const name = (el) => { try { const c = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2) : []; return (el.tagName.toLowerCase() + (el.id ? `#${el.id}` : '') + c.map((x) => `.${x}`).join('')).slice(0, 80); } catch { return '?'; } };
  const rect = (el) => { const b = el.getBoundingClientRect(); return { x: b.left + W.scrollX, y: b.top + W.scrollY, w: b.width, h: b.height }; };
  const seen = (el) => { const s = css(el); if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) < 0.05) return false; const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
  const rgba = (c) => { const m = /^rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[,/ ]+([\d.]+))?/.exec(c); return m ? [+m[1], +m[2], +m[3], m[4] == null ? 1 : +m[4]] : null; };
  const lum = (c) => { const f = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
  const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
  // fond réel derrière un élément ; null s'il y a une image, un dégradé ou un flou (on ne sait pas)
  const backOf = (el) => {
    const layers = [];
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const s = css(n);
      if (s.backgroundImage !== 'none' || s.mixBlendMode !== 'normal' || (n !== el && s.position === 'absolute' && n !== D.body)) return null;
      const c = rgba(s.backgroundColor);
      if (c && c[3] > 0) { layers.push(c); if (c[3] >= 1) break; }
    }
    return layers.reverse().reduce((b, c) => over(c, b), [255, 255, 255, 1]);
  };
  const hasOwnText = (el) => { for (const n of el.childNodes) if (n.nodeType === 3 && n.data.trim()) return true; return false; };
  const MEDIA = 'img,svg,canvas,video,iframe,input,textarea,select,button,progress,meter,object';

  function measure(late) {
    const de = D.documentElement; const body = D.body;
    const vw = de.clientWidth; const vh = W.innerHeight;
    const r = { late, title: cut(D.title, 120), w: vw, h: vh, docW: Math.max(de.scrollWidth, body?.scrollWidth || 0), docH: Math.max(de.scrollHeight, body?.scrollHeight || 0), viewport: !!D.querySelector('meta[name="viewport" i]'), errors, failed, blocked, logs, wide: [], contrast: [], empty: [], clipped: [], covered: [], main: [], text: '' };
    if (!body) return { ...r, blank: true };
    const all = [...body.querySelectorAll('*')].slice(0, 4000);
    r.text = String(body.innerText || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').slice(0, 1800);
    r.blank = !r.text.trim() && !all.some((el) => el.matches(MEDIA) && seen(el)) && !all.some((el) => { const s = css(el); return seen(el) && (s.backgroundImage !== 'none' || (rgba(s.backgroundColor) || [0, 0, 0, 0])[3] > 0); });
    const MAIN = 'header,nav,main,section,article,aside,footer,form,h1,h2,h3,button,a,img,svg,canvas,video,table,input,select,textarea,ul,dialog,[role]';
    for (const el of all) {
      if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue;
      if (!seen(el)) continue;
      const b = rect(el); const s = css(el);
      // déborde à droite, sans parent qui coupe ou fait défiler
      if (r.docW > vw + 2 && b.x + b.w > vw + 2 && r.wide.length < 6 && s.position !== 'fixed') {
        let held = false;
        for (let n = el.parentElement; n && n !== body; n = n.parentElement) if (css(n).overflowX !== 'visible') { held = true; break; }
        if (!held && !r.wide.some((x) => x.n.contains(el))) r.wide.push({ n: el, el: name(el), ...b });
      }
      const text = hasOwnText(el) ? cut(el.innerText || el.textContent, 60) : '';
      if (text) {
        const fg = rgba(s.color); const bg = fg && r.contrast.length < 6 ? backOf(el) : null;
        if (bg && s.webkitTextFillColor === s.color) {
          const c = over(fg, bg); const [a, z] = [lum(c), lum(bg)].sort((p, q) => q - p); const ratio = (a + 0.05) / (z + 0.05);
          if (ratio < 2.8 && !el.disabled) r.contrast.push({ el: name(el), text, ratio, fg: s.color, bg: `rgb(${bg.slice(0, 3).map(Math.round).join(', ')})` });
        }
        if (r.clipped.length < 5 && /hidden|clip/.test(s.overflowX + s.overflowY) && s.textOverflow !== 'ellipsis' && (el.scrollWidth > el.clientWidth + 4 || el.scrollHeight > el.clientHeight + 6)) r.clipped.push({ el: name(el), text, ...b });
      }
      if (r.empty.length < 5 && b.h >= 220 && b.w >= vw * 0.5 && !text && el !== body && s.backgroundImage === 'none' && !el.matches(MEDIA) && !String(el.innerText || '').trim() && !el.querySelector(MEDIA) && !all.some((x) => el.contains(x) && x !== el && css(x).backgroundImage !== 'none') && !r.empty.some((x) => x.n.contains(el))) r.empty.push({ n: el, el: name(el), ...b });
      if (r.covered.length < 5 && el.matches('button,a[href],input,select') && b.y < vh && b.y >= 0 && s.pointerEvents !== 'none') {
        const top = D.elementFromPoint(b.x + b.w / 2 - W.scrollX, b.y + b.h / 2 - W.scrollY);
        if (top && top !== el && !el.contains(top) && !top.contains(el) && !(top.closest('label')?.contains(el))) r.covered.push({ el: name(el), ...b, by: name(top) });
      }
      if (r.main.length < 30 && (el.matches(MAIN) || el.parentElement === body)) r.main.push({ el: name(el), ...b, text: cut(el.matches('h1,h2,h3,button,a,input') ? (el.innerText || el.value || el.placeholder || el.getAttribute('aria-label') || '') : el.getAttribute('alt') || '', 60) });
    }
    for (const k of ['wide', 'empty']) for (const x of r[k]) delete x.n;
    return r;
  }
  let sent = false;
  const report = (late) => {
    if (sent) return;
    sent = true;
    let r;
    try { r = measure(late); } catch (e) { r = { late, errors, failed, blocked, logs, main: [], text: '' }; add(logs, { kind: 'probe', text: cut(e, 200) }, 12); }
    try { post({ abm: 'report', report: JSON.parse(JSON.stringify(r)) }, '*'); } catch { /* la fenêtre parente n'est plus là */ }
  };
  W.addEventListener('load', () => later(() => report(false), 700));
  later(() => report(true), 6000);
  W.addEventListener('message', (e) => {
    if (e.source !== up || e.data?.abm !== 'scroll') return;
    W.scrollTo({ top: Number(e.data.y) || 0, behavior: 'instant' });
    later(() => post({ abm: 'scrolled', y: W.scrollY }, '*'), 250);
  });
}
