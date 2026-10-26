import { HeadObjectCommand, NotFound, S3Client } from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl as getCloudFrontSignedUrl } from '@aws-sdk/cloudfront-signer';
import {
  appError,
  err,
  ErrorCode,
  forbidden,
  notFound,
  ok,
  uuidv7,
  type AppError,
  type Result,
} from '@ott/kernel';
import { mediaKeyPrefix, mediaKindForContentType, MEDIA_URL_TTL_SECONDS } from '@chat/contract/api/media.js';
import type { MediaUrlSigner } from '@chat/application/ports.js';
import { buildAttachmentContentDisposition } from './content-disposition.js';

/**
 * What `createMediaSigner` needs from the environment — S3 for storage,
 * CloudFront for viewing. Kept as a plain object rather than read from
 * `process.env` in here: this module is imported by unit tests too, and a
 * test constructing this adapter must never depend on an environment variable
 * existing (same reasoning as `createEventPublisher` taking its topic ARN as
 * an argument rather than reading it itself).
 */
export interface MediaSignerConfig {
  /** Where uploads and their bytes actually live. */
  readonly bucket: string;
  /** The CloudFront distribution's domain, no scheme (`d123abc.cloudfront.net`). */
  readonly cdnDomain: string;
  /** The CloudFront key pair this environment signs with. */
  readonly keyPairId: string;
  /** The matching private key, PEM-encoded, already decoded from however the environment carried it (see `readMediaSignerConfig` in `entrypoints/http/lambda.ts` for why that is base64, never a raw env var). */
  readonly privateKey: string;
}

/** The part of a media key after `mediaKeyPrefix`: a uuid, nothing else that could be a path. */
const MEDIA_KEY_NAME = /^[A-Za-z0-9-]{1,64}$/;

/** Every failure here becomes this shape — never thrown — same rule `event-publisher.ts` follows. */
const toInternalError = (op: string, error: unknown): AppError => {
  const name = error instanceof Error ? error.name : undefined;
  const message = error instanceof Error ? error.message : 'unknown media error';
  return appError(
    ErrorCode.Internal,
    `${op}: ${message}`,
    name === undefined ? undefined : { errorName: name },
  );
};

/**
 * S3 for storage, CloudFront for viewing (release #6). Bytes never pass
 * through this adapter in either direction — `uploadUrl` and `viewUrl` each
 * hand back a URL the browser talks to directly.
 *
 * Takes the S3 client and the signing config as constructor arguments, never a
 * module singleton — same rule every outbound adapter here follows (see
 * `events/event-publisher.ts`).
 */
