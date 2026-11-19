import { z } from 'zod';
import { appError, err, ErrorCode, forbidden, invalid, type AppError, type Result } from '@ott/kernel';
import {
  authenticate,
  errorResponse,
  okResponse,
  type HttpRequest,
  type HttpResponse,
} from '@ott/platform/http';
import { historyAccess, isDeleted } from '@chat/domain/membership.js';
import {
  MEDIA_LIMITS,
  MEDIA_URL_TTL_SECONDS,
  mediaKindForContentType,
  type MediaUploadUrlResponse,
  type MediaViewUrlResponse,
} from '@chat/contract/api/media.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';

/**
 * Media upload and viewing URLs (release #6, FR-5.2 … FR-5.4, D-50, D-53,
 * NFR-8). Bytes never pass through either handler: both hand back a URL the
 * browser talks to directly, one to S3 for an upload, one through CloudFront
 * for viewing (`adapters/outbound/media/media-signer.ts` is where either
 * actually gets signed — this file only translates, authorises and calls
 * out).
 */

/**
 * `deps.media` is absent wherever T4's Terraform has not applied yet (see
 * `entrypoints/http/lambda.ts`'s gated block) — an environment mid-rollout,
 * not a bug. Answered as `404`, never `notImplemented`'s `500`: that helper
 * is for a route nobody has built at all (still true of `reactions.ts` and
 * `read-state.ts`), and both of these routes are built now — `routes.ts`
 * already asserts they exist. What is missing here is the capability behind
 * them in *this* deployment, which is exactly what `NOT_FOUND` says.
 */
const mediaUnavailable = (): HttpResponse =>
  errorResponse(appError(ErrorCode.NotFound, 'media is not available in this environment'));

/**
 * Shape only — content type, size, and (QA-7, FR-5.4) the filename a
 * document should later download under. `filename` is capped here too:
 * `content-disposition.ts` already caps what it builds from, but refusing an
 * absurd length before it ever reaches the signer is cheaper than letting
 * the adapter silently truncate it.
 */
const uploadUrlBodySchema = z.object({
  contentType: z.string().min(1),
  sizeBytes: z.number().int().positive(),
  filename: z.string().min(1).max(255).optional(),
  durationMs: z.number().positive().optional(),
});

/**
 * Both routes are `/conversations/:id/…` and both must refuse before signing
 * anything: AGENTS rule 12 says authorisation reads chat's own tables, which
 * `deps.memberships` already does, so a viewing (or upload) URL is never
 * handed to someone who is not — or is no longer — a member.
 *
 * Not `handlers.ts`'s `withCaller`: that helper is module-private there, the
 * same reason `retraction.ts` inlines its own caller check rather than
 * reaching across a file boundary neither release shares work through.
 */
async function requireMember(
  deps: ChatDeps,
  request: HttpRequest,
): Promise<
  Result<
    {
      readonly callerId: string;
      readonly conversationId: string;
      readonly joinedAtSeq: number;
      /** D-163 — set for a former member: the last seq they may still see. */
      readonly ceilingSeq: number | null;
      /** A former member may view what they could read, never upload. */
      readonly live: boolean;
    },
    AppError
  >
> {
  const caller = await authenticate(request, deps.verifyAccessToken);
  if (!caller.ok) return caller;

  const conversationId = request.params['id'];
  if (conversationId === undefined || conversationId.length === 0) {
    return err(invalid('missing id'));
  }

  // D-163: viewing what a former member could read is allowed (the thread they
  // may still scroll shows its pictures); the upload route checks `live`.
  const membership = await deps.memberships.findIncludingFormer(conversationId, caller.value.userId);
  if (!membership.ok) return membership;
  const access = historyAccess(membership.value);
  if (membership.value === null || access === null) {
    return err(forbidden('not a member of this conversation'));
  }

  return {
    ok: true,
    value: {
      callerId: caller.value.userId,
      conversationId,
      // Carried out of here because the membership is already loaded: the media
      // check needs the same FR-2.3 cut-off `historyBefore` uses, and loading
      // the membership a second time to get it would be the seam where the two
      // could drift apart.
      joinedAtSeq: access.floor,
      ceilingSeq: access.ceiling,
      live: !isDeleted(membership.value),
    },
  };
}

