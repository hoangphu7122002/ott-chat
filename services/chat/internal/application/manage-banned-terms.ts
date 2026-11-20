import {
  appError,
  err,
  ErrorCode,
  invalid,
  ok,
  uuidv7,
  type AppError,
  type Clock,
  type RateLimiter,
  type Result,
} from '@ott/kernel';
import {
  BANNED_TERMS_MAX,
  createBannedTerm,
  foldForMatching,
  type BannedTerm,
  type MatchableTerm,
} from '@chat/domain/banned-term.js';
import type { BannedTermRepository } from './ports.js';
import { ChatRate, takeRate } from './rate-rules.js';

/**
 * FR-7.1, D-187 — an admin edits the banned-term list. Admin only: the caller is authenticated
 * by the handler (D-125) and not re-checked here.
 *
 * `builtIn` is the code floor (D-116, tier 1) the entrypoint hands in. It is listed, read-only,
 * and cannot be added again, renamed to or removed: it is not in the table.
 */
export interface BannedTermsView {
  readonly builtIn: readonly string[];
  readonly items: readonly BannedTerm[];
}

type Ports = { terms: BannedTermRepository; builtIn: readonly string[] };

/**
 * Writes spend `chat.preference`, an existing per-user rule, rather than a rule of their own: the
 * chat function's environment is at AWS's 4 KB cap, and a rule is ~25 bytes of it. Only an admin
 * reaches these, one tap at a time, so 120 a minute is a brake on a script and nothing else.
 */
type WritePorts = Ports & { clock: Clock; limiter?: RateLimiter | undefined };

export const listBannedTerms = async (ports: Ports): Promise<Result<BannedTermsView, AppError>> => {
  const items = await ports.terms.list();
  if (!items.ok) return items;
  return ok({ builtIn: ports.builtIn, items: items.value });
};

const refuseBuiltIn = (ports: Ports, next: MatchableTerm): AppError | null =>
  ports.builtIn.some((term) => foldForMatching(term) === next.normalized)
    ? appError(ErrorCode.Conflict, `"${next.term}" is a built-in term and is always enforced`)
    : null;

/** Validates, refuses a duplicate of a built-in term or a full list, then inserts. A duplicate live term is `CONFLICT`. */
export const addBannedTerm = async (
  ports: WritePorts,
  input: { readonly term: string; readonly actorId: string },
): Promise<Result<BannedTerm, AppError>> => {
  const limited = await takeRate(ports.limiter, ChatRate.preference, input.actorId);
  if (!limited.ok) return limited;
  const parsed = createBannedTerm(input.term);
  if (!parsed.ok) return parsed;
  const builtIn = refuseBuiltIn(ports, parsed.value);
  if (builtIn !== null) return err(builtIn);

  const live = await ports.terms.list();
  if (!live.ok) return live;
  if (live.value.length >= BANNED_TERMS_MAX) {
    return err(invalid(`the list is full: at most ${BANNED_TERMS_MAX} terms`));
  }

  const now = ports.clock.now();
  const created: BannedTerm = {
    id: uuidv7(),
    ...parsed.value,
    createdBy: input.actorId,
    createdAt: now,
    updatedBy: input.actorId,
    updatedAt: now,
  };
  const saved = await ports.terms.create(created);
  if (!saved.ok) return saved;
  return ok(created);
};

/** Renames (or re-spells) a term in place. `NOT_FOUND`; `CONFLICT` with another live or a built-in term. */
export const renameBannedTerm = async (
  ports: WritePorts,
  input: { readonly id: string; readonly term: string; readonly actorId: string },
): Promise<Result<BannedTerm, AppError>> => {
  const limited = await takeRate(ports.limiter, ChatRate.preference, input.actorId);
  if (!limited.ok) return limited;
  const parsed = createBannedTerm(input.term);
  if (!parsed.ok) return parsed;
  const builtIn = refuseBuiltIn(ports, parsed.value);
  if (builtIn !== null) return err(builtIn);
  return ports.terms.rename(input.id, parsed.value, input.actorId, ports.clock.now());
};

/** Soft delete. `NOT_FOUND` for an unknown or already removed id. */
export const removeBannedTerm = async (
  ports: WritePorts,
  input: { readonly id: string; readonly actorId: string },
): Promise<Result<void, AppError>> => {
  const limited = await takeRate(ports.limiter, ChatRate.preference, input.actorId);
  if (!limited.ok) return limited;
  return ports.terms.remove(input.id, input.actorId, ports.clock.now());
};
