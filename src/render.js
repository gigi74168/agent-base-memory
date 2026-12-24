// Captures d'écran pour les agents : un navigateur sans écran (Chromium « headless », dans un 2e conteneur
// facultatif) ouvre la page de rendu de l'appli et en fait une image PNG.
// RENDER_URL      : adresse du navigateur (protocole DevTools), ex : http://rendu:9222
// RENDER_APP_URL  : adresse de l'appli vue depuis ce navigateur, ex : http://memory:3000
// Aucune dépendance : on parle le protocole DevTools avec le WebSocket intégré à Node 22.
import dns from 'node:dns/promises';
import net from 'node:net';
import { HttpError } from './errors.js';
import { SESSION_COOKIE } from './auth.js';

const WIDTHS = { ordinateur: 1280, telephone: 390, tablette: 834 };

export class Renderer {
  constructor({ url = null, appUrl = null, auth, log = console, timeoutMs = 30000 } = {}) {
    this.url = url ? url.replace(/\/+$/, '') : null;
    this.appUrl = appUrl ? appUrl.replace(/\/+$/, '') : null;
    Object.assign(this, { auth, log, timeoutMs });
    this.queue = Promise.resolve();
  }

  get enabled() { return !!(this.url && this.appUrl); }

  status() { return { enabled: this.enabled }; }

  // Pour les Réglages : le navigateur de rendu répond-il ? (sans jamais lever d'erreur)
  async check() {
    if (!this.enabled) return { enabled: false };
    try { await this._endpoint(2500); return { enabled: true, reachable: true }; } catch (e) {
      return { enabled: true, reachable: false, error: String(e?.message || e).slice(0, 200) };
    }
  }

  // Une capture à la fois : le navigateur sans écran reste léger.
  screenshot(opts) {
    const run = this.queue.then(() => this._shot(opts));
    this.queue = run.catch(() => {});
    return run;
  }

  // v0.18.5 : brouillon d'une page (aperçu que l'IA regarde). La page vient d'une adresse à usage limité de
  // l'appli, sans cookie, et tourne dans un cadre isolé. → { images: [base64 JPEG], report }
  draft(url, opts) {
    const run = this.queue.then(() => this._draft(url, opts));
    this.queue = run.catch(() => {});
    return run;
  }

