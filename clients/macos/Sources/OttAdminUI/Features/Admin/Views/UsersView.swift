import SwiftUI
import OttApplication
import OttDomain

/// Who was busiest in the window: one row per active user, most messages first.
struct UsersView: View {
    let store: UserActivityStore

    private let name = Column.flex(minimum: 120)
    private let email = Column.flex(minimum: 160)
    private let number = Column.fixed(92)

    var body: some View {
        AdminPage(title: "User activity") {
            RangePicker(selection: store.window) { next in Task { await store.select(next) } }
        } content: {
            let list = store.list
            switch list.state {
            case .idle, .loading:
                LoadingLine(text: "Loading users…")
            case let .failed(detail):
                ErrorLine(text: "Could not load users.", detail: detail) { Task { await store.load() } }
            case .loaded:
                if list.items.isEmpty {
                    EmptyLine(text: "No user was active in this window.")
                } else {
                    table(list)
                }
            }
        }
        .task { if store.list.state == .idle { await store.load() } }
    }

    private func table(_ list: PagedListStore<AdminUserActivityDto>) -> some View {
        Panel {
            VStack(spacing: 0) {
                HStack(spacing: 12) {
                    TableHeaderText("Name").column(name)
                    TableHeaderText("Email").column(email)
                    TableHeaderText("Messages").column(number, alignment: .trailing)
                    TableHeaderText("Reactions").column(number, alignment: .trailing)
                    TableHeaderText("Active days").column(number, alignment: .trailing)
                }
                .padding(.horizontal, 12).padding(.vertical, 8)
                Divider()
                LazyVStack(spacing: 0) {
                    ForEach(list.items) { user in
                        HStack(spacing: 12) {
                            Text(AccountRules.label(displayName: user.displayName, email: user.email)).lineLimit(1).truncationMode(.tail).column(name)
                            Text(user.email).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle).column(email)
                            Text(AdminFormat.number(user.messagesSent)).monospacedDigit().column(number, alignment: .trailing)
                            Text(AdminFormat.number(user.reactionsGiven)).monospacedDigit().column(number, alignment: .trailing)
                            Text(AdminFormat.number(user.activeDays)).monospacedDigit().column(number, alignment: .trailing)
                        }
                        .font(.callout)
                        .padding(.horizontal, 12).padding(.vertical, 8)
                        Divider()
                    }
                }
                PagedFooter(shown: "\(AdminFormat.number(list.items.count)) users shown", hasMore: list.hasMore, moreState: list.moreState) {
                    Task { await store.loadMore() }
                }
            }
        }
    }
}
