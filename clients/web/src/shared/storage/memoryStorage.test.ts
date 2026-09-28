// Run: pnpm exec vitest run clients/web/src/shared/storage/memoryStorage.test.ts
import { beforeEach } from 'vitest';
import { createMemoryClientStorage, type ClientStorage } from './clientStorage';
import { describeClientStorageContract } from './clientStorage.contract';

// One instance per user for the life of a test, as a database per user would
// be — otherwise "reopen" and "isolated" would pass for the wrong reason.
let byUser = new Map<string, ClientStorage>();
beforeEach(() => {
  byUser = new Map();
});

describeClientStorageContract('memory', async (userId) => {
  const existing = byUser.get(userId);
  if (existing) return existing;
  const storage = createMemoryClientStorage();
  byUser.set(userId, storage);
  return storage;
});
