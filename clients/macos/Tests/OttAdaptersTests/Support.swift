import Foundation
import OttAdapters
import OttApplication
import OttDomain
import OttKernel
import OttPlatform

enum Fixture {
    static func data(_ name: String) throws -> Data {
        guard let url = Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Fixtures") else {
            throw FixtureError.missing(name)
        }
        return try Data(contentsOf: url)
    }

    static func decode<T: Decodable>(_ type: T.Type, _ name: String) throws -> T {
        try JSONDecoder().decode(T.self, from: data(name))
    }

    enum FixtureError: Error { case missing(String) }
}

// MARK: - URLProtocol stub

struct RecordedRequest: Sendable {
    let method: String
    let url: URL
    let headers: [String: String]
    let body: Data?

    var path: String { url.path }
    var bearer: String? { headers["Authorization"]?.replacingOccurrences(of: "Bearer ", with: "") }
    var bodyJSON: [String: Any]? { body.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } }
}

struct StubReply: Sendable {
    var status: Int = 200
    var headers: [String: String] = [:]
    var body: Data = Data()
    var delay: TimeInterval = 0

    static func json(_ status: Int = 200, _ object: Any, headers: [String: String] = [:], delay: TimeInterval = 0) -> StubReply {
        let data = (try? JSONSerialization.data(withJSONObject: object)) ?? Data()
        return StubReply(status: status, headers: headers, body: data, delay: delay)
    }

    static func fixture(_ name: String, status: Int = 200) throws -> StubReply {
        StubReply(status: status, body: try Fixture.data(name))
    }

    static let noContent = StubReply(status: 204)
}

/// One fake server per test, registered under a unique host so tests can run in parallel.
final class StubServer: @unchecked Sendable {
    let host = "t\(UUID().uuidString.prefix(8).lowercased()).test"
    private let lock = NSLock()
    private var recorded: [RecordedRequest] = []
    private var route: @Sendable (RecordedRequest) -> StubReply = { _ in StubReply(status: 404) }

    init(_ route: @escaping @Sendable (RecordedRequest) -> StubReply) {
        self.route = route
        StubURLProtocol.register(host: host, server: self)
    }

    deinit { StubURLProtocol.unregister(host: host) }

    var apiBaseURL: URL { URL(string: "https://\(host)/api/v1")! }
    var supabaseURL: URL { URL(string: "https://\(host)")! }
    var config: APIConfig { APIConfig(apiBaseURL: apiBaseURL, supabaseURL: supabaseURL, supabaseAnonKey: "anon-key") }

    var session: URLSession {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubURLProtocol.self]
        return URLSession(configuration: configuration)
    }

    var transport: HTTPTransport { HTTPTransport(session: session) }

    var requests: [RecordedRequest] { lock.withLock { recorded } }
    func requests(path: String) -> [RecordedRequest] { requests.filter { $0.path == path } }

    fileprivate func reply(to request: RecordedRequest) -> StubReply {
        let handler = lock.withLock { recorded.append(request); return route }
        return handler(request)
    }
}

final class StubURLProtocol: URLProtocol, @unchecked Sendable {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var servers: [String: StubServer] = [:]

    static func register(host: String, server: StubServer) { lock.withLock { servers[host] = server } }
    static func unregister(host: String) { lock.withLock { servers[host] = nil } }
    private static func server(for host: String?) -> StubServer? { lock.withLock { host.flatMap { servers[$0] } } }

    override class func canInit(with request: URLRequest) -> Bool { server(for: request.url?.host) != nil }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        guard let url = request.url, let server = Self.server(for: url.host) else {
            client?.urlProtocol(self, didFailWithError: URLError(.cannotFindHost))
            return
        }
        let recorded = RecordedRequest(
            method: request.httpMethod ?? "GET", url: url,
            headers: request.allHTTPHeaderFields ?? [:], body: Self.body(of: request)
        )
        let reply = server.reply(to: recorded)
        if reply.delay > 0 { Thread.sleep(forTimeInterval: reply.delay) }
        let response = HTTPURLResponse(url: url, statusCode: reply.status, httpVersion: "HTTP/1.1", headerFields: reply.headers)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: reply.body)
        client?.urlProtocolDidFinishLoading(self)
    }

    private static func body(of request: URLRequest) -> Data? {
        if let body = request.httpBody { return body }
        guard let stream = request.httpBodyStream else { return nil }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer, maxLength: buffer.count)
            if count <= 0 { break }
            data.append(buffer, count: count)
        }
        return data
    }
}

// MARK: - Fakes

func makeTokens(access: String = "access-0", refresh: String = "refresh-0", expiresIn: TimeInterval = 3600, userId: String = "user-1") -> AuthTokens {
    AuthTokens(accessToken: access, refreshToken: refresh, expiresAt: Date().addingTimeInterval(expiresIn), user: AuthUser(id: userId, email: "an@example.com"))
}

/// Polls until `condition` holds (state changes hop through the main actor).
@MainActor
func waitUntil(timeout: TimeInterval = 3, _ condition: @MainActor () -> Bool) async -> Bool {
    let deadline = Date().addingTimeInterval(timeout)
    while Date() < deadline {
        if condition() { return true }
        try? await Task.sleep(for: .milliseconds(10))
    }
    return condition()
}
