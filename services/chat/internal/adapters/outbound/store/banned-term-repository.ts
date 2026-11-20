import { and, asc, eq, isNull } from 'drizzle-orm';
import { appError, err, ErrorCode, notFound, ok } from '@ott/kernel';
import { toAppError } from '@ott/platform/postgres';
import type { BannedTermRepository } from '@chat/application/ports.js';
import type { BannedTerm } from '@chat/domain/banned-term.js';
import type { Executor } from './executor.js';
import { bannedTerms } from './schema.js';

type Row = typeof bannedTerms.$inferSelect;

const toTerm = (row: Row): BannedTerm => ({
  id: row.id,
  term: row.term,
  normalized: row.normalized,
  createdBy: row.createdBy,
  createdAt: new Date(row.createdAt),
  updatedBy: row.updatedBy,
  updatedAt: new Date(row.updatedAt),
});

const UNIQUE_VIOLATION = '23505';
const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  ((error as { code?: string }).code === UNIQUE_VIOLATION ||
    (error as { cause?: { code?: string } }).cause?.code === UNIQUE_VIOLATION);

const duplicate = (term: string) => appError(ErrorCode.Conflict, `"${term}" is already on the list`);

/**
 * D-187 — `BannedTermRepository` on `chat.banned_terms`. The partial unique index on
 * `normalized` (live rows) is what makes a duplicate a `CONFLICT` even under a race, so no
 * read-then-write check stands in for it. Every read and write filters `deleted_at`.
 */
export const createBannedTermRepository = (db: Executor): BannedTermRepository => ({
  async list() {
    try {
      const rows = await db
        .select()
        .from(bannedTerms)
        .where(isNull(bannedTerms.deletedAt))
        .orderBy(asc(bannedTerms.createdAt), asc(bannedTerms.id));
      return ok(rows.map(toTerm));
    } catch (error) {
      return err(toAppError('listBannedTerms', error));
    }
  },

  async create(term) {
    try {
      await db.insert(bannedTerms).values({
        id: term.id,
        term: term.term,
        normalized: term.normalized,
        createdBy: term.createdBy,
        createdAt: term.createdAt.toISOString(),
        updatedBy: term.updatedBy,
        updatedAt: term.updatedAt.toISOString(),
      });
      return ok(undefined);
    } catch (error) {
      if (isUniqueViolation(error)) return err(duplicate(term.term));
      return err(toAppError('createBannedTerm', error));
    }
  },

  async rename(id, next, updatedBy, now) {
    try {
      const [row] = await db
        .update(bannedTerms)
        .set({
          term: next.term,
          normalized: next.normalized,
          updatedBy,
          updatedAt: now.toISOString(),
        })
        .where(and(eq(bannedTerms.id, id), isNull(bannedTerms.deletedAt)))
        .returning();
      return row === undefined ? err(notFound('banned term')) : ok(toTerm(row));
    } catch (error) {
      if (isUniqueViolation(error)) return err(duplicate(next.term));
      return err(toAppError('renameBannedTerm', error));
    }
  },

  async remove(id, removedBy, now) {
    try {
      const rows = await db
        .update(bannedTerms)
        .set({ deletedAt: now.toISOString(), updatedBy: removedBy, updatedAt: now.toISOString() })
        .where(and(eq(bannedTerms.id, id), isNull(bannedTerms.deletedAt)))
        .returning({ id: bannedTerms.id });
      return rows.length === 0 ? err(notFound('banned term')) : ok(undefined);
    } catch (error) {
      return err(toAppError('removeBannedTerm', error));
    }
  },
});
