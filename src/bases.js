// Une base de notes par compte, plus l'espace « Partagé » que tous les comptes voient et modifient ensemble.
//  - propriétaire : le dossier de données lui-même (comme avant, rien ne bouge) ;
//  - personne invitée : <données>/.agent-base-memory/users/<id>/ ;
//  - espace partagé : <données>/.agent-base-memory/shared/.
// Chaque base a son index, sa corbeille et son historique Git. Elles s'ouvrent à la première utilisation.
import fs from 'node:fs/promises';
import path from 'node:path';
import { NoteStore, APP_DIR } from './store.js';
import { GitHistory } from './git.js';

export const SHARED = 'shared';
export const BASE_COOKIE = 'abm_base';

async function dirBytes(dir) {
  let total = 0;
  const walk = async (d) => {
    const entries = await fs.readdir(d, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.isFile()) total += (await fs.stat(p).catch(() => ({ size: 0 }))).size;
    }
  };
  await walk(dir);
  return total;
}

export function baseKey(user, base) {
  if (base === SHARED) return SHARED;
  return !user || user === 'owner' ? 'owner' : `u:${user}`;
}

export class Bases {
  constructor(config, { owner, ownerGit, storeOpts = {}, quotaOf = () => null, log = console }) {
    this.config = config;
    this.quotaOf = quotaOf; // (clé de base) -> octets ou null
    this.storeOpts = storeOpts;
    this.log = log;
    this.maxOpen = Math.max(2, Number(config.maxOpenBases) || 16);
    this.map = new Map([['owner', { store: owner, git: ownerGit }]]);
    owner.baseKey = 'owner';
    this.loading = new Map();
    this.openers = []; // appelés pour chaque base ouverte (ex. : un partage entre comptes suit le document déplacé)
  }

  // fn(store, clé) : tout de suite pour les bases déjà ouvertes, puis pour chaque nouvelle.
  onOpen(fn) {
    this.openers.push(fn);
    for (const [key, b] of this.map) fn(b.store, key);
  }

  rootOf(key) {
    if (key === 'owner') return this.config.dataDir;
    if (key === SHARED) return path.join(this.config.dataDir, APP_DIR, 'shared');
    const id = key.slice(2);
    if (!/^[a-f0-9]{6,32}$/.test(id)) throw new Error('compte invalide');
    return path.join(this.config.dataDir, APP_DIR, 'users', id);
  }

  _touch(key, entry) {
    if (key === 'owner') return;
    this.map.delete(key);
    this.map.set(key, entry);
  }

  _trimLru() {
    while (this.map.size > this.maxOpen) {
      let victim = null;
      for (const k of this.map.keys()) {
        if (k !== 'owner') { victim = k; break; }
      }
      if (!victim) break;
      this.evict(victim);
    }
  }

  evict(key, { now = false } = {}) {
    if (!key || key === 'owner') return false;
    const entry = this.map.get(key);
    if (!entry) {
      const p = this.parked?.get(key);
      if (now && p) { clearTimeout(p.timer); this.parked.delete(key); try { p.entry.store.close(); } catch { /* déjà fermé */ } return true; }
      return false;
    }
    this.map.delete(key);
    if (now) { try { entry.store.close(); } catch { /* déjà fermé */ } return true; } // compte supprimé : fermé tout de suite
    // v0.20 : la fermeture attend : une requête, un flux ou un résumé encore en cours sur cette base
    // (pris avant l'éviction) continue sans souci. Reprise d'ici là = la même base, sans rouvrir.
    this.parked ||= new Map();
    const timer = setTimeout(() => {
      if (this.parked.get(key)?.entry !== entry) return;
      this.parked.delete(key);
      try { entry.store.close(); } catch { /* déjà fermé */ }
    }, Number(process.env.ABM_BASE_CLOSE_DELAY_MS) || 15 * 60_000);
    timer.unref?.();
    this.parked.set(key, { entry, timer });
    return true;
  }

  // Espace utilisé sans ouvrir ni épingler le NoteStore/watcher en mémoire.
  async diskUsage(key) {
    const have = this.map.get(key);
    if (have) {
      await have.store.ensureFresh();
      return have.store.usedBytes() + await have.store.trashBytes();
    }
    // v0.20 : la corbeille (dossier caché) compte aussi, comme pour une base ouverte
    return (await dirBytes(this.rootOf(key))) + (await dirBytes(path.join(this.rootOf(key), APP_DIR, 'trash')));
  }

  async get(key) {
    // v0.20 : une base sortie de la liste mais pas encore fermée reprend sa place (rien n'est rouvert)
    const parked = this.parked?.get(key);
    if (parked) {
      clearTimeout(parked.timer);
      this.parked.delete(key);
      this.map.set(key, parked.entry);
      this._trimLru();
    }
    const have = this.map.get(key);
    if (have) {
      this._touch(key, have);
      return have.store;
    }
    if (!this.loading.has(key)) {
      this.loading.set(key, (async () => {
        const root = this.rootOf(key);
        const git = new GitHistory(root, { enabled: this.config.git, log: this.log });
        const store = new NoteStore(root, { git, ...this.storeOpts, log: this.log });
        await store.init();
        await git.init();
        store.baseKey = key;
        store.quota = () => this.quotaOf(key);
        this.map.set(key, { store, git });
        this._trimLru();
        for (const fn of this.openers) { try { fn(store, key); } catch (e) { this.log.warn?.(`base ${key}: ${e.message}`); } }
        return store;
      })().finally(() => this.loading.delete(key)));
    }
    return this.loading.get(key);
  }

  // Base choisie par la requête : imposée pour un jeton d'agent et une capture d'écran,
  // sinon celle choisie dans l'appli (cookie abm_base, posé par le sélecteur de base).
  chosen(req, cookies) {
    const p = req.principal;
    if (p.kind === 'token' || p.kind === 'render') return p.base === SHARED ? SHARED : 'me';
    return cookies[BASE_COOKIE] === SHARED ? SHARED : 'me';
  }

  async forReq(req, cookies) {
    const key = baseKey(req.principal.user, this.chosen(req, cookies));
    req.baseKey = key;
    return this.get(key);
  }

  each(fn) { for (const [key, b] of this.map) fn(b, key); }

  close() {
    for (const [key, b] of this.map) if (key !== 'owner') b.store.close();
    for (const { entry, timer } of this.parked?.values() || []) { clearTimeout(timer); try { entry.store.close(); } catch { /* déjà fermé */ } }
    this.parked?.clear();
  }
}
