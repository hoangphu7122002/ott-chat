import { ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { uuidv7 } from '@ott/kernel';
import { createObjectPurgerFromConfig } from '@ott/platform/storage';
import { describe, expect, it } from 'vitest';
import { purgeUserMedia } from '@media/application/handle-account-deleted.js';

/**
 * Real S3 semantics on LocalStack (`make dev-up`): the bucket `scripts/localstack-init`
 * creates. Every test uses its own random user ids (D-90), so nothing here depends on
 * what else is in the bucket.
 */
const ENDPOINT = process.env['LOCALSTACK_ENDPOINT'] ?? 'http://127.0.0.1:4566';
const BUCKET = process.env['MEDIA_BUCKET'] ?? 'ott-media';

const s3 = new S3Client({
  endpoint: ENDPOINT,
  region: 'ap-southeast-1',
  forcePathStyle: true,
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
});
const objects = createObjectPurgerFromConfig({ bucket: BUCKET, endpoint: ENDPOINT });

const put = (key: string) =>
  s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: 'x', ContentType: 'image/png' }));

const keysUnder = async (prefix: string): Promise<string[]> => {
  const listed = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefix }));
  return (listed.Contents ?? []).map((object) => object.Key ?? '');
};

describe('purgeUserMedia against S3 (FR-1.12, D-147)', () => {
  it('removes a user’s uploads and profile picture and leaves everyone else’s', async () => {
    const gone = uuidv7();
    const other = uuidv7();
    const keys = [
      `uploads/${gone}/${uuidv7()}`,
      `uploads/${gone}/${uuidv7()}`,
      `avatars/users/${gone}/${uuidv7()}.webp`,
    ];
    const kept = [`uploads/${other}/${uuidv7()}`, `avatars/users/${other}/${uuidv7()}.webp`];
    await Promise.all([...keys, ...kept].map(put));

    const result = await purgeUserMedia({ objects }, gone);

    expect(result).toEqual({ ok: true, value: 3 });
    expect(await keysUnder(`uploads/${gone}/`)).toEqual([]);
    expect(await keysUnder(`avatars/users/${gone}/`)).toEqual([]);
    expect(await keysUnder(`uploads/${other}/`)).toHaveLength(1);
    expect(await keysUnder(`avatars/users/${other}/`)).toHaveLength(1);
  });

  it('is idempotent: a second run removes nothing and succeeds', async () => {
    const gone = uuidv7();
    await put(`uploads/${gone}/${uuidv7()}`);
    await purgeUserMedia({ objects }, gone);

    expect(await purgeUserMedia({ objects }, gone)).toEqual({ ok: true, value: 0 });
  });

  it('a user with no objects at all succeeds with 0', async () => {
    expect(await purgeUserMedia({ objects }, uuidv7())).toEqual({ ok: true, value: 0 });
  });

  it('clears more than one page of objects in a single call', { timeout: 60_000 }, async () => {
    const gone = uuidv7();
    // LocalStack pages at 1000; 1,005 forces a second round of list-then-delete.
    const keys = Array.from({ length: 1005 }, (_, i) => `uploads/${gone}/${i}`);
    for (let i = 0; i < keys.length; i += 100) await Promise.all(keys.slice(i, i + 100).map(put));

    const result = await purgeUserMedia({ objects }, gone);

    expect(result).toEqual({ ok: true, value: 1005 });
    expect(await keysUnder(`uploads/${gone}/`)).toEqual([]);
  });

  it('refuses a group avatar prefix as input: group avatars are never a person’s to delete', async () => {
    const conversationId = uuidv7();
    const key = `avatars/conversations/${conversationId}/${uuidv7()}.webp`;
    await put(key);

    const result = await purgeUserMedia({ objects }, `../conversations/${conversationId}`);

    expect(result.ok).toBe(false);
    expect(await keysUnder(`avatars/conversations/${conversationId}/`)).toEqual([key]);
  });
});
