import OttApplication
import OttDomain
import SwiftUI

/// Who is signed in, with Sign Out. Also reachable from the app menu (⌥⌘O).
struct AccountMenu: View {
    let user: AuthUser
    let isRefreshing: Bool
    /// F1: opens the QR sheet; nil leaves the entry out.
    var showQrCode: (() -> Void)?
    let signOut: () -> Void

    @Environment(\.snapshotMode) private var snapshot

    var body: some View {
        if snapshot {
            label.fixedSize()
        } else {
            menu
        }
    }

    private var label: some View {
        HStack(spacing: 6) {
            AvatarView(name: user.email ?? "?", size: 22)
            if isRefreshing { Spinner(size: .mini) }
        }
    }

    private var menu: some View {
        Menu {
            Text(user.email ?? "Signed in")
            Divider()
            if let showQrCode {
                Button("QR Code…", action: showQrCode)
                Divider()
            }
            Button("Sign Out", role: .destructive, action: signOut)
        } label: { label }
        .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
        .help(user.email ?? "Account")
        .accessibilityLabel("Account")
    }
}
