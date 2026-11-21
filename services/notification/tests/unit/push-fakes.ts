import { err, ok, unavailable, type AppError, type Clock, type Result } from '@ott/kernel';
import type {
  Device,
  DeviceRegistrationInput,
  DeviceRepository,
  EventStore,
  OnlineUsers,
  PushOutcome,
  PushSender,
  WebPushSender,
} from '@notification/application/ports.js';
import type { SendMessagePushPorts } from '@notification/application/send-message-push.js';
import type { WebPushSubscription } from '@notification/domain/device.js';
import type { PushPayload } from '@notification/domain/push-message.js';

interface DeviceRow {
  userId: string;
  token: string;
  platform: string;
  provider: 'fcm' | 'webpush';
  webPush: WebPushSubscription | null;
  appVersion: string | null;
  lastSeenAt: Date;
  deleted: boolean;
}

/** In-memory `notification.devices`, honouring the port's contract (upsert by token, cap, soft delete). */
export class FakeDeviceRepository implements DeviceRepository {
  readonly rows: DeviceRow[] = [];
  failActiveRead = false;

  async register(input: DeviceRegistrationInput, maxPerUser: number): Promise<Result<void, AppError>> {
    const existing = this.rows.find((row) => row.token === input.token);
    if (existing === undefined) {
      this.rows.push({
        userId: input.userId,
        token: input.token,
        platform: input.platform,
        provider: input.provider,
        webPush: input.webPush,
        appVersion: input.appVersion,
        lastSeenAt: input.now,
        deleted: false,
      });
    } else {
      existing.userId = input.userId;
      existing.platform = input.platform;
      existing.provider = input.provider;
      existing.webPush = input.webPush;
      existing.appVersion = input.appVersion;
      existing.lastSeenAt = input.now;
      existing.deleted = false;
    }
    const live = this.rows
      .filter((row) => row.userId === input.userId && !row.deleted)
      .sort((a, b) => b.lastSeenAt.getTime() - a.lastSeenAt.getTime());
    for (const surplus of live.slice(maxPerUser)) surplus.deleted = true;
    return ok(undefined);
  }

  async unregister(userId: string, token: string): Promise<Result<void, AppError>> {
    const row = this.rows.find((r) => r.token === token && r.userId === userId);
    if (row !== undefined) row.deleted = true;
    return ok(undefined);
  }

  async activeForUsers(userIds: readonly string[]): Promise<Result<readonly Device[], AppError>> {
    if (this.failActiveRead) return err(unavailable('devices read failed'));
    return ok(
      this.rows
        .filter((row) => !row.deleted && userIds.includes(row.userId))
        .map((row) => ({
          userId: row.userId,
          token: row.token,
          provider: row.provider,
          webPush: row.webPush,
        })),
    );
  }

  async retire(tokens: readonly string[]): Promise<Result<void, AppError>> {
    for (const row of this.rows) if (tokens.includes(row.token)) row.deleted = true;
    return ok(undefined);
  }

  seed(userId: string, token: string, lastSeenAt = new Date('2026-09-25T09:00:00.000Z')): void {
    this.rows.push({
      userId,
      token,
      platform: 'android',
      provider: 'fcm',
      webPush: null,
      appVersion: null,
      lastSeenAt,
      deleted: false,
    });
  }

  /** A Web Push device; its token is the endpoint's stand-in (the real one is `webPushDeviceKey`). */
  seedWebPush(
    userId: string,
    token: string,
    subscription: WebPushSubscription = {
      endpoint: `https://fcm.googleapis.com/fcm/send/${token}`,
      p256dh: 'k',
      auth: 'a',
    },
    lastSeenAt = new Date('2026-09-25T09:00:00.000Z'),
  ): void {
    this.rows.push({
      userId,
      token,
      platform: 'web',
      provider: 'webpush',
      webPush: subscription,
      appVersion: null,
      lastSeenAt,
      deleted: false,
    });
  }

  live(userId: string): string[] {
    return this.rows.filter((row) => row.userId === userId && !row.deleted).map((row) => row.token);
  }
}

export class FakeOnlineUsers implements OnlineUsers {
  readonly online = new Set<string>();
  fail = false;
  async whoIsOnline(userIds: readonly string[]): Promise<Result<ReadonlySet<string>, AppError>> {
    if (this.fail) return err(unavailable('connections read failed'));
    return ok(new Set(userIds.filter((id) => this.online.has(id))));
  }
}

/** Answers per token (default `sent`) and records every send. */
export class RecordingPushSender implements PushSender {
  readonly sent: { token: string; payload: PushPayload }[] = [];
  readonly outcomes = new Map<string, PushOutcome>();
  throwFor = new Set<string>();

  async send(token: string, payload: PushPayload): Promise<PushOutcome> {
    this.sent.push({ token, payload });
    if (this.throwFor.has(token)) throw new Error('boom');
    return this.outcomes.get(token) ?? 'sent';
  }
}

/** Answers per endpoint (default `sent`) and records every send. */
export class RecordingWebPushSender implements WebPushSender {
  readonly sent: { subscription: WebPushSubscription; payload: PushPayload }[] = [];
  readonly outcomes = new Map<string, PushOutcome>();

  async send(subscription: WebPushSubscription, payload: PushPayload): Promise<PushOutcome> {
    this.sent.push({ subscription, payload });
    return this.outcomes.get(subscription.endpoint) ?? 'sent';
  }
}

export interface PushFakes extends SendMessagePushPorts {
  readonly events: EventStore;
  readonly devices: FakeDeviceRepository;
  readonly online: FakeOnlineUsers;
  readonly sender: RecordingPushSender;
  readonly webPush: RecordingWebPushSender;
}

export const makePushPorts = (events: EventStore, clock: Clock): PushFakes => ({
  events,
  devices: new FakeDeviceRepository(),
  online: new FakeOnlineUsers(),
  sender: new RecordingPushSender(),
  webPush: new RecordingWebPushSender(),
  clock,
});
