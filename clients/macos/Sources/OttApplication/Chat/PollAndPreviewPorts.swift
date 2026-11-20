import Foundation
import OttDomain

/// Poll routes on `/api/v1` (services/chat, FR-5.17). Every method throws `APIError`.
public protocol PollAPIPort: Sendable {
    /// `PUT /conversations/:id/messages/:messageId/poll/votes`: replaces the caller's whole choice
    /// (`[]` withdraws). Answers the poll as the caller sees it.
    func votePoll(conversationId: String, messageId: String, optionIds: [String]) async throws -> PollDto
    /// `POST /conversations/:id/messages/:messageId/poll/close` (creator only).
    func closePoll(conversationId: String, messageId: String) async throws -> PollDto
}

/// `POST /link-preview` (FR-5.16). nil: the server could not make a card.
public protocol LinkPreviewAPIPort: Sendable {
    func linkPreview(url: String) async throws -> LinkPreviewDto?
}
