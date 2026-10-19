import Foundation
import OttPlatform

/// Where the app talks to. `apiBaseURL` includes the `/api/v1` prefix (as the web client's
/// `VITE_API_BASE_URL` does), so request paths are `/conversations`, `/sync`, ...
public struct APIConfig: Sendable, Hashable {
    public let apiBaseURL: URL
    public let supabaseURL: URL
    public let supabaseAnonKey: String
    /// The realtime socket, without the token. Absolute `ws:` / `wss:`.
    public let wsURL: URL

    /// - Parameter wsURL: defaults to `/ws` on the API host, as the web client does (same origin
    ///   behind CloudFront); `VITE_WS_URL` is the web override.
    public init(apiBaseURL: URL, supabaseURL: URL, supabaseAnonKey: String, wsURL: URL? = nil) {
        self.apiBaseURL = apiBaseURL; self.supabaseURL = supabaseURL; self.supabaseAnonKey = supabaseAnonKey
        self.wsURL = wsURL ?? Self.defaultWSURL(for: apiBaseURL)
    }

    /// `https://host/api/v1` becomes `wss://host/ws`; `http` becomes `ws`.
    static func defaultWSURL(for apiBaseURL: URL) -> URL {
        var components = URLComponents(url: apiBaseURL, resolvingAgainstBaseURL: false) ?? URLComponents()
        components.scheme = components.scheme == "https" ? "wss" : "ws"
        components.path = "/ws"
        components.query = nil
        return components.url ?? apiBaseURL
    }

    /// The local stack: API on :3000, Supabase on :54321.
    public static func local(anonKey: String) -> APIConfig {
        APIConfig(
            apiBaseURL: URL(string: "http://127.0.0.1:3000/api/v1")!,
            supabaseURL: URL(string: "http://127.0.0.1:54321")!,
            supabaseAnonKey: anonKey
        )
    }
}

/// One request against `/api/v1`. Build with the static helpers.
public struct APIRequest: Sendable {
    public var method: String
    public var path: String
    public var query: [URLQueryItem]
    public var body: Data?

    public init(method: String, path: String, query: [URLQueryItem] = [], body: Data? = nil) {
        self.method = method; self.path = path; self.query = query; self.body = body
    }

    public static func get(_ path: String, query: [URLQueryItem] = []) -> APIRequest {
        APIRequest(method: "GET", path: path, query: query)
    }

    public static func delete(_ path: String) -> APIRequest { APIRequest(method: "DELETE", path: path) }
    public static func put(_ path: String) -> APIRequest { APIRequest(method: "PUT", path: path) }
    public static func post(_ path: String) -> APIRequest { APIRequest(method: "POST", path: path) }

    public static func post(_ path: String, body: some Encodable) throws -> APIRequest { try json("POST", path, body) }
    public static func put(_ path: String, body: some Encodable) throws -> APIRequest { try json("PUT", path, body) }
    public static func patch(_ path: String, body: some Encodable) throws -> APIRequest { try json("PATCH", path, body) }

    public static func json(_ method: String, _ path: String, _ body: some Encodable) throws -> APIRequest {
        APIRequest(method: method, path: path, body: try JSONCoding.encoder().encode(body))
    }

    /// Query items for the optional parameters the routes share; nil values are left out.
    public static func items(_ pairs: KeyValuePairs<String, (any CustomStringConvertible)?>) -> [URLQueryItem] {
        pairs.compactMap { name, value in value.map { URLQueryItem(name: name, value: $0.description) } }
    }
}

/// For routes that answer 204 or a body the caller ignores.
public struct EmptyResponse: Decodable, Sendable {
    public init() {}
    public init(from decoder: any Decoder) throws {}
}
