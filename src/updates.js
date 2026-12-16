// Recherche de mise à jour : lit la version publiée sur la branche principale du dépôt public
// (c'est elle que suit l'image :latest). Aucune donnée n'est envoyée, juste une requête GET.
// Désactivable avec UPDATE_CHECK=false.
import { VERSION } from './version.js';

export const DEFAULT_UPDATE_URL = 'https://raw.githubusercontent.com/gigi74168/agent-base-memory/main/package.json';
export const CHANGELOG_URL = 'https://github.com/gigi74168/agent-base-memory/blob/main/CHANGELOG.md';
const EVERY_MS = 6 * 3600000;

// 1 si a > b, -1 si a < b, 0 sinon (x.y.z, le suffixe -beta est plus petit que la version finale).
export function compareVersions(a, b) {
  const parse = (v) => {
    const m = String(v || '').trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9a-z.-]+))?/i);
    return m ? { n: [+m[1], +m[2], +m[3]], pre: m[4] || null } : null;
  };
  const x = parse(a); const y = parse(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x.n[i] !== y.n[i]) return x.n[i] > y.n[i] ? 1 : -1;
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre > y.pre ? 1 : -1;
}

export class UpdateChecker {
  constructor({ enabled = true, url = DEFAULT_UPDATE_URL, current = VERSION, log = console, fetchImpl = globalThis.fetch } = {}) {
    Object.assign(this, { enabled, url, current, log, fetchImpl });
    this.latest = null;
    this.checkedAt = null;
    this.error = null;
    this.timers = [];
    this.pending = null;
  }

  start(firstDelayMs = 20000) {
    if (!this.enabled) return this;
    const t1 = setTimeout(() => this.check().catch(() => {}), firstDelayMs);
    const t2 = setInterval(() => this.check().catch(() => {}), EVERY_MS);
    t1.unref?.(); t2.unref?.();
    this.timers.push(t1, t2);
    return this;
  }

  stop() { for (const t of this.timers) { clearTimeout(t); clearInterval(t); } this.timers = []; }

  async check() {
    if (!this.enabled) return this.status();
    if (this.pending) return this.pending;
    this.pending = (async () => {
      try {
        const res = await this.fetchImpl(this.url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = await res.json();
        if (typeof body?.version !== 'string') throw new Error('pas de version dans la réponse');
        this.latest = body.version;
        this.error = null;
      } catch (e) {
        this.error = e.message || String(e);
        this.log.warn?.(`[mise à jour] vérification impossible : ${this.error}`);
      } finally {
        this.checkedAt = new Date().toISOString();
        this.pending = null;
      }
      return this.status();
    })();
    return this.pending;
  }

  status() {
    return {
      version: this.current,
      latest: this.latest,
      updateAvailable: !!this.latest && compareVersions(this.latest, this.current) > 0,
      checkedAt: this.checkedAt,
      enabled: this.enabled,
      error: this.error,
      changelog: CHANGELOG_URL,
    };
  }
}
