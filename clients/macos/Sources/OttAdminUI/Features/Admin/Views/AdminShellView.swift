import SwiftUI
import OttApplication
import OttDomain

/// The frame an admin lives in: the sidebar of four sections, and the section it points at.
public struct AdminShellView: View {
    let workspace: AdminWorkspace
    let onSignOut: () -> Void
    @State private var section: AdminSection

    public init(workspace: AdminWorkspace, initialSection: AdminSection = .dashboard, onSignOut: @escaping () -> Void) {
        self.workspace = workspace; self.onSignOut = onSignOut
        _section = State(initialValue: initialSection)
    }

    public var body: some View {
        NavigationSplitView {
            List(AdminSection.allCases, selection: Binding<AdminSection?>(get: { section }, set: { if let next = $0 { section = next } })) { item in
                Label(item.title, systemImage: item.symbol).tag(item)
            }
            .navigationSplitViewColumnWidth(min: 170, ideal: 180, max: 220)
            .safeAreaInset(edge: .bottom) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Signed in as \(AccountRules.label(displayName: workspace.me.displayName, email: workspace.me.email))")
                        .font(.caption).foregroundStyle(.secondary).lineLimit(2)
                    Button("Sign out", action: onSignOut).controlSize(.small)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(12)
            }
        } detail: {
            Group {
                switch section {
                case .dashboard: DashboardView(store: workspace.dashboard)
                case .users: UsersView(store: workspace.users)
                case .accounts: AccountsView(store: workspace.accounts)
                case .moderation: ModerationView(store: workspace.moderation)
                }
            }
            .frame(minWidth: 760, maxWidth: .infinity, maxHeight: .infinity)
        }
        .navigationTitle("ott-chat admin")
    }
}

extension AdminSection {
    var symbol: String {
        switch self {
        case .dashboard: "chart.bar.xaxis"
        case .users: "person.2"
        case .accounts: "person.badge.key"
        case .moderation: "exclamationmark.bubble"
        }
    }
}
