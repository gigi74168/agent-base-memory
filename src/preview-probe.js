// Sonde de l'aperçu de l'IA : cette fonction ne tourne JAMAIS sur le serveur. Son texte est glissé au tout
// début de la page montrée dans le cadre isolé (voir draft-preview.js). Elle note les erreurs, puis
// mesure la page une fois affichée et envoie un rapport à la fenêtre parente. Elle ne dépend de rien d'extérieur.
// steps : essais demandés par l'IA (parseActions), faits ici avec des évènements de page, avant la mesure.
export function probe(steps) {
  const W = window; const D = document;
  const up = W.parent; const post = up.postMessage.bind(up);
  const later = W.setTimeout.bind(W); const css = W.getComputedStyle.bind(W);
  const errors = []; const failed = []; const blocked = []; const logs = [];
  const cut = (v, n) => { try { return String(v).replace(/\s+/g, ' ').trim().slice(0, n); } catch { return ''; } };
  const add = (list, item, max) => { const k = JSON.stringify(item); if (list.length < max && !list.some((x) => JSON.stringify(x) === k)) list.push(item); };
  const show = (v) => { try { return v instanceof Error ? `${v.name}: ${v.message}` : typeof v === 'object' && v ? JSON.stringify(v).slice(0, 200) : String(v); } catch { return Object.prototype.toString.call(v); } };
  // ligne d'une erreur attrapée dans une promesse : on la lit dans la pile
  const where = (e) => { const m = /((?:data:|blob:|https?:)[^\s)]*?):(\d+):\d+/.exec(String(e?.stack || '')); return m ? { file: m[1].slice(0, 300), line: Number(m[2]) } : {}; };
  W.addEventListener('error', (e) => {
    const t = e.target;
    if (t && t !== W && t.tagName) {
      const url = t.currentSrc || t.src || t.href?.baseVal || t.href || '';
      return add(failed, { tag: t.tagName.toLowerCase(), url: String(url).slice(0, 300) }, 12);
    }
    // boucle arrêtée par abmTick : la ligne utile est celle de la boucle dans la page, pas celle de cette sonde
    const loop = e.error && e.error === stopped && /(data:[^\s)]*?):(\d+):\d+/.exec(String(e.error.stack || ''));
    const at = loop ? { file: loop[1].slice(0, 300), line: Number(loop[2]) } : e.error && e.error === stopped ? {} : { file: String(e.filename || '').slice(0, 300), line: e.lineno || 0 };
    add(errors, { text: cut(e.error ? show(e.error) : e.message, 300), ...at }, 12);
  }, true);
  W.addEventListener('unhandledrejection', (e) => add(errors, { text: cut(`Unhandled promise: ${show(e.reason)}`, 300), ...where(e.reason) }, 12));
  D.addEventListener('securitypolicyviolation', (e) => add(blocked, { what: String(e.effectiveDirective || '').replace(/-src.*$/, ''), url: String(e.blockedURI || '').slice(0, 160) }, 8));
  for (const kind of ['error', 'warn', 'log', 'info']) {
    const old = console[kind]?.bind(console);
    console[kind] = (...a) => { add(logs, { kind, text: cut(a.map(show).join(' '), 200) }, kind === 'error' ? 10 : 7); old?.(...a); };
  }
  for (const f of ['alert', 'confirm', 'prompt']) W[f] = (m) => { add(logs, { kind: f, text: cut(m, 200) }, 8); return f === 'confirm' ? true : f === 'prompt' ? '' : undefined; };
  // appelé par chaque boucle (voir loop-guard.js) : une boucle de plus de 3 s sans rendre la main est arrêtée
  let began = 0; let turns = 0; let stopped = null; const now = Date.now;
  Object.defineProperty(W, 'abmTick', { value: () => {
    if (began && ++turns % 256) return;
    if (!began) { began = now(); later(() => { began = 0; }, 0); } else if (now() - began > 3000) { began = now(); stopped = new Error('Endless loop: stopped after 3 seconds'); throw stopped; }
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

  // nom accessible d'un bouton, d'un lien ou d'un champ, comme le lirait un lecteur d'écran (en plus simple)
  const CONTROL = 'button,a[href],input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=switch],[role=checkbox],[role=menuitem],[contenteditable=""],[contenteditable=true]';
  const label = (el) => {
    const by = (el.getAttribute('aria-labelledby') || '').split(/\s+/).map((i) => i && D.getElementById(i)?.textContent).filter(Boolean).join(' ');
    const lab = el.labels?.[0]?.innerText;
    const own = el.matches('input,select,textarea') ? (/^(?:submit|button|reset)$/.test(el.type) ? el.value || el.type : el.type === 'image' ? el.alt : '') : el.innerText || el.querySelector('img[alt]')?.alt || el.querySelector('svg title')?.textContent;
    return cut(by || el.getAttribute('aria-label') || lab || own || el.placeholder || el.title || '', 60);
  };
  const roleOf = (el) => el.getAttribute('role') || ({ A: 'link', BUTTON: 'button', SUMMARY: 'button', SELECT: 'list', TEXTAREA: 'field' }[el.tagName] || (el.tagName === 'INPUT' ? (/^(?:submit|button|reset|image)$/.test(el.type) ? 'button' : /^(?:checkbox|radio)$/.test(el.type) ? el.type : `field ${el.type}`) : 'field'));
  const stateOf = (el) => [el.disabled && 'disabled', el.checked && 'checked', el.matches('select') ? `value: ${cut(el.selectedOptions[0]?.text, 40)}` : el.matches('input,textarea') && !/^(?:submit|button|reset|image|checkbox|radio|password)$/.test(el.type) && el.value ? `value: ${cut(el.value, 40)}` : '',
    ...['expanded', 'pressed', 'selected', 'checked'].map((k) => el.hasAttribute(`aria-${k}`) && `${k}: ${el.getAttribute(`aria-${k}`)}`)].filter(Boolean).join(', ');

  // ---------- essayer la page ----------
  const tried = [];
  const wait = (ms) => new Promise((r) => later(r, ms));
  const textLines = () => String(D.body?.innerText || '').split('\n').map((l) => cut(l, 120)).filter(Boolean);
  const find = (target, act) => {
    let el = null;
    if (/^[#.[]|^[a-z][\w-]*(?:[#.[:>]|$| >)/i.test(target)) { try { el = [...D.querySelectorAll(target)].find(seen) || D.querySelector(target); } catch { /* un texte */ } }
    if (el) return el;
    const low = target.toLowerCase();
    const fields = 'input:not([type=hidden]),select,textarea,[contenteditable]';
    const list = [...D.querySelectorAll(act === 'click' ? CONTROL : fields)].filter(seen);
    const of = (x) => [label(x), x.name, x.id, x.placeholder].filter(Boolean).map((v) => String(v).toLowerCase());
    return list.find((x) => of(x).includes(low)) || list.find((x) => label(x).toLowerCase().includes(low))
      || (act === 'click' ? [...D.querySelectorAll('body *')].reverse().find((x) => seen(x) && cut(x.innerText, 200).toLowerCase() === low) : null) || null;
  };
  // une page isolée ne quitte pas sa place : les liens vers l'extérieur sont notés, pas suivis
  let went = '';
  const outside = (e) => { const a = e.target?.closest?.('a[href]'); if (a && !e.defaultPrevented && !String(a.getAttribute('href')).startsWith('#')) { e.preventDefault(); went = cut(a.getAttribute('href'), 120); add(logs, { kind: 'link', text: cut(`would open ${a.getAttribute('href')}`, 200) }, 12); } };
  // Un cadre sans « allow-forms » n'envoie pas l'évènement submit : on l'envoie à la place du navigateur.
  const submit = (form, by) => {
    if (!form.noValidate && !by?.formNoValidate && !form.checkValidity()) { const bad = [...form.elements].find((x) => x.willValidate && !x.checkValidity()); return `the browser refuses the form: ${name(bad || form)} is not valid (${cut(bad?.validationMessage, 100)})`; }
    const e = new SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: by || null });
    if (form.dispatchEvent(e)) add(logs, { kind: 'form', text: 'the form would be sent and the page reloaded (submit is not prevented)' }, 12);
    return '';
  };
  const act = (s) => {
    if (s.act === 'press') {
      const el = D.activeElement || D.body;
      const key = { space: ' ', esc: 'Escape', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', return: 'Enter' }[s.target.toLowerCase()] || s.target;
      const o = { key, code: key === ' ' ? 'Space' : /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : /^\d$/.test(key) ? `Digit${key}` : key, bubbles: true, cancelable: true };
      const go = el.dispatchEvent(new KeyboardEvent('keydown', o));
      let fail = '';
      if (go && key === 'Enter' && el.form && el.tagName === 'INPUT') fail = submit(el.form, el.form.querySelector('[type=submit],button:not([type])'));
      else if (go && (key === 'Enter' || key === ' ') && el.matches('button,summary,a[href]')) el.click();
      el.dispatchEvent(new KeyboardEvent('keyup', o));
      return { el: name(el), fail };
    }
    const el = find(s.target, s.act);
    if (!el) return { fail: `nothing visible matches "${s.target}". Controls of the page: ${[...D.querySelectorAll(CONTROL)].filter(seen).slice(0, 12).map((x) => label(x) || name(x)).join(' | ') || 'none'}`.slice(0, 200) };
    const n = name(el);
    if (!seen(el)) return { el: n, fail: `${n} exists but is hidden` };
    if (el.disabled) return { el: n, fail: `${n} is disabled` };
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    const b = el.getBoundingClientRect(); const x = b.left + b.width / 2; const y = b.top + b.height / 2;
    if (s.act === 'click') {
      const top = D.elementFromPoint(x, y);
      if (top && top !== el && !el.contains(top) && !top.contains(el) && !el.labels?.[0]?.contains(top)) return { el: n, fail: `${n} is covered by ${name(top)}: a user could not click it` };
      const o = { bubbles: true, cancelable: true, view: W, clientX: x, clientY: y };
      let sent = 0; const saw = () => { sent++; }; let stopped = false;
      const last = (e) => { stopped = e.defaultPrevented; };
      W.addEventListener('submit', saw, true); W.addEventListener('click', last);
      for (const [C, k] of [[PointerEvent, 'pointerdown'], [MouseEvent, 'mousedown'], [PointerEvent, 'pointerup'], [MouseEvent, 'mouseup']]) el.dispatchEvent(new C(k, o));
      el.focus?.({ preventScroll: true });
      if (el.click) el.click(); else el.dispatchEvent(new MouseEvent('click', o));
      W.removeEventListener('submit', saw, true); W.removeEventListener('click', last);
      const by = el.closest('button,input');
      return { el: n, fail: by?.form && by.type === 'submit' && !sent && !stopped ? submit(by.form, by) : '' };
    }
    el.focus?.({ preventScroll: true });
    if (el.isContentEditable) el.textContent = s.text;
    else if (s.act === 'select' || el.tagName === 'SELECT') {
      const opt = [...(el.options || [])].find((q) => q.value === s.text || cut(q.text, 200).toLowerCase() === s.text.toLowerCase());
      if (!opt) return { el: n, fail: `no option "${s.text}" in ${n}` };
      el.value = opt.value;
    } else if (!el.matches('input,textarea')) return { el: n, fail: `${n} is not a field` };
    else Object.getOwnPropertyDescriptor(el.tagName === 'TEXTAREA' ? W.HTMLTextAreaElement.prototype : W.HTMLInputElement.prototype, 'value').set.call(el, s.text); // passe aussi avec React
    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: s.text }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { el: n, fail: '', value: cut(el.isContentEditable ? el.textContent : el.type === 'password' ? '***' : el.value, 80) };
  };
  async function tryPage() {
    if (!D.body) return;
    W.addEventListener('click', outside);
    for (const s of steps) {
      const before = textLines(); const errs = errors.length; let changes = 0;
      const eye = new MutationObserver((l) => { changes += l.length; });
      eye.observe(D.body, { subtree: true, childList: true, attributes: true, characterData: true });
      let out; went = '';
      try { out = act(s); } catch (e) { out = { fail: cut(e, 200) }; }
      await wait(320);
      changes += eye.takeRecords().length; eye.disconnect();
      const after = textLines();
      tried.push({ said: s.said, ...out, link: went, added: after.filter((l) => !before.includes(l)).slice(0, 6), removed: before.filter((l) => !after.includes(l)).slice(0, 6), changes, errors: errors.length - errs });
      if (out.fail) break; // la suite dépend de cette étape
    }
  }

  function measure(late) {
    const de = D.documentElement; const body = D.body;
    const vw = de.clientWidth; const vh = W.innerHeight;
    const r = { late, title: cut(D.title, 120), w: vw, h: vh, docW: Math.max(de.scrollWidth, body?.scrollWidth || 0), docH: Math.max(de.scrollHeight, body?.scrollHeight || 0), viewport: !!D.querySelector('meta[name="viewport" i]'), errors, failed, blocked, logs, wide: [], contrast: [], empty: [], clipped: [], covered: [], controls: [], steps: tried, main: [], text: '' };
    if (!body) return { ...r, blank: true };
    const all = [...body.querySelectorAll('*')].slice(0, 4000);
    r.text = String(body.innerText || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').slice(0, 1800);
    r.blank = !r.text.trim() && !all.some((el) => el.matches(MEDIA) && seen(el)) && !all.some((el) => { const s = css(el); return seen(el) && (s.backgroundImage !== 'none' || (rgba(s.backgroundColor) || [0, 0, 0, 0])[3] > 0); });
    const MAIN = 'header,nav,main,section,article,aside,footer,form,h1,h2,h3,img,svg,canvas,video,table,ul,dialog,[role]';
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
      if (el.matches(CONTROL)) { if (r.controls.length < 25) r.controls.push({ el: name(el), ...b, role: roleOf(el), name: label(el), state: stateOf(el) }); } else if (r.main.length < 30 && (el.matches(MAIN) || el.parentElement === body)) r.main.push({ el: name(el), ...b, text: cut(el.matches('h1,h2,h3,button,a,input') ? (el.innerText || el.value || el.placeholder || el.getAttribute('aria-label') || '') : el.getAttribute('alt') || '', 60) });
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
  let busy = false;
  const go = (late) => { if (busy) return; if (!steps?.length) { report(late); return; } busy = true; tryPage().catch(() => {}).then(() => { W.scrollTo(0, 0); report(late); }); };
  W.addEventListener('load', () => later(() => go(false), 700));
  later(() => go(true), 6000);
  W.addEventListener('message', (e) => {
    if (e.source !== up || e.data?.abm !== 'scroll') return;
    W.scrollTo({ top: Number(e.data.y) || 0, behavior: 'instant' });
    later(() => post({ abm: 'scrolled', y: W.scrollY }, '*'), 250);
  });
}
