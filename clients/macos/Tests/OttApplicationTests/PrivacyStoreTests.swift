import Foundation
import Testing
import OttDomain
@testable import OttApplication

@MainActor
@Suite struct PrivacyStoreTests {
    private struct Boom: Error {}

    @Test func loadReadsFlagsFromMe() async {
        let people = FakePeople()
        people.meProfile = ProfileDto(id: "me", email: "m@x.y", displayName: "M", showReadReceipts: false, showLastSeen: true)
        let store = PrivacyStore(people: people)
        await store.load()
        #expect(!store.showReadReceipts && store.showLastSeen)
    }

    @Test func toggleSendsOnlyTheChangedField() async {
        let people = FakePeople()
        let store = PrivacyStore(people: people)
        await store.setShowReadReceipts(false)
        #expect(!store.showReadReceipts)
        #expect(people.privacyUpdates == [UpdatePrivacyRequest(showReadReceipts: false)])
        await store.setShowLastSeen(false)
        #expect(people.privacyUpdates.last == UpdatePrivacyRequest(showLastSeen: false))
    }

    @Test func failureRollsBack() async {
        let people = FakePeople()
        people.privacyError = Boom()
        let store = PrivacyStore(people: people)
        await store.setShowLastSeen(false)
        #expect(store.showLastSeen)
        #expect(store.errorMessage != nil)
    }
}
