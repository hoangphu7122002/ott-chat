import Foundation
import OttDomain
import OttKernel

/// What the sender is told when a send fails, and whether Retry can help (web
/// `model/send-failure.ts`). Not reached, or a server fault, may succeed on a resend with the
/// same `clientMsgId`; a refusal (moderation, invalid body, non-member) never will.
public struct SendFailure: Sendable, Equatable {
    public let reason: String
    public let retryable: Bool

    public static let failedToSend = "Failed to send"
    public static let blockedNotice = "You can't send messages to this person."

    public static func describe(_ error: any Error) -> SendFailure {
        guard let api = error as? APIError else { return SendFailure(reason: failedToSend, retryable: true) }
        switch api {
        case let .server(server):
            if server.isBlocked { return SendFailure(reason: blockedNotice, retryable: false) }
            if server.status >= 500 || [401, 408, 429].contains(server.status) {
                return SendFailure(reason: failedToSend, retryable: true)
            }
            return SendFailure(reason: server.message, retryable: false)
        case .sessionExpired, .notSignedIn:
            return SendFailure(reason: api.errorDescription ?? failedToSend, retryable: false)
        case .transport, .decoding, .invalidResponse:
            return SendFailure(reason: failedToSend, retryable: true)
        }
    }
}
