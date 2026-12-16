// Tunnel Cloudflare réglé depuis l'appli (assistant de premier lancement ou Réglages).
// Le jeton est gardé dans .agent-base-memory/tunnel.token (lisible par l'appli seulement, mode 600)
// et n'est jamais renvoyé par l'API. cloudflared le reçoit par son environnement, pas par la ligne de commande.
// Si le tunnel est déjà lancé par la variable TUNNEL_TOKEN du compose, l'appli l'affiche mais n'y touche pas.
import fs from 'node:fs/promises';
import fssync from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { badRequest, conflict } from './errors.js';

const MAX_LOG = 20;

// Un jeton de tunnel Cloudflare est du JSON { a: compte, t: tunnel, s: secret } encodé en base64.
export function parseTunnelToken(raw) {
  const token = String(raw || '').trim().replace(/^cloudflared\s+(service\s+install|tunnel\s+run\s+--token)\s+/i, '').trim();
  if (!/^[A-Za-z0-9+/=_-]{60,2000}$/.test(token)) return null;
  try {
    const json = JSON.parse(Buffer.from(token.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    if (typeof json?.a !== 'string' || typeof json?.t !== 'string' || typeof json?.s !== 'string') return null;
    if (!/^[0-9a-f-]{36}$/i.test(json.t)) return null;
    return { token, tunnelId: json.t };
  } catch {
    return null;
  }
}

export class Tunnel {
  constructor({ appDir, bin = process.env.CLOUDFLARED_BIN || 'cloudflared', managedByEnv = process.env.ABM_TUNNEL_ENV === '1', retryMs = 10_000 }) {
    this.file = path.join(appDir, 'tunnel.token');
    this.bin = bin;
    this.managedByEnv = managedByEnv;
    this.retryMs = retryMs;
    this.child = null;
    this.state = managedByEnv ? 'external' : 'off';
    this.lastError = null;
    this.tunnelId = null;
    this.log = [];
    this.stopped = true;
    this.timer = null;
  }

  async init() {
    if (this.managedByEnv) return;
    const saved = await fs.readFile(this.file, 'utf8').catch(() => null);
    const parsed = saved && parseTunnelToken(saved);
    if (parsed) this.start(parsed);
  }

  status() {
    return {
      source: this.managedByEnv ? 'env' : (this.tunnelId ? 'app' : null),
      configured: this.managedByEnv || Boolean(this.tunnelId),
      state: this.state,
      tunnelId: this.tunnelId,
      error: this.lastError,
    };
  }

  async setToken(raw) {
    if (this.managedByEnv) throw conflict('Le tunnel est réglé par la variable TUNNEL_TOKEN du conteneur : change-le là-bas.');
    const parsed = parseTunnelToken(raw);
    if (!parsed) throw badRequest('Jeton de tunnel invalide : copie le jeton donné par Cloudflare (Zero Trust → Réseaux → Tunnels).', 'invalid_tunnel_token');
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, parsed.token, { mode: 0o600 });
    await fs.rename(tmp, this.file);
    await fs.chmod(this.file, 0o600).catch(() => {});
    this.stop();
    this.start(parsed);
    return this.status();
  }

  async clear() {
    if (this.managedByEnv) throw conflict('Le tunnel est réglé par la variable TUNNEL_TOKEN du conteneur : change-le là-bas.');
    this.stop();
    await fs.rm(this.file, { force: true });
    this.tunnelId = null;
    this.state = 'off';
    this.lastError = null;
    return this.status();
  }

  start({ token, tunnelId }) {
    this.tunnelId = tunnelId;
    this.stopped = false;
    this.lastError = null;
    this.spawnOnce(token);
  }

  spawnOnce(token) {
    if (this.stopped) return;
    this.state = 'starting';
    let child;
    try {
      child = spawn(this.bin, ['tunnel', '--no-autoupdate', 'run'], {
        env: { ...process.env, TUNNEL_TOKEN: token },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (e) {
      this.fail(token, e.message);
      return;
    }
    this.child = child;
    const onData = (buf) => {
      for (const line of String(buf).split('\n')) {
        if (!line.trim()) continue;
        this.log.push(line.slice(0, 300));
        if (this.log.length > MAX_LOG) this.log.shift();
        if (/Registered tunnel connection/i.test(line)) { this.state = 'connected'; this.lastError = null; }
        else if (/Unauthorized|invalid token|tunnel credentials/i.test(line) && / ERR /.test(` ${line} `)) this.lastError = 'Cloudflare refuse ce jeton.';
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (e) => {
      if (e.code === 'ENOENT') { this.child = null; this.state = 'missing'; this.lastError = 'cloudflared est introuvable sur cette machine.'; return; }
      this.lastError = e.message;
    });
    child.on('exit', () => {
      if (this.child !== child) return;
      this.child = null;
      if (this.state === 'missing') return;
      this.fail(token, this.lastError || 'cloudflared s\'est arrêté.');
    });
  }

  fail(token, message) {
    this.state = 'error';
    this.lastError = message;
    if (this.stopped) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.spawnOnce(token), this.retryMs);
    this.timer.unref?.();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    const child = this.child;
    this.child = null;
    if (child && child.exitCode == null) {
      child.kill('SIGTERM');
      setTimeout(() => { if (child.exitCode == null) child.kill('SIGKILL'); }, 3000).unref?.();
    }
    if (!this.managedByEnv) this.state = 'off';
  }
}

export function tunnelAvailable(bin = process.env.CLOUDFLARED_BIN || 'cloudflared') {
  if (bin.includes('/')) return fssync.existsSync(bin);
  return (process.env.PATH || '').split(path.delimiter).some((d) => d && fssync.existsSync(path.join(d, bin)));
}
