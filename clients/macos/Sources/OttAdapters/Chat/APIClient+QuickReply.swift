import Foundation
import OttApplication
import OttDomain

extension APIClient: TextMessageSenderPort {
    public func sendText(conversationId: String, body: String, clientMsgId: String) async throws {
        _ = try await sendMessage(
            conversationId: conversationId,
            SendMessageRequest(kind: .text, body: body, clientMsgId: clientMsgId)
        )
    }
}
