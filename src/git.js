// Historique Git optionnel du dossier de notes : chaque écriture devient un commit signé du nom de l'agent.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

function run(cwd, args, env = {}) {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, env: { ...process.env, ...env }, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) { err.stdout = stdout; err.stderr = stderr; reject(err); } else resolve(stdout);
    });
  });
}

export class GitHistory {
  constructor(root, { enabled = true, log = console } = {}) {
    this.root = root;
    this.enabled = enabled;
    this.log = log;
    this.queue = Promise.resolve();
    this.ready = false;
  }

  async init() {
    if (!this.enabled) return false;
    try {
      await run(this.root, ['--version']);
    } catch {
      this.log.warn?.('[git] git introuvable : historique désactivé');
      this.enabled = false;
      return false;
    }
    const gitDir = path.join(this.root, '.git');
    const exists = await fs.stat(gitDir).then(() => true, () => false);
    if (!exists) {
      await run(this.root, ['init', '-q', '-b', 'main']);
    }
    // le dossier est souvent monté depuis l'hôte avec un autre propriétaire
    await run(this.root, ['config', 'core.quotepath', 'false']).catch(() => {});
    const ignorePath = path.join(this.root, '.gitignore');
    const ignore = await fs.readFile(ignorePath, 'utf8').catch(() => '');
    if (!ignore.includes('.agent-base-memory/')) {
      await fs.writeFile(ignorePath, ignore + (ignore && !ignore.endsWith('\n') ? '\n' : '') + '# secrets et index de l\'appli, jamais versionnés\n.agent-base-memory/\n.*.tmp\n');
    }
    this.ready = true;
    await this.commitAll('Changements faits hors de l\'appli', 'hote');
    return true;
  }

  // Sérialise les commits (une écriture à la fois dans .git).
  commitAll(message, author = 'web', paths = null) {
    if (!this.ready) return Promise.resolve(false);
    const hasPaths = Array.isArray(paths) && paths.length > 0;
    const job = this.queue.then(async () => {
      const name = String(author).replace(/[<>\n]/g, '').slice(0, 60) || 'inconnu';
      const env = {
        LC_ALL: 'C',
        GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: `${name.replace(/\s+/g, '-')}@agent-base-memory.local`,
        GIT_COMMITTER_NAME: 'agent-base-memory', GIT_COMMITTER_EMAIL: 'app@agent-base-memory.local',
      };
      let pathspecs = [];
      if (hasPaths) {
        const existing = [];
        const missing = [];
        for (const p of paths) {
          const exists = await fs.lstat(path.join(this.root, p)).then(() => true, () => false);
          if (exists) existing.push(p);
          else missing.push(p);
        }
        if (missing.length) {
          const missingSpecs = missing.map((p) => `:(literal)${p}`);
          const trackedOut = await run(this.root, ['-c', `safe.directory=${this.root}`, 'ls-files', '-z', '--', ...missingSpecs], env).catch(() => '');
          for (const p of trackedOut.split('\0').filter(Boolean)) existing.push(p);
        }
        if (!existing.length) return false;
        pathspecs = [...new Set(existing)].map((p) => `:(literal)${p}`);
      }
      await run(this.root, ['-c', `safe.directory=${this.root}`, 'add', '-A', ...(hasPaths ? ['--', ...pathspecs] : [])], env);
      try {
        await run(this.root, ['-c', `safe.directory=${this.root}`, 'commit', '-q', '--no-verify', '-m', message, ...(hasPaths ? ['--', ...pathspecs] : [])], env);
        return true;
      } catch (err) {
        if (/nothing to commit|no changes added/i.test(`${err.stdout || ''}\n${err.stderr || ''}`)) return false;
        throw err;
      }
    }).catch((err) => {
      this.log.warn?.('[git] commit impossible :', err.stderr || err.message);
      return false;
    });
    this.queue = job;
    return job;
  }

  async history(relPath, limit = 20) {
    if (!this.ready) return [];
    const out = await run(this.root, ['-c', `safe.directory=${this.root}`, 'log', `-n${limit}`, '--format=%H%x1f%an%x1f%aI%x1f%s', '--', `:(literal)${relPath}`]).catch(() => '');
    return out.split('\n').filter(Boolean).map((l) => {
      const [hash, author, date, subject] = l.split('\x1f');
      return { hash, author, date, message: subject };
    });
  }

  // v0.20 : le contenu d'une version passée, et ce qui a changé depuis
  async show(relPath, hash) {
    if (!this.ready || !/^[0-9a-f]{7,40}$/i.test(String(hash || ''))) return null;
    return run(this.root, ['-c', `safe.directory=${this.root}`, 'show', `${hash}:${relPath}`]).catch(() => null);
  }

  async diff(relPath, hash) {
    if (!this.ready || !/^[0-9a-f]{7,40}$/i.test(String(hash || ''))) return null;
    return run(this.root, ['-c', `safe.directory=${this.root}`, 'diff', '--no-color', '-U3', hash, 'HEAD', '--', `:(literal)${relPath}`]).catch(() => null);
  }
}
