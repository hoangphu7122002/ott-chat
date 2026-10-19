import Foundation
import Observation
import OttDomain
import OttKernel

public struct QuickReplyTarget: Sendable, Equatable {
    public let conversationId: String
    public let title: String
    public init(conversationId: String, title: String) { self.conversationId = conversationId; self.title = title }
}

/// The quick-reply panel's state (L10: an explicit enum, buttons enable from it).
public enum QuickReplyState: Sendable, Equatable {
    case hidden
    case composing(QuickReplyTarget, draft: String)
    case sending(QuickReplyTarget, draft: String)
    case failed(QuickReplyTarget, draft: String, message: String)

    public var target: QuickReplyTarget? {
        switch self {
        case .hidden: nil
        case let .composing(target, _), let .sending(target, _), let .failed(target, _, _): target
        }
    }

    public var draft: String {
        switch self {
        case .hidden: ""
        case let .composing(_, draft), let .sending(_, draft), let .failed(_, draft, _): draft
        }
    }

    public var isVisible: Bool { if case .hidden = self { false } else { true } }

    public var canSend: Bool {
        switch self {
        case .composing, .failed: !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        case .hidden, .sending: false
        }
    }
}

/// Sends one plain text message. `APIClient` implements it; the quick-reply panel needs nothing
/// else of the chat API.
public protocol TextMessageSenderPort: Sendable {
    func sendText(conversationId: String, body: String, clientMsgId: String) async throws
}

/// State of the quick-reply panel: show it for a conversation, type, send, hide. Sends through
/// `TextMessageSenderPort`; the message reaches the chat views over the socket as usual.
@MainActor
@Observable
public final class QuickReplyStore {
    public private(set) var state: QuickReplyState = .hidden

    @ObservationIgnored private let sender: any TextMessageSenderPort
    @ObservationIgnored private var clientMsgId: String?

    public init(sender: any TextMessageSenderPort) { self.sender = sender }

    public func show(conversationId: String, title: String) {
        let target = QuickReplyTarget(conversationId: conversationId, title: title)
        if state.target == target { return }
        clientMsgId = nil
        state = .composing(target, draft: "")
    }

    public func hide() {
        clientMsgId = nil
        state = .hidden
    }

    public func setDraft(_ draft: String) {
        switch state {
        case let .composing(target, _), let .failed(target, _, _):
            clientMsgId = nil
            state = .composing(target, draft: draft)
        case .hidden, .sending: break
        }
    }

    /// Sends, then hides. A failure keeps the draft; a retry reuses the same `clientMsgId`, so the
    /// server de-duplicates it (FR-4.4).
    public func send() async {
        guard state.canSend, let target = state.target else { return }
        let body = state.draft.trimmingCharacters(in: .whitespacesAndNewlines)
        let id = clientMsgId ?? Ids.newClientMsgId()
        clientMsgId = id
        state = .sending(target, draft: state.draft)
        do {
            try await sender.sendText(conversationId: target.conversationId, body: body, clientMsgId: id)
            hide()
        } catch {
            let message = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            state = .failed(target, draft: state.draft, message: message)
        }
    }
}
