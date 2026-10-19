import SwiftUI
import OttApplication

/// A page: title row, then content, scrollable with a 20pt margin.
struct AdminPage<Accessory: View, Content: View>: View {
    let title: String
    @ViewBuilder var accessory: Accessory
    @ViewBuilder var content: Content

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack(alignment: .center, spacing: 12) {
                    Text(title).font(.title2.weight(.semibold)).lineLimit(1)
                    Spacer(minLength: 12)
                    accessory
                }
                content
            }
            .padding(20)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(Color(nsColor: .windowBackgroundColor))
    }
}

/// The card every table and chart sits in.
struct Panel<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View {
        content
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.primary.opacity(0.12)))
    }
}

struct LoadingLine: View {
    let text: String
    var body: some View {
        HStack(spacing: 8) {
            ProgressView().controlSize(.small)
            Text(text).foregroundStyle(.secondary)
        }
        .font(.callout)
    }
}

struct ErrorLine: View {
    let text: String
    var detail: String?
    var retry: (() -> Void)?

    var body: some View {
        HStack(spacing: 12) {
            Text(text).foregroundStyle(.red)
            if let retry { Button("Try again", action: retry).controlSize(.small) }
        }
        .font(.callout)
        .help(detail ?? "")
    }
}

struct EmptyLine: View {
    let text: String
    var body: some View { Text(text).font(.callout).foregroundStyle(.tertiary) }
}

/// A small pill: "Active", "Locked until ...", "Admin".
struct Badge: View {
    enum Tone { case neutral, danger, accent, muted }
    let text: String
    let tone: Tone

    var body: some View {
        Text(text)
            .font(.caption.weight(.medium))
            .lineLimit(1)
            .padding(.horizontal, 8).padding(.vertical, 2)
            .foregroundStyle(foreground)
            .background(background, in: RoundedRectangle(cornerRadius: 5))
    }

    private var foreground: Color {
        switch tone {
        case .neutral: .secondary
        case .danger: .red
        case .accent: .accentColor
        case .muted: Color.secondary.opacity(0.8)
        }
    }
    private var background: Color {
        switch tone {
        case .neutral, .muted: Color.primary.opacity(0.07)
        case .danger: Color.red.opacity(0.12)
        case .accent: Color.accentColor.opacity(0.14)
        }
    }
}

/// The bottom row of a table: "N shown", a failed-next-page message, and "Load more".
struct PagedFooter: View {
    let shown: String
    let hasMore: Bool
    let moreState: MoreState
    let onLoadMore: () -> Void

    var body: some View {
        HStack(spacing: 12) {
            Text(shown).font(.caption).foregroundStyle(.secondary)
            Spacer(minLength: 12)
            if case .failed = moreState {
                Text("Could not load more. Try again.").font(.caption).foregroundStyle(.red)
            }
            if hasMore {
                Button(action: onLoadMore) {
                    Text(moreState == .loading ? "Loading…" : "Load more")
                }
                .disabled(moreState == .loading)
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
    }
}

/// A table column: a fixed width, or a flexible share of what is left.
enum Column {
    case fixed(CGFloat)
    case flex(minimum: CGFloat)
}

extension View {
    @ViewBuilder
    func column(_ column: Column, alignment: Alignment = .leading) -> some View {
        switch column {
        case let .fixed(width): frame(width: width, alignment: alignment)
        case let .flex(minimum): frame(minWidth: minimum, maxWidth: .infinity, alignment: alignment)
        }
    }
}

struct TableHeaderText: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View { Text(text).font(.caption.weight(.medium)).foregroundStyle(.secondary).lineLimit(1) }
}
