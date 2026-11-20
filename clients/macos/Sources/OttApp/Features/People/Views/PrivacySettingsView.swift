import OttApplication
import SwiftUI

/// Settings > Privacy (FR-3.9): read receipts and last seen / online.
struct PrivacySettingsView: View {
    let store: PrivacyStore

    var body: some View {
        Form {
            Toggle("Show read receipts", isOn: binding(store.showReadReceipts, store.setShowReadReceipts))
            Text("If you turn this off you will not see others' read receipts either")
                .font(.caption).foregroundStyle(.secondary)
            Toggle("Show last seen / online", isOn: binding(store.showLastSeen, store.setShowLastSeen))
            Text("If you turn this off you will not see others' online status either")
                .font(.caption).foregroundStyle(.secondary)
            if let message = store.errorMessage {
                Text(message).font(.caption).foregroundStyle(.red)
            }
        }
        .formStyle(.grouped)
        .frame(width: 420)
        .task { await store.load() }
    }

    private func binding(_ value: Bool, _ set: @escaping (Bool) async -> Void) -> Binding<Bool> {
        Binding(get: { value }, set: { new in Task { await set(new) } })
    }
}
