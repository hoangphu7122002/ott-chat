import Foundation

#if canImport(Security)
import Security

/// A thin wrapper over `kSecClassGenericPassword` items under one service name. Stores opaque
/// bytes per account; knows nothing about what they mean.
public struct KeychainStore: Sendable {
    public let service: String

    public init(service: String) { self.service = service }

    public struct KeychainError: Error, Equatable, LocalizedError {
        public let status: OSStatus
        public var errorDescription: String? {
            (SecCopyErrorMessageString(status, nil) as String?) ?? "Keychain error \(status)"
        }
    }

    /// The first item stored under this service, whichever account it is.
    public func readFirst() throws -> Data? {
        var query = baseQuery()
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data else { throw KeychainError(status: status) }
        return data
    }

    /// Inserts or replaces the item for `account`.
    public func write(account: String, data: Data) throws {
        var query = baseQuery()
        query[kSecAttrAccount as String] = account
        let update = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if update == errSecItemNotFound {
            query[kSecValueData as String] = data
            query[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            let add = SecItemAdd(query as CFDictionary, nil)
            guard add == errSecSuccess else { throw KeychainError(status: add) }
        } else if update != errSecSuccess {
            throw KeychainError(status: update)
        }
    }

    public func accounts() throws -> [String] {
        var query = baseQuery()
        query[kSecReturnAttributes as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitAll
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return [] }
        guard status == errSecSuccess, let items = result as? [[String: Any]] else { throw KeychainError(status: status) }
        return items.compactMap { $0[kSecAttrAccount as String] as? String }
    }

    public func delete(account: String) throws {
        var query = baseQuery()
        query[kSecAttrAccount as String] = account
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw KeychainError(status: status) }
    }

    /// Deletes every item under this service. `SecItemDelete` on the bare service query removes
    /// only the first match, so delete per account, then sweep until nothing is left.
    public func deleteAll() throws {
        for account in try accounts() { try delete(account: account) }
        // Items without an account attribute are invisible to `accounts()`; sweep them too.
        for _ in 0..<64 {
            let status = SecItemDelete(baseQuery() as CFDictionary)
            if status == errSecItemNotFound { return }
            guard status == errSecSuccess else { throw KeychainError(status: status) }
        }
    }

    private func baseQuery() -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service]
    }
}
#endif
