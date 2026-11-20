import { createHash } from 'node:crypto';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { err, ok } from '@ott/kernel';
import { toAppError } from '@ott/platform/postgres';
import type { LinkPreviewCache } from '@chat/application/ports.js';
import type { Executor } from './executor.js';
import { linkPreviews } from './schema.js';

/** The key a URL is cached under: the hash of the normalised URL, so no URL needs indexing. */
export const urlHashOf = (url: string): string => createHash('sha256').update(url).digest('hex');

/**
 * FR-5.16, D-178 — the cache behind link previews, in chat's own database (no new
 * resource). `find` ignores an expired row rather than deleting it; `save` replaces
 * it. Rows are tiny and bounded by the number of distinct links posted; a sweep is
 * a later `delete … where expires_at < now()` and nothing depends on it.
 */
export const createLinkPreviewCache = (db: Executor): LinkPreviewCache => ({
  async find(url, now) {
    try {
      const rows = await db
        .select()
        .from(linkPreviews)
        .where(
          and(
            eq(linkPreviews.urlHash, urlHashOf(url)),
            isNull(linkPreviews.deletedAt),
            gt(linkPreviews.expiresAt, now.toISOString()),
          ),
        )
        .limit(1);
      const row = rows[0];
      if (row === undefined) return ok(null);
      if (row.status !== 'ok') return ok({ status: 'none' });
      return ok({
        status: 'ok',
        metadata: {
          ...(row.title === null ? {} : { title: row.title }),
          ...(row.description === null ? {} : { description: row.description }),
          ...(row.siteName === null ? {} : { siteName: row.siteName }),
        },
      });
    } catch (error) {
      return err(toAppError('findLinkPreview', error));
    }
  },

  async save(url, value, now, expiresAt) {
    try {
      const metadata = value.status === 'ok' ? value.metadata : {};
      const columns = {
        url,
        status: value.status,
        title: metadata.title ?? null,
        description: metadata.description ?? null,
        siteName: metadata.siteName ?? null,
        fetchedAt: now.toISOString(),
        expiresAt: expiresAt.toISOString(),
        deletedAt: null,
      };
      await db
        .insert(linkPreviews)
        .values({ urlHash: urlHashOf(url), ...columns })
        .onConflictDoUpdate({ target: linkPreviews.urlHash, set: columns });
      return ok(undefined);
    } catch (error) {
      return err(toAppError('saveLinkPreview', error));
    }
  },
});
