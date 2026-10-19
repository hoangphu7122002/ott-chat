import Foundation
import OttApplication
import OttDomain
import OttPlatform

/// `MediaTransferPort` over `FileTransport`: the multipart POST to a presigned S3 target, and the
/// download through a signed CloudFront URL.
public struct S3MediaTransfer: MediaTransferPort {
    private let transport: FileTransport

    public init(transport: FileTransport = FileTransport()) { self.transport = transport }

    public func upload(target: UploadUrlResponse, payload: UploadPayload, onProgress: @escaping @Sendable (UploadProgress) -> Void) async throws {
        guard let url = URL(string: target.url) else { throw UploadError(status: 0) }
        let form = MultipartForm(fields: target.fields, filename: payload.filename, fileContentType: payload.contentType, fileData: payload.data)
        let response: HTTPResponse
        do {
            response = try await transport.post(url: url, contentType: form.contentTypeHeader, body: form.body()) { sent, total in
                onProgress(UploadProgress(sentBytes: sent, totalBytes: total))
            }
        } catch {
            throw UploadError(status: 0)
        }
        guard (200..<300).contains(response.status) else { throw UploadError(status: response.status) }
    }

    public func download(from url: URL, fallbackFilename: String?) async throws -> DownloadedFile {
        do {
            let result = try await transport.download(url: url, fallbackFilename: fallbackFilename)
            guard (200..<300).contains(result.status) else {
                throw APIError.server(ServerError(status: result.status, code: .unknown("HTTP_\(result.status)"), message: "Download failed (status \(result.status))."))
            }
            return DownloadedFile(fileURL: result.fileURL, filename: result.filename)
        } catch let error as HTTPTransportError {
            switch error {
            case let .unreachable(message): throw APIError.transport(message)
            case .notHTTP: throw APIError.invalidResponse
            }
        }
    }
}
