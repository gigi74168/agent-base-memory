// v0.20 : client MCP. Le propriétaire branche des serveurs MCP (adresse + jeton) dans Réglages › IA ;
// leurs outils sont donnés à l'IA du chat, pour son compte seulement. Les jetons sont chiffrés sur le disque.
import fs from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { writeJsonAtomic } from './json-file.js';
import { SecretBox } from './secrets.js';
import { assertServiceUrl } from './web-guard.js';
import { badRequest } from './errors.js';
import { VERSION } from './version.js';

const MAX_SERVERS = 8;
const MAX_TOOLS = 40; // en tout, pour ne pas noyer le modèle
const LIST_TTL = 5 * 60_000;
const CALL_TIMEOUT = 60_000;
const MAX_RESULT = 20_000; // caractères rendus au modèle
const slug = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 20) || 'mcp';

export class McpClients {
  constructor(dir, { env = process.env, log = console, connect = null } = {}) {
    this.file = path.join(dir, 'mcp-servers.json');
    this.dir = dir;
    this.env = env;
    this.log = log;
    this.servers = [];
    this.live = new Map(); // id → { client, tools, at }
    this.connectImpl = connect; // tests
  }

  async init() {
    this.box = await new SecretBox(this.dir, { env: this.env }).init();
    try {
      const raw = JSON.parse(await fs.readFile(this.file, 'utf8'));
      this.servers = (Array.isArray(raw) ? raw : []).map((s) => ({ ...s, key: s.key ? (this.box.open(s.key) ?? '') : '' }));
    } catch { this.servers = []; }
    return this;
  }

  list() { return this.servers.map(({ key, ...s }) => ({ ...s, hasKey: Boolean(key) })); }

  async save() {
    await fs.mkdir(this.dir, { recursive: true });
    await writeJsonAtomic(this.file, this.servers.map((s) => ({ ...s, key: s.key ? this.box.seal(s.key) : '' })), { mode: 0o600, space: 2 });
  }

  // body : { servers: [{ id?, name, url, key?, clearKey?, on }] } : la liste entière, dans l'ordre
  async update(body = {}) {
    const input = Array.isArray(body.servers) ? body.servers.slice(0, MAX_SERVERS) : [];
    const next = [];
    for (const x of input) {
      const url = String(x?.url || '').trim().replace(/\/+$/, '');
      const name = String(x?.name || '').trim().slice(0, 40);
      if (!url || !name) throw badRequest('Chaque serveur MCP a besoin d\'un nom et d\'une adresse.', 'bad_mcp');
      await assertServiceUrl(url);
      const old = this.servers.find((s) => s.id === x.id);
      let key = typeof x.key === 'string' && x.key.trim() ? x.key.trim().slice(0, 2000) : (old && old.url === url ? old.key : '');
      if (x.clearKey) key = '';
      next.push({ id: old?.id || `${slug(name)}-${Math.random().toString(36).slice(2, 7)}`, name, url, key, on: x.on !== false });
    }
    this.servers = next;
    this.drop(); // v0.20 : les anciennes connexions sont fermées, pas seulement oubliées
    this.pending?.clear(); // une connexion en cours vers l'ancienne adresse ne sera pas gardée
    await this.save();
    return { servers: this.list() };
  }

  async connect(s, signal) {
    if (this.connectImpl) return this.connectImpl(s, signal);
    await assertServiceUrl(s.url);
    const client = new Client({ name: 'agent-base-memory', version: VERSION });
    const headers = s.key ? { Authorization: `Bearer ${s.key}` } : {};
    await client.connect(new StreamableHTTPClientTransport(new URL(s.url), { requestInit: { headers } }), { signal, timeout: 15_000 });
    return client;
  }

  // v0.20 : une connexion retirée est fermée après le délai d'un appel (60 s), pour ne pas couper un outil en cours
  drop(id = null) {
    for (const [k, e] of [...this.live]) {
      if (id && k !== id) continue;
      this.live.delete(k);
      const t = setTimeout(() => { Promise.resolve().then(() => e.client?.close?.()).catch(() => {}); }, 65_000);
      t.unref?.();
    }
  }

