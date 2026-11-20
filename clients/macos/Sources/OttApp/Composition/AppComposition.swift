import Foundation
import OttAdapters
import OttApplication
import OttComposition
import OttPlatform

/// The composition root of the chat app. The wiring itself is shared with OttAdmin and lives in
/// `OttComposition`; this is the only place in OttApp that names an adapters type (ARCHITECTURE.md).
/// Features/ import OttApplication and OttDomain, never OttAdapters or OttPlatform.
@MainActor
struct AppComposition {
    let session: SessionStore
    let chat: any ChatAPIPort
    let polls: any PollAPIPort
    let linkPreviews: any LinkPreviewAPIPort
    let people: any PeopleAPIPort
    /// F1 (D-175): my friend QR and the people a QR names.
    let friendQr: any FriendQrAPIPort
    /// F2 (D-176): a group's invite link and joining by one.
    let invites: any GroupInviteAPIPort
    let admin: any AdminAPIPort
    let shell: ShellComposition
    /// Socket, sync and cache of the signed-in user. Already bound to `session`: restore or
    /// sign-in starts it, sign-out stops it and deletes the cache file. Views read
    /// `live.socket.state`, `live.sync.status` and add handlers for frames and sync updates.
    let live: LiveController
    /// Upload, download and profile services (M4). `makeAttachmentStore()` backs the composer's attach button.
    let media: MediaServices

    static func live(
        config: APIConfig,
        keychainService: String = KeychainTokenStore.defaultService,
        cacheDirectory: URL = SQLiteCacheAdapter.defaultDirectory()
    ) -> AppComposition {
        let transport = HTTPTransport()
        let tokenStore = KeychainTokenStore(service: keychainService)
        let auth = SupabaseAuthAdapter(supabaseURL: config.supabaseURL, anonKey: config.supabaseAnonKey, transport: transport)
        let api = APIClient(config: config, auth: auth, tokenStore: tokenStore, transport: transport)
        let session = SessionStore(gateway: api, auth: auth, tokenStore: tokenStore)

        let cache = SQLiteCacheAdapter(directory: cacheDirectory)
        let socket = SocketStore(realtime: URLSessionRealtimeAdapter(baseURL: config.wsURL), tokenProvider: api, signals: SystemSignalsAdapter())
        let live = LiveController(socket: socket, sync: SyncStore(chat: api, cache: cache), cache: cache)
        // Before the session reports signedOut: stop the socket and delete <userId>.sqlite.
        session.addSignOutHook { await live.signOut() }
        live.bind(to: session)

        return AppComposition(
            session: session,
            chat: api, polls: api, linkPreviews: api, people: api, friendQr: api, invites: api, admin: api,
            shell: ShellComposition(sender: api, currentUserId: { session.user?.id }),
            live: live,
            media: MediaWiring.live(chat: api, people: api)
        )
    }
}
