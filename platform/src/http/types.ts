import type { AppError, Result } from '@ott/kernel';

/**
 * A transport-neutral request. Express in `tools/dev-server` and API Gateway in a
 * service's entrypoint each build one of these; nothing past this point knows
 * which transport it came from — which is why the same handlers serve both.
 */
export interface HttpRequest {
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly params: Readonly<Record<string, string>>;
  readonly query: Readonly<Record<string, string | undefined>>;
  readonly body: unknown;
}

export interface HttpResponse {
  readonly status: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: unknown;
}

export type HttpMethod = 'get' | 'patch' | 'post' | 'delete' | 'put';

/** The one caller identity fact every handler needs, in every service. */
export interface VerifiedCaller {
  readonly userId: string;
  readonly email: string;
}

/**
 * Injected rather than imported, so a unit test never has to load the config
 * module — which validates the environment at load and throws when it is absent.
 */
export type VerifyAccessToken = (token: string) => Promise<Result<VerifiedCaller, AppError>>;

/**
 * A handler is generic in what it needs. Every service declares its own deps —
 * its repositories, its clock — and the route table carries that type through,
 * so one service's routes cannot be mounted with another's dependencies.
 */
export type HttpHandler<Deps> = (deps: Deps, request: HttpRequest) => Promise<HttpResponse>;

export interface Route<Deps> {
  readonly method: HttpMethod;
  /** Express-style, relative to the app's `basePath`: `/contacts/:id`. */
  readonly path: string;
  readonly handler: HttpHandler<Deps>;
}

/** A service's HTTP surface: where it is mounted, and what it answers. */
export interface HttpApp<Deps> {
  readonly basePath: string;
  readonly routes: readonly Route<Deps>[];
}
