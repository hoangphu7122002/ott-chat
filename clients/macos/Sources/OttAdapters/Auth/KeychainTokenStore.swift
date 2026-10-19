import Foundation
import OttApplication
import OttDomain
import OttPlatform

#if canImport(Security)
/// `TokenStorePort` in the macOS Keychain: service `vn.phufamily.ottchat`, account = the user id,
/// value = the JSON of `AuthTokens`. Signing every build with one certificate (plan L3) is what
/// lets a rebuilt app read this item again.
public struct KeychainTokenStore: TokenStorePort {
    public static let defaultService = "vn.phufamily.ottchat"

    private let keychain: KeychainStore

    public init(service: String = KeychainTokenStore.defaultService) { keychain = KeychainStore(service: service) }

    public func load() throws -> AuthTokens? {
        guard let data = try keychain.readFirst() else { return nil }
        return try? JSONCoding.decoder().decode(AuthTokens.self, from: data)
    }

    public func save(_ tokens: AuthTokens) throws {
        try keychain.write(account: tokens.user.id, data: try JSONCoding.encoder().encode(tokens))
        // One session at a time: drop any other account's item.
        for account in try keychain.accounts() where account != tokens.user.id {
            try? keychain.delete(account: account)
        }
    }

    public func clear() throws { try keychain.deleteAll() }
}
#endif
