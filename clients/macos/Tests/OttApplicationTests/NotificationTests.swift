import Foundation
import Testing
@testable import OttApplication
import OttDomain

@Suite struct NotificationRulesTests {
    private func decide(
        _ message: MessageDto = makeMessage(), me: String? = "me", active: Bool = false,
        open: String? = nil, muted: Bool = false
    ) -> NotificationRules.Decision {
        NotificationRules.decide(message: message, currentUserId: me, appIsActive: active, openConversationId: open, muted: muted)
    }

    @Test func postsWhenAppIsInactive() {
        #expect(decide(active: false, open: "c1") == .post)
    }

    @Test func postsWhenActiveButAnotherConversationIsOpen() {
        #expect(decide(active: true, open: "c2") == .post)
        #expect(decide(active: true, open: nil) == .post)
    }

    @Test func skipsWhenActiveAndThatConversationIsOpen() {
        #expect(decide(active: true, open: "c1") == .skip(.visibleAndActive))
    }

    @Test func skipsOwnMessages() {
        #expect(decide(makeMessage(senderId: "me")) == .skip(.ownMessage))
    }

    @Test func skipsSystemAndRetractedMessages() {
        #expect(decide(makeMessage(kind: .system)) == .skip(.systemMessage))
        #expect(decide(makeMessage(retracted: true)) == .skip(.retracted))
    }

    @Test func skipsMutedConversations() {
        #expect(decide(muted: true) == .skip(.muted))
    }

    @Test func unknownCurrentUserDoesNotSuppress() {
        #expect(decide(makeMessage(senderId: "me"), me: nil) == .post)
    }

    @Test func contentCarriesConversationIdAndLabelsMedia() {
        let text = NotificationRules.content(for: makeMessage(body: "hi"), conversationTitle: "Lan", isGroup: false)
        #expect(text == NotificationContent(conversationId: "c1", messageId: "m1", title: "Lan", body: "hi"))
        #expect(NotificationRules.content(for: makeMessage(kind: .image, body: ""), conversationTitle: "Lan", isGroup: false).body == "Sent a photo")
        #expect(NotificationRules.content(for: makeMessage(kind: .document, body: "", filename: "a.pdf"), conversationTitle: "Lan", isGroup: false).body == "Sent a.pdf")
    }

    @Test func groupBodyNamesTheSender() {
        let content = NotificationRules.content(for: makeMessage(sender: "Minh", body: "ok"), conversationTitle: "Family", isGroup: true)
        #expect(content.body == "Minh: ok")
        #expect(content.title == "Family")
    }
}

@MainActor
@Suite struct NotificationStoreTests {
    private func makeStore(
        status: NotificationAuthorization = .notDetermined, active: Bool = false
    ) -> (NotificationStore, FakeNotifications, NavigationStore, FakeActivation) {
        let port = FakeNotifications(status: status)
        let navigation = NavigationStore()
        let activation = FakeActivation(active: active)
        let store = NotificationStore(port: port, navigation: navigation, activation: activation, currentUserId: { "me" })
        return (store, port, navigation, activation)
    }

    @Test func authorizationIsRequestedOnFirstNeedNotAtInit() async {
        let (store, port, _, _) = makeStore()
        #expect(port.requests == 0)
        await store.messageArrived(makeMessage(), conversationTitle: "Lan", isGroup: false)
        #expect(port.requests == 1)
        #expect(port.posted.count == 1)
        await store.messageArrived(makeMessage(id: "m2"), conversationTitle: "Lan", isGroup: false)
        #expect(port.requests == 1)
        #expect(port.posted.count == 2)
    }

    @Test func noPromptWhenNothingWouldBePosted() async {
        let (store, port, navigation, _) = makeStore(active: true)
        navigation.select("c1")
        await store.messageArrived(makeMessage(), conversationTitle: "Lan", isGroup: false)
        #expect(port.requests == 0)
        #expect(port.posted.isEmpty)
    }

    @Test func deniedPostsNothingAndAsksOnce() async {
        let (store, port, _, _) = makeStore()
        port.grantOnRequest = false
        await store.messageArrived(makeMessage(), conversationTitle: "Lan", isGroup: false)
        await store.messageArrived(makeMessage(id: "m2"), conversationTitle: "Lan", isGroup: false)
        #expect(port.requests == 1)
        #expect(port.posted.isEmpty)
    }

    @Test func alreadyGrantedNeverPrompts() async {
        let (store, port, _, _) = makeStore(status: .granted)
        await store.messageArrived(makeMessage(), conversationTitle: "Lan", isGroup: false)
        #expect(port.requests == 0)
        #expect(port.posted.count == 1)
    }

    @Test func postsForAnotherConversationWhileActive() async {
        let (store, port, navigation, _) = makeStore(status: .granted, active: true)
        navigation.select("c2")
        await store.messageArrived(makeMessage(conversationId: "c1"), conversationTitle: "Lan", isGroup: false)
        #expect(port.posted.map(\.conversationId) == ["c1"])
    }

    @Test func tapOpensTheConversation() async {
        let (store, port, navigation, _) = makeStore(status: .granted)
        port.tap("c9")
        await eventually { navigation.selectedConversationId == "c9" }
        #expect(navigation.selectedConversationId == "c9")
        withExtendedLifetime(store) {}
    }

    @Test func conversationReadClearsBanners() async {
        let (store, port, _, _) = makeStore(status: .granted)
        await store.conversationRead("c1")
        #expect(port.removed == ["c1"])
    }
}
