import Charts
import SwiftUI
import OttDomain

/// A day series as a line with a light area under it. Days are read in UTC and labelled in UTC.
struct DailyLineChart: View {
    let points: [DailyCountDto]
    let title: String

    private var peak: Int { max(points.map(\.count).max() ?? 0, 1) }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Chart {
                ForEach(Array(points.enumerated()), id: \.offset) { index, point in
                    AreaMark(x: .value("Day", index), y: .value("Count", point.count))
                        .foregroundStyle(Color.accentColor.opacity(0.12))
                    LineMark(x: .value("Day", index), y: .value("Count", point.count))
                        .foregroundStyle(Color.accentColor)
                        .lineStyle(StrokeStyle(lineWidth: 2, lineJoin: .round))
                }
            }
            .chartYScale(domain: 0...peak)
            .chartXScale(domain: 0...max(points.count - 1, 1))
            .chartXAxis {
                AxisMarks(values: tickIndices) { value in
                    AxisGridLine().foregroundStyle(Color.primary.opacity(0.06))
                    AxisValueLabel {
                        if let index = value.as(Int.self), points.indices.contains(index) {
                            Text(AdminFormat.utcDay(points[index].day)).font(.caption2)
                        }
                    }
                }
            }
            .chartYAxis {
                AxisMarks(position: .leading, values: .automatic(desiredCount: 4)) { _ in
                    AxisGridLine().foregroundStyle(Color.primary.opacity(0.08))
                    AxisValueLabel().font(.caption2)
                }
            }
            .frame(height: 160)
            .accessibilityLabel(summary)
            Text("Days counted in UTC").font(.caption2).foregroundStyle(.tertiary)
        }
    }

    private var tickIndices: [Int] {
        guard points.count > 1 else { return [0] }
        let wanted = 5
        let step = max((points.count - 1) / (wanted - 1), 1)
        var ticks = Array(stride(from: 0, to: points.count, by: step))
        // Drop a last tick that would sit on top of the one before it.
        if let last = ticks.last, points.count - 1 - last < step / 2 + 1, ticks.count > 1, last != points.count - 1 { ticks.removeLast() }
        return ticks
    }

    private var summary: String {
        guard let top = points.max(by: { $0.count < $1.count }), let last = points.last else { return title }
        if top.count == 0 { return "\(title): nothing on any day in this window." }
        return "\(title): highest \(top.count) on \(top.day), \(last.count) on \(last.day)."
    }
}

struct BarCategory: Identifiable, Hashable {
    let id: String
    let label: String
    let count: Int
}

/// Horizontal bars, one per category, with the count at the end of each bar.
struct CategoryBarChart: View {
    let categories: [BarCategory]

    var body: some View {
        Chart(categories) { category in
            BarMark(x: .value("Count", category.count), y: .value("Category", category.label))
                .foregroundStyle(Color.accentColor.gradient)
                .cornerRadius(3)
                .annotation(position: .trailing, alignment: .leading, spacing: 4) {
                    Text(AdminFormat.number(category.count)).font(.caption2).foregroundStyle(.secondary)
                }
        }
        .chartXAxis(.hidden)
        .chartYAxis {
            AxisMarks(position: .leading) { _ in AxisValueLabel().font(.caption) }
        }
        .chartXScale(domain: 0...Double(max(categories.map(\.count).max() ?? 1, 1)) * 1.18)
        .frame(height: CGFloat(max(categories.count, 1)) * 28 + 8)
    }
}

/// A short ranked list with a proportional bar behind each row (the top groups).
struct RankedList: View {
    let items: [BarCategory]

    var body: some View {
        let top = max(items.map(\.count).max() ?? 1, 1)
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 8) {
                        Text("\(index + 1).").font(.callout).foregroundStyle(.tertiary).monospacedDigit()
                        Text(item.label).font(.callout).lineLimit(1).truncationMode(.tail)
                        Spacer(minLength: 8)
                        Text(AdminFormat.number(item.count)).font(.callout.weight(.medium)).monospacedDigit()
                    }
                    GeometryReader { proxy in
                        RoundedRectangle(cornerRadius: 2)
                            .fill(Color.accentColor.opacity(0.7))
                            .frame(width: max(proxy.size.width * CGFloat(item.count) / CGFloat(top), 2), height: 4)
                    }
                    .frame(height: 4)
                }
            }
        }
    }
}
