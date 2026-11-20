import OttApplication
import OttDomain
import SwiftUI

/// A poll inside a bubble (FR-5.17): question, one button per option with count and bar, closed
/// state and, for the creator, a Close button. Taps go to `vote`; the store updates optimistically.
struct PollView: View {
    let question: String
    let poll: PollDto
    let canClose: Bool
    /// The bubble behind is the light grey one (someone else's), so primary text is right.
    let onLightBubble: Bool
    let vote: (String) -> Void
    let close: () -> Void

    private var closed: Bool { poll.isClosed(at: Date()) }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(question).font(.body.weight(.semibold)).textSelection(.enabled)
            Text(subtitle).font(.caption2).opacity(0.75)
            ForEach(poll.options) { option in
                optionRow(option)
            }
            HStack(spacing: 8) {
                Text(voterText).font(.caption2).opacity(0.75)
                Spacer(minLength: 0)
                if closed {
                    Label("Closed", systemImage: "lock.fill").font(.caption2.weight(.medium))
                } else if canClose {
                    Button("Close poll", action: close).buttonStyle(LinkButtonStyle()).font(.caption)
                }
            }
        }
        .frame(minWidth: 240, alignment: .leading)
        .accessibilityElement(children: .contain)
    }

    private var subtitle: String {
        var parts = [poll.multiple ? "Select one or more" : "Select one"]
        if poll.anonymous { parts.append("anonymous") }
        return parts.joined(separator: " · ")
    }

    private var voterText: String {
        poll.voterCount == 1 ? "1 vote" : "\(poll.voterCount) votes"
    }

    @ViewBuilder private func optionRow(_ option: PollOptionDto) -> some View {
        let fraction = PollRules.fraction(option, in: poll)
        Button { vote(option.id) } label: {
            HStack(spacing: 8) {
                Image(systemName: option.mine ? (poll.multiple ? "checkmark.square.fill" : "checkmark.circle.fill") : (poll.multiple ? "square" : "circle"))
                VStack(alignment: .leading, spacing: 3) {
                    HStack {
                        Text(option.text).lineLimit(3).multilineTextAlignment(.leading)
                        Spacer(minLength: 8)
                        Text("\(option.count)").font(.callout.monospacedDigit())
                    }
                    GeometryReader { geo in
                        ZStack(alignment: .leading) {
                            Capsule().fill(Color.primary.opacity(0.12))
                            Capsule().fill(option.mine ? Color.accentColor : Color.secondary.opacity(0.6))
                                .frame(width: max(0, geo.size.width * fraction))
                        }
                    }
                    .frame(height: 4)
                }
            }
            .padding(.horizontal, 8).padding(.vertical, 6)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Color.primary.opacity(0.06)))
            .overlay {
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .strokeBorder(option.mine ? Color.accentColor : .clear, lineWidth: 1)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(closed)
        .accessibilityLabel("\(option.text), \(option.count) votes\(option.mine ? ", your choice" : "")")
    }
}

/// The card under a text bubble (FR-5.16): host, title, two lines of description. The whole card opens
/// the URL the server returned in the default browser. No image, nothing loaded from the page.
struct LinkPreviewCard: View {
    let url: String
    let store: LinkPreviewStore
    @Environment(\.openURL) private var openURL

    var body: some View {
        Group {
            if let card = store.card(for: url) {
                Button {
                    if let target = URL(string: card.url) { openURL(target) }
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text((card.siteName?.isEmpty == false ? card.siteName : nil) ?? card.host)
                            .font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                        Text(card.title).font(.callout.weight(.semibold)).lineLimit(2).multilineTextAlignment(.leading)
                        if let description = card.description, !description.isEmpty {
                            Text(description).font(.caption).foregroundStyle(.secondary).lineLimit(2).multilineTextAlignment(.leading)
                        }
                    }
                    .padding(8)
                    .frame(maxWidth: 360, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Color.primary.opacity(0.06)))
                    .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Color.primary.opacity(0.12)))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Link: \(card.title), \(card.host)")
            }
        }
        .task(id: url) { await store.load(url) }
    }
}