  async _draft(url, { width, height, screens = 1 }) {
    const cdp = await Cdp.connect(await this._endpoint(), 15000);
    let ctxId = null;
    try {
      ({ browserContextId: ctxId } = await cdp.send('Target.createBrowserContext', { disposeOnDetach: true }));
      const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId: ctxId });
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      const s = (method, params) => cdp.send(method, params, sessionId);
      const val = async (expression) => (await s('Runtime.evaluate', { expression, returnByValue: true })).result?.value;
      await s('Page.enable');
      await s('Runtime.enable');
      await s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await s('Emulation.setScrollbarsHidden', { hidden: true }).catch(() => {});
      await s('Page.navigate', { url: `${this.appUrl}${url}` });
      // pas de rapport (script qui ne rend pas la main) : on photographie quand même ce qui est affiché
      const report = await waitFor(() => val('window.report'), 9000).catch(() => null);
      const images = [];
      const pages = Math.min(screens, Math.max(1, Math.ceil(((report?.docH || 0) - height * 0.25) / height)));
      for (let i = 0; i < pages; i++) {
        if (i) {
          await val(`window.scrolled=null;document.querySelector("iframe").contentWindow.postMessage({abm:"scroll",y:${i * height}},"*")`);
          await waitFor(async () => (await val('window.scrolled')) != null, 2000).catch(() => {});
        }
        images.push((await s('Page.captureScreenshot', { format: 'jpeg', quality: 72, captureBeyondViewport: false })).data);
      }
      return { images, report };
    } finally {
      if (ctxId) await cdp.send('Target.disposeBrowserContext', { browserContextId: ctxId }).catch(() => {});
      cdp.close();
    }
  }

  async _endpoint(timeoutMs = 5000) {
    // Chrome refuse un en-tête Host qui n'est pas une IP : on résout le nom nous-mêmes.
    const u = new URL(this.url.replace(/^ws/, 'http'));
    if (!net.isIP(u.hostname) && u.hostname !== 'localhost') u.hostname = (await dns.lookup(u.hostname)).address;
    const res = await fetch(`${u.origin}/json/version`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { webSocketDebuggerUrl } = await res.json();
    const ws = new URL(webSocketDebuggerUrl);
    ws.hostname = u.hostname; ws.port = u.port;
    return ws.toString();
  }

  async _shot({ path, slide = null, device = 'ordinateur', width = null, fullPage = true, theme = null, as = {} }) {
    if (!this.enabled) throw new HttpError(503, 'render_unavailable', 'Les captures d\'écran ne sont pas activées : ajoute le service « rendu » (navigateur sans écran) à ton docker-compose et les variables RENDER_URL et RENDER_APP_URL. Voir docs/captures.md.');
    if (slide != null && !(Number.isInteger(Number(slide)) && Number(slide) >= 1)) throw new HttpError(400, 'bad_slide', 'slide doit être un numéro de diapo (1, 2, 3…).');
    let wsUrl;
    try { wsUrl = await this._endpoint(); } catch (e) {
      throw new HttpError(503, 'render_unreachable', `Le navigateur de rendu ne répond pas (${this.url}) : ${e.message}. Vérifie que le conteneur « rendu » tourne.`);
    }
    const w = Math.min(Math.max(Number(width) || WIDTHS[device] || 1280, 320), 2560);
    const cdp = await Cdp.connect(wsUrl, this.timeoutMs);
    let ctxId = null;
    try {
      ({ browserContextId: ctxId } = await cdp.send('Target.createBrowserContext', { disposeOnDetach: true }));
      const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId: ctxId });
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      const s = (method, params) => cdp.send(method, params, sessionId);
      await s('Page.enable');
      await s('Runtime.enable');
      await s('Network.enable');
      const mobile = w < 700;
      const h = slide ? Math.round(w * 9 / 16) : (mobile ? 844 : 800);
      await s('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: mobile ? 2 : 1, mobile });
      await s('Emulation.setScrollbarsHidden', { hidden: true }).catch(() => {});
      const session = this.auth.issueRenderSession(120000, as);
      await s('Network.setCookie', { name: SESSION_COOKIE, value: session.token, url: this.appUrl, httpOnly: true, sameSite: 'Lax', expires: Math.floor(session.expires.getTime() / 1000) });
      const q = new URLSearchParams({ path });
      if (slide) q.set('diapo', String(slide));
      if (theme) q.set('theme', String(theme));
      await s('Page.navigate', { url: `${this.appUrl}/render?${q}` });
      // la page de rendu pose data-render="ok" ou "erreur" quand tout est affiché
      const state = await waitFor(async () => {
        const r = await s('Runtime.evaluate', { expression: 'document.documentElement.dataset.render || ""', returnByValue: true });
        return r.result?.value || null;
      }, this.timeoutMs);
      if (state === 'erreur') {
        const r = await s('Runtime.evaluate', { expression: 'document.documentElement.dataset.renderError || ""', returnByValue: true });
        throw new HttpError(404, 'render_failed', r.result?.value || 'Rendu impossible.');
      }
      await new Promise((r) => setTimeout(r, 350)); // polices et animations d'entrée
      const params = { format: 'png', captureBeyondViewport: false };
      if (slide) {
        const r = await s('Runtime.evaluate', { expression: 'JSON.stringify((document.querySelector("[data-render-target]")||document.body).getBoundingClientRect())', returnByValue: true });
        const b = JSON.parse(r.result.value);
        params.clip = { x: b.x, y: b.y, width: b.width, height: b.height, scale: 1 };
      } else if (fullPage) {
        // on agrandit la fenêtre à toute la hauteur : les cadres (diapos libres, pages web) hors écran sont alors dessinés
        const { cssContentSize } = await s('Page.getLayoutMetrics');
        const full = Math.max(h, Math.min(Math.ceil(cssContentSize.height), 12000));
        if (full > h) {
          await s('Emulation.setDeviceMetricsOverride', { width: w, height: full, deviceScaleFactor: mobile ? 2 : 1, mobile });
          await new Promise((r) => setTimeout(r, 600));
        }
        params.clip = { x: 0, y: 0, width: w, height: full, scale: 1 };
      } else params.clip = { x: 0, y: 0, width: w, height: h, scale: 1 };
      const { data } = await s('Page.captureScreenshot', params);
      return { png: Buffer.from(data, 'base64'), width: Math.round(params.clip.width), height: Math.round(params.clip.height) };
    } finally {
      if (ctxId) await cdp.send('Target.disposeBrowserContext', { browserContextId: ctxId }).catch(() => {});
      cdp.close();
    }
  }
}

async function waitFor(fn, timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new HttpError(504, 'render_timeout', 'Le rendu a pris trop de temps.');
}

// Petit client du protocole DevTools (une connexion WebSocket, des messages JSON numérotés).
class Cdp {
  static connect(url, timeoutMs) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const t = setTimeout(() => { reject(new Error('connexion au navigateur trop longue')); ws.close(); }, 5000);
      ws.onopen = () => { clearTimeout(t); resolve(new Cdp(ws, timeoutMs)); };
      ws.onerror = () => { clearTimeout(t); reject(new Error('connexion au navigateur impossible')); };
    });
  }

  constructor(ws, timeoutMs) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.timeoutMs = timeoutMs;
    ws.onmessage = (ev) => {
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }
      const p = msg.id != null && this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.t);
      if (msg.error) p.reject(new Error(`${p.method} : ${msg.error.message}`)); else p.resolve(msg.result || {});
    };
    ws.onclose = () => { for (const p of this.pending.values()) { clearTimeout(p.t); p.reject(new Error('navigateur déconnecté')); } this.pending.clear(); };
  }

  send(method, params = {}, sessionId = undefined) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method} : pas de réponse`)); }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, t, method });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  close() { try { this.ws.close(); } catch { /* déjà fermé */ } }
}