export const createMediaSigner = (s3: S3Client, config: MediaSignerConfig): MediaUrlSigner => ({
  /**
   * A presigned POST (NFR-8: 5 minutes), never a presigned PUT — this URL is
   * handed to a browser, which is not trusted, so the conditions carry what a
   * PUT cannot: `content-length-range` pins the **kind's** limit (the caller
   * decides `maxBytes` by looking `contentType` up in `MEDIA_LIMITS` before
   * calling this), and `Fields['Content-Type']` pins the content type as a
   * required form field rather than a suggestion.
   *
   * The key is `uploads/<callerId>/<uuid>` — D-53's shape, from the verified
   * caller, never from anything the request could have supplied — so a
   * client can never write into another user's prefix.
   *
   * `filename` (QA-7, FR-5.4) is set as `Fields['Content-Disposition']` only
   * for a **document**: `mediaKindForContentType` is looked up from the
   * already-verified `contentType`, never from anything else the request
   * says, so this can never disagree with `MEDIA_LIMITS`. An image or video
   * is left alone — both render inline (`<img>`, `<video>`), and forcing a
   * download would break exactly the rendering D-51/D-52 assume. `Fields`
   * entries become **exact-match** policy conditions automatically —
   * `createPresignedPost` folds every one of them into `conditions` before
   * signing (same as `Content-Type` already relies on above) — so a client
   * cannot post a different `Content-Disposition` than the one signed here.
   */
  async uploadUrl(
    callerId: string,
    contentType: string,
    maxBytes: number,
    filename?: string,
  ): Promise<Result<{ url: string; fields: Record<string, string>; key: string }, AppError>> {
    try {
      const key = `${mediaKeyPrefix(callerId)}${uuidv7()}`;
      const fields: Record<string, string> = { 'Content-Type': contentType };
      if (filename !== undefined && mediaKindForContentType(contentType) === 'document') {
        fields['Content-Disposition'] = buildAttachmentContentDisposition(filename);
      }
      const { url, fields: signedFields } = await createPresignedPost(s3, {
        Bucket: config.bucket,
        Key: key,
        Expires: MEDIA_URL_TTL_SECONDS.upload,
        Fields: fields,
        Conditions: [['content-length-range', 0, maxBytes]],
      });
      return ok({ url, fields: signedFields, key });
    } catch (error) {
      return err(toInternalError('uploadUrl', error));
    }
  },

  /**
   * A CloudFront-signed URL (D-50: 1–2 hours), not an S3 presigned GET — a
   * browser plays video with range requests spread across the whole viewing
   * session, and every one of them carries the signature it was handed at the
   * start; an S3 presign that outlived only the first request would 403
   * mid-playback with nothing in any log that looks like an error.
   */
  async viewUrl(key: string): Promise<Result<string, AppError>> {
    try {
      const url = getCloudFrontSignedUrl({
        url: `https://${config.cdnDomain}/${key}`,
        keyPairId: config.keyPairId,
        privateKey: config.privateKey,
        dateLessThan: new Date(Date.now() + MEDIA_URL_TTL_SECONDS.view * 1000).toISOString(),
      });
      return ok(url);
    } catch (error) {
      return err(toInternalError('viewUrl', error));
    }
  },

  /**
   * FR-5.9, D-53: confirms the object exists and that its key is under the
   * **caller's own** prefix, before a message is ever allowed to reference it.
   * Returns what S3 actually reports for content type and size — never the
   * request's own numbers — because T1's `sendMessage` trusts this over what
   * the client claimed.
   */
  async verify(
    callerId: string,
    key: string,
  ): Promise<Result<{ contentType: string; sizeBytes: number }, AppError>> {
    const prefix = mediaKeyPrefix(callerId);
    if (!key.startsWith(prefix)) {
      return err(forbidden('key does not belong to the caller'));
    }
    // Exactly one plain segment after the prefix — the shape `uploadUrl` mints.
    // A `..`, a second `/` or an encoded byte can never name an object this
    // service created, and must not reach S3 or a CloudFront URL.
    if (!MEDIA_KEY_NAME.test(key.slice(prefix.length))) {
      return err(forbidden('not a media key'));
    }

    try {
      const head = await s3.send(new HeadObjectCommand({ Bucket: config.bucket, Key: key }));
      if (head.ContentType === undefined || head.ContentLength === undefined) {
        return err(appError(ErrorCode.Internal, `verify: S3 reported no content type or size for ${key}`));
      }
      return ok({ contentType: head.ContentType, sizeBytes: head.ContentLength });
    } catch (error) {
      if (error instanceof NotFound) return err(notFound('object'));
      return err(toInternalError('verify', error));
    }
  },
});

/**
 * Builds the S3 client and the signer together, so nothing outside `@ott/chat`
 * ever has to name `S3Client`'s type. That matters specifically for
 * `tools/dev-server/main.ts`: it lives in the workspace root package, which
 * resolves `@aws-sdk/client-s3` through its own `package.json` — a second
 * copy of the same package, at whatever version pnpm happened to pick for
 * that edge. Two structurally-different `S3Client` types crossing a function
 * boundary fail to typecheck under `exactOptionalPropertyTypes`; a caller
 * that only ever sees this factory's return type (`MediaUrlSigner`, defined
 * once, in `ports.ts`) never triggers that comparison.
 *
 * `endpoint` is set only for `make dev` against LocalStack (`docker-compose.yml`
 * has no CloudFront to point at either, which is fine — CloudFront signing is
 * pure local crypto and never calls AWS at all). A real deployment passes
 * nothing and gets the regional endpoint the SDK infers on its own, same as
 * every other client `entrypoints/http/lambda.ts` constructs.
 */
export const createMediaSignerFromEnv = (
  config: MediaSignerConfig,
  options: { readonly endpoint?: string } = {},
): MediaUrlSigner => {
  const s3 = new S3Client(
    options.endpoint === undefined
      ? {}
      : {
          endpoint: options.endpoint,
          region: 'ap-southeast-1',
          forcePathStyle: true,
          // LocalStack does not check these, but the SDK refuses to run with
          // no credentials configured at all (same as every integration test
          // here that talks to LocalStack).
          credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
        },
  );
  return createMediaSigner(s3, config);
};
