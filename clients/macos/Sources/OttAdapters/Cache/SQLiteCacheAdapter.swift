import Foundation
import OttApplication
import OttDomain
import OttPlatform
import SQLite3

/// `CachePort` over the system SQLite (`import SQLite3`, no dependency). One file per user:
/// `<directory>/<userId>.sqlite` (plus its `-wal` and `-shm`), the directory being
/// `~/Library/Application Support/ott-chat` in the app. Wiping a user deletes those files.
///
/// DTOs are stored as the JSON the server sent (`json` column), next to the few columns the
/// queries need (`conversation_id`, `seq`), so a DTO that gains a field needs no migration. The
/// cache is disposable: a schema version it does not know is dropped and rebuilt.
public actor SQLiteCacheAdapter: CachePort {
    public static let schemaVersion: Int32 = 1

    private let directory: URL
    private var database: Database?
    private var openUserId: String?

    public init(directory: URL) {
        self.directory = directory
    }

    /// `~/Library/Application Support/ott-chat`.
    public static func defaultDirectory() -> URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Library/Application Support")
        return base.appendingPathComponent("ott-chat", isDirectory: true)
    }

    /// Where a user's database lives; nil for an id that cannot safely name a file.
    public nonisolated func fileURL(userId: String) -> URL? {
        guard Self.isSafeFileName(userId) else { return nil }
        return directory.appendingPathComponent("\(userId).sqlite")
    }

    // MARK: - CachePort: lifecycle

    public func open(userId: String) throws {
        guard let url = fileURL(userId: userId) else { throw CacheError.invalidUserId }
        if openUserId == userId, database != nil { return }
        close()

        let fileManager = FileManager.default
        try fileManager.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let db = try Database(path: url.path)
        try? fileManager.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
        try Self.prepareSchema(db)
        database = db
        openUserId = userId
    }

    public func close() {
        database = nil
        openUserId = nil
    }

    public func wipe(userId: String) throws {
        guard let url = fileURL(userId: userId) else { throw CacheError.invalidUserId }
        if openUserId == userId { close() }
        let fileManager = FileManager.default
        for suffix in ["", "-wal", "-shm", "-journal"] {
            let file = URL(fileURLWithPath: url.path + suffix)
            guard fileManager.fileExists(atPath: file.path) else { continue }
            do { try fileManager.removeItem(at: file) } catch { throw CacheError.storage(error.localizedDescription) }
        }
    }

    // MARK: - CachePort: conversations

    public func conversations() throws -> [ConversationDto] {
        let db = try opened()
        return try db.query("SELECT json FROM conversations ORDER BY position ASC", []) { row in
            row.data(0).flatMap { try? JSONCoding.decoder().decode(ConversationDto.self, from: $0) }
        }.compactMap { $0 }
    }

    public func replaceConversations(_ conversations: [ConversationDto]) throws {
        let db = try opened()
        let encoder = JSONCoding.encoder()
        try db.transaction {
            try db.run("DELETE FROM conversations", [])
            for (position, conversation) in conversations.enumerated() {
                try db.run(
                    "INSERT OR REPLACE INTO conversations (id, position, json) VALUES (?1, ?2, ?3)",
                    [.text(conversation.id), .int(position), .blob(try encoder.encode(conversation))]
                )
            }
        }
    }

    // MARK: - CachePort: messages

    public func messages(conversationId: String) throws -> [MessageDto] {
        let db = try opened()
        return try db.query("SELECT json FROM messages WHERE conversation_id = ?1 ORDER BY seq ASC", [.text(conversationId)]) { row in
            row.data(0).flatMap { try? JSONCoding.decoder().decode(MessageDto.self, from: $0) }
        }.compactMap { $0 }
    }

    public func saveMessages(conversationId: String, _ messages: [MessageDto]) throws {
        let db = try opened()
        let encoder = JSONCoding.encoder()
        try db.transaction {
            for message in messages {
                try db.run(
                    "INSERT OR REPLACE INTO messages (id, conversation_id, seq, json) VALUES (?1, ?2, ?3, ?4)",
                    [.text(message.id), .text(message.conversationId), .int(message.seq), .blob(try encoder.encode(message))]
                )
            }
            try db.run(
                """
                DELETE FROM messages WHERE conversation_id = ?1 AND id NOT IN (
                    SELECT id FROM messages WHERE conversation_id = ?1 ORDER BY seq DESC LIMIT ?2
                )
                """,
                [.text(conversationId), .int(CacheLimits.messagesPerConversation)]
            )
        }
    }

    public func dropConversation(id: String) throws {
        let db = try opened()
        try db.transaction {
            try db.run("DELETE FROM messages WHERE conversation_id = ?1", [.text(id)])
            try db.run("DELETE FROM conversations WHERE id = ?1", [.text(id)])
        }
    }

    public func heldConversationIds() throws -> [String] {
        let db = try opened()
        return try db.query(
            "SELECT id FROM conversations UNION SELECT DISTINCT conversation_id FROM messages", []
        ) { $0.text(0) }.compactMap { $0 }
    }

    public func highestSeq() throws -> Int? {
        let db = try opened()
        return try db.query("SELECT MAX(seq) FROM messages", []) { $0.isNull(0) ? nil : $0.int(0) }.compactMap { $0 }.first
    }

    // MARK: - CachePort: cursor

    public func syncCursor() throws -> Int? {
        let db = try opened()
        return try db.query("SELECT value FROM meta WHERE key = 'syncCursor'", []) { $0.int(0) }.first
    }

    public func saveSyncCursor(_ cursor: Int) throws {
        let db = try opened()
        try db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('syncCursor', ?1)", [.int(cursor)])
    }

    // MARK: - Internals

    private func opened() throws -> Database {
        guard let database else { throw CacheError.notOpen }
        return database
    }

    /// A user id becomes a file name, so it may not carry a path.
    static func isSafeFileName(_ name: String) -> Bool {
        guard !name.isEmpty, name.count <= 128, name != ".", name != ".." else { return false }
        return name.unicodeScalars.allSatisfy { scalar in
            (scalar.value < 128) && (CharacterSet.alphanumerics.contains(scalar) || "-_.".unicodeScalars.contains(scalar))
        }
    }

    private static func prepareSchema(_ db: Database) throws {
        let version = try db.query("PRAGMA user_version", []) { Int32($0.int(0)) }.first ?? 0
        if version != 0, version != schemaVersion {
            for table in ["conversations", "messages", "meta"] { try db.run("DROP TABLE IF EXISTS \(table)", []) }
        }
        try db.run("PRAGMA journal_mode = WAL", [], ignoreRows: true)
        try db.run("CREATE TABLE IF NOT EXISTS conversations (id TEXT PRIMARY KEY, position INTEGER NOT NULL, json BLOB NOT NULL)", [])
        try db.run("CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, seq INTEGER NOT NULL, json BLOB NOT NULL)", [])
        try db.run("CREATE INDEX IF NOT EXISTS messages_by_conversation ON messages (conversation_id, seq)", [])
        try db.run("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL)", [])
        try db.run("PRAGMA user_version = \(schemaVersion)", [])
    }
}

