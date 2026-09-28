import { HeadObjectCommand, NotFound, S3Client } from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';

/**
 * A bucket whose objects a browser uploads with a presigned POST and anyone
 * then reads through one public base URL (D-122's avatars). No business
 * meaning: it knows nothing of users, groups or avatars, so it lives here
 * rather than being copied into each service that stores such an object
 * (AGENTS rule 19). Which key a caller may use is each service's domain rule,
 * never this module's.
 */
export interface PublicObjectStoreConfig {
  readonly bucket: string;
  /**
   * What a key is appended to, to make its public URL. Deployed: the
   * CloudFront distribution (`https://d….cloudfront.net`), whose `/avatars/*`
   * behaviour reads this bucket. Locally: LocalStack's path-style bucket URL
   * (`http://127.0.0.1:4566/ott-media`).
   */
  readonly publicBaseUrl: string;
  /** LocalStack only. A deployment passes nothing and gets the regional endpoint. */
  readonly endpoint?: string;
}

export interface PresignedUpload {
  readonly url: string;
  readonly fields: Record<string, string>;
}

export interface StoredObject {
  readonly contentType: string;
  readonly sizeBytes: number;
}

export interface PublicObjectStore {
  /**
   * A presigned POST for exactly `key`: `Content-Type` is a fixed form field
   * (and an `eq` condition), and `content-length-range` caps the bytes S3
   * accepts. Valid for `expiresSeconds`. Never throws.
   */
  presignUpload(
    key: string,
    contentType: string,
    maxBytes: number,
    expiresSeconds: number,
  ): Promise<Result<PresignedUpload, AppError>>;

  /** What S3 holds under `key`, or `null` when nothing does. Never throws. */
  head(key: string): Promise<Result<StoredObject | null, AppError>>;

  /** The URL anyone may load `key` from. Pure. */
  publicUrl(key: string): string;
}

const toInternal = (op: string, error: unknown): AppError => {
  const name = error instanceof Error ? error.name : undefined;
  const message = error instanceof Error ? error.message : 'unknown storage error';
  return appError(
    ErrorCode.Internal,
    `${op}: ${message}`,
    name === undefined ? undefined : { errorName: name },
  );
};

const isNotFound = (error: unknown): boolean => {
  if (error instanceof NotFound) return true;
  const status = (error as { $metadata?: { httpStatusCode?: number } } | undefined)?.$metadata
    ?.httpStatusCode;
  return status === 404;
};

/** Takes the client as an argument, so a unit test can hand it one with dummy credentials. */
export const createPublicObjectStore = (s3: S3Client, config: PublicObjectStoreConfig): PublicObjectStore => {
  const base = config.publicBaseUrl.replace(/\/+$/, '');
  return {
    async presignUpload(key, contentType, maxBytes, expiresSeconds) {
      try {
        const { url, fields } = await createPresignedPost(s3, {
          Bucket: config.bucket,
          Key: key,
          Expires: expiresSeconds,
          Fields: { 'Content-Type': contentType },
          Conditions: [
            ['content-length-range', 1, maxBytes],
            ['eq', '$Content-Type', contentType],
          ],
        });
        return ok({ url, fields });
      } catch (error) {
        return err(toInternal('presignUpload', error));
      }
    },

    async head(key) {
      try {
        const head = await s3.send(new HeadObjectCommand({ Bucket: config.bucket, Key: key }));
        if (head.ContentType === undefined || head.ContentLength === undefined) {
          return err(appError(ErrorCode.Internal, `head: S3 reported no content type or size for ${key}`));
        }
        return ok({ contentType: head.ContentType, sizeBytes: head.ContentLength });
      } catch (error) {
        if (isNotFound(error)) return ok(null);
        return err(toInternal('head', error));
      }
    },

    publicUrl: (key) => `${base}/${key}`,
  };
};

/**
 * Builds the S3 client too, so a caller in another package (the dev server,
 * a Lambda entrypoint) never has to name `S3Client`: two copies of the SDK
 * resolved by two packages fail to typecheck against each other (see
 * `createMediaSignerFromEnv` in chat).
 */
export const createPublicObjectStoreFromConfig = (config: PublicObjectStoreConfig): PublicObjectStore =>
  createPublicObjectStore(
    new S3Client(
      config.endpoint === undefined
        ? {}
        : {
            endpoint: config.endpoint,
            region: 'ap-southeast-1',
            forcePathStyle: true,
            // LocalStack does not check these; the SDK refuses to run with none.
            credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
          },
    ),
    config,
  );
