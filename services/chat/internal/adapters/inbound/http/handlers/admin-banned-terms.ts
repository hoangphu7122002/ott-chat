import { appError, ErrorCode, invalid } from '@ott/kernel';
import {
  authenticateAdmin,
  errorResponse,
  noContentResponse,
  okResponse,
  statusForError,
  type HttpRequest,
  type HttpResponse,
} from '@ott/platform/http';
import {
  addBannedTerm,
  listBannedTerms,
  removeBannedTerm,
  renameBannedTerm,
} from '@chat/application/manage-banned-terms.js';
import {
  BANNED_TERM_MAX_LENGTH,
  BANNED_TERM_MIN_LENGTH,
  BANNED_TERMS_MAX,
  type BannedTerm,
} from '@chat/domain/banned-term.js';
import type { BannedTermDto, BannedTermListDto } from '@chat/contract/api/admin.js';
import { parseBannedTermBody } from '@chat/adapters/inbound/http/translate/request.js';
import { requireParam, respondFrom } from '@chat/adapters/inbound/http/handlers.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A built-in term's id is `builtin:<term>` (`builtInDto`); `:` may arrive percent-encoded. */
const BUILT_IN_ID = /^builtin(?::|%3a)/i;

const readOnly = () => errorResponse(appError(ErrorCode.Conflict, 'built-in terms are read-only'));

const toDto = (term: BannedTerm): BannedTermDto => ({
  id: term.id,
  term: term.term,
  builtin: false,
  createdAt: term.createdAt.toISOString(),
  updatedAt: term.updatedAt.toISOString(),
});

const builtInDto = (term: string): BannedTermDto => ({
  id: `builtin:${term}`,
  term,
  builtin: true,
  createdAt: null,
  updatedAt: null,
});

const notConfigured = (): HttpResponse => ({
  status: statusForError(ErrorCode.Internal),
  body: { error: { code: ErrorCode.Internal, message: 'banned terms not configured' } },
});

/**
 * `GET /admin/moderation/terms` (FR-7.1, D-187). Admin only, through `authenticateAdmin`, like the
 * moderation log and review. Answers `BannedTermListDto`: the built-in terms (read-only), then the
 * editable ones. Reads the table, not the enforcement cache.
 */
export async function getBannedTerms(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  const caller = await authenticateAdmin(request, deps.verifyAccessToken, deps.isAdmin);
  if (!caller.ok) return errorResponse(caller.error);
  if (deps.bannedTerms === undefined) return notConfigured();

  const result = await listBannedTerms({
    terms: deps.bannedTerms,
    builtIn: deps.builtInBannedTerms ?? [],
  });
  return respondFrom(result, (view) =>
    okResponse({
      items: [...view.builtIn.map(builtInDto), ...view.items.map(toDto)],
      limits: {
        minLength: BANNED_TERM_MIN_LENGTH,
        maxLength: BANNED_TERM_MAX_LENGTH,
        maxTerms: BANNED_TERMS_MAX,
      },
    } satisfies BannedTermListDto),
  );
}

/** `POST /admin/moderation/terms` `{ term }` — 201 with the term; 409 for a duplicate; 400 outside the limits. */
export async function postBannedTerm(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  const caller = await authenticateAdmin(request, deps.verifyAccessToken, deps.isAdmin);
  if (!caller.ok) return errorResponse(caller.error);
  if (deps.bannedTerms === undefined) return notConfigured();

  const body = parseBannedTermBody(request.body);
  if (!body.ok) return errorResponse(body.error);

  const result = await addBannedTerm(
    {
      terms: deps.bannedTerms,
      builtIn: deps.builtInBannedTerms ?? [],
      clock: deps.clock,
      limiter: deps.limiter,
    },
    { term: body.value.term, actorId: caller.value.userId },
  );
  return respondFrom(result, (term) => okResponse(toDto(term), 201));
}

/** `PUT /admin/moderation/terms/:id` `{ term }` — renames in place. 404 unknown id; 409 duplicate or a built-in id (read-only); 400 outside the limits. */
export async function putBannedTerm(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  const caller = await authenticateAdmin(request, deps.verifyAccessToken, deps.isAdmin);
  if (!caller.ok) return errorResponse(caller.error);
  if (deps.bannedTerms === undefined) return notConfigured();

  const id = requireParam(request, 'id');
  if (!id.ok) return errorResponse(id.error);
  if (BUILT_IN_ID.test(id.value)) return readOnly();
  if (!UUID.test(id.value)) return errorResponse(invalid('`id` is not valid'));
  const body = parseBannedTermBody(request.body);
  if (!body.ok) return errorResponse(body.error);

  const result = await renameBannedTerm(
    {
      terms: deps.bannedTerms,
      builtIn: deps.builtInBannedTerms ?? [],
      clock: deps.clock,
      limiter: deps.limiter,
    },
    { id: id.value, term: body.value.term, actorId: caller.value.userId },
  );
  return respondFrom(result, (term) => okResponse(toDto(term)));
}

/** `DELETE /admin/moderation/terms/:id` — 204; 404 for an unknown or already removed id; 409 for a built-in id (read-only). */
export async function deleteBannedTerm(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  const caller = await authenticateAdmin(request, deps.verifyAccessToken, deps.isAdmin);
  if (!caller.ok) return errorResponse(caller.error);
  if (deps.bannedTerms === undefined) return notConfigured();

  const id = requireParam(request, 'id');
  if (!id.ok) return errorResponse(id.error);
  if (BUILT_IN_ID.test(id.value)) return readOnly();
  if (!UUID.test(id.value)) return errorResponse(invalid('`id` is not valid'));

  const result = await removeBannedTerm(
    {
      terms: deps.bannedTerms,
      builtIn: deps.builtInBannedTerms ?? [],
      clock: deps.clock,
      limiter: deps.limiter,
    },
    { id: id.value, actorId: caller.value.userId },
  );
  return respondFrom(result, noContentResponse);
}
