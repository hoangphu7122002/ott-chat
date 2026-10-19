import Foundation
import Testing
@testable import OttAdapters
import OttDomain
import OttPlatform

#if canImport(Security)
/// Touches the real login Keychain, so it is opt-in: `OTT_KEYCHAIN_TESTS=1 swift test`.
/// Uses a throwaway service name; the item is deleted afterwards.
@Suite(.enabled(if: ProcessInfo.processInfo.environment["OTT_KEYCHAIN_TESTS"] == "1"))
struct KeychainTokenStoreTests {
    private func makeStore() -> KeychainTokenStore {
        KeychainTokenStore(service: "vn.phufamily.ottchat.tests.\(UUID().uuidString)")
    }

    @Test func roundTrip() throws {
        let store = makeStore()
        defer { try? store.clear() }
        #expect(try store.load() == nil)

        let tokens = makeTokens()
        try store.save(tokens)

        let loaded = try #require(try store.load())
        #expect(loaded.accessToken == tokens.accessToken)
        #expect(loaded.refreshToken == tokens.refreshToken)
        #expect(loaded.user == tokens.user)
        #expect(abs(loaded.expiresAt.timeIntervalSince(tokens.expiresAt)) < 1)
    }

    @Test func saveReplacesAndKeepsOneSession() throws {
        let store = makeStore()
        defer { try? store.clear() }

        try store.save(makeTokens(access: "a1", userId: "user-a"))
        try store.save(makeTokens(access: "a2", userId: "user-a"))
        #expect(try store.load()?.accessToken == "a2")

        try store.save(makeTokens(access: "b1", userId: "user-b"))
        #expect(try store.load()?.user.id == "user-b")
        try store.clear()
        #expect(try store.load() == nil, "the other account's item was removed too")
    }

    @Test func clearIsIdempotent() throws {
        let store = makeStore()
        try store.clear()
        try store.clear()
    }

    /// Review finding 2: `SecItemDelete` without `kSecMatchLimitAll` removes one item on macOS.
    @Test func deleteAllRemovesEveryItemUnderTheService() throws {
        let keychain = KeychainStore(service: "vn.phufamily.ottchat.tests.\(UUID().uuidString)")
        defer { try? keychain.deleteAll() }
        for account in ["a", "b", "c"] { try keychain.write(account: account, data: Data(account.utf8)) }
        #expect(try keychain.accounts().sorted() == ["a", "b", "c"])

        try keychain.deleteAll()

        #expect(try keychain.accounts().isEmpty)
        #expect(try keychain.readFirst() == nil)
    }
}
#endif
