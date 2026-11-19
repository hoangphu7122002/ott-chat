import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * ENV-1 (release #11): every Drizzle column is declared with its SQL name.
 *
 * A column written `email: text()` takes its name from the key
 * (`keyAsName`), and Drizzle then resolves that name through a casing cache
 * that is keyed per `schema.table` and filled **once per table**. One `db`
 * (`platform/src/postgres/client.ts`) serves every service in the dev-server,
 * and several services declare their own subset of the same table
 * (`identity.profiles`, `chat.messages`, `processed_events`). Whichever
 * subset reached the cache first was the only one it ever held, so a column
 * missing from it resolved to `undefined`: "findById: Cannot read properties
 * of undefined (reading 'replace')" until a full restart. With an explicit
 * name, Drizzle never consults that cache.
 */
const SERVICES = join(__dirname, '..', '..', 'services');
const IMPLICIT =
  /\b[a-zA-Z]+: (?:uuid|text|integer|bigint|boolean|timestamp|jsonb|varchar|date|smallint|numeric)\((?:\)|\{)/;

// Every store adapter lives in services/<service>/internal/adapters/outbound/store
// (ADR-001). Walking only those folders, instead of stat-ing every file under
// services/, keeps the test far inside its timeout on slow file systems
// (a repository on /mnt/c under WSL took over 5 s for the full walk).
function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'tests' ? [] : filesUnder(path);
    return entry.name.endsWith('.ts') ? [path] : [];
  });
}

function storeFiles(services: string): string[] {
  return readdirSync(services, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(services, entry.name, 'internal', 'adapters', 'outbound', 'store'))
    .filter((dir) => existsSync(dir))
    .flatMap(filesUnder);
}

describe('Drizzle columns', () => {
  it('are all declared with an explicit SQL name', () => {
    const offenders = storeFiles(SERVICES).flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .map((line, index) => ({ line, at: `${file}:${index + 1}` }))
        .filter(({ line }) => IMPLICIT.test(line))
        .map(({ at, line }) => `${at}  ${line.trim()}`),
    );
    expect(offenders).toEqual([]);
  });
});
