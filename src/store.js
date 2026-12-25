// Le coffre de notes : des fichiers .md dans un dossier (source de vérité), un index en mémoire,
// les liens [[wikilinks]], les rétroliens, le graphe, la recherche et les images.
import fs from 'node:fs/promises';
import fssync from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseBoard, assertBoardSize } from './board.js';
import { EventEmitter } from 'node:events';
import { analyzeNote } from './markdown.js';
import {
  NOTE_EXT, IMAGE_TYPES, MIME_TO_EXT, cleanRelPath, notePath, resolveInside, baseName, dirName, slugifyFilename,
  fileKind, TEXT_KINDS, OFFICE_TYPES, MODEL_TYPES, textMime,
} from './paths.js';
import { badRequest, notFound, conflict, HttpError } from './errors.js';

export const APP_DIR = '.agent-base-memory';

// v0.20 : un agent qui remplace un fichier existant doit dire quelle version il a lue (sinon il écraserait
// sans le savoir le travail d'un autre). L'erreur donne la version actuelle pour qu'il relise.
export function versionRequired(p, existing) {
  return new HttpError(409, 'version_required', `« ${p} » existe déjà : relis-le et repasse expected_version (ou overwrite: true pour le remplacer exprès).`, { currentVersion: versionOf(existing) });
}

export function versionOf(content) {
  return crypto.createHash('sha256').update(content).digest('hex').slice(0, 16);
}

function relPosix(from, to) {
  const r = path.posix.relative(from || '.', to);
  return r || path.posix.basename(to);
}

function buildPathIndex(pool) {
  const byLowerPath = new Map();
  const byLowerName = new Map();
  for (const k of pool.keys()) {
    const lk = k.toLowerCase();
    if (!byLowerPath.has(lk)) byLowerPath.set(lk, k);
    const name = lk.includes('/') ? lk.slice(lk.lastIndexOf('/') + 1) : lk;
    const cur = byLowerName.get(name);
    if (!cur || k.length < cur.length) byLowerName.set(name, k);
  }
  return { byLowerPath, byLowerName };
}

const normSearch = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
// Une personne qui modifie par un partage signe « Nom (partage) ».
const isVisitor = (author) => typeof author === 'string' && author.endsWith(' (partage)');
const embedTargets = (meta) => [...new Set((meta?.rawLinks || []).filter((l) => l.embed === true).map((l) => l.target))];
const TOKEN_RE = /[\p{L}\p{N}_]+/gu;

function countTokens(text) {
  const counts = new Map();
  const norm = normSearch(text);
  TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = TOKEN_RE.exec(norm))) {
    const tok = m[0];
    counts.set(tok, (counts.get(tok) || 0) + 1);
  }
  return counts;
}

// Réécrit les [[wikilinks]] et liens Markdown [txt](chemin.md) qui résolvent exactement vers `from`, en ignorant le code.
function rewriteLinksInMarkdown(text, { from, to, referrerPath, newReferrerPath, resolveLink }) {
  const fromNoExt = from.replace(/\.md$/i, '');
  const toNoExt = to.replace(/\.md$/i, '');
  const sameName = baseName(from) === baseName(to);
  const newName = baseName(to);
  const rewriteSegment = (seg) => {
    let out = seg.replace(/(!?\[\[)([^\]]+)(\]\])/g, (full, open, inner, close) => {
      const pipe = inner.indexOf('|');
      const targetPart = pipe === -1 ? inner : inner.slice(0, pipe);
      const alias = pipe === -1 ? '' : inner.slice(pipe);
      const hash = targetPart.indexOf('#');
      const rawTarget = (hash === -1 ? targetPart : targetPart.slice(0, hash)).trim();
      const heading = hash === -1 ? '' : targetPart.slice(hash);
      if (!rawTarget) return full;
      if (resolveLink(rawTarget, referrerPath) !== from) return full;
      const hadExt = /\.md$/i.test(rawTarget);
      const hadSlash = /[/\\]/.test(rawTarget);
      const nextTarget = hadSlash
        ? (hadExt ? to : toNoExt)
        : (sameName ? rawTarget : (hadExt ? `${newName}.md` : newName));
      return `${open}${nextTarget}${heading}${alias}${close}`;
    });
    out = out.replace(/(!?\[[^\]]*\]\()([^)\s]+)(\))/g, (full, open, href, close) => {
      if (/^(?:https?:|mailto:|data:|#)/i.test(href)) return full;
      const hash = href.indexOf('#');
      const rawHref = hash === -1 ? href : href.slice(0, hash);
      const anchor = hash === -1 ? '' : href.slice(hash);
      if (!rawHref) return full;
      let decoded = rawHref;
      try { decoded = decodeURIComponent(rawHref); } catch { /* garder brut */ }
      if (resolveLink(decoded, referrerPath) !== from) return full;
      const rel = relPosix(dirName(newReferrerPath), to);
      const nextHref = rawHref.includes('%') ? rel.split('/').map(encodeURIComponent).join('/') : rel;
      return `${open}${nextHref}${anchor}${close}`;
    });
    return out;
  };
  // Sépare les blocs de code (``` / ~~~) et le code inline (`...`) du texte Markdown.
  const lines = text.split(/(\r?\n)/);
  let fence = null;
  for (let i = 0; i < lines.length; i += 2) {
    const line = lines[i];
    const fm = line.match(/^[ \t]*(`{3,}|~{3,})/);
    if (fm) {
      if (!fence) fence = fm[1][0];
      else if (fm[1][0] === fence) fence = null;
      continue;
    }
    if (fence) continue;
    lines[i] = line.split(/(`+[^`]*`+)/g).map((part, idx) => (idx % 2 === 1 ? part : rewriteSegment(part))).join('');
  }
  return lines.join('');
}

// Émet « change » ({ changes: [{ path, kind, version?, deleted? }], author, revision }) à chaque modification vue :
// par l'API, le MCP, l'appli ou directement dans le dossier de l'hôte (modification en direct sur les autres appareils).
export class NoteStore extends EventEmitter {
  constructor(root, { git = null, attachmentsDir = 'attachments', maxImageBytes = 10 * 1024 * 1024, maxFileBytes = 25 * 1024 * 1024, log = console } = {}) {
    super();
    this.setMaxListeners(0);
    this.root = path.resolve(root);
    this.git = git;
    this.attachmentsDir = attachmentsDir;
    this.maxImageBytes = maxImageBytes;
    this.maxFileBytes = maxFileBytes;
    this.log = log;
    this.notes = new Map(); // chemin -> métadonnées
    this.files = new Map(); // chemin -> { size, mtimeMs } pour les fichiers non .md (images…)
    this.cache = new Map(); // chemin -> { mtimeMs, size, meta }
    this._noteIdx = null;
    this._fileIdx = null;
    this.revision = 0;
    this.lastScan = 0;
    this.dirty = true;
    this.lock = Promise.resolve();
    this._pathLocks = new Map();
    this._folderLocks = new Map();
    this.watcher = null;
  }

  async init() {
    await fs.mkdir(this.root, { recursive: true });
    await fs.mkdir(path.join(this.root, APP_DIR), { recursive: true });
    await this.scan(true);
    try {
      // Les modifications faites directement dans le dossier de l'hôte sont vues tout de suite.
      this.watcher = fssync.watch(this.root, { recursive: true }, (_evt, file) => {
        if (file && String(file).split(path.sep).some((p) => p.startsWith('.'))) return;
        this.dirty = true;
        // quelqu'un écoute les changements (appli ouverte) : on rescane vite pour le prévenir
        if (this.listenerCount('change')) {
          clearTimeout(this._watchTimer);
          this._watchTimer = setTimeout(() => this.scan().catch(() => {}), 400);
          this._watchTimer.unref?.();
        }
      });
      this.watcher.on('error', () => { this.watcher = null; });
    } catch {
      this.watcher = null; // pas grave : on rescane régulièrement
    }
  }

  close() { this.watcher?.close(); clearTimeout(this._watchTimer); this.emit('closing'); }

  // ---------- index ----------

  async ensureFresh() {
    const age = Date.now() - this.lastScan;
    if (this.dirty || age > (this.watcher ? 15000 : 2000)) await this.scan();
  }

