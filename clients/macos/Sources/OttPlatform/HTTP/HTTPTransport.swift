import Foundation

public struct HTTPRequest: Sendable {
    public var method: String
    public var url: URL
    public var headers: [String: String]
    public var body: Data?

    public init(method: String, url: URL, headers: [String: String] = [:], body: Data? = nil) {
        self.method = method; self.url = url; self.headers = headers; self.body = body
    }
}

public struct HTTPResponse: Sendable {
    public let status: Int
    public let data: Data
    private let headers: [String: String]

    public init(status: Int, data: Data, headers: [String: String]) {
        self.status = status; self.data = data
        self.headers = Dictionary(uniqueKeysWithValues: headers.map { ($0.key.lowercased(), $0.value) })
    }

    /// Case-insensitive header lookup.
    public func header(_ name: String) -> String? { headers[name.lowercased()] }
}

public enum HTTPTransportError: Error, Sendable, Equatable {
    /// Could not reach the server (offline, DNS, TLS, timeout).
    case unreachable(String)
    /// The answer was not HTTP.
    case notHTTP
}

/// A thin `URLSession` wrapper. Pass a session whose configuration has a `URLProtocol` stub to test.
/// Knows nothing about this app: no tokens, no paths, no business meaning.
public struct HTTPTransport: Sendable {
    private let session: URLSession

    public init(session: URLSession = .shared) { self.session = session }

    public func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        var urlRequest = URLRequest(url: request.url)
        urlRequest.httpMethod = request.method
        for (name, value) in request.headers { urlRequest.setValue(value, forHTTPHeaderField: name) }
        urlRequest.httpBody = request.body
        do {
            let (data, response) = try await session.data(for: urlRequest)
            guard let http = response as? HTTPURLResponse else { throw HTTPTransportError.notHTTP }
            var headers: [String: String] = [:]
            for (key, value) in http.allHeaderFields {
                if let key = key as? String, let value = value as? String { headers[key] = value }
            }
            return HTTPResponse(status: http.statusCode, data: data, headers: headers)
        } catch let error as HTTPTransportError {
            throw error
        } catch {
            throw HTTPTransportError.unreachable(error.localizedDescription)
        }
    }
}

public enum URLBuilder {
    /// `base` + `path` + a strictly encoded query. Built by hand: `URLComponents.queryItems`
    /// leaves `+` unescaped, which a server reads as a space (a search for `a+b@x.com` would miss).
    public static func url(base: URL, path: String, query: [URLQueryItem] = []) -> URL? {
        var string = base.absoluteString
        if string.hasSuffix("/") { string.removeLast() }
        string += path.hasPrefix("/") ? path : "/" + path
        if !query.isEmpty {
            var allowed = CharacterSet.alphanumerics
            allowed.insert(charactersIn: "-._~")
            let pairs = query.map { item -> String in
                let name = item.name.addingPercentEncoding(withAllowedCharacters: allowed) ?? item.name
                let value = (item.value ?? "").addingPercentEncoding(withAllowedCharacters: allowed) ?? ""
                return "\(name)=\(value)"
            }
            string += "?" + pairs.joined(separator: "&")
        }
        return URL(string: string)
    }
}
