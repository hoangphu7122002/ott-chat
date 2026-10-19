import SwiftUI
import OttApplication
import OttDomain

/// Every account with search, status badges, and lock / unlock behind a Confirm / Cancel dialog.
struct AccountsView: View {
    let store: AccountsStore
    @State private var search = ""

    private let name = Column.flex(minimum: 110)
    private let email = Column.flex(minimum: 150)
    private let created = Column.fixed(175)
    private let status = Column.fixed(230)
    private let actions = Column.fixed(70)

    var body: some View {
        ZStack {
            AdminPage(title: "Accounts") {
                TextField("Search by name or email", text: $search)
                    .textFieldStyle(.roundedBorder)
                    .frame(width: 260)
            } content: {
                if let notice = store.notice {
                    Text(notice).font(.callout).foregroundStyle(.secondary)
                }
                let list = store.list
                switch list.state {
                case .idle, .loading:
                    LoadingLine(text: "Loading accounts…")
                case let .failed(detail):
                    ErrorLine(text: "Could not load accounts.", detail: detail) { Task { await store.reload() } }
                case .loaded:
                    if list.items.isEmpty { EmptyLine(text: "No account matches.") } else { table(list) }
                }
            }
            if let pending = store.pending {
                AccountActionDialog(store: store, pending: pending)
            }
        }
        .task(id: search) {
            if store.list.state == .idle {
                await store.load(search: search)
            } else if AccountRules.searchParam(search) != store.query {
                // Debounce typing: a new keystroke cancels this task before the sleep ends.
                try? await Task.sleep(for: .milliseconds(300))
                guard !Task.isCancelled else { return }
                await store.load(search: search)
            }
        }
    }

    private func table(_ list: PagedListStore<AdminUserDto>) -> some View {
        Panel {
            VStack(spacing: 0) {
                HStack(spacing: 12) {
                    TableHeaderText("Name").column(name)
                    TableHeaderText("Email").column(email)
                    TableHeaderText("Created").column(created)
                    TableHeaderText("Status").column(status)
                    TableHeaderText("Actions").column(actions, alignment: .trailing)
                }
                .padding(.horizontal, 12).padding(.vertical, 8)
                Divider()
                LazyVStack(spacing: 0) {
                    ForEach(list.items) { user in
                        row(user)
                        Divider()
                    }
                }
                PagedFooter(shown: "\(AdminFormat.number(list.items.count)) accounts shown", hasMore: list.hasMore, moreState: list.moreState) {
                    Task { await store.loadMore() }
                }
            }
        }
    }

    private func row(_ user: AdminUserDto) -> some View {
        HStack(spacing: 12) {
            Text(AccountRules.label(of: user)).lineLimit(1).truncationMode(.tail).column(name)
            Text(user.email).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle).column(email)
            Text(AdminFormat.dateTime(user.createdAt)).foregroundStyle(.secondary).lineLimit(1).column(created)
            StatusBadges(status: store.status(of: user)).column(status)
            HStack(spacing: 0) {
                Spacer(minLength: 0)
                if let action = store.action(for: user) {
                    Button(action == .lock ? "Lock" : "Unlock") { store.request(user) }
                        .controlSize(.small)
                }
            }
            .column(actions, alignment: .trailing)
        }
        .font(.callout)
        .padding(.horizontal, 12).padding(.vertical, 8)
    }
}

/// Active / Locked until ... / Deleted, plus Admin beside any of them.
struct StatusBadges: View {
    let status: AccountStatus

    var body: some View {
        HStack(spacing: 4) {
            switch status.state {
            case .active: Badge(text: "Active", tone: .neutral)
            case let .locked(until): Badge(text: "Locked until \(AdminFormat.dateTime(until))", tone: .danger)
            case .deleted: Badge(text: "Deleted", tone: .muted)
            }
            if status.isAdmin { Badge(text: "Admin", tone: .accent) }
        }
    }
}

/// Confirm / Cancel for one action. A lock may carry a reason; an unlock is a plain confirm.
struct AccountActionDialog: View {
    let store: AccountsStore
    let pending: PendingAccountAction
    @State private var reason = ""

    var body: some View {
        ZStack {
            Color.black.opacity(0.28)
                .ignoresSafeArea()
                .onTapGesture { store.cancel() }
            VStack(alignment: .leading, spacing: 12) {
                Text(pending.action == .lock ? "Lock \(AccountRules.label(of: pending.user))?" : "Unlock \(AccountRules.label(of: pending.user))?")
                    .font(.headline).lineLimit(2)
                Text(pending.action == .lock
                    ? "This account will not be able to sign in. A session already open stays valid for up to one hour."
                    : "This account will be able to sign in again.")
                    .font(.callout).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                if pending.action == .lock {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Reason (optional)").font(.callout.weight(.medium))
                        TextEditor(text: $reason)
                            .font(.callout)
                            .frame(height: 64)
                            .scrollContentBackground(.hidden)
                            .padding(4)
                            .background(Color(nsColor: .textBackgroundColor), in: RoundedRectangle(cornerRadius: 6))
                            .overlay(RoundedRectangle(cornerRadius: 6).stroke(Color.primary.opacity(0.2)))
                    }
                }
                if case let .failed(failure) = store.actionState {
                    Text(failure.message).font(.callout).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
                }
                HStack {
                    Spacer()
                    Button("Cancel") { store.cancel() }
                        .keyboardShortcut(.cancelAction)
                        .disabled(store.actionState == .working)
                    Button(store.actionState == .working ? "Working…" : "Confirm") {
                        Task { await store.confirm(reason: reason) }
                    }
                    .keyboardShortcut(.defaultAction)
                    .disabled(store.actionState == .working)
                }
            }
            .padding(20)
            .frame(width: 420)
            .background(Color(nsColor: .windowBackgroundColor), in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.primary.opacity(0.15)))
            .shadow(color: .black.opacity(0.25), radius: 16, y: 6)
        }
    }

    init(store: AccountsStore, pending: PendingAccountAction, initialReason: String = "") {
        self.store = store; self.pending = pending
        _reason = State(initialValue: initialReason)
    }
}