  async toolsOf(s, signal) {
    const hit = this.live.get(s.id);
    if (hit && Date.now() - hit.at < LIST_TTL) return hit;
    // la liste a vieilli : on la redemande sur la même connexion ; reconnexion seulement si elle ne répond plus
    if (hit) {
      try {
        const { tools = [] } = await hit.client.listTools(undefined, { signal, timeout: 15_000 });
        hit.tools = tools; hit.at = Date.now();
        return hit;
      } catch { this.drop(s.id); }
    }
    // une seule connexion à la fois par serveur ; chaque appelant garde son propre « Arrêter »
    this.pending ||= new Map();
    let job = this.pending.get(s.id);
    if (!job) {
      job = (async () => {
        const client = await this.connect(s);
        try {
          const { tools = [] } = await client.listTools(undefined, { timeout: 15_000 });
          // les réglages ont changé pendant la connexion : celle-ci n'est pas gardée
          if (!this.servers.includes(s)) throw Object.assign(new Error('Serveur MCP modifié pendant la connexion.'), { code: 'mcp_changed' });
          const entry = { client, tools, at: Date.now() };
          this.live.set(s.id, entry);
          return entry;
        } catch (e) { Promise.resolve().then(() => client.close?.()).catch(() => {}); throw e; }
      })().finally(() => { if (this.pending.get(s.id) === job) this.pending.delete(s.id); });
      job.catch(() => {});
      this.pending.set(s.id, job);
    }
    if (!signal) return job;
    if (signal.aborted) throw Object.assign(new Error('aborted'), { code: 'aborted' });
    return Promise.race([job, new Promise((_, no) => signal.addEventListener('abort', () => no(Object.assign(new Error('aborted'), { code: 'aborted' })), { once: true }))]);
  }

  // Essai depuis les Réglages : nombre d'outils, ou l'erreur
  async test(id) {
    const s = this.servers.find((x) => x.id === id);
    if (!s) throw badRequest('Serveur MCP inconnu.', 'bad_mcp');
    this.drop(s.id);
    this.pending?.delete(s.id);
    const t0 = Date.now();
    const { tools } = await this.toolsOf(s);
    return { ok: true, tools: tools.map((t) => t.name).slice(0, 100), ms: Date.now() - t0 };
  }

  // Les outils pour un chat : { tools (format OpenAI), handles(name), call(name, args, signal) }
  async session({ signal } = {}) {
    const on = this.servers.filter((s) => s.on);
    if (!on.length) return null;
    const map = new Map();
    const tools = [];
    for (const s of on) {
      let entry;
      try { entry = await this.toolsOf(s, signal); } catch (e) { this.log.warn?.(`MCP ${s.name} : ${e.message}`); continue; }
      for (const t of entry.tools) {
        if (tools.length >= MAX_TOOLS) break;
        const name = `mcp_${slug(s.name)}__${String(t.name).replace(/[^a-zA-Z0-9_-]+/g, '_')}`.slice(0, 64);
        if (map.has(name)) continue;
        map.set(name, { s, tool: t.name });
        tools.push({ type: 'function', function: { name, description: `[${s.name}] ${String(t.description || t.title || t.name).slice(0, 900)}`, parameters: t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : { type: 'object', properties: {} } } });
      }
    }
    if (!tools.length) return null;
    return {
      tools,
      handles: (name) => map.has(name),
      call: async (name, args, sig) => {
        const m = map.get(name);
        const { client } = await this.toolsOf(m.s, sig);
        const r = await client.callTool({ name: m.tool, arguments: args }, undefined, { signal: sig, timeout: CALL_TIMEOUT });
        const text = (r.content || []).map((c) => (c.type === 'text' ? c.text : c.type === 'resource' ? (c.resource?.text || '') : `[${c.type}]`)).join('\n');
        const out = `${r.isError ? 'Tool error: ' : ''}${text || JSON.stringify(r.structuredContent || {})}`;
        return out.length > MAX_RESULT ? `${out.slice(0, MAX_RESULT)}\n[…]` : out;
      },
    };
  }
}
