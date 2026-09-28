import { readdirSync, readFileSync, statSync } from 'node:fs';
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

function storeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory())
      return entry === 'node_modules' || entry === 'tests' ? [] : storeFiles(path);
    return path.includes(`${join('outbound', 'store')}`) && path.endsWith('.ts') ? [path] : [];
  });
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
