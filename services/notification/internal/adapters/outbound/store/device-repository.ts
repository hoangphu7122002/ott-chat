import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { err, ok, uuidv7, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { Device, DeviceRepository } from '@notification/application/ports.js';
import { devices } from './schema.js';

/**
 * `notification.devices` — the table this service owns (D-189, D-191). Takes the database as an
 * argument, returns `Result`, and filters `deleted_at` in every read.
 *
 * Both providers share the table: an FCM row has no endpoint or keys, a Web Push row's `token` is the
 * hash of its endpoint, so `register`, `unregister` and `retire` work on `token` for either.
 *
 * `register` is one transaction: the upsert by token, then the cap. The upsert is the
 * `ON CONFLICT (token)` the unique index exists for, so two concurrent registrations of one token
 * cannot make two rows, and registering a soft-deleted token revives it.
 */
export const createDeviceRepository = (db: Database): DeviceRepository => ({
  async register(input, maxPerUser): Promise<Result<void, AppError>> {
    try {
      const at = input.now.toISOString();
      await db.transaction(async (tx) => {
        await tx
          .insert(devices)
          .values({
            id: uuidv7(input.now.getTime()),
            userId: input.userId,
            token: input.token,
            platform: input.platform,
            appVersion: input.appVersion,
            provider: input.provider,
            endpoint: input.webPush?.endpoint ?? null,
            p256dh: input.webPush?.p256dh ?? null,
            auth: input.webPush?.auth ?? null,
            userAgent: input.webPush?.userAgent ?? null,
            createdAt: at,
            lastSeenAt: at,
          })
          .onConflictDoUpdate({
            target: devices.token,
            set: {
              userId: input.userId,
              platform: input.platform,
              appVersion: input.appVersion,
              provider: input.provider,
              endpoint: input.webPush?.endpoint ?? null,
              p256dh: input.webPush?.p256dh ?? null,
              auth: input.webPush?.auth ?? null,
              userAgent: input.webPush?.userAgent ?? null,
              lastSeenAt: at,
              deletedAt: null,
            },
          });

        // The cap: retire everything beyond the newest `maxPerUser` live devices.
        await tx.execute(sql`
          update notification.devices
             set deleted_at = ${at}
           where id in (
             select id from notification.devices
              where user_id = ${input.userId} and deleted_at is null
              order by last_seen_at desc, id desc
              offset ${maxPerUser})`);
      });
      return ok(undefined);
    } catch (error) {
      return err(toAppError('registerDevice', error));
    }
  },

  async unregister(userId, token, now): Promise<Result<void, AppError>> {
    try {
      await db
        .update(devices)
        .set({ deletedAt: now.toISOString() })
        .where(and(eq(devices.token, token), eq(devices.userId, userId), isNull(devices.deletedAt)));
      return ok(undefined);
    } catch (error) {
      return err(toAppError('unregisterDevice', error));
    }
  },

  async activeForUsers(userIds): Promise<Result<readonly Device[], AppError>> {
    if (userIds.length === 0) return ok([]);
    try {
      const rows = await db
        .select({
          userId: devices.userId,
          token: devices.token,
          provider: devices.provider,
          endpoint: devices.endpoint,
          p256dh: devices.p256dh,
          auth: devices.auth,
        })
        .from(devices)
        .where(and(inArray(devices.userId, [...userIds]), isNull(devices.deletedAt)));
      return ok(
        rows.map((row): Device => ({
          userId: row.userId,
          token: row.token,
          provider: row.provider === 'webpush' ? 'webpush' : 'fcm',
          webPush:
            row.endpoint !== null && row.p256dh !== null && row.auth !== null
              ? { endpoint: row.endpoint, p256dh: row.p256dh, auth: row.auth }
              : null,
        })),
      );
    } catch (error) {
      return err(toAppError('activeDevicesForUsers', error));
    }
  },

  async retire(tokens, now): Promise<Result<void, AppError>> {
    if (tokens.length === 0) return ok(undefined);
    try {
      await db
        .update(devices)
        .set({ deletedAt: now.toISOString() })
        .where(and(inArray(devices.token, [...tokens]), isNull(devices.deletedAt)));
      return ok(undefined);
    } catch (error) {
      return err(toAppError('retireDevices', error));
    }
  },
});
