import { describe, expect, it } from 'vitest';
import { fixedClock } from '@ott/kernel';
import { handleAccountDeleted, purgeUserMedia } from '@media/application/handle-account-deleted.js';
import { LAST_DELIVERY_ATTEMPT } from '@identity/contract/events/account-deletion-step-reported.js';
import { FakeMediaObjects, RecordingStepReporter } from '@media/tests/unit/fakes.js';

const GONE = '0196f3a0-1111-7222-8333-944455556666';
const OTHER = '0196f3a0-1111-7222-8333-944455557777';
const NOW = new Date('2026-02-01T00:00:00.000Z');
const event = { type: 'AccountDeleted' as const, eventId: 'e1', occurredAt: NOW.toISOString(), userId: GONE };

const bucket = () =>
  new FakeMediaObjects(
    new Set([
      `uploads/${GONE}/a`,
      `uploads/${GONE}/b`,
      `avatars/users/${GONE}/pic.webp`,
      `uploads/${OTHER}/keep`,
      `avatars/users/${OTHER}/keep.webp`,
      'avatars/conversations/c1/group.webp',
    ]),
  );

const setup = () => {
  const objects = bucket();
  const reporter = new RecordingStepReporter();
  return { objects, reporter, ports: { objects, reporter, clock: fixedClock(NOW) } };
};

describe('purgeUserMedia (FR-1.12, D-147)', () => {
  it('removes the user’s uploads and profile picture and nothing else', async () => {
    const { objects, ports } = setup();

    const result = await purgeUserMedia(ports, GONE);

    expect(result).toEqual({ ok: true, value: 3 });
    expect([...objects.keys].sort()).toEqual(
      [
        `avatars/users/${OTHER}/keep.webp`,
        'avatars/conversations/c1/group.webp',
        `uploads/${OTHER}/keep`,
      ].sort(),
    );
  });

  it('is idempotent: a second run removes nothing and succeeds', async () => {
    const { ports } = setup();
    await purgeUserMedia(ports, GONE);

    expect(await purgeUserMedia(ports, GONE)).toEqual({ ok: true, value: 0 });
  });

  it('an id that is not a uuid never reaches the bucket', async () => {
    const { objects, ports } = setup();

    const result = await purgeUserMedia(ports, '../');

    expect(result.ok).toBe(false);
    expect(objects.prefixesDeleted).toEqual([]);
  });
});

describe('handleAccountDeleted — media (D-147)', () => {
  it('purges, then reports the media step done', async () => {
    const { ports, reporter } = setup();

    const result = await handleAccountDeleted(ports, event, 1);

    expect(result.ok).toBe(true);
    expect(reporter.reports).toEqual([
      expect.objectContaining({ step: 'media', outcome: 'done', userId: GONE, reason: null }),
    ]);
  });

  it('a failure before the last attempt reports nothing — SQS will redeliver', async () => {
    const { ports, objects, reporter } = setup();
    objects.failWith = { code: 'INTERNAL', message: 'S3 down' };

    const result = await handleAccountDeleted(ports, event, LAST_DELIVERY_ATTEMPT - 1);

    expect(result.ok).toBe(false);
    expect(reporter.reports).toEqual([]);
  });

  it('on the last attempt the failure is reported, so an admin sees which step is stuck', async () => {
    const { ports, objects, reporter } = setup();
    objects.failWith = { code: 'INTERNAL', message: 'S3 down' };

    const result = await handleAccountDeleted(ports, event, LAST_DELIVERY_ATTEMPT);

    expect(result.ok).toBe(false);
    expect(reporter.reports).toEqual([expect.objectContaining({ step: 'media', outcome: 'failed' })]);
    expect(reporter.reports[0]?.reason).toContain('S3 down');
  });

  it('a failed report fails the record so the purge and the report run again', async () => {
    const { ports, reporter } = setup();
    reporter.failWith = { code: 'INTERNAL', message: 'sns down' };

    expect((await handleAccountDeleted(ports, event, 1)).ok).toBe(false);
  });
});
