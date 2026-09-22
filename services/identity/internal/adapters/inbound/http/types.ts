import type { AppError, Clock, Result } from '@ott/kernel';
import type { ContactRepository, ProfileRepository } from '@identity/application/ports.js';

/**
 * The one caller identity fact every handler needs. Deliberately narrower than
 * `@ott/platform`'s `VerifiedUser` (this layer must not import a concrete JWT
 * library) — the two shapes happen to match today; if they diverge, the
 * composition root adapts, not this file.
 */
export interface VerifiedCaller {
  readonly userId: string;
  readonly email: string;
}

/** Injected rather than imported, so a unit test never has to load `@ott/platform`'s config. */
export type VerifyAccessToken = (token: string) => Promise<Result<VerifiedCaller, AppError>>;

/**
 * A transport-neutral request. Both `scripts/dev-server` (Express) and
 * `entrypoints/http` (API Gateway) build one of these; nothing past this
 * point knows which transport it came from.
 */
export interface HttpRequest {
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly params: Readonly<Record<string, string>>;
  readonly query: Readonly<Record<string, string | undefined>>;
  readonly body: unknown;
}

export interface HttpResponse {
  readonly status: number;
  readonly body?: unknown;
}

/** What every handler needs, provided by whichever composition root wires it. */
export interface HttpDeps {
  readonly profiles: ProfileRepository;
  readonly contacts: ContactRepository;
  readonly clock: Clock;
  readonly verifyAccessToken: VerifyAccessToken;
}

export type HttpHandler = (deps: HttpDeps, request: HttpRequest) => Promise<HttpResponse>;
