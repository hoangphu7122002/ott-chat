import { generateKeyPairSync } from 'node:crypto';
import { NotFound, S3Client, type S3ClientConfig } from '@aws-sdk/client-s3';
import { describe, expect, it, vi } from 'vitest';
import { createMediaSigner } from '@chat/adapters/outbound/media/media-signer.js';
import { mediaKeyPrefix } from '@chat/contract/api/media.js';

/**
 * A real `S3Client`, never sent anywhere. `createPresignedPost` (and the
 * `HeadObjectCommand` path in `verify`, when it is reached) need `region()`
 * and `credentials()` off `client.config` to build a signature — that part is
 * pure local crypto and never touches the network, so a client with dummy
 * static credentials is enough for every test below that does not also stub
 * `send`.
 */
const testClientConfig: S3ClientConfig = {
  region: 'ap-southeast-1',
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
};

const config = {
  bucket: 'ott-media',
  cdnDomain: 'd123abc.cloudfront.net',
  keyPairId: 'test-key-pair',
  privateKey: generateKeyPairSync('rsa', { modulusLength: 2048 })
    .privateKey.export({ type: 'pkcs1', format: 'pem' })
    .toString(),
};

/** Decodes the base64 JSON policy `createPresignedPost` signs, so a test can read its conditions back. */
function decodePolicy(fields: Record<string, string>): { conditions: unknown[] } {
  const policy = fields['Policy'];
  if (policy === undefined) throw new Error('no Policy field on the presigned post');
  return JSON.parse(Buffer.from(policy, 'base64').toString('utf8')) as { conditions: unknown[] };
}

describe('createMediaSigner', () => {
  describe('uploadUrl', () => {
    it('carries a content-length-range condition for the given maxBytes', async () => {
      const signer = createMediaSigner(new S3Client(testClientConfig), config);
      const result = await signer.uploadUrl('user-1', 'image/png', 10 * 1024 * 1024);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const policy = decodePolicy(result.value.fields);
      expect(policy.conditions).toContainEqual(['content-length-range', 0, 10 * 1024 * 1024]);
    });

    it('pins the Content-Type as a required field, not merely a suggestion', async () => {
      const signer = createMediaSigner(new S3Client(testClientConfig), config);
      const result = await signer.uploadUrl('user-1', 'image/webp', 10 * 1024 * 1024);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.fields['Content-Type']).toBe('image/webp');
    });

    it('sets Content-Disposition (and its exact-match condition) for a document, given a filename', async () => {
      const signer = createMediaSigner(new S3Client(testClientConfig), config);
      const result = await signer.uploadUrl(
        'user-1',
        'application/pdf',
        10 * 1024 * 1024,
        'Báo cáo tháng 9.pdf',
      );

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const disposition = result.value.fields['Content-Disposition'];
      expect(disposition).toBe(
        `attachment; filename="Bao cao thang 9.pdf"; filename*=UTF-8''B%C3%A1o%20c%C3%A1o%20th%C3%A1ng%209.pdf`,
      );
      // `createPresignedPost` folds every `Fields` entry into an exact-match
      // policy condition automatically (same mechanism `Content-Type` already
      // relies on) — proving the field exists here is enough to prove the
      // client cannot substitute a different one, but this pins the shape
      // that guarantee actually takes in the signed policy.
      const policy = decodePolicy(result.value.fields);
      expect(policy.conditions).toContainEqual({ 'Content-Disposition': disposition });
    });

    it('never sets Content-Disposition for an image or video, even given a filename', async () => {
      const signer = createMediaSigner(new S3Client(testClientConfig), config);
      const result = await signer.uploadUrl('user-1', 'image/png', 10 * 1024 * 1024, 'photo.png');

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.fields['Content-Disposition']).toBeUndefined();
    });

    it('omits Content-Disposition for a document when no filename is given', async () => {
      const signer = createMediaSigner(new S3Client(testClientConfig), config);
      const result = await signer.uploadUrl('user-1', 'application/pdf', 10 * 1024 * 1024);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.fields['Content-Disposition']).toBeUndefined();
    });

    it('keys the upload under the verified caller’s own prefix', async () => {
      const signer = createMediaSigner(new S3Client(testClientConfig), config);
      const result = await signer.uploadUrl('user-1', 'image/png', 1024);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.key.startsWith(mediaKeyPrefix('user-1'))).toBe(true);
      // Never another caller's prefix.
      expect(result.value.key.startsWith(mediaKeyPrefix('user-2'))).toBe(false);
    });
  });

  describe('viewUrl', () => {
    it('returns a CloudFront-signed URL for the given key', async () => {
      const signer = createMediaSigner(new S3Client(testClientConfig), config);
      const result = await signer.viewUrl('uploads/user-1/some-key');

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.startsWith('https://d123abc.cloudfront.net/uploads/user-1/some-key')).toBe(true);
      expect(result.value).toContain('Key-Pair-Id=test-key-pair');
      expect(result.value).toContain('Signature=');
      expect(result.value).toContain('Expires=');
    });
  });

  describe('verify', () => {
    it('refuses a key under another user’s prefix without ever calling S3', async () => {
      const send = vi.fn(() => {
        throw new Error('S3 should never be called for a key outside the caller’s prefix');
      });
      const fakeS3 = { send } as unknown as S3Client;
      const signer = createMediaSigner(fakeS3, config);

      const result = await signer.verify('user-1', `${mediaKeyPrefix('user-2')}some-key`);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error.code).toBe('FORBIDDEN');
      expect(send).not.toHaveBeenCalled();
    });

    it.each(['../user-2/x', 'a/b', '%2e%2e', 'a b', ''])(
      'refuses a key whose name after the caller’s prefix is not one plain segment (%s)',
      async (name) => {
        const send = vi.fn();
        const signer = createMediaSigner({ send } as unknown as S3Client, config);

        const result = await signer.verify('user-1', `${mediaKeyPrefix('user-1')}${name}`);

        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.error.code).toBe('FORBIDDEN');
        expect(send).not.toHaveBeenCalled();
      },
    );

    it('returns what S3 actually reports for content type and size', async () => {
      const send = vi.fn(async () => ({ ContentType: 'image/png', ContentLength: 12345 }));
      const fakeS3 = { send } as unknown as S3Client;
      const signer = createMediaSigner(fakeS3, config);

      const key = `${mediaKeyPrefix('user-1')}some-key`;
      const result = await signer.verify('user-1', key);

      expect(result).toEqual({ ok: true, value: { contentType: 'image/png', sizeBytes: 12345 } });
    });

    it('maps a missing object to NotFound', async () => {
      const send = vi.fn(async () => {
        throw new NotFound({ message: 'not found', $metadata: {} });
      });
      const fakeS3 = { send } as unknown as S3Client;
      const signer = createMediaSigner(fakeS3, config);

      const result = await signer.verify('user-1', `${mediaKeyPrefix('user-1')}missing-key`);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error.code).toBe('NOT_FOUND');
    });
  });
});
