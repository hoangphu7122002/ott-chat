import Foundation
import Observation
import OttDomain

/// FR-3.9: "Show read receipts" and "Show last seen / online". Optimistic: the toggle flips at once,
/// `PATCH /me` sends only the changed field, and a failure rolls the toggle back and sets `errorMessage`.
@MainActor
@Observable
public final class PrivacyStore {
    public private(set) var showReadReceipts = true
    public private(set) var showLastSeen = true
    public private(set) var errorMessage: String?

    @ObservationIgnored private let people: any PeopleAPIPort

    public init(people: any PeopleAPIPort) { self.people = people }

    /// `GET /me`. A failure keeps the defaults and reports.
    public func load() async {
        do {
            let me = try await people.me()
            showReadReceipts = me.showReadReceipts
            showLastSeen = me.showLastSeen
        } catch { errorMessage = Self.message(error) }
    }

    public func setShowReadReceipts(_ on: Bool) async {
        let before = showReadReceipts
        guard on != before else { return }
        showReadReceipts = on; errorMessage = nil
        do { try await people.updatePrivacy(UpdatePrivacyRequest(showReadReceipts: on)) }
        catch { showReadReceipts = before; errorMessage = Self.message(error) }
    }

    public func setShowLastSeen(_ on: Bool) async {
        let before = showLastSeen
        guard on != before else { return }
        showLastSeen = on; errorMessage = nil
        do { try await people.updatePrivacy(UpdatePrivacyRequest(showLastSeen: on)) }
        catch { showLastSeen = before; errorMessage = Self.message(error) }
    }

    private static func message(_ error: Error) -> String {
        (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
    }
}
