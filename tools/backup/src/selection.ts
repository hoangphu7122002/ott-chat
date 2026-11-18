/**
 * Which tables a target dumps. Pure.
 *
 * An include entry is a schema (`chat`) or one table (`auth.users`). Everything else a
 * database holds — Supabase's storage, realtime, vault, the extension schemas — is the
 * provider's, not ours, and is rebuilt by the provider. Only `auth.users` and
 * `auth.identities` are ours: they are the sign-in.
 */

export interface TableRef {
  schema: string;
  table: string;
  /** Non-generated columns in attnum order — what COPY writes and the restore reads. */
  columns: string[];
}

export interface SequenceState {
  schema: string;
  name: string;
  /** null when `nextval` was never called. */
  lastValue: string | null;
}

export interface Target {
  /** `supabase`, `chat`, `analytics`: becomes part of the S3 key. */
  name: string;
  /** SSM parameter NAME holding the connection string. The value is never in config or logs. */
  param: string;
  include: string[];
}

const TARGET_NAME = /^[a-z0-9-]+$/;

export function parseTargets(json: string | undefined): Target[] {
  if (!json) throw new Error('BACKUP_TARGETS is empty');
  const raw: unknown = JSON.parse(json);
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('BACKUP_TARGETS must be a non-empty array');
  return raw.map((entry: unknown) => {
    const t = entry as Partial<Target>;
    if (typeof t.name !== 'string' || !TARGET_NAME.test(t.name))
      throw new Error('target name must match [a-z0-9-]+');
    if (typeof t.param !== 'string' || !t.param.startsWith('/'))
      throw new Error(`target ${t.name}: param must be an SSM name`);
    if (!Array.isArray(t.include) || t.include.length === 0)
      throw new Error(`target ${t.name}: include is empty`);
    return { name: t.name, param: t.param, include: t.include.map(String) };
  });
}

export function isIncluded(schema: string, table: string, include: readonly string[]): boolean {
  return include.some((entry) => entry === schema || entry === `${schema}.${table}`);
}

export function selectTables(all: readonly TableRef[], include: readonly string[]): TableRef[] {
  return all.filter((t) => isIncluded(t.schema, t.table, include));
}

/** Sequences follow their schema; a single-table include (`auth.users`) brings none. */
export function selectSequences(all: readonly SequenceState[], include: readonly string[]): SequenceState[] {
  return all.filter((s) => include.includes(s.schema));
}

/** `"a""b"` — a quoted SQL identifier. */
export function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

export function copyOutSql(t: TableRef): string {
  const cols = t.columns.map(quoteIdent).join(', ');
  return `copy ${quoteIdent(t.schema)}.${quoteIdent(t.table)} (${cols}) to stdout`;
}