/**
 * `POST /conversations/:id/media/upload-url` — a presigned POST, valid 5
 * minutes (NFR-8). The request says only what the browser is about to send;
 * everything else — the key, the expiry, the exact conditions — is the
 * server's to decide. `sizeBytes` is checked against the **kind's** limit
 * here so an oversized upload is refused before a client ever gets a signed
 * answer, but the presign's own `content-length-range` (built in the
 * adapter) is the enforcement that actually matters: it is what S3 checks
 * against the bytes that show up, not what the request claimed in advance.
 */
export async function postMediaUploadUrl(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  const member = await requireMember(deps, request);
  if (!member.ok) return errorResponse(member.error);
  if (!member.value.live) return errorResponse(forbidden('not a member of this conversation'));

  if (deps.media === undefined) return mediaUnavailable();

  const parsed = uploadUrlBodySchema.safeParse(request.body);
  if (!parsed.success) return errorResponse(invalid('the request did not match the expected shape'));

  const kind = mediaKindForContentType(parsed.data.contentType);
  if (kind === undefined) {
    return errorResponse(invalid(`unsupported content type: ${parsed.data.contentType}`));
  }

  const limit = MEDIA_LIMITS[kind];
  if (parsed.data.sizeBytes > limit.maxSizeBytes) {
    return errorResponse(invalid(`${parsed.data.sizeBytes} bytes exceeds the ${kind} limit`));
  }

  // FR-5.14: an over-long recording is refused before a signed answer exists. The
  // authoritative check is `sendMessage`'s, against the message's own `durationMs`.
  if (
    parsed.data.durationMs !== undefined &&
    limit.maxDurationMs !== undefined &&
    parsed.data.durationMs > limit.maxDurationMs
  ) {
    return errorResponse(invalid(`a ${kind} may last at most ${limit.maxDurationMs} ms`));
  }

  const result = await deps.media.uploadUrl(
    member.value.callerId,
    parsed.data.contentType,
    limit.maxSizeBytes,
    parsed.data.filename,
  );
  if (!result.ok) return errorResponse(result.error);

  const body: MediaUploadUrlResponse = result.value;
  return okResponse(body, 201);
}

/**
 * `GET /conversations/:id/media/view-url?key=<key>` — a CloudFront-signed
 * URL, valid 1–2 hours (D-50). `key` is a query parameter, not a path
 * segment: a real key (`uploads/<userId>/<uuid>`, `mediaKeyPrefix`) contains
 * slashes, and a query value is opaque to routing — no segment splitting,
 * no `%2F` decoded out from under the router (#55). `expiresAt` is computed here, from the same
 * `MEDIA_URL_TTL_SECONDS.view` the adapter behind `deps.media` signs with, so
 * the two agree by construction rather than by the handler copying a number
 * the adapter also knows.
 *
 * No `verify` call here: that method exists for T1's `sendMessage`, which
 * must confirm an attachment belongs to whoever is about to reference it. A
 * *viewing* URL is for whoever is already in the conversation — any member
 * may watch a video anyone else in the same conversation sent — so
 * membership is the whole check.
 *
 * Membership is not, however, the whole check on **this** key: `:id` proves
 * only that the caller belongs to *some* conversation. R6 T6 —
 * `deps.messages.mediaBelongsToConversation` proves the key was sent in
 * *this one*, before `deps.media.viewUrl` ever signs anything. A key nothing
 * in this conversation carries answers the same `forbidden` a non-member
 * gets, whether the key belongs to another conversation or does not exist at
 * all — the two must be indistinguishable, or this route becomes an oracle
 * for which keys exist.
 */
export async function getMediaViewUrl(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  const member = await requireMember(deps, request);
  if (!member.ok) return errorResponse(member.error);

  if (deps.media === undefined) return mediaUnavailable();

  const key = request.query['key'];
  if (key === undefined || key.length === 0) return errorResponse(invalid('missing key'));

  const belongs = await deps.messages.mediaBelongsToConversation(
    member.value.conversationId,
    key,
    member.value.joinedAtSeq,
    member.value.ceilingSeq,
  );
  if (!belongs.ok) return errorResponse(belongs.error);
  if (!belongs.value) return errorResponse(forbidden('not available in this conversation'));

  const result = await deps.media.viewUrl(key);
  if (!result.ok) return errorResponse(result.error);

  const body: MediaViewUrlResponse = {
    url: result.value,
    expiresAt: new Date(deps.clock.now().getTime() + MEDIA_URL_TTL_SECONDS.view * 1000).toISOString(),
  };
  return okResponse(body);
}
