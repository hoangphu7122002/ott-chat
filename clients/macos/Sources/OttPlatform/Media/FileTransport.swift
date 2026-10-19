import Foundation

/// Upload with progress, and download to a named file. Generic I/O: knows nothing about S3 or this app.
/// Pass a session whose configuration has a `URLProtocol` stub to test.
public struct FileTransport: Sendable {
    private let session: URLSession

    public init(session: URLSession = .shared) { self.session = session }

    /// POST `body` with `contentType`. `onProgress(sent, total)` follows `didSendBodyData`.
    public func post(url: URL, contentType: String, body: Data, onProgress: @escaping @Sendable (Int64, Int64) -> Void) async throws -> HTTPResponse {
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue(contentType, forHTTPHeaderField: "Content-Type")
        let delegate = ProgressDelegate(onProgress: onProgress)
        do {
            let (data, response) = try await session.upload(for: request, from: body, delegate: delegate)
            guard let http = response as? HTTPURLResponse else { throw HTTPTransportError.notHTTP }
            return HTTPResponse(status: http.statusCode, data: data, headers: Self.headers(http))
        } catch let error as HTTPTransportError {
            throw error
        } catch {
            throw HTTPTransportError.unreachable(error.localizedDescription)
        }
    }

    public struct Downloaded: Sendable {
        public let status: Int
        public let fileURL: URL
        public let filename: String
    }

    /// GET `url` into a fresh temp directory, as `Content-Disposition`'s filename, else `fallbackFilename`,
    /// else the URL's last path component. A non-2xx answer is returned with its status and no file kept.
    public func download(url: URL, fallbackFilename: String?) async throws -> Downloaded {
        do {
            let (tempURL, response) = try await session.download(from: url)
            guard let http = response as? HTTPURLResponse else { throw HTTPTransportError.notHTTP }
            guard (200..<300).contains(http.statusCode) else {
                try? FileManager.default.removeItem(at: tempURL)
                return Downloaded(status: http.statusCode, fileURL: tempURL, filename: "")
            }
            let fromHeader = ContentDisposition.filename(from: http.value(forHTTPHeaderField: "Content-Disposition"))
            let fromFallback = fallbackFilename.map(ContentDisposition.sanitize)
            let fromURL = ContentDisposition.sanitize(url.lastPathComponent)
            let name = [fromHeader, fromFallback, fromURL].compactMap { $0 }.first { !$0.isEmpty } ?? "download"

            let directory = FileManager.default.temporaryDirectory.appendingPathComponent("ott-download-" + UUID().uuidString, isDirectory: true)
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let destination = directory.appendingPathComponent(name)
            try FileManager.default.moveItem(at: tempURL, to: destination)
            return Downloaded(status: http.statusCode, fileURL: destination, filename: name)
        } catch let error as HTTPTransportError {
            throw error
        } catch {
            throw HTTPTransportError.unreachable(error.localizedDescription)
        }
    }

    private static func headers(_ http: HTTPURLResponse) -> [String: String] {
        var headers: [String: String] = [:]
        for (key, value) in http.allHeaderFields {
            if let key = key as? String, let value = value as? String { headers[key] = value }
        }
        return headers
    }
}

private final class ProgressDelegate: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    let onProgress: @Sendable (Int64, Int64) -> Void
    init(onProgress: @escaping @Sendable (Int64, Int64) -> Void) { self.onProgress = onProgress }

    func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64, totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
        onProgress(totalBytesSent, totalBytesExpectedToSend)
    }
}
