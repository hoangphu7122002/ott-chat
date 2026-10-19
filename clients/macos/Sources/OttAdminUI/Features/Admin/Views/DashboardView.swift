import SwiftUI
import OttApplication
import OttDomain

/// 7 / 30 / 90 days, one segment each.
struct RangePicker: View {
    let selection: StatisticsWindow
    let onChange: @Sendable (StatisticsWindow) -> Void

    var body: some View {
        Picker("Time range", selection: Binding(get: { selection }, set: onChange)) {
            ForEach(StatisticsWindow.allCases) { window in Text("\(window.days) days").tag(window) }
        }
        .pickerStyle(.segmented)
        .labelsHidden()
        .frame(width: 230)
    }
}

/// One headline figure with its change against the window before.
struct StatTile: View {
    let label: String
    let state: Loadable<Int>
    let previous: Int?
    let days: Int

    var body: some View {
        Panel {
            VStack(alignment: .leading, spacing: 4) {
                Text(label).font(.caption.weight(.medium)).foregroundStyle(.secondary).lineLimit(1)
                switch state {
                case .idle, .loading:
                    Text("—").font(.system(size: 28, weight: .semibold)).foregroundStyle(.tertiary)
                case let .failed(detail):
                    Text("Could not load this figure.").font(.callout).foregroundStyle(.red).padding(.top, 4).help(detail)
                case let .loaded(value):
                    Text(AdminFormat.number(value)).font(.system(size: 28, weight: .semibold)).monospacedDigit()
                    comparison(value)
                }
            }
            .padding(14)
        }
    }

    @ViewBuilder
    private func comparison(_ value: Int) -> some View {
        let difference = previous.map { value - $0 }
        HStack(spacing: 6) {
            if let difference, difference != 0, let previous {
                let percent = StatisticsRules.percentChange(current: value, previous: previous)
                Text("\(difference > 0 ? "▲" : "▼") \(AdminFormat.number(abs(difference)))\(percent.map { " (\(AdminFormat.number(abs($0)))%)" } ?? "")")
                    .font(.caption.weight(.semibold)).monospacedDigit()
                    .foregroundStyle(difference > 0 ? Color.accentColor : Color.secondary)
            } else {
                Text("No change").font(.caption).foregroundStyle(.tertiary)
            }
            Text("vs. the \(days) days before").font(.caption).foregroundStyle(.tertiary).lineLimit(1)
        }
    }
}

/// A titled card that decides loading / error / empty once.
struct ChartCard<Content: View>: View {
    let title: String
    let isLoading: Bool
    let failure: String?
    let isEmpty: Bool
    var emptyMessage: String = "No data yet."
    var footnote: String?
    @ViewBuilder var content: Content

    var body: some View {
        Panel {
            VStack(alignment: .leading, spacing: 12) {
                Text(title).font(.subheadline.weight(.semibold)).lineLimit(1)
                if isLoading {
                    LoadingLine(text: "Loading…")
                } else if let failure {
                    ErrorLine(text: "Could not load this figure.", detail: failure)
                } else if isEmpty {
                    EmptyLine(text: emptyMessage)
                } else {
                    content
                    if let footnote { Text(footnote).font(.caption2).foregroundStyle(.tertiary).fixedSize(horizontal: false, vertical: true) }
                }
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .topLeading)
        }
    }
}

/// The system dashboard: three headline tiles, then six figures.
struct DashboardView: View {
    let store: DashboardStore

    var body: some View {
        AdminPage(title: "System dashboard") {
            RangePicker(selection: store.window) { next in Task { await store.select(next) } }
        } content: {
            if let range = store.range {
                Text("\(AdminFormat.utcDay(range.from)) – \(AdminFormat.utcDay(range.to, withYear: true)), days counted in UTC")
                    .font(.callout).foregroundStyle(.secondary)
            }
            tiles
            let columns = [GridItem(.adaptive(minimum: 360), spacing: 16, alignment: .top)]
            LazyVGrid(columns: columns, alignment: .leading, spacing: 16) {
                seriesCard("Messages per day", store.messages)
                seriesCard("Daily active users", store.dau)
                seriesCard("New registrations per day", store.registrations)
                kindCard
                reactionsCard
                topGroupsCard
            }
        }
        .task { if !store.hasStarted { await store.load() } }
    }

    private var tiles: some View {
        HStack(alignment: .top, spacing: 16) {
            StatTile(
                label: "Messages sent",
                state: map(store.messages) { $0.total },
                previous: store.messages.value?.previousTotal, days: store.window.days
            )
            StatTile(
                label: "Active people, busiest day",
                state: map(store.dau) { $0.peak?.count ?? 0 },
                previous: store.dau.value.map { $0.previousPeak?.count ?? 0 }, days: store.window.days
            )
            StatTile(
                label: "New sign-ups",
                state: map(store.registrations) { $0.total },
                previous: store.registrations.value?.previousTotal, days: store.window.days
            )
        }
    }

    private func map<A: Sendable, B: Sendable>(_ load: Loadable<A>, _ transform: (A) -> B) -> Loadable<B> {
        switch load {
        case .idle: .idle
        case .loading: .loading
        case let .loaded(value): .loaded(transform(value))
        case let .failed(message): .failed(message)
        }
    }

    private func seriesCard(_ title: String, _ load: Loadable<DailySeries>) -> some View {
        ChartCard(title: title, isLoading: load.isLoading || isIdle(load), failure: load.failure, isEmpty: (load.value?.points.count ?? 0) == 0) {
            DailyLineChart(points: load.value?.points ?? [], title: title)
        }
    }

    private var kindCard: some View {
        let load = store.byKind
        let categories = (load.value ?? []).map { BarCategory(id: $0.id, label: StatisticsRules.label(for: $0.kind), count: $0.count) }
        return ChartCard(title: "Distribution by content type", isLoading: load.isLoading || isIdle(load), failure: load.failure, isEmpty: categories.isEmpty) {
            CategoryBarChart(categories: categories)
        }
    }

    private var reactionsCard: some View {
        let load = store.reactions
        let described = (load.value ?? []).map { ($0, StatisticsRules.describeReaction(code: $0.code)) }
        let categories = described.map { BarCategory(id: $0.0.id, label: $0.1.label, count: $0.0.count) }
        let anyUnknown = described.contains { !$0.1.isKnown }
        return ChartCard(
            title: "Reaction counts by type", isLoading: load.isLoading || isIdle(load), failure: load.failure, isEmpty: categories.isEmpty,
            footnote: anyUnknown ? "A label beginning with … is a reaction code this app has no name for. Its last six characters are shown." : nil
        ) {
            CategoryBarChart(categories: categories)
        }
    }

    private var topGroupsCard: some View {
        let load = store.topGroups
        let items = (load.value ?? []).map { BarCategory(id: $0.id, label: $0.name, count: $0.messageCount) }
        return ChartCard(
            title: "Most active groups", isLoading: load.isLoading || isIdle(load), failure: load.failure, isEmpty: items.isEmpty,
            emptyMessage: "No data yet — no group has been active in this window."
        ) {
            RankedList(items: items)
        }
    }

    private func isIdle<V: Sendable>(_ load: Loadable<V>) -> Bool {
        if case .idle = load { return true }
        return false
    }
}