  async scan(force = false) {
    if (this._scanning) return this._scanning;
    this._scanning = (async () => {
      const startRev = this.revision;
      this.dirty = false;
      const seenNotes = new Map();
      const seenFiles = new Map();
      const seenCache = new Map();
      const walk = async (dirAbs, rel) => {
        let entries;
        try { entries = await fs.readdir(dirAbs, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
          if (e.name.startsWith('.') || e.name === 'node_modules') continue;
          const relPath = rel ? `${rel}/${e.name}` : e.name;
          const abs = path.join(dirAbs, e.name);
          if (e.isDirectory()) { await walk(abs, relPath); continue; }
          if (!e.isFile()) continue;
          let st;
          try { st = await fs.stat(abs); } catch { continue; }
          if (e.name.toLowerCase().endsWith(NOTE_EXT)) {
            const cached = this.cache.get(relPath);
            if (!force && cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
              seenCache.set(relPath, cached);
              seenNotes.set(relPath, cached.meta);
              continue;
            }
            const content = await fs.readFile(abs, 'utf8').catch(() => null);
            if (content == null) continue;
            const meta = this.buildMeta(relPath, content, st);
            seenCache.set(relPath, { mtimeMs: st.mtimeMs, size: st.size, meta });
            seenNotes.set(relPath, meta);
          } else {
            seenFiles.set(relPath, { size: st.size, mtimeMs: st.mtimeMs });
          }
        }
      };
      await walk(this.root, '');
      if (this.revision !== startRev) {
        this.dirty = true;
        return;
      }
      this.cache = seenCache;
      const changes = [];
      if (this.lastScan) {
        for (const [k, v] of seenNotes) if (this.notes.get(k) !== v && this.notes.get(k)?.version !== v.version) changes.push({ path: k, kind: 'note', version: v.version });
        for (const k of this.notes.keys()) if (!seenNotes.has(k)) changes.push({ path: k, kind: 'note', deleted: true });
        for (const [k, v] of seenFiles) { const o = this.files.get(k); if (!o || o.mtimeMs !== v.mtimeMs || o.size !== v.size) changes.push({ path: k, kind: 'file' }); }
        for (const k of this.files.keys()) if (!seenFiles.has(k)) changes.push({ path: k, kind: 'file', deleted: true });
      }
      const changed = seenNotes.size !== this.notes.size || [...seenNotes].some(([k, v]) => this.notes.get(k) !== v)
        || seenFiles.size !== this.files.size || changes.length > 0;
      const prevNotes = this.notes;
      const prevFiles = this.files;
      this.notes = seenNotes;
      this.files = seenFiles;
      if (changed) {
        this.revision++; this._noteIdx = null; this._fileIdx = null; this._linkCache = null;
        const touched = changes.filter((c) => c.kind === 'note');
        if (!this.lastScan || touched.length > 200) this._searchIdx = null;
        else for (const c of touched) this._updateSearch(c.path, prevNotes.get(c.path), seenNotes.get(c.path));
      }
      this.lastScan = Date.now();
      if (changes.length) this._emitScanEmbeds(changes, prevNotes, prevFiles, this._author);
      if (changes.length) {
        const author = this._author || null;
        const authorPaths = this._authorPaths;
        this._author = null;
        this._authorPaths = null;
        if (author && authorPaths) {
          const own = changes.filter((c) => authorPaths.has(c.path));
          const other = changes.filter((c) => !authorPaths.has(c.path));
          if (other.length) {
            try { this.emit('change', { changes: other, author: null, revision: this.revision }); } catch (e) { this.log.warn?.(`change: ${e.message}`); }
          }
          if (own.length) {
            try { this.emit('change', { changes: own, author, revision: this.revision }); } catch (e) { this.log.warn?.(`change: ${e.message}`); }
          }
        } else {
          try { this.emit('change', { changes, author, revision: this.revision }); } catch (e) { this.log.warn?.(`change: ${e.message}`); }
        }
      }
    })().finally(() => { this._scanning = null; });
    return this._scanning;
  }

  buildMeta(relPath, content, st) {
    const a = analyzeNote(content, baseName(relPath));
    return {
      path: relPath,
      name: baseName(relPath),
      folder: dirName(relPath),
      title: a.title,
      tags: a.tags,
      frontmatter: a.frontmatter,
      rawLinks: [...a.wikilinks, ...a.mdlinks.map((l) => ({ ...l, md: true }))],
      size: st?.size ?? Buffer.byteLength(content),
      mtime: new Date(st?.mtimeMs ?? Date.now()).toISOString(),
      version: versionOf(content),
      _text: content.length <= 200000 ? content : content.slice(0, 200000),
    };
  }

  _noteIndex() {
    if (!this._noteIdx) this._noteIdx = buildPathIndex(this.notes);
    return this._noteIdx;
  }

  _fileIndex() {
    if (!this._fileIdx) this._fileIdx = buildPathIndex(this.files);
    return this._fileIdx;
  }

  // Résout la cible d'un lien vers un chemin de note (ou de fichier) existant.
  resolveLink(target, fromPath = '') {
    const t = target.replace(/\\/g, '/').trim();
    if (!t) return null;
    const lower = t.toLowerCase();
    const isFile = /\.[a-z0-9]{2,5}$/i.test(t) && !lower.endsWith(NOTE_EXT);
    const pool = isFile ? this.files : this.notes;
    const withExt = isFile || lower.endsWith(NOTE_EXT) ? t : t + NOTE_EXT;
    const fromDir = dirName(fromPath);
    const candidates = [];
    if (t.includes('/')) {
      candidates.push(path.posix.normalize(path.posix.join(fromDir, withExt)).replace(/^\/+/, ''));
      candidates.push(withExt.replace(/^\/+/, ''));
    } else {
      candidates.push(fromDir ? `${fromDir}/${withExt}` : withExt);
    }
    for (const c of candidates) if (pool.has(c)) return c;
    const idx = isFile ? this._fileIndex() : this._noteIndex();
    for (const c of candidates) {
      const hit = idx.byLowerPath.get(c.toLowerCase());
      if (hit) return hit;
    }
    // par nom de fichier, partout dans le coffre (comme Obsidian) ; le plus court chemin gagne
    const wanted = (withExt.includes('/') ? withExt.slice(withExt.lastIndexOf('/') + 1) : withExt).toLowerCase();
    return idx.byLowerName.get(wanted) || null;
  }

  linkIndex() {
    if (this._linkCache) return this._linkCache;
    const outgoing = new Map();
    const incoming = new Map();
    const unresolved = new Map();
    const embeds = new Map();
    for (const [p, meta] of this.notes) {
      const outs = new Set();
      const emb = new Set();
      for (const l of meta.rawLinks) {
        const r = this.resolveLink(l.target, p);
        if (r && this.notes.has(r)) {
          if (r !== p) outs.add(r);
        } else if (r && this.files.has(r)) {
          emb.add(r);
        } else if (!l.md && !/\.[a-z0-9]{2,5}$/i.test(l.target)) {
          const key = l.target;
          if (!unresolved.has(key)) unresolved.set(key, new Set());
          unresolved.get(key).add(p);
        }
      }
      outgoing.set(p, outs);
      embeds.set(p, emb);
      for (const o of outs) {
        if (!incoming.has(o)) incoming.set(o, new Set());
        incoming.get(o).add(p);
      }
    }
    this._linkCache = { outgoing, incoming, unresolved, embeds };
    return this._linkCache;
  }

  publicMeta(meta, { withLinks = false } = {}) {
    const out = {
      path: meta.path, name: meta.name, folder: meta.folder, title: meta.title, tags: meta.tags,
      size: meta.size, mtime: meta.mtime, version: meta.version,
    };
    if (withLinks) {
      const li = this.linkIndex();
      out.links = [...(li.outgoing.get(meta.path) || [])].sort();
      out.backlinks = [...(li.incoming.get(meta.path) || [])].sort();
      out.attachments = [...(li.embeds.get(meta.path) || [])].sort();
      out.frontmatter = meta.frontmatter;
    }
    return out;
  }

  // ---------- lecture ----------

  async list({ folder = null, tag = null } = {}) {
    await this.ensureFresh();
    let arr = [...this.notes.values()];
    if (folder != null && folder !== '') {
      const f = cleanRelPath(folder);
      arr = arr.filter((n) => n.folder === f || n.folder.startsWith(f + '/'));
    }
    if (tag) {
      const t = String(tag).replace(/^#/, '').toLowerCase();
      arr = arr.filter((n) => n.tags.some((x) => x.toLowerCase() === t || x.toLowerCase().startsWith(t + '/')));
    }
    return arr.sort((a, b) => a.path.localeCompare(b.path, 'fr')).map((m) => this.publicMeta(m));
  }

  async folders() {
    await this.ensureFresh();
    const set = new Set();
    const walk = async (dirAbs, rel) => {
      const entries = await fs.readdir(dirAbs, { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
        const r = rel ? `${rel}/${e.name}` : e.name;
        set.add(r);
        await walk(path.join(dirAbs, e.name), r);
      }
    };
    await walk(this.root, '');
    return [...set].sort((a, b) => a.localeCompare(b, 'fr'));
  }

  async tags() {
    await this.ensureFresh();
    const counts = new Map();
    for (const n of this.notes.values()) for (const t of n.tags) counts.set(t, (counts.get(t) || 0) + 1);
    return [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'fr'));
  }

  async findPath(input) {
    await this.ensureFresh();
    const p = notePath(input);
    if (this.notes.has(p)) return p;
    // tolère un nom de note sans dossier ([[Ma note]])
    const r = this.resolveLink(input.replace(/\.md$/i, ''), '');
    if (r && this.notes.has(r)) return r;
    return null;
  }

  async get(input) {
    const p = await this.findPath(input);
    if (!p) throw notFound(`Note introuvable : ${input}`, 'note_not_found');
    const abs = resolveInside(this.root, p);
    const startRev = this.revision;
    const content = await fs.readFile(abs, 'utf8').catch(() => null);
    if (content == null) throw notFound(`Note introuvable : ${input}`, 'note_not_found');
    const st = await fs.stat(abs);
    let meta = this.notes.get(p);
    if (!meta || meta.version !== versionOf(content)) {
      // modifiée directement sur le disque ; si une écriture de l'appli est passée pendant la lecture, l'index est déjà plus récent
      if (this.revision === startRev) meta = this._applyNoteMeta(p, content, st, null);
      else meta = this.buildMeta(p, content, st);
    }
    return { ...this.publicMeta(meta, { withLinks: true }), content };
  }

  async backlinks(input) {
    const p = await this.findPath(input);
    if (!p) throw notFound(`Note introuvable : ${input}`, 'note_not_found');
    const li = this.linkIndex();
    return [...(li.incoming.get(p) || [])].sort().map((b) => {
      const meta = this.notes.get(b);
      return { ...this.publicMeta(meta), context: this.linkContext(meta, p) };
    });
  }

  linkContext(meta, targetPath) {
    const name = baseName(targetPath).toLowerCase();
    const line = meta._text.split('\n').find((l) => l.toLowerCase().includes(`[[${name}`) || l.toLowerCase().includes(encodeURI(path.posix.basename(targetPath)).toLowerCase()) || l.toLowerCase().includes(path.posix.basename(targetPath).toLowerCase()));
    return line ? line.trim().slice(0, 240) : null;
  }

  async graph({ center = null, depth = 2, includeUnresolved = true, includeTags = false } = {}) {
    await this.ensureFresh();
    const li = this.linkIndex();
    let keep = null;
    if (center) {
      const c = await this.findPath(center);
      if (!c) throw notFound(`Note introuvable : ${center}`, 'note_not_found');
      keep = new Set([c]);
      let frontier = [c];
      for (let d = 0; d < Math.max(1, Math.min(depth, 5)); d++) {
        const next = [];
        for (const n of frontier) {
          for (const x of [...(li.outgoing.get(n) || []), ...(li.incoming.get(n) || [])]) {
            if (!keep.has(x)) { keep.add(x); next.push(x); }
          }
        }
        frontier = next;
      }
    }
    const nodes = [];
    const links = [];
    for (const [p, meta] of this.notes) {
      if (keep && !keep.has(p)) continue;
      nodes.push({
        id: p, title: meta.title, folder: meta.folder, tags: meta.tags, type: 'note',
        degree: (li.outgoing.get(p)?.size || 0) + (li.incoming.get(p)?.size || 0),
      });
      for (const o of li.outgoing.get(p) || []) if (!keep || keep.has(o)) links.push({ source: p, target: o });
    }
    if (includeUnresolved) {
      for (const [target, froms] of li.unresolved) {
        const fs2 = [...froms].filter((f) => !keep || keep.has(f));
        if (!fs2.length) continue;
        const id = `missing:${target}`;
        nodes.push({ id, title: target, folder: '', tags: [], type: 'missing', degree: fs2.length });
        for (const f of fs2) links.push({ source: f, target: id });
      }
    }
    if (includeTags) {
      const tagSet = new Set();
      for (const n of nodes) if (n.type === 'note') for (const t of n.tags) {
        tagSet.add(t);
        links.push({ source: n.id, target: `tag:${t}`, kind: 'tag' });
      }
      for (const t of tagSet) nodes.push({ id: `tag:${t}`, title: `#${t}`, folder: '', tags: [], type: 'tag', degree: 0 });
    }
    return { revision: this.revision, nodes, links };
  }

  searchIndex() {
    if (this._searchIdx) return this._searchIdx;
    const byToken = new Map();
    const metaNorm = new Map();
    for (const [p, meta] of this.notes) {
      metaNorm.set(p, {
        title: normSearch(meta.title),
        path: normSearch(meta.path),
        tags: normSearch(meta.tags.join(' ')),
      });
      for (const [tok, count] of countTokens(meta._text)) {
        let posting = byToken.get(tok);
        if (!posting) { posting = new Map(); byToken.set(tok, posting); }
        posting.set(p, count);
      }
    }
    this._searchIdx = { byToken, metaNorm };
    return this._searchIdx;
  }

  // Une seule note a changé : on remplace ses mots dans l'index au lieu de tout refaire.
  _updateSearch(p, before, after) {
    const idx = this._searchIdx;
    if (!idx) return;
    if (before) {
      for (const tok of countTokens(before._text).keys()) {
        const posting = idx.byToken.get(tok);
        if (!posting) continue;
        posting.delete(p);
        if (!posting.size) idx.byToken.delete(tok);
      }
    }
    if (!after) { idx.metaNorm.delete(p); return; }
    idx.metaNorm.set(p, { title: normSearch(after.title), path: normSearch(after.path), tags: normSearch(after.tags.join(' ')) });
    for (const [tok, count] of countTokens(after._text)) {
      let posting = idx.byToken.get(tok);
      if (!posting) { posting = new Map(); idx.byToken.set(tok, posting); }
      posting.set(p, count);
    }
  }

  async search(query, { limit = 20, tag = null, folder = null } = {}) {
    await this.ensureFresh();
    const q = String(query || '').trim().toLowerCase();
    if (!q) return [];
    const terms = q.split(/\s+/).filter(Boolean).slice(0, 12);
    const normQ = normSearch(q);
    const nterms = terms.map(normSearch);
    const tagNorm = tag ? String(tag).replace(/^#/, '').toLowerCase() : null;
    const { byToken, metaNorm } = this.searchIndex();
    const isSimpleWord = (t) => /^[\p{L}\p{N}_]+$/u.test(t);

    // Score par terme depuis l'index inversé (exact + sous-chaîne sur les clés uniques du vocabulaire).
    const termHits = nterms.map((t) => {
      if (!isSimpleWord(t)) return null;
      const counts = new Map();
      const exact = byToken.get(t);
      if (exact) {
        for (const [p, c] of exact) counts.set(p, c);
      }
      for (const [tok, posting] of byToken) {
        if (tok === t || !tok.includes(t)) continue;
        for (const [p, c] of posting) {
          const prev = counts.get(p) || 0;
          if (prev < 10) counts.set(p, prev + c);
        }
      }
      return counts;
    });

    const results = [];
    for (const [relPath, meta] of this.notes) {
      if (tagNorm && !meta.tags.some((t) => t.toLowerCase() === tagNorm)) continue;
      if (folder && !(meta.folder === folder || meta.folder.startsWith(folder + '/'))) continue;
      const mn = metaNorm.get(relPath) || { title: normSearch(meta.title), path: normSearch(meta.path), tags: normSearch(meta.tags.join(' ')) };
      let score = 0;
      let all = true;
      let lazyText = null;
      for (let i = 0; i < nterms.length; i++) {
        const t = nterms[i];
        let s = 0;
        if (mn.title.includes(t)) s += 10;
        if (mn.path.includes(t)) s += 4;
        if (mn.tags.includes(t)) s += 6;
        const hits = termHits[i];
        if (hits) {
          const c = hits.get(relPath) || 0;
          if (c) s += Math.min(c, 10);
        } else {
          if (lazyText === null) lazyText = normSearch(meta._text);
          let idx = -1, count = 0;
          while ((idx = lazyText.indexOf(t, idx + 1)) !== -1 && count < 50) count++;
          s += Math.min(count, 10);
        }
        if (!s) { all = false; break; }
        score += s;
      }
      if (!all) continue;
      if (mn.title === normQ) score += 20;
      results.push({ meta, score });
    }
    const max = Math.max(1, Math.min(limit, 200));
    results.sort((a, b) => b.score - a.score || a.meta.path.localeCompare(b.meta.path));
    return results.slice(0, max).map(({ meta, score }) => {
      const text = normSearch(meta._text);
      const first = text.indexOf(nterms[0]);
      const start = Math.max(0, first - 80);
      const snippet = meta._text.slice(start, start + 220).replace(/\s+/g, ' ').trim();
      return { ...this.publicMeta(meta), score, snippet: (start > 0 ? '…' : '') + snippet };
    });
  }

  // ---------- écriture (une à la fois) ----------

  withLock(fn) {
    const run = this.lock.then(fn, fn);
    this.lock = run.catch(() => {});
    return run;
  }

  _overlapsFolder(a, b) {
    return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
  }

  _matchingFolderLocks(keys) {
    const blocking = [];
    for (const [folder, promise] of this._folderLocks) {
      if (keys.some((k) => k === folder || k.startsWith(`${folder}/`))) blocking.push(promise);
    }
    return blocking;
  }

  _withPathLock(p, fn) {
    return this._withPathLocks([p], fn);
  }

  async _withPathLocks(keys, fn) {
    const uniq = [...new Set(keys)].sort();
    if (!uniq.length) return fn();
    for (;;) {
      const blocking = this._matchingFolderLocks(uniq);
      if (!blocking.length) break;
      await Promise.all(blocking);
    }
    const prevs = uniq.map((k) => this._pathLocks.get(k) || Promise.resolve());
    const run = (prevs.length === 1 ? prevs[0] : Promise.all(prevs)).then(fn, fn);
    const tail = run.catch(() => {});
    for (const k of uniq) this._pathLocks.set(k, tail);
    tail.finally(() => {
      for (const k of uniq) {
        if (this._pathLocks.get(k) === tail) this._pathLocks.delete(k);
      }
    });
    return run;
  }

  async _withFolderLock(rel, fn) {
    for (;;) {
      const blocking = [];
      for (const [folder, promise] of this._folderLocks) {
        if (this._overlapsFolder(rel, folder)) blocking.push(promise);
      }
      if (!blocking.length) break;
      await Promise.all(blocking);
    }
    let release;
    const barrier = new Promise((r) => { release = r; });
    this._folderLocks.set(rel, barrier);
    try {
      return await fn();
    } finally {
      if (this._folderLocks.get(rel) === barrier) this._folderLocks.delete(rel);
      release();
    }
  }

  async _drainPathLocks(prefix) {
    const slash = `${prefix}/`;
    for (;;) {
      const pending = [];
      for (const [k, p] of this._pathLocks) {
        if (k === prefix || k.startsWith(slash)) pending.push(p);
      }
      if (!pending.length) return;
      await Promise.all(pending);
    }
  }

  async _collectFolderFiles(abs, rel) {
    const set = new Set();
    const prefix = `${rel}/`;
    for (const k of this.notes.keys()) if (k.startsWith(prefix)) set.add(k);
    for (const k of this.files.keys()) if (k.startsWith(prefix)) set.add(k);
    const walk = async (dirAbs, curRel) => {
      const entries = await fs.readdir(dirAbs, { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        if (e.name.startsWith('.') || e.name === 'node_modules') continue;
        const childRel = `${curRel}/${e.name}`;
        const childAbs = path.join(dirAbs, e.name);
        if (e.isDirectory()) await walk(childAbs, childRel);
        else if (e.isFile() || e.isSymbolicLink()) set.add(childRel);
      }
    };
    await walk(abs, rel);
    return [...set].sort();
  }

  async atomicWrite(abs, data) {
    await fs.mkdir(path.dirname(abs), { recursive: true });
    const tmp = path.join(path.dirname(abs), `.${path.basename(abs)}.${process.pid}.${Date.now()}.tmp`);
    await fs.writeFile(tmp, data);
    await fs.rename(tmp, abs);
  }

  _emitChange(changes, author) {
    if (!changes.length) return;
    try { this.emit('change', { changes, author: author || null, revision: this.revision }); } catch (e) { this.log.warn?.(`change: ${e.message}`); }
  }

  async _commit(commit) {
    if (this.git && commit) await this.git.commitAll(commit.message, commit.author, commit.paths ?? null);
  }

  // « embeds » : images nouvellement affichées par une note ; « file-added » : fichier nouveau.
  // Les partages s'en servent pour montrer les images ajoutées par le propriétaire, jamais celles d'un visiteur.
  _emitEmbeds(p, before, after, { author = null, from = null, visitor = isVisitor(author) } = {}) {
    const known = new Set(embedTargets(before));
    const targets = embedTargets(after).filter((t) => !known.has(t));
    if (targets.length) this.emit('embeds', { path: p, from, targets, visitor });
  }

  _emitScanEmbeds(changes, prevNotes, prevFiles, author) {
    const gone = new Map();
    for (const c of changes) if (c.kind === 'note' && c.deleted) gone.set(prevNotes.get(c.path).version, c.path);
    for (const c of changes) {
      if (c.deleted) continue;
      if (c.kind === 'file') { if (!prevFiles.has(c.path)) this.emit('file-added', { path: c.path }); continue; }
      const before = prevNotes.get(c.path);
      this._emitEmbeds(c.path, before, this.notes.get(c.path), { author, from: before ? null : gone.get(c.version) || null });
    }
  }

  _applyNoteMeta(p, content, st, author) {
    const before = this.notes.get(p);
    const had = !!before;
    const meta = this.buildMeta(p, content, st);
    this.notes.set(p, meta);
    this.cache.set(p, { mtimeMs: st.mtimeMs, size: st.size, meta });
    if (!had) this._noteIdx = null;
    this._linkCache = null;
    this._updateSearch(p, before, meta);
    this.revision++;
    this._emitEmbeds(p, before, meta, { author });
    this._emitChange([{ path: p, kind: 'note', version: meta.version }], author);
    return meta;
  }

  _applyFileMeta(p, st, author) {
    const had = this.files.has(p);
    this.files.set(p, { size: st.size, mtimeMs: st.mtimeMs });
    if (!had) this._fileIdx = null;
    this._linkCache = null;
    this.revision++;
    if (!had) this.emit('file-added', { path: p });
    this._emitChange([{ path: p, kind: 'file' }], author);
  }

  _applyRemoved(p, kind, author) {
    if (kind === 'note') {
      this._updateSearch(p, this.notes.get(p), null);
      this.notes.delete(p);
      this.cache.delete(p);
      this._noteIdx = null;
    } else {
      this.files.delete(p);
      this._fileIdx = null;
    }
    this._linkCache = null;
    this.revision++;
    this._emitChange([{ path: p, kind, deleted: true }], author);
    this.emit('deleted', { path: p, kind });
  }

  async afterWrite(_message, author, paths = null) {
    this.revision++;
    this.dirty = true;
    while (this._scanning) await this._scanning;
    const authorPaths = paths ? new Set(paths) : null;
    this._author = author;
    this._authorPaths = authorPaths;
    try {
      await this.scan();
      if (this.dirty) await this.scan();
    } finally {
      if (this._author === author && this._authorPaths === authorPaths) {
        this._author = null;
        this._authorPaths = null;
      }
    }
  }

  // Applique un modèle de structure : crée les dossiers et les notes qui manquent, ne remplace rien.
  // Dossiers vides (explorateur) : créer, et supprimer seulement s'il est vide.
  async createFolder(input) {
    const rel = cleanRelPath(input);
    return this.withLock(async () => {
      const abs = resolveInside(this.root, rel);
      const st = await fs.stat(abs).catch(() => null);
      if (st && !st.isDirectory()) throw new HttpError(409, 'exists', `« ${rel} » existe déjà (c'est un fichier).`);
      if (!st) await fs.mkdir(abs, { recursive: true });
      return { path: rel, created: !st };
    });
  }

  // Un dossier vide est supprimé ; un dossier plein part entier à la corbeille seulement avec { all: true }.
  async removeFolder(input, { author = 'web', all = false } = {}) {
    const rel = cleanRelPath(input);
    return this._withFolderLock(rel, async () => {
      await this._drainPathLocks(rel);
      const { result, commit } = await this.withLock(async () => {
        const abs = resolveInside(this.root, rel);
        const st = await fs.stat(abs).catch(() => null);
        if (!st?.isDirectory()) throw new HttpError(404, 'not_found', `Dossier introuvable : ${rel}`);
        const entries = (await fs.readdir(abs)).filter((n) => !n.startsWith('.'));
        if (!entries.length) {
          await fs.rm(abs, { recursive: true, force: true });
          this.dirty = true;
          this.emit('deleted', { path: rel, kind: 'folder' });
          return { result: { path: rel, deleted: true }, commit: null };
        }
        if (!all) throw new HttpError(409, 'folder_not_empty', 'Ce dossier n\'est pas vide : supprime ou déplace d\'abord ce qu\'il contient.');
        const deletedPaths = await this._collectFolderFiles(abs, rel);
        const trashed = await this.toTrash(rel, abs, { author, folder: true });
        await this.afterWrite(`Supprime le dossier ${rel} (corbeille)`, author, deletedPaths);
        this.emit('deleted', { path: rel, kind: 'folder' });
        return {
          result: { path: rel, deleted: true, trashId: trashed.id },
          commit: deletedPaths.length
            ? { message: `Supprime le dossier ${rel} (corbeille)`, author, paths: deletedPaths }
            : null,
        };
      });
      await this._commit(commit);
      return result;
    });
  }

  // ---------- corbeille ----------
  // Chaque élément supprimé va dans .agent-base-memory/trash/<id>/ (le fichier ou dossier + meta.json).
  // Restauration à l'ancien chemin (ou « nom (2) » s'il est repris), vidée au bout de TRASH_DAYS jours.
  get trashDir() { return path.join(this.root, APP_DIR, 'trash'); }

  async toTrash(rel, abs, { author = 'web', folder = false } = {}) {
    const id = `${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`;
    const dir = path.join(this.trashDir, id);
    this._trashBytes = null;
    await fs.mkdir(dir, { recursive: true });
    let size = 0, count = 0;
    if (folder) {
      const walk = async (d) => {
        for (const e of await fs.readdir(d, { withFileTypes: true }).catch(() => [])) {
          const a = path.join(d, e.name);
          if (e.isDirectory()) await walk(a);
          else if (e.isFile()) { count++; size += (await fs.stat(a).catch(() => ({ size: 0 }))).size; }
        }
      };
      await walk(abs);
    } else {
      size = (await fs.stat(abs).catch(() => ({ size: 0 }))).size; count = 1;
    }
    const name = path.basename(abs);
    const payloadDir = path.join(dir, 'payload');
    await fs.mkdir(payloadDir, { recursive: true });
    try {
      await fs.rename(abs, path.join(payloadDir, name));
    } catch (e) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
      throw e;
    }
    const meta = { id, path: rel, name, payload: 'payload', type: folder ? 'folder' : 'file', kind: folder ? 'folder' : fileKind(rel), size, count, deletedAt: new Date().toISOString(), author };
    await fs.writeFile(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
    return meta;
  }

  async trashList() {
    const ids = await fs.readdir(this.trashDir).catch(() => []);
    const out = [];
    for (const id of ids) {
      const m = await fs.readFile(path.join(this.trashDir, id, 'meta.json'), 'utf8').then(JSON.parse).catch(() => null);
      if (m && m.id === id) out.push(m);
    }
    return out.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  }

  trashEntry(id) {
    if (!/^[a-z0-9]{6,40}$/.test(String(id || ''))) throw notFound('Élément introuvable dans la corbeille.', 'trash_not_found');
    return path.join(this.trashDir, id);
  }

  async trashRestore(id, { author = 'web' } = {}) { this._trashBytes = null;
    const dir = this.trashEntry(id);
    const { result, commit } = await this.withLock(async () => {
      const meta = await fs.readFile(path.join(dir, 'meta.json'), 'utf8').then(JSON.parse).catch(() => null);
      if (!meta) throw notFound('Élément introuvable dans la corbeille.', 'trash_not_found');
      await this.assertSpace(meta.size || 0, meta.size || 0); // v0.20 : la corbeille compte déjà dans la place prise
      const itemName = path.basename(String(meta.name || ''));
      if (!itemName || itemName === '.' || itemName === '..' || (meta.payload !== 'payload' && itemName === 'meta.json')) {
        throw notFound('Élément introuvable dans la corbeille.', 'trash_not_found');
      }
      const src = meta.payload === 'payload'
        ? path.join(dir, 'payload', itemName)
        : path.join(dir, itemName);
      if (!(await fs.stat(src).catch(() => null))) throw notFound('Élément introuvable dans la corbeille.', 'trash_not_found');
      // chemin libre : l'ancien, sinon « nom (2).ext », « nom (3).ext »…
      const rel0 = cleanRelPath(meta.path);
      const ext = meta.type === 'folder' ? '' : path.posix.extname(rel0);
      const stem = ext ? rel0.slice(0, -ext.length) : rel0;
      let rel = rel0;
      for (let n = 2; await fs.stat(resolveInside(this.root, rel)).catch(() => null); n++) rel = `${stem} (${n})${ext}`;
      const dest = resolveInside(this.root, rel);
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.rename(src, dest);
      await fs.rm(dir, { recursive: true, force: true });
      await this.afterWrite(`Restaure ${rel} depuis la corbeille`, author, meta.type === 'file' ? [rel] : null);
      return { result: { id, path: rel, type: meta.type, renamed: rel !== rel0 }, commit: { message: `Restaure ${rel} depuis la corbeille`, author, paths: null } };
    });
    await this._commit(commit);
    return result;
  }

  async trashDelete(id) { this._trashBytes = null;
    const dir = this.trashEntry(id);
    const st = await fs.stat(dir).catch(() => null);
    if (!st) throw notFound('Élément introuvable dans la corbeille.', 'trash_not_found');
    await fs.rm(dir, { recursive: true, force: true });
    return { id, deleted: true };
  }

  async trashEmpty({ olderThanDays = 0 } = {}) { this._trashBytes = null;
    const limit = Date.now() - olderThanDays * 86400000;
    let removed = 0;
    for (const m of await this.trashList()) {
      if (olderThanDays && Date.parse(m.deletedAt) > limit) continue;
      this._trashBytes = null;
      await fs.rm(path.join(this.trashDir, m.id), { recursive: true, force: true });
      removed++;
    }
    return { removed };
  }

  async applyTemplate({ folders = [], files = {} }, { author = 'web', name = 'modèle' } = {}) {
    const { result, commit } = await this.withLock(async () => {
      const created = { folders: [], files: [], skipped: [] };
      for (const f of folders) {
        const rel = cleanRelPath(f);
        const abs = resolveInside(this.root, rel);
        const exists = await fs.stat(abs).then((st) => st.isDirectory(), () => false);
        if (!exists) { await fs.mkdir(abs, { recursive: true }); created.folders.push(rel); }
      }
      for (const [f, content] of Object.entries(files)) {
        const rel = notePath(f);
        const abs = resolveInside(this.root, rel);
        const exists = await fs.stat(abs).then(() => true, () => false);
        if (exists) { created.skipped.push(rel); continue; }
        await this.atomicWrite(abs, content);
        created.files.push(rel);
      }
      let c = null;
      if (created.files.length || created.folders.length) {
        await this.afterWrite(`Applique le modèle ${name}`, author, created.files);
        c = { message: `Applique le modèle ${name}`, author, paths: null };
      }
      return { result: created, commit: c };
    });
    await this._commit(commit);
    return result;
  }

  // mode : 'create' (échoue si existe), 'update' (échoue si absente), 'upsert'
  async write(input, content, { mode = 'upsert', expectedVersion = null, requireVersion = false, author = 'web' } = {}) {
    if (typeof content !== 'string') throw badRequest('Contenu manquant (texte attendu)');
    if (Buffer.byteLength(content) > 5 * 1024 * 1024) throw badRequest('Note trop grosse (5 Mo max)', 'too_large');
    const p = notePath(input);
    return this._withPathLock(p, async () => {
      const { result, commit } = await this.withLock(async () => {
        const abs = resolveInside(this.root, p);
        const existing = await fs.readFile(abs, 'utf8').catch(() => null);
        if (mode === 'create' && existing != null) throw conflict(`La note existe déjà : ${p}`, { currentVersion: versionOf(existing) });
        if (mode === 'update' && existing == null) throw notFound(`Note introuvable : ${p}`, 'note_not_found');
        if (expectedVersion && existing != null && versionOf(existing) !== expectedVersion) {
          throw conflict('La note a été modifiée entre-temps (par un autre agent ou à la main). Relis-la puis réessaie.', { currentVersion: versionOf(existing) });
        }
        if (expectedVersion && existing == null) throw conflict('La note n\'existe plus.', { currentVersion: null });
        if (requireVersion && !expectedVersion && existing != null && existing !== content) throw versionRequired(p, existing);
        await this.assertSpace(Buffer.byteLength(content), existing == null ? 0 : Buffer.byteLength(existing));
        if (existing === content) return { result: { ...this.publicMeta(this.buildMeta(p, content, null)), revision: this.revision, created: false, changed: false }, commit: null };
        // annoncé avant l'écriture : une lecture du disque au même moment ne doit pas l'attribuer au propriétaire
        if (isVisitor(author)) this._emitEmbeds(p, existing == null ? null : this.buildMeta(p, existing, null), this.buildMeta(p, content, null), { author });
        await this.atomicWrite(abs, content);
        const st = await fs.stat(abs);
        const meta = this._applyNoteMeta(p, content, st, author);
        return {
          result: { ...this.publicMeta(meta), revision: this.revision, created: existing == null, changed: true },
          commit: { message: `${existing == null ? 'Crée' : 'Modifie'} ${p}`, author, paths: [p] },
        };
      });
      await this._commit(commit);
      return result;
    });
  }

  async append(input, text, { author = 'web', heading = null } = {}) {
    if (typeof text !== 'string' || !text) throw badRequest('Texte à ajouter manquant');
    const p = (await this.findPath(input)) || notePath(input);
    return this._withPathLock(p, async () => {
      const { result, commit } = await this.withLock(async () => {
        const abs = resolveInside(this.root, p);
        let existing = await fs.readFile(abs, 'utf8').catch(() => null);
        let next;
        if (existing == null) {
          next = (heading ? `## ${heading}\n\n` : '') + text.replace(/\s*$/, '\n');
        } else {
          const sep = existing.endsWith('\n\n') ? '' : existing.endsWith('\n') ? '\n' : '\n\n';
          next = existing + sep + (heading ? `## ${heading}\n\n` : '') + text.replace(/\s*$/, '\n');
        }
        await this.assertSpace(Buffer.byteLength(next), existing == null ? 0 : Buffer.byteLength(existing));
        await this.atomicWrite(abs, next);
        const st = await fs.stat(abs);
        const meta = this._applyNoteMeta(p, next, st, author);
        return {
          result: { ...this.publicMeta(meta), revision: this.revision, created: existing == null },
          commit: { message: `Complète ${p}`, author, paths: [p] },
        };
      });
      await this._commit(commit);
      return result;
    });
  }

  async remove(input, { author = 'web', expectedVersion = null } = {}) {
    const p = await this.findPath(input);
    if (!p) throw notFound(`Note introuvable : ${input}`, 'note_not_found');
    return this._withPathLock(p, async () => {
      const { result, commit } = await this.withLock(async () => {
        const abs = resolveInside(this.root, p);
        if (expectedVersion) {
          const cur = await fs.readFile(abs, 'utf8').catch(() => null);
          if (cur != null && versionOf(cur) !== expectedVersion) throw conflict('La note a changé, suppression annulée.', { currentVersion: versionOf(cur) });
        }
        const trashed = await this.toTrash(p, abs, { author });
        // supprime les dossiers devenus vides
        let dir = path.dirname(abs);
        while (dir.startsWith(this.root + path.sep)) {
          const left = await fs.readdir(dir).catch(() => ['x']);
          if (left.length) break;
          await fs.rmdir(dir).catch(() => {});
          dir = path.dirname(dir);
        }
        this._applyRemoved(p, 'note', author);
        return {
          result: { path: p, deleted: true, trashId: trashed.id },
          commit: { message: `Supprime ${p} (corbeille)`, author, paths: [p] },
        };
      });
      await this._commit(commit);
      return result;
    });
  }

  // Déplace/renomme une note et met à jour les [[liens]] qui pointaient vers elle.
  async move(fromInput, toInput, { author = 'web', updateLinks = true, expectedVersion = null } = {}) {
    const from = await this.findPath(fromInput);
    if (!from) throw notFound(`Note introuvable : ${fromInput}`, 'note_not_found');
    const to = notePath(toInput);
    if (from === to) return { from, to, updatedLinks: 0 };
    const willUpdateLinks = updateLinks && from !== to;
    const lockKeys = new Set([from, to]);
    if (willUpdateLinks) {
      for (const r of this.linkIndex().incoming.get(from) || []) {
        if (r !== from) lockKeys.add(r);
      }
    }
    for (;;) {
      const heldKeys = new Set(lockKeys);
      const out = await this._withPathLocks([...heldKeys], async () => {
        const { result, commit, missingKeys } = await this.withLock(async () => {
          const absFrom = resolveInside(this.root, from);
          const absTo = resolveInside(this.root, to);
          if (!(await fs.stat(absFrom).then((s) => s.isFile(), () => false))) throw notFound(`Note introuvable : ${from}`, 'note_not_found');
          if (await fs.stat(absTo).then(() => true, () => false)) throw conflict(`Une note existe déjà à ${to}`);
          // v0.20 : la version est vérifiée sous le verrou (personne ne peut écrire entre la vérification et le déplacement)
          if (expectedVersion) {
            const cur = await fs.readFile(absFrom, 'utf8');
            if (versionOf(cur) !== expectedVersion) throw conflict('La note a changé, déplacement annulé. Relis-la puis réessaie.', { currentVersion: versionOf(cur) });
          }
          const li = this.linkIndex();
          const referrers = willUpdateLinks ? [...(li.incoming.get(from) || [])] : [];
          const missing = referrers.filter((r) => r !== from && !heldKeys.has(r));
          if (missing.length) return { missingKeys: missing, result: null, commit: null };
          await fs.mkdir(path.dirname(absTo), { recursive: true });
          await fs.rename(absFrom, absTo);
          let updated = 0;
          const updatedPaths = [];
          if (willUpdateLinks) {
            const resolve = (t, src) => this.resolveLink(t, src);
            for (const r of referrers) {
              const rp = r === from ? to : r;
              const abs = resolveInside(this.root, rp);
              const text = await fs.readFile(abs, 'utf8').catch(() => null);
              if (text == null) continue;
              const next = rewriteLinksInMarkdown(text, { from, to, referrerPath: r, newReferrerPath: rp, resolveLink: resolve });
              if (next !== text) {
                await this.atomicWrite(abs, next);
                updated++;
                if (rp !== from && rp !== to) updatedPaths.push(rp);
              }
            }
          }
          const commitPaths = [...new Set([from, to, ...updatedPaths])];
          await this.afterWrite(`Déplace ${from} vers ${to}`, author, commitPaths);
          this.emit('moved', { from, to });
          return {
            missingKeys: null,
            result: { from, to, updatedLinks: updated },
            commit: { message: `Déplace ${from} vers ${to}`, author, paths: commitPaths },
          };
        });
        if (missingKeys) return { missingKeys };
        await this._commit(commit);
        return { result };
      });
      if (!out.missingKeys) return out.result;
      for (const k of out.missingKeys) lockKeys.add(k);
    }
  }

  // ---------- images ----------

  async saveImage({ filename = 'image', data, mimeType = null, notePath: forNote = null, author = 'web' }) {
    if (!Buffer.isBuffer(data) || !data.length) throw badRequest('Image vide');
    if (data.length > this.maxImageBytes) throw badRequest(`Image trop lourde (max ${Math.round(this.maxImageBytes / 1048576)} Mo)`, 'too_large');
    await this.assertSpace(data.length);
    let ext = path.extname(String(filename)).toLowerCase();
    const sniffed = sniffImage(data);
    if (!sniffed) throw badRequest('Ce fichier n\'est pas une image reconnue (png, jpg, gif, webp, avif, svg)', 'unsupported_type');
    if (mimeType && MIME_TO_EXT[mimeType] && MIME_TO_EXT[mimeType] !== MIME_TO_EXT[sniffed] && !(sniffed === 'image/jpeg' && mimeType === 'image/jpeg')) {
      // le contenu fait foi
    }
    ext = MIME_TO_EXT[sniffed];
    const stem = slugifyFilename(path.basename(String(filename), path.extname(String(filename)))) || 'image';
    const hash = crypto.createHash('sha256').update(data).digest('hex').slice(0, 8);
    const now = new Date();
    const folder = `${this.attachmentsDir}/${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const rel = cleanRelPath(`${folder}/${stem}-${hash}${ext}`);
    return this._withPathLock(rel, async () => {
      const { result, commit } = await this.withLock(async () => {
        const abs = resolveInside(this.root, rel);
        const exists = await fs.stat(abs).then(() => true, () => false);
        let c = null;
        if (!exists) {
          await this.atomicWrite(abs, data);
          const st = await fs.stat(abs);
          this._applyFileMeta(rel, st, author);
          c = { message: `Ajoute l'image ${rel}`, author, paths: [rel] };
        }
        const name = rel.split('/').pop();
        const fromDir = forNote ? dirName(notePath(forNote)) : '';
        const relLink = relPosix(fromDir, rel).split('/').map(encodeURIComponent).join('/');
        return {
          result: {
            path: rel,
            size: data.length,
            mimeType: sniffed,
            markdown: `![${stem}](${relLink})`,
            wikiEmbed: `![[${name}]]`,
            url: `/files/${rel.split('/').map(encodeURIComponent).join('/')}`,
          },
          commit: c,
        };
      });
      await this._commit(commit);
      return result;
    });
  }

  // Place une image déjà enregistrée dans une note, une présentation (.slides.md, diapo n° slide)
  // ou un document .html. Relit puis réécrit avec la version lue : rien n'est écrasé en route.
  async insertImage(img, target, { slide = null, caption = '', author = 'web' } = {}) {
    const ext = path.extname(String(target)).toLowerCase();
    const alt = String(caption || img.path.split('/').pop().replace(/\.[^.]+$/, '')).replace(/[\[\]\n]/g, ' ').trim();
    if (ext === '.html' || ext === '.htm') {
      const doc = await this.readText(target);
      const esc = (t) => t.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const tag = `<figure><img src="${img.url}" alt="${esc(alt)}">${caption ? `<figcaption>${esc(caption)}</figcaption>` : ''}</figure>`;
      const content = /<\/body\s*>/i.test(doc.content) ? doc.content.replace(/(\s*)<\/body\s*>/i, `\n${tag}$1</body>`) : `${doc.content.replace(/\s*$/, '')}\n${tag}\n`;
      const out = await this.writeText(doc.path, content, { expectedVersion: doc.version, author });
      return { target: doc.path, html: tag, version: out.version };
    }
    const note = await this.get(target);
    const fromDir = dirName(note.path);
    const link = relPosix(fromDir, img.path).split('/').map(encodeURIComponent).join('/');
    const md = `![${alt}](${link})`;
    let content;
    let where = 'fin';
    if (/\.slides\.md$/i.test(note.path)) {
      const text = note.content.replace(/\r/g, '');
      const fmMatch = text.match(/^---\n[\s\S]*?\n---\n/);
      const fm = fmMatch ? fmMatch[0] : '';
      const parts = `\n${text.slice(fm.length)}\n`.split(/\n[ \t]*-{3,}[ \t]*\n/).map((x) => x.replace(/^\n+|\n+$/g, ''));
      if (parts.length > 1 && parts[0] === '' && !fm) parts.shift();
      const n = slide == null ? parts.length : Number(slide);
      if (!Number.isInteger(n) || n < 1 || n > parts.length) throw badRequest(`Diapo ${slide} introuvable : la présentation en a ${parts.length}.`, 'bad_slide');
      // avant les notes de l'orateur (« Note : … ») s'il y en a
      const cur = parts[n - 1];
      const m = cur.match(/(^|\n)[ \t]*(?:Notes?|Note de l['’]orateur|Speaker notes?)[ \t]*:/i);
      parts[n - 1] = m ? `${cur.slice(0, m.index).replace(/\s*$/, '')}\n\n${md}\n\n${cur.slice(m.index).replace(/^\n+/, '')}` : `${cur.replace(/\s*$/, '')}${cur.trim() ? '\n\n' : ''}${md}`;
      content = `${fm ? `${fm}\n` : ''}${parts.map((x) => x.trim()).join('\n\n---\n\n')}\n`;
      where = `diapo ${n}`;
    } else {
      content = `${note.content.replace(/\s*$/, '')}\n\n${md}\n`;
    }
    const out = await this.write(note.path, content, { expectedVersion: note.version, author });
    return { target: note.path, markdown: md, where, version: out.version };
  }

  async readFile(input, { allowMd = true } = {}) {
    const rel = cleanRelPath(input);
    const ext = path.extname(rel).toLowerCase();
    if (!allowMd && ext === NOTE_EXT) throw notFound('Fichier introuvable', 'file_not_found');
    const abs = resolveInside(this.root, rel);
    const st = await fs.stat(abs).catch(() => null);
    if (!st || !st.isFile()) throw notFound('Fichier introuvable', 'file_not_found');
    const kind = fileKind(rel);
    const type = IMAGE_TYPES[ext] || OFFICE_TYPES[ext] || MODEL_TYPES[ext] || (ext === NOTE_EXT ? 'text/markdown; charset=utf-8' : TEXT_KINDS.has(kind) ? textMime(kind, ext) : 'application/octet-stream');
    return { abs, type, size: st.size, mtime: st.mtime };
  }

  async listImages() {
    await this.ensureFresh();
    return [...this.files].filter(([p]) => IMAGE_TYPES[path.extname(p).toLowerCase()])
      .map(([p, f]) => ({ path: p, size: f.size, mtime: new Date(f.mtimeMs).toISOString() }))
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  // ---------- fichiers : documents, tableurs, code, fichiers Office ----------

  fileMeta(p, st) {
    return {
      path: p, name: p.split('/').pop(), folder: dirName(p), kind: fileKind(p),
      size: st.size, mtime: new Date(st.mtimeMs ?? st.mtime ?? Date.now()).toISOString(),
    };
  }

  async listFiles({ kind = null, folder = null } = {}) {
    await this.ensureFresh();
    return [...this.files].map(([p, f]) => this.fileMeta(p, f))
      .filter((f) => (!kind || f.kind === kind) && (folder == null || f.folder === folder || f.folder.startsWith(`${folder}/`)))
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  textPath(input) {
    const p = cleanRelPath(input);
    const kind = fileKind(p);
    if (kind === 'note' || kind === 'slides') throw badRequest('Les notes .md passent par /api/v1/notes', 'use_notes_api');
    if (!TEXT_KINDS.has(kind)) throw badRequest('Ce type de fichier ne se modifie pas comme du texte (txt, html, csv, code)', 'not_text');
    return { p, kind };
  }

  async readText(input) {
    const { p, kind } = this.textPath(input);
    const abs = resolveInside(this.root, p);
    const st = await fs.stat(abs).catch(() => null);
    if (!st?.isFile()) throw notFound(`Fichier introuvable : ${p}`, 'file_not_found');
    if (st.size > 5 * 1024 * 1024) throw badRequest('Fichier trop gros pour être ouvert ici (5 Mo max)', 'too_large');
    const content = await fs.readFile(abs, 'utf8');
    return { ...this.fileMeta(p, st), version: versionOf(content), content };
  }

  async writeText(input, content, { mode = 'upsert', expectedVersion = null, requireVersion = false, author = 'web' } = {}) {
    if (typeof content !== 'string') throw badRequest('Contenu manquant (texte attendu)');
    if (Buffer.byteLength(content) > 5 * 1024 * 1024) throw badRequest('Fichier trop gros (5 Mo max)', 'too_large');
    const { p, kind } = this.textPath(input);
    if (kind === 'board') assertBoardSize(parseBoard(content)); // un tableau de projet doit rester du JSON lisible
    return this._withPathLock(p, async () => {
      const { result, commit } = await this.withLock(async () => {
        const abs = resolveInside(this.root, p);
        const existing = await fs.readFile(abs, 'utf8').catch(() => null);
        if (mode === 'create' && existing != null) throw conflict(`Le fichier existe déjà : ${p}`, { currentVersion: versionOf(existing) });
        if (mode === 'update' && existing == null) throw notFound(`Fichier introuvable : ${p}`, 'file_not_found');
        if (expectedVersion && existing != null && versionOf(existing) !== expectedVersion) {
          throw conflict('Le fichier a été modifié entre-temps. Relis-le puis réessaie.', { currentVersion: versionOf(existing) });
        }
        if (expectedVersion && existing == null) throw conflict('Le fichier n\'existe plus.', { currentVersion: null });
        if (requireVersion && !expectedVersion && existing != null && existing !== content) throw versionRequired(p, existing);
        await this.assertSpace(Buffer.byteLength(content), existing == null ? 0 : Buffer.byteLength(existing));
        let st;
        let c = null;
        if (existing !== content) {
          await this.atomicWrite(abs, content);
          st = await fs.stat(abs);
          this._applyFileMeta(p, st, author);
          c = { message: `${existing == null ? 'Crée' : 'Modifie'} ${p}`, author, paths: [p] };
        } else {
          st = await fs.stat(abs);
        }
        return {
          result: { ...this.fileMeta(p, st), version: versionOf(content), revision: this.revision, created: existing == null, changed: existing !== content },
          commit: c,
        };
      });
      await this._commit(commit);
      return result;
    });
  }

  // Dépose un fichier tel quel (docx, xlsx, pptx, pdf, csv…). Ne remplace jamais sans overwrite.
  async saveFile({ path: input, data, author = 'web', overwrite = false }) {
    if (!Buffer.isBuffer(data)) throw badRequest('Fichier vide');
    // Un fichier de code ou de texte peut être vide (nouveau fichier) ; pas un PDF, une image, etc.
    const target = cleanRelPath(input);
    if (!data.length && !TEXT_KINDS.has(fileKind(target))) {
      throw badRequest(fileKind(target) === 'other'
        ? 'Extension inconnue pour un fichier vide : choisis par exemple .txt, .js, .py ou .json'
        : 'Fichier vide');
    }
    if (data.length > this.maxFileBytes) throw badRequest(`Fichier trop lourd (max ${Math.round(this.maxFileBytes / 1048576)} Mo)`, 'too_large');
    await this.assertSpace(data.length, overwrite ? (this.files.get(target)?.size || 0) : 0);
    const kind = fileKind(target);
    if (['docx', 'xlsx', 'pptx', 'office'].includes(kind) && /\.(docx|xlsx|pptx|odt|ods|odp)$/i.test(target) && !(data[0] === 0x50 && data[1] === 0x4b)) {
      throw badRequest('Ce fichier n\'est pas un document Office valide', 'unsupported_type');
    }
    if (kind === 'pdf' && data.slice(0, 5).toString('latin1') !== '%PDF-') throw badRequest('Ce fichier n\'est pas un PDF valide', 'unsupported_type');
    if (/\.glb$/i.test(target) && data.slice(0, 4).toString('latin1') !== 'glTF') throw badRequest('Ce fichier n\'est pas un modèle .glb valide', 'unsupported_type');
    if (/\.3mf$/i.test(target) && !(data[0] === 0x50 && data[1] === 0x4b)) throw badRequest('Ce fichier n\'est pas un modèle .3mf valide', 'unsupported_type');
    const ext = path.posix.extname(target);
    const stem = target.slice(0, target.length - ext.length);
    let candidate = target;
    let nextIdx = 2;
    for (;;) {
      const out = await this._withPathLock(candidate, async () => {
        const { result, commit, retry } = await this.withLock(async () => {
          const abs = resolveInside(this.root, candidate);
          if (!overwrite && await fs.stat(abs).then(() => true, () => false)) {
            let p = `${stem} (${nextIdx})${ext}`;
            while (await fs.stat(resolveInside(this.root, p)).then(() => true, () => false)) {
              nextIdx++;
              p = `${stem} (${nextIdx})${ext}`;
            }
            nextIdx++;
            return { retry: p, result: null, commit: null };
          }
          await this.atomicWrite(abs, data);
          const st = await fs.stat(abs);
          this._applyFileMeta(candidate, st, author);
          return {
            retry: null,
            result: { ...this.fileMeta(candidate, st), url: `/files/${candidate.split('/').map(encodeURIComponent).join('/')}` },
            commit: { message: `Ajoute ${candidate}`, author, paths: [candidate] },
          };
        });
        if (retry) return { retry };
        await this._commit(commit);
        return { result };
      });
      if (!out.retry) return out.result;
      candidate = out.retry;
    }
  }

  async removeFile(input, { author = 'web', expectedVersion = null } = {}) {
    const p = cleanRelPath(input);
    if (fileKind(p) === 'note' || fileKind(p) === 'slides') return this.remove(p, { author, expectedVersion });
    return this._withPathLock(p, async () => {
      const { result, commit } = await this.withLock(async () => {
        const abs = resolveInside(this.root, p);
        const st = await fs.stat(abs).catch(() => null);
        if (!st?.isFile()) throw notFound(`Fichier introuvable : ${p}`, 'file_not_found');
        if (expectedVersion) {
          const cur = versionOf(await fs.readFile(abs));
          if (cur !== expectedVersion) throw conflict('Le fichier a changé, suppression annulée.', { currentVersion: cur });
        }
        const trashed = await this.toTrash(p, abs, { author });
        this._applyRemoved(p, 'file', author);
        return {
          result: { path: p, deleted: true, trashId: trashed.id },
          commit: { message: `Supprime ${p} (corbeille)`, author, paths: [p] },
        };
      });
      await this._commit(commit);
      return result;
    });
  }

  async moveFile(fromInput, toInput, { author = 'web', expectedVersion = null } = {}) {
    const from = cleanRelPath(fromInput);
    // une note : la version est vérifiée sous le verrou de move()
    if (fileKind(from) === 'note' || fileKind(from) === 'slides') return this.move(from, toInput, { author, expectedVersion });
    if (expectedVersion) {
      const cur = await fs.readFile(resolveInside(this.root, from)).then(versionOf, () => null);
      if (cur && cur !== expectedVersion) throw conflict('Le fichier a changé, déplacement annulé. Relis-le puis réessaie.', { currentVersion: cur });
    }
    const to = cleanRelPath(toInput);
    if (from === to) return { from, to };
    return this._withPathLocks([from, to], async () => {
      const { result, commit } = await this.withLock(async () => {
        const absFrom = resolveInside(this.root, from);
        const absTo = resolveInside(this.root, to);
        if (!(await fs.stat(absFrom).then((s) => s.isFile(), () => false))) throw notFound(`Fichier introuvable : ${from}`, 'file_not_found');
        if (await fs.stat(absTo).then(() => true, () => false)) throw conflict(`Un fichier existe déjà à ${to}`);
        await fs.mkdir(path.dirname(absTo), { recursive: true });
        await fs.rename(absFrom, absTo);
        const commitPaths = [...new Set([from, to])];
        await this.afterWrite(`Déplace ${from} vers ${to}`, author, commitPaths);
        this.emit('moved', { from, to });
        return {
          result: { from, to },
          commit: { message: `Déplace ${from} vers ${to}`, author, paths: commitPaths },
        };
      });
      await this._commit(commit);
      return result;
    });
  }

  async history(input, limit = 20) {
    let p = await this.findPath(input);
    if (!p) {
      const rel = cleanRelPath(input);
      if (!this.files.has(rel)) throw notFound(`Fichier introuvable : ${input}`, 'note_not_found');
      p = rel;
    }
    return this.git ? this.git.history(p, limit) : [];
  }

  async _histPath(input) {
    let p = await this.findPath(input);
    if (!p) {
      const rel = cleanRelPath(input);
      if (!this.files.has(rel)) throw notFound(`Fichier introuvable : ${input}`, 'note_not_found');
      p = rel;
    }
    return p;
  }

  // v0.20 : lire une version passée, voir ce qui a changé depuis, et la remettre (une nouvelle version : rien n'est perdu)
  async versionText(input, hash) {
    const p = await this._histPath(input);
    const text = this.git ? await this.git.show(p, hash) : null;
    if (text == null) throw notFound('Version introuvable', 'version_not_found');
    return { path: p, hash, content: text };
  }

  async versionDiff(input, hash) {
    const p = await this._histPath(input);
    const diff = this.git ? await this.git.diff(p, hash) : null;
    if (diff == null) throw notFound('Version introuvable', 'version_not_found');
    return { path: p, hash, diff: diff.length > 200_000 ? `${diff.slice(0, 200_000)}\n…` : diff };
  }

  async restoreVersion(input, hash, { expectedVersion = null, author = 'web' } = {}) {
    const { path: p, content } = await this.versionText(input, hash);
    const opts = { mode: 'upsert', expectedVersion, author };
    return p.toLowerCase().endsWith(NOTE_EXT) ? this.write(p, content, opts) : this.writeText(p, content, opts);
  }

  async stats() {
    await this.ensureFresh();
    const li = this.linkIndex();
    let links = 0;
    for (const s of li.outgoing.values()) links += s.size;
    const quota = this.quotaBytes();
    return { notes: this.notes.size, files: this.files.size, links, revision: this.revision, used: this.usedBytes() + await this.trashBytes(), quota };
  }

  // ---------- limite d'espace (comptes invités : réglée par le propriétaire) ----------
  quotaBytes() { const q = typeof this.quota === 'function' ? this.quota() : null; return q > 0 ? q : null; }

  // v0.20 : place prise par la corbeille (vidée au bout de TRASH_DAYS jours), gardée 30 s
  async trashBytes() {
    if (this._trashBytes && Date.now() - this._trashBytes.at < 30_000) return this._trashBytes.n;
    let n = 0;
    const walk = async (dir) => {
      for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) await walk(p);
        else if (e.isFile()) n += (await fs.stat(p).catch(() => null))?.size || 0;
      }
    };
    await walk(this.trashDir);
    this._trashBytes = { n, at: Date.now() };
    return n;
  }

  usedBytes() {
    let n = 0;
    for (const m of this.notes.values()) n += m.size || 0;
    for (const f of this.files.values()) n += f.size || 0;
    return n;
  }

  // add : octets en plus ; removed : octets remplacés (fichier écrasé)
  async assertSpace(add, removed = 0) {
    const q = this.quotaBytes();
    if (!q || add <= removed) return;
    await this.ensureFresh();
    const used = this.usedBytes() + await this.trashBytes(); // v0.20 : la corbeille compte aussi
    if (used - removed + add > q) {
      throw new HttpError(507, 'quota_exceeded', `Espace plein : ${fmtBytes(used)} utilisés sur ${fmtBytes(q)}. Supprime des fichiers ou demande plus d'espace au propriétaire.`, { expose: true });
    }
  }
}

export function fmtBytes(n) {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(n >= 10 * 1024 ** 3 ? 0 : 1).replace('.', ',')} Go`;
  if (n >= 1024 ** 2) return `${Math.round(n / 1024 ** 2)} Mo`;
  return `${Math.max(1, Math.round(n / 1024))} Ko`;
}

export function sniffImage(buf) {
  if (buf.length >= 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 6 && (buf.slice(0, 6).toString('ascii') === 'GIF87a' || buf.slice(0, 6).toString('ascii') === 'GIF89a')) return 'image/gif';
  if (buf.length >= 12 && buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (buf.length >= 12 && buf.slice(4, 8).toString('ascii') === 'ftyp' && /avi[fs]/.test(buf.slice(8, 12).toString('ascii'))) return 'image/avif';
  const head = buf.slice(0, 512).toString('utf8').trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(head)) return 'image/svg+xml';
  return null;
}
