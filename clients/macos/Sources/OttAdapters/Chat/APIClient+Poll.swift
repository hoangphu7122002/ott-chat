import Foundation
import OttApplication
import OttDomain

extension APIClient: PollAPIPort {
    public func votePoll(conversationId: String, messageId: String, optionIds: [String]) async throws -> PollDto {
        try await send(.put("/conversations/\(conversationId)/messages/\(messageId)/poll/votes", body: VotePollRequest(optionIds: optionIds)))
    }

    public func closePoll(conversationId: String, messageId: String) async throws -> PollDto {
        try await send(.post("/conversations/\(conversationId)/messages/\(messageId)/poll/close"))
    }
}

extension APIClient: LinkPreviewAPIPort {
    public func linkPreview(url: String) async throws -> LinkPreviewDto? {
        let response: LinkPreviewResponse = try await send(.post("/link-preview", body: LinkPreviewRequest(url: url)))
        return response.preview
    }
}
