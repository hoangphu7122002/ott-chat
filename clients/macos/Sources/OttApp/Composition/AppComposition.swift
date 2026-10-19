import Foundation
import OttAdapters
import OttApplication
import OttComposition

/// The composition root of the chat app. The wiring itself is shared with OttAdmin and lives in
/// `OttComposition`; this is the only place in OttApp that names an adapters type (ARCHITECTURE.md).
/// Features/ import OttApplication and OttDomain, never OttAdapters or OttPlatform.
@MainActor
struct AppComposition {
    let session: SessionStore
    let chat: any ChatAPIPort
    let people: any PeopleAPIPort
    let admin: any AdminAPIPort

    static func live(config: APIConfig, keychainService: String = KeychainTokenStore.defaultService) -> AppComposition {
        let shared = ClientComposition.live(config: config, keychainService: keychainService)
        return AppComposition(session: shared.session, chat: shared.chat, people: shared.people, admin: shared.admin)
    }
}
