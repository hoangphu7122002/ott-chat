import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { BackupStore } from '@backup/dump';

/** The same layout in a local directory — what `make db-backup-local` writes and the restore drill reads. */
export function fsStore(root: string): BackupStore {
  const at = (key: string): string => join(root, key);
  return {
    async put(key, body) {
      await mkdir(dirname(at(key)), { recursive: true });
      await writeFile(at(key), body);
    },
    async copy(fromKey, toKey) {
      await mkdir(dirname(at(toKey)), { recursive: true });
      await copyFile(at(fromKey), at(toKey));
    },
  };
}