// MARK: - A thin SQLite3 wrapper

private enum Bind {
    case int(Int)
    case text(String)
    case blob(Data)
}

private struct Row {
    let statement: OpaquePointer
    func isNull(_ column: Int32) -> Bool { sqlite3_column_type(statement, column) == SQLITE_NULL }
    func int(_ column: Int32) -> Int { Int(sqlite3_column_int64(statement, column)) }
    func text(_ column: Int32) -> String? {
        sqlite3_column_text(statement, column).map { String(cString: $0) }
    }
    func data(_ column: Int32) -> Data? {
        guard let bytes = sqlite3_column_blob(statement, column) else { return nil }
        return Data(bytes: bytes, count: Int(sqlite3_column_bytes(statement, column)))
    }
}

/// Owns one connection; closes it when the last reference goes. Used only from the actor above.
private final class Database: @unchecked Sendable {
    private let handle: OpaquePointer
    private static let transient = unsafeBitCast(-1 as Int, to: sqlite3_destructor_type.self)

    init(path: String) throws {
        var db: OpaquePointer?
        let flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX
        guard sqlite3_open_v2(path, &db, flags, nil) == SQLITE_OK, let db else {
            let message = db.map { String(cString: sqlite3_errmsg($0)) } ?? "sqlite3_open_v2 failed"
            sqlite3_close_v2(db)
            throw CacheError.storage(message)
        }
        handle = db
        sqlite3_busy_timeout(db, 2000)
    }

    deinit { sqlite3_close_v2(handle) }

    private var lastError: CacheError { .storage(String(cString: sqlite3_errmsg(handle))) }

    private func prepare(_ sql: String, _ binds: [Bind]) throws -> OpaquePointer {
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(handle, sql, -1, &statement, nil) == SQLITE_OK, let statement else { throw lastError }
        for (offset, bind) in binds.enumerated() {
            let index = Int32(offset + 1)
            let status: Int32
            switch bind {
            case let .int(value): status = sqlite3_bind_int64(statement, index, Int64(value))
            case let .text(value): status = sqlite3_bind_text(statement, index, value, -1, Self.transient)
            case let .blob(value):
                status = value.withUnsafeBytes { sqlite3_bind_blob(statement, index, $0.baseAddress, Int32($0.count), Self.transient) }
            }
            guard status == SQLITE_OK else { sqlite3_finalize(statement); throw lastError }
        }
        return statement
    }

    /// Runs a statement that returns no rows (or, with `ignoreRows`, drains the rows it does return).
    func run(_ sql: String, _ binds: [Bind], ignoreRows: Bool = false) throws {
        let statement = try prepare(sql, binds)
        defer { sqlite3_finalize(statement) }
        while true {
            switch sqlite3_step(statement) {
            case SQLITE_DONE: return
            case SQLITE_ROW where ignoreRows: continue
            default: throw lastError
            }
        }
    }

    func query<T>(_ sql: String, _ binds: [Bind], _ map: (Row) -> T) throws -> [T] {
        let statement = try prepare(sql, binds)
        defer { sqlite3_finalize(statement) }
        var rows: [T] = []
        while true {
            switch sqlite3_step(statement) {
            case SQLITE_ROW: rows.append(map(Row(statement: statement)))
            case SQLITE_DONE: return rows
            default: throw lastError
            }
        }
    }

    /// All or nothing.
    func transaction(_ body: () throws -> Void) throws {
        try run("BEGIN IMMEDIATE", [])
        do {
            try body()
            try run("COMMIT", [])
        } catch {
            try? run("ROLLBACK", [])
            throw error
        }
    }
}
