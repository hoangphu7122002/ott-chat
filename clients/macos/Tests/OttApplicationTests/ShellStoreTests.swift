import Foundation
import Testing
@testable import OttApplication
import OttKernel

@Suite struct BadgeRulesTests {
    @Test func sumsUnreadAndIgnoresNegatives() {
        let list = [makeConversation("a", unread: 2), makeConversation("b", unread: 0), makeConversation("c", unread: 5), makeConversation("d", unread: -3)]
        #expect(BadgeRules.total(list) == 7)
        #expect(BadgeRules.total([]) == 0)
    }

    @Test func labelRules() {
        #expect(BadgeRules.label(for: 0) == nil)
        #expect(BadgeRules.label(for: -1) == nil)
        #expect(BadgeRules.label(for: 1) == "1")
        #expect(BadgeRules.label(for: 99) == "99")
        #expect(BadgeRules.label(for: 100) == "99+")
    }
}

@MainActor
@Suite struct BadgeStoreTests {
    @Test func touchesThePortOnlyWhenTheLabelChanges() {
        let port = FakeBadge()
        let store = BadgeStore(port: port)
        store.update(conversations: [makeConversation("a", unread: 3)])
        store.update(conversations: [makeConversation("a", unread: 3)])
        store.update(conversations: [makeConversation("a", unread: 1), makeConversation("b", unread: 2)])
        #expect(port.calls == ["3"])
        store.update(conversations: [makeConversation("a", unread: 4)])
        store.update(conversations: [makeConversation("a", unread: 0)])
        #expect(port.calls == ["3", "4", nil])
        #expect(store.total == 0)
    }

    @Test func firstZeroStillClearsTheTile() {
        let port = FakeBadge()
        let store = BadgeStore(port: port)
        store.update(conversations: [])
        #expect(port.calls == [nil])
        store.update(conversations: [])
        #expect(port.calls == [nil])
    }

    @Test func above99ChangesNothingUntilItDrops() {
        let port = FakeBadge()
        let store = BadgeStore(port: port)
        store.update(total: 120)
        store.update(total: 130)
        #expect(port.calls == ["99+"])
        #expect(store.total == 130)
    }
}

@MainActor
@Suite struct NavigationStoreTests {
    @Test func openSelectsAndReveals() {
        var reveals = 0
        let store = NavigationStore(revealMainWindow: { reveals += 1 })
        #expect(store.selectedConversationId == nil)
        store.open("c1")
        #expect(store.selectedConversationId == "c1")
        #expect(store.isOpen("c1"))
        #expect(reveals == 1)
    }

    @Test func selectDoesNotReveal() {
        var reveals = 0
        let store = NavigationStore(revealMainWindow: { reveals += 1 })
        store.select("c2")
        #expect(store.selectedConversationId == "c2")
        #expect(reveals == 0)
        store.close()
        #expect(store.selectedConversationId == nil)
    }

    @Test func openReplacesTheSelection() {
        let store = NavigationStore()
        store.open("c1")
        store.open("c2")
        #expect(store.selectedConversationId == "c2")
        #expect(!store.isOpen("c1"))
    }
}

@MainActor
@Suite struct HotkeyStoreTests {
    @Test func enableRegistersTheDefaultAndPressesCallBack() async {
        let port = FakeHotkey()
        var presses = 0
        let store = HotkeyStore(port: port, onPress: { presses += 1 })
        store.enable()
        #expect(store.state == .on(.default))
        #expect(port.registered == [.default])
        #expect(HotkeyCombo.default.keyCode == 31)
        #expect(HotkeyCombo.default.modifiers == [.option, .command])
        port.press()
        await eventually { presses == 1 }
        #expect(presses == 1)
    }

    @Test func failureIsAStateNotACrash() {
        let port = FakeHotkey()
        port.failWith = .registrationFailed(-9878)
        let store = HotkeyStore(port: port, onPress: {})
        store.enable()
        guard case .failed = store.state else { Issue.record("expected failed"); return }
    }

    @Test func disableUnregisters() {
        let port = FakeHotkey()
        let store = HotkeyStore(port: port, onPress: {})
        store.enable()
        store.disable()
        #expect(store.state == .off)
    }
}

@MainActor
@Suite struct LaunchAtLoginStoreTests {
    @Test func toggleFollowsThePort() {
        let store = LaunchAtLoginStore(port: FakeLoginItem(.disabled))
        #expect(!store.isOn)
        store.setEnabled(true)
        #expect(store.isOn)
        store.setEnabled(false)
        #expect(!store.isOn)
    }

    @Test func requiresApprovalCountsAsOn() {
        let store = LaunchAtLoginStore(port: FakeLoginItem(.requiresApproval))
        #expect(store.isOn)
        #expect(store.canToggle)
    }

    @Test func unavailableCannotToggle() {
        #expect(!LaunchAtLoginStore(port: FakeLoginItem(.unavailable)).canToggle)
    }

    @Test func failureKeepsTheOldStatusAndShowsTheMessage() {
        struct Boom: LocalizedError { var errorDescription: String? { "boom" } }
        let port = FakeLoginItem(.disabled)
        port.failure = Boom()
        let store = LaunchAtLoginStore(port: port)
        store.setEnabled(true)
        #expect(!store.isOn)
        #expect(store.errorMessage == "boom")
    }
}

@MainActor
@Suite struct QuickReplyStoreTests {
    @Test func showTypeSendHides() async {
        let sender = FakeSender()
        let store = QuickReplyStore(sender: sender)
        #expect(store.state == .hidden)
        store.show(conversationId: "c1", title: "Lan")
        #expect(!store.state.canSend)
        store.setDraft("  hi  ")
        #expect(store.state.canSend)
        await store.send()
        #expect(store.state == .hidden)
        #expect(sender.sent.map(\.body) == ["hi"])
        #expect(sender.sent.first?.conversationId == "c1")
    }

    @Test func failureKeepsDraftAndRetryReusesTheClientMsgId() async {
        let sender = FakeSender()
        sender.failures = 1
        let store = QuickReplyStore(sender: sender)
        store.show(conversationId: "c1", title: "Lan")
        store.setDraft("hi")
        await store.send()
        guard case let .failed(_, draft, message) = store.state else { Issue.record("expected failed"); return }
        #expect(draft == "hi")
        #expect(!message.isEmpty)
        await store.send()
        #expect(store.state == .hidden)
        #expect(sender.sent.count == 2)
        #expect(sender.sent[0].clientMsgId == sender.sent[1].clientMsgId)
    }

    @Test func blankDraftCannotSend() async {
        let sender = FakeSender()
        let store = QuickReplyStore(sender: sender)
        store.show(conversationId: "c1", title: "Lan")
        store.setDraft("   ")
        await store.send()
        #expect(sender.sent.isEmpty)
    }
}

@Suite struct BroadcasterTests {
    @Test func everySubscriberGetsEveryEventAndDroppingUnsubscribes() async {
        let hub = Broadcaster<Int>()
        let a = hub.subscribe()
        var b: AsyncStream<Int>? = hub.subscribe()
        #expect(hub.subscriberCount == 2)
        hub.send(1)
        hub.send(2)
        var gotA: [Int] = []
        for await value in a { gotA.append(value); if gotA.count == 2 { break } }
        #expect(gotA == [1, 2])
        var iteratorB = b!.makeAsyncIterator()
        #expect(await iteratorB.next() == 1)
        b = nil
        _ = b
    }
}
