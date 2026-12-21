// Écriture atomique de fichiers JSON avec suffixe aléatoire et file récupérable.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export async function writeJsonAtomic(file, data, { mode = 0o600, space = 2 } = {}) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const json = typeof data === 'string' ? data : JSON.stringify(data, null, space);
  try {
    await fs.writeFile(tmp, json, { mode });
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

export function createJsonSaver(file, getData, { mode = 0o600, space = 2, afterSave = null } = {}) {
  let queue = Promise.resolve();
  return {
    save() {
      const json = JSON.stringify(getData(), null, space);
      const job = queue.then(async () => {
        await writeJsonAtomic(file, json, { mode, space });
        if (afterSave) await afterSave();
      });
      queue = job.catch(() => {});
      return job;
    },
    idle() {
      return queue;
    },
  };
}
