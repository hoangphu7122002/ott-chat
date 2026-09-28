import { HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { generateKeyPairSync } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { createMediaSignerFromEnv } from '@chat/adapters/outbound/media/media-signer.js';
import { mediaKeyPrefix } from '@chat/contract/api/media.js';
import { uuidv7 } from '@ott/kernel';

/** Same bucket `scripts/localstack-init/01-resources.sh` creates for `make dev-up`. */
const BUCKET = 'ott-media';
const LOCALSTACK_ENDPOINT = 'http://127.0.0.1:4566';

/**
 * Same dummy-credentials reasoning as every other LocalStack integration test
 * here (`tests/integration/connections-support.ts`): LocalStack does not
 * check them, but the SDK refuses to run with none configured at all.
 */
const rawS3 = new S3Client({
  endpoint: LOCALSTACK_ENDPOINT,
  region: 'ap-southeast-1',
  forcePathStyle: true,
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
});

/**
 * `viewUrl`'s signing is pure local crypto (RSA-SHA1) — no LocalStack support
 * needed or expected, since community LocalStack does not emulate CloudFront
 * at all. A throwaway key pair is enough to prove the adapter can sign with
 * whatever key an environment gives it.
 */
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

const signer = createMediaSignerFromEnv(
  {
    bucket: BUCKET,
    cdnDomain: 'd_test.cloudfront.net',
    keyPairId: 'test-key-pair',
    privateKey: privateKey.export({ type: 'pkcs1', format: 'pem' }).toString(),
  },
  { endpoint: LOCALSTACK_ENDPOINT },
);

const testUserId = (): string => uuidv7();

describe('createMediaSignerFromEnv (LocalStack)', () => {
  beforeAll(async () => {
    // `make dev-up` needed; a clear failure here beats a confusing one below.
    await rawS3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: 'does-not-exist' })).catch((error) => {
      if ((error as { name?: string }).name !== 'NotFound') throw error;
    });
  });

  it('signs a presigned POST that S3 actually accepts, then verify() reports what S3 stored', async () => {
    const callerId = testUserId();
    const contentType = 'image/png';
    const bytes = Buffer.from('not really a png, but S3 does not care');

    const presigned = await signer.uploadUrl(callerId, contentType, 10 * 1024 * 1024);
    expect(presigned.ok).toBe(true);
    if (!presigned.ok) return;

    expect(presigned.value.key.startsWith(mediaKeyPrefix(callerId))).toBe(true);

    const form = new FormData();
    for (const [name, value] of Object.entries(presigned.value.fields)) form.append(name, value);
    form.append('file', new Blob([bytes], { type: contentType }));

    const uploadResponse = await fetch(presigned.value.url, { method: 'POST', body: form });
    expect(uploadResponse.ok, `S3 rejected the presigned upload: ${await uploadResponse.text()}`).toBe(true);

    const verified = await signer.verify(callerId, presigned.value.key);
    expect(verified).toEqual({
      ok: true,
      value: { contentType, sizeBytes: bytes.byteLength },
    });
  });

  // Whether LocalStack's community edition actually *enforces*
  // `content-length-range` at upload time is its own fidelity question, not
  // this adapter's — `media-signer.test.ts` (unit) decodes the signed policy
  // and proves the condition is present, which is what this adapter controls.

  it('stores Content-Disposition as real object metadata for a document upload (QA-7, FR-5.4)', async () => {
    const callerId = testUserId();
    const contentType = 'application/pdf';
    const bytes = Buffer.from('%PDF-1.4 not a real pdf, but S3 does not care');

    const presigned = await signer.uploadUrl(callerId, contentType, 25 * 1024 * 1024, 'Báo cáo tháng 9.pdf');
    expect(presigned.ok).toBe(true);
    if (!presigned.ok) return;

    expect(presigned.value.fields['Content-Disposition']).toBeDefined();

    const form = new FormData();
    for (const [name, value] of Object.entries(presigned.value.fields)) form.append(name, value);
    form.append('file', new Blob([bytes], { type: contentType }));

    const uploadResponse = await fetch(presigned.value.url, { method: 'POST', body: form });
    expect(uploadResponse.ok, `S3 rejected the presigned upload: ${await uploadResponse.text()}`).toBe(true);

    // What actually matters (QA-7): S3 stored the header as real object
    // metadata, so a later GET — through CloudFront in production — sends it
    // back. `verify()` does not surface this (it only reports content type
    // and size), so this reads it straight off `HeadObject`, the same way
    // production's CloudFront distribution would receive it from S3.
    const head = await rawS3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: presigned.value.key }));
    expect(head.ContentDisposition).toBe(
      `attachment; filename="Bao cao thang 9.pdf"; filename*=UTF-8''B%C3%A1o%20c%C3%A1o%20th%C3%A1ng%209.pdf`,
    );
  });

  it('verify() returns NotFound for a key nothing was ever uploaded to', async () => {
    const callerId = testUserId();
    const result = await signer.verify(callerId, `${mediaKeyPrefix(callerId)}${uuidv7()}`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('NOT_FOUND');
  });

  it('viewUrl() signs with whatever CloudFront key pair this environment was given', async () => {
    const result = await signer.viewUrl('uploads/some-user/some-key');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toContain('Key-Pair-Id=test-key-pair');
  });
});
