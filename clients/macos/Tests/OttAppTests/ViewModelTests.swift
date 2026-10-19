import Foundation
import OttApplication
import OttDomain
import Testing
@testable import OttAppUI

@MainActor
private func makeSession(_ mode: FixtureAuthPort.Mode = .succeed) -> (SessionStore, FixtureAuthPort) {
    let auth = FixtureAuthPort()
    auth.mode = mode
    return (SessionStore(gateway: FixtureGateway(), auth: auth, tokenStore: FixtureTokenStore()), auth)
}

@MainActor
@Suite struct SignInViewModelTests {
    @Test func submitIsDisabledUntilBothFieldsHaveText() {
        let (session, _) = makeSession()
        let model = SignInViewModel(session: session)
        #expect(!model.canSubmit)
        model.email = "you@example.com"
        #expect(!model.canSubmit)
        model.password = "secret"
        #expect(model.canSubmit)
        model.email = "   "
        #expect(!model.canSubmit)
    }

    @Test func successSignsInAndClearsThePassword() async {
        let (session, _) = makeSession()
        let model = SignInViewModel(session: session)
        model.email = " you@example.com "
        model.password = "secret"
        await model.submit()
        #expect(session.state.isSignedIn)
        #expect(model.password.isEmpty)
        #expect(model.errorMessage == nil)
    }

    @Test func wrongPasswordShowsTheServerMessageAndEditingDismissesIt() async {
        let (session, _) = makeSession(.fail(.invalidCredentials("Invalid login credentials")))
        let model = SignInViewModel(session: session)
        model.email = "you@example.com"
        model.password = "nope"
        await model.submit()
        #expect(model.errorMessage == "Invalid login credentials")
        #expect(!session.state.isSignedIn)
        #expect(model.password == "nope")        // kept, so a typo is one edit away
        model.password = "nop"
        #expect(model.errorMessage == nil)
        #expect(session.state == .signedOut)
    }

    @Test func buttonDisablesWhileSigningIn() async {
        let (session, _) = makeSession(.hang)
        let model = SignInViewModel(session: session)
        model.email = "you@example.com"
        model.password = "secret"
        let task = Task { await model.submit() }
        for _ in 0..<100 where !model.isSigningIn { try? await Task.sleep(for: .milliseconds(10)) }
        #expect(model.isSigningIn)
        #expect(!model.canSubmit)
        task.cancel()
    }
}

@MainActor
@Suite struct ComposerViewModelTests {
    private func thread(_ port: FixtureChatPort) -> ThreadStore {
        ThreadStore(conversationId: "c-linh", myUserId: Fixture.me.id, chat: port)
    }

    @Test func canSendNeedsNonBlankText() {
        let model = ComposerViewModel(thread: thread(FixtureChatPort()))
        #expect(!model.canSend)
        model.draft = " \n "
        #expect(!model.canSend)
        model.draft = "hi"
        #expect(model.canSend)
    }

    @Test func sendClearsTheDraftAndPostsTheMessage() async {
        let store = thread(FixtureChatPort())
        let model = ComposerViewModel(thread: store)
        model.draft = "On my way"
        await model.send()
        #expect(model.draft.isEmpty)
        #expect(store.messages.count == 1)
        #expect(store.messages[0].isSent)
    }

    @Test func aFailedSendClearsTheDraftToo() async {
        let port = FixtureChatPort()
        port.sendMode = .fail(.transport("offline"))
        let store = thread(port)
        let model = ComposerViewModel(thread: store)
        model.draft = "On my way"
        await model.send()
        #expect(model.draft.isEmpty)       // the message lives on as a failed bubble with Retry
        #expect(store.messages[0].status == .failed(reason: "Failed to send", retryable: true))
    }

    @Test func blankDraftSendsNothing() async {
        let store = thread(FixtureChatPort())
        let model = ComposerViewModel(thread: store)
        model.draft = "  "
        await model.send()
        #expect(store.messages.isEmpty)
    }
}

@Suite struct ConversationRowModelTests {
    @Test func rowCarriesTheDisplayRules() {
        let rows = Fixture.conversations().map { ConversationRowModel($0, me: Fixture.me.id) }
        let linh = rows.first { $0.id == "c-linh" }!
        #expect(linh.title == "Linh Tran")
        #expect(linh.hasUnread && linh.unreadCount == 2)
        let trip = rows.first { $0.id == "c-trip" }!
        #expect(trip.preview == "You: See you Saturday!")
        #expect(trip.isGroup && !trip.hasUnread)
        let book = rows.first { $0.id == "c-book" }!
        #expect(book.preview == "Ana Silva added Linh Tran, Minh Pham and 1 other")
        #expect(rows.first { $0.id == "c-new" }!.preview == "No messages yet")
    }
}
