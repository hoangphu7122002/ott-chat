import Foundation
import OttAdapters
import OttApplication
import OttKernel
import OttPlatform

/// The composition root: the only place that wires adapters into application stores
/// (ARCHITECTURE.md). Features/ import OttApplication and OttDomain, never OttAdapters or
/// OttPlatform.
@MainActor
struct AppComposition {
    let session: SessionStore
    let chat: any ChatAPIPort
    let people: any PeopleAPIPort
    let admin: any AdminAPIPort
    let shell: ShellComposition

    static func live(config: APIConfig, keychainService: String = KeychainTokenStore.defaultService) -> AppComposition {
        let transport = HTTPTransport()
        let tokenStore = KeychainTokenStore(service: keychainService)
        let auth = SupabaseAuthAdapter(supabaseURL: config.supabaseURL, anonKey: config.supabaseAnonKey, transport: transport)
        let api = APIClient(config: config, auth: auth, tokenStore: tokenStore, transport: transport)
        let session = SessionStore(gateway: api, auth: auth, tokenStore: tokenStore)
        return AppComposition(
            session: session,
            chat: api, people: api, admin: api,
            shell: ShellComposition(sender: api, currentUserId: { session.user?.id })
        )
    }
}
