import Foundation
import OttApplication
import OttDomain
import OttKernel
import OttPlatform

/// Every call to `/api/v1`. Adds the bearer token; on a 401 refreshes once and retries once.
/// Implements `SessionGatewayPort` and, in the feature extensions, `ChatAPIPort`, `PeopleAPIPort`
/// and `AdminAPIPort`.
///
/// Refresh is serialized: any number of concurrent 401s share the one refresh in flight, and a
/// request whose token was already replaced just retries with the new one. Supabase rotates
/// refresh tokens, so a second concurrent refresh would be refused and end the session.
public actor APIClient: SessionGatewayPort {
    public let config: APIConfig

    public nonisolated let events: AsyncStream<SessionEvent>
    private let eventContinuation: AsyncStream<SessionEvent>.Continuation

    private let auth: any AuthPort
    private let tokenStore: any TokenStorePort
    private let transport: HTTPTransport
    private let time: any TimeSource
    private var tokens: AuthTokens?
    private var refreshTask: Task<AuthTokens, any Error>?

    public init(
        config: APIConfig,
        auth: any AuthPort,
        tokenStore: any TokenStorePort,
        transport: HTTPTransport = HTTPTransport(),
        time: any TimeSource = SystemTimeSource()
    ) {
        self.config = config; self.auth = auth; self.tokenStore = tokenStore; self.transport = transport; self.time = time
        (events, eventContinuation) = AsyncStream.makeStream(of: SessionEvent.self)
    }

    deinit { eventContinuation.finish() }

    // MARK: - SessionGatewayPort

    /// Installs tokens (after sign-in or restore). Does not write the store: the caller owns that.
    public func setTokens(_ tokens: AuthTokens?) {
        self.tokens = tokens
    }

    public var currentUser: AuthUser? { tokens?.user }
    public var currentTokens: AuthTokens? { tokens }

    @discardableResult
    public func refreshNow() async throws -> AuthTokens {
        guard let current = tokens else { throw APIError.notSignedIn }
        return try await refresh(replacing: current.accessToken)
    }

    // MARK: - Requests

    public func send<T: Decodable & Sendable>(_ request: APIRequest, as type: T.Type = T.self) async throws -> T {
        let data = try await perform(request)
        do {
            return try JSONCoding.decoder().decode(T.self, from: data)
        } catch {
            throw APIError.decoding(String(describing: error))
        }
    }

    /// For 204 routes (or any route whose body is ignored).
    public func sendVoid(_ request: APIRequest) async throws {
        _ = try await perform(request)
    }

    public func get<T: Decodable & Sendable>(_ path: String, query: [URLQueryItem] = []) async throws -> T {
        try await send(.get(path, query: query))
    }

    // MARK: - Internals

    private func perform(_ request: APIRequest) async throws -> Data {
        guard var current = tokens else { throw APIError.notSignedIn }

        if current.expires(within: SessionPolicy.refreshLeeway, now: time.now()) {
            do {
                current = try await refresh(replacing: current.accessToken)
            } catch APIError.sessionExpired {
                throw APIError.sessionExpired
            } catch {
                // Transient: try the old token; it may still be good.
            }
        }

        var response = try await transmit(request, bearer: current.accessToken)
        if response.status == 401 {
            let fresh = try await refresh(replacing: current.accessToken)
            response = try await transmit(request, bearer: fresh.accessToken)
            if response.status == 401 {
                endSession()
                throw APIError.sessionExpired
            }
        }
        guard (200..<300).contains(response.status) else { throw APIError.server(Self.serverError(from: response)) }
        return response.data
    }

    private func transmit(_ request: APIRequest, bearer: String) async throws -> HTTPResponse {
        guard let url = URLBuilder.url(base: config.apiBaseURL, path: request.path, query: request.query) else {
            throw APIError.invalidResponse
        }
        var headers = ["Authorization": "Bearer \(bearer)", "Accept": "application/json"]
        if request.body != nil { headers["Content-Type"] = "application/json" }
        do {
            return try await transport.send(HTTPRequest(method: request.method, url: url, headers: headers, body: request.body))
        } catch let error as HTTPTransportError {
            switch error {
            case let .unreachable(message): throw APIError.transport(message)
            case .notHTTP: throw APIError.invalidResponse
            }
        }
    }

    /// One refresh at a time. `stale` is the access token the caller just used.
    private func refresh(replacing stale: String) async throws -> AuthTokens {
        // Someone else already replaced the token this caller used: just use theirs.
        if let current = tokens, current.accessToken != stale { return current }
        if let inFlight = refreshTask { return try await inFlight.value }
        guard let current = tokens else { throw APIError.notSignedIn }

        let task = Task { try await self.performRefresh(current) }
        refreshTask = task
        return try await task.value
    }

    private func performRefresh(_ current: AuthTokens) async throws -> AuthTokens {
        defer { refreshTask = nil }
        eventContinuation.yield(.refreshStarted)
        do {
            let fresh = try await auth.refresh(refreshToken: current.refreshToken)
            tokens = fresh
            try? tokenStore.save(fresh)
            eventContinuation.yield(.refreshed(fresh))
            return fresh
        } catch let error as AuthError where error.endsSession {
            endSession()
            throw APIError.sessionExpired
        } catch {
            eventContinuation.yield(.refreshFailedTransiently)
            throw APIError.transport(error.localizedDescription)
        }
    }

    private func endSession() {
        guard tokens != nil else { return }
        tokens = nil
        try? tokenStore.clear()
        eventContinuation.yield(.sessionLost)
    }

    // MARK: - Error mapping

    static func serverError(from response: HTTPResponse) -> ServerError {
        let retryAfter = response.header("Retry-After").flatMap(parseRetryAfter)
        if let body = try? JSONCoding.decoder().decode(ServerErrorBody.self, from: response.data) {
            return ServerError(status: response.status, body: body.error, retryAfter: retryAfter)
        }
        // API Gateway and CloudFront answer in their own shapes (`{"message": "Too Many Requests"}`, HTML).
        struct Gateway: Decodable { let message: String? }
        let message = (try? JSONCoding.decoder().decode(Gateway.self, from: response.data))?.message
            ?? HTTPURLResponse.localizedString(forStatusCode: response.status)
        return ServerError(status: response.status, code: .unknown("HTTP_\(response.status)"), message: message, detail: nil, retryAfter: retryAfter)
    }

    static func parseRetryAfter(_ value: String) -> TimeInterval? {
        let trimmed = value.trimmingCharacters(in: .whitespaces)
        if let seconds = TimeInterval(trimmed) { return max(0, seconds) }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "GMT")
        formatter.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
        return formatter.date(from: trimmed).map { max(0, $0.timeIntervalSinceNow) }
    }
}
