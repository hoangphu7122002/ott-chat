import Foundation
import OttKernel

/// The body of every API failure: `{ "error": { "code", "message", "detail"? } }`.
public struct ServerErrorBody: Codable, Sendable, Hashable {
    public let error: AppError
    public init(error: AppError) { self.error = error }
}
