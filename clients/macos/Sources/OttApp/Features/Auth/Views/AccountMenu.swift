import OttApplication
import OttDomain
import SwiftUI

/// Who is signed in, with Sign Out. Also reachable from the app menu (⌥⌘O).
struct AccountMenu: View {
    let user: AuthUser
    let isRefreshing: Bool
    let signOut: () -> Void

    var body: some View {
        Menu {
            Text(user.email ?? "Signed in")
            Divider()
            Button("Sign Out", role: .destructive, action: signOut)
        } label: {
            HStack(spacing: 6) {
                AvatarView(name: user.email ?? "?", size: 22)
                if isRefreshing { ProgressView().controlSize(.mini) }
            }
        }
        .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
        .help(user.email ?? "Account")
        .accessibilityLabel("Account")
    }
}
