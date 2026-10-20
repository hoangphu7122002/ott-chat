import Foundation
import OttAdapters
import OttApplication
import OttKernel
import OttPlatform

/// The wiring both apps share: real adapters into application stores. This target and the apps'
/// own `Composition/` folder are the only places that import `OttAdapters` or `OttPlatform`
/// (ARCHITECTURE.md). The apps' views see only `OttApplication` and `OttDomain` types.
@MainActor
public struct ClientComposition {
    public let session: SessionStore
    public let chat: any ChatAPIPort
    public let people: any PeopleAPIPort
    public let admin: any AdminAPIPort

    public init(session: SessionStore, chat: any ChatAPIPort, people: any PeopleAPIPort, admin: any AdminAPIPort) {
        self.session = session; self.chat = chat; self.people = people; self.admin = admin
    }

    public static func live(config: APIConfig, keychainService: String = KeychainTokenStore.defaultService) -> ClientComposition {
        let transport = HTTPTransport()
        let tokenStore = KeychainTokenStore(service: keychainService)
        let auth = SupabaseAuthAdapter(supabaseURL: config.supabaseURL, anonKey: config.supabaseAnonKey, transport: transport)
        let api = APIClient(config: config, auth: auth, tokenStore: tokenStore, transport: transport)
        return ClientComposition(
            session: SessionStore(gateway: api, auth: auth, tokenStore: tokenStore),
            chat: api, people: api, admin: api
        )
    }
}

/// Where the app finds its backend. Environment variables first (terminal runs), then the app's
/// UserDefaults (`defaults write vn.phufamily.ottchat.admin OTT_SUPABASE_ANON_KEY ...` for a Finder
/// launch), then the local stack defaults.
public enum ClientEnvironment {
    public static let apiBaseURLKey = "OTT_API_BASE_URL"
    public static let supabaseURLKey = "OTT_SUPABASE_URL"
    public static let anonKeyKey = "OTT_SUPABASE_ANON_KEY"
    /// The deployed socket lives on its own API Gateway host, not under the API's origin.
    public static let wsURLKey = "OTT_WS_URL"

    public enum ConfigError: Error, Equatable, LocalizedError {
        case missing(String)
        case invalidURL(String)

        public var errorDescription: String? {
            switch self {
            case let .missing(key): "\(key) is not set."
            case let .invalidURL(key): "\(key) is not a valid URL."
            }
        }
    }

    public static func apiConfig(
        environment: [String: String] = ProcessInfo.processInfo.environment,
        defaults: UserDefaults = .standard
    ) throws -> APIConfig {
        func value(_ key: String) -> String? {
            let found = environment[key] ?? defaults.string(forKey: key)
            return found?.isEmpty == false ? found : nil
        }
        func url(_ key: String, fallback: String) throws -> URL {
            guard let url = URL(string: value(key) ?? fallback), url.scheme != nil else { throw ConfigError.invalidURL(key) }
            return url
        }
        guard let anonKey = value(anonKeyKey) else { throw ConfigError.missing(anonKeyKey) }
        return APIConfig(
            apiBaseURL: try url(apiBaseURLKey, fallback: "http://127.0.0.1:3000/api/v1"),
            supabaseURL: try url(supabaseURLKey, fallback: "http://127.0.0.1:54321"),
            supabaseAnonKey: anonKey,
            wsURL: value(wsURLKey).flatMap(URL.init(string:))
        )
    }
}

public enum AdminComposition {
    /// The admin app keeps its own Keychain item, so a chat sign-in and an admin sign-in never overwrite each other.
    public static let keychainService = "vn.phufamily.ottchat.admin"

    @MainActor
    public static func live() throws -> ClientComposition {
        .live(config: try ClientEnvironment.apiConfig(), keychainService: keychainService)
    }
}
