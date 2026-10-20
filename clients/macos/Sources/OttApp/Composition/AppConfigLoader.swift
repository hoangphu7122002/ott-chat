import Foundation
import OttAdapters

/// Where the app finds its backend. Environment first (`OTT_API_BASE_URL`, `OTT_SUPABASE_URL`,
/// `OTT_SUPABASE_ANON_KEY`, `OTT_WS_URL`), then UserDefaults under the same keys, then the local stack
/// (API :3000, Supabase :54321). Never reads files: the anon key is supplied by the launcher.
extension AppComposition {
    static func fromEnvironment(
        _ env: [String: String] = ProcessInfo.processInfo.environment,
        defaults: UserDefaults = .standard
    ) -> AppComposition {
        func value(_ key: String) -> String? {
            let raw = env[key] ?? defaults.string(forKey: key)
            return (raw?.isEmpty == false) ? raw : nil
        }
        let local = APIConfig.local(anonKey: value("OTT_SUPABASE_ANON_KEY") ?? "")
        let config = APIConfig(
            apiBaseURL: value("OTT_API_BASE_URL").flatMap(URL.init(string:)) ?? local.apiBaseURL,
            supabaseURL: value("OTT_SUPABASE_URL").flatMap(URL.init(string:)) ?? local.supabaseURL,
            supabaseAnonKey: local.supabaseAnonKey,
            wsURL: value("OTT_WS_URL").flatMap(URL.init(string:))
        )
        return live(config: config)
    }
}
