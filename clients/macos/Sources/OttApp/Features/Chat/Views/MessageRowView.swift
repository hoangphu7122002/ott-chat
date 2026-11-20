import OttApplication
import OttDomain
import OttKernel
import SwiftUI

/// What a message row can do. Built by `ThreadBody` from the thread store.
struct MessageActions {
    var react: (_ code: String) -> Void = { _ in }
    var retract: () -> Void = {}
    var retry: () -> Void = {}
    var discard: () -> Void = {}
    var vote: (_ optionId: String) -> Void = { _ in }
    var closePoll: () -> Void = {}
}

struct MessageRowView: View {
    let row: ThreadLayout.Row
    let isGroup: Bool
    /// "Seen" / "Seen by N", only on the one message that carries the receipt.
    let receipt: String?
    let actions: MessageActions
    /// Lazy link cards (FR-5.16); nil draws none.
    var linkPreviews: LinkPreviewStore?

    private var message: ChatMessage { row.message }
    private let avatarSlot: CGFloat = 28

    var body: some View {
        VStack(alignment: row.isMine ? .trailing : .leading, spacing: 3) {
            if row.startsRun, !row.isMine, isGroup {
                Text(DisplayNames.personName(message.senderDisplayName))
                    .font(.caption.weight(.medium)).foregroundStyle(.secondary)
                    .padding(.leading, avatarSlot + 8)
            }
            HStack(alignment: .bottom, spacing: 8) {
                if row.isMine {
                    Spacer(minLength: 80)
                } else {
                    if row.endsRun {
                        AvatarView(name: DisplayNames.personName(message.senderDisplayName), size: avatarSlot)
                    } else {
                        Color.clear.frame(width: avatarSlot, height: avatarSlot)
                    }
                }
                bubble
                if !row.isMine { Spacer(minLength: 80) }
            }
            if let url = LinkExtractor.previewURL(for: message), let linkPreviews {
                LinkPreviewCard(url: url, store: linkPreviews)
                    .padding(.leading, row.isMine ? 0 : avatarSlot + 8)
            }
            if !message.reactions.isEmpty, !message.isRetracted {
                ReactionChips(reactions: message.reactions, isMine: row.isMine, leading: row.isMine ? 0 : avatarSlot + 8, react: actions.react)
            }
            meta
        }
        .frame(maxWidth: .infinity, alignment: row.isMine ? .trailing : .leading)
        .accessibilityElement(children: .contain)
    }

    // MARK: Bubble

    @ViewBuilder private var bubble: some View {
        let content = Group {
            if message.isRetracted {
                Text("Message retracted").italic().foregroundStyle(.secondary)
            } else {
                VStack(alignment: .leading, spacing: 4) {
                    if let media = message.media { MediaChip(media: media, isMine: row.isMine && !isFailed) }
                    if case .unknown = message.kind {
                        Text("Unsupported message").italic().foregroundStyle(.secondary)
                    } else if message.kind == .poll, let poll = message.poll {
                        PollView(
                            question: message.body, poll: poll, canClose: row.isMine && message.isSent,
                            onLightBubble: !(row.isMine && !isFailed), vote: actions.vote, close: actions.closePoll
                        )
                    } else if !message.body.isEmpty {
                        Text(message.body).textSelection(.enabled)
                    }
                }
                .foregroundStyle(row.isMine && isFailed == false ? Color.white : Color.primary)
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 7)
        .background(bubbleShape.fill(fill))
        .overlay { bubbleShape.strokeBorder(stroke, style: StrokeStyle(lineWidth: 1, dash: message.isRetracted ? [4, 3] : [])) }
        .opacity(isSending ? 0.6 : 1)
        .frame(maxWidth: 520, alignment: row.isMine ? .trailing : .leading)

        if message.isSent {
            content.contextMenu { menu }
        } else {
            content
        }
    }

    private var bubbleShape: RoundedRectangle { RoundedRectangle(cornerRadius: 16, style: .continuous) }
    private var isSending: Bool { if case .sending = message.status { true } else { false } }
    private var isFailed: Bool { if case .failed = message.status { true } else { false } }

    private var fill: Color {
        if message.isRetracted { return .clear }
        if isFailed { return Color.red.opacity(0.14) }
        return row.isMine ? Color.accentColor : Color.primary.opacity(0.1)
    }

    private var stroke: Color {
        if message.isRetracted { return Color.secondary.opacity(0.5) }
        return isFailed ? Color.red.opacity(0.6) : .clear
    }

    // MARK: Context menu

    @ViewBuilder private var menu: some View {
        if !message.isRetracted {
            ForEach(Reactions.codes, id: \.self) { code in
                Button { actions.react(code) } label: {
                    Text(Reactions.myCode(message.reactions) == code ? "\(Reactions.emoji(for: code))  \(code.capitalized) (remove)" : "\(Reactions.emoji(for: code))  \(code.capitalized)")
                }
            }
            Divider()
            Button("Copy") {
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(message.body, forType: .string)
            }
        }
        if ThreadLayout.canRetract(message, isMine: row.isMine) {
            Divider()
            Button("Retract", role: .destructive, action: actions.retract)
        }
    }

    // MARK: Meta line (time, sending, failed, receipt)

    @ViewBuilder private var meta: some View {
        switch message.status {
        case .sending:
            HStack(spacing: 5) {
                Spinner(size: .mini)
                Text("Sending…")
            }
            .font(.caption2).foregroundStyle(.secondary)
        case let .failed(reason, retryable):
            HStack(spacing: 8) {
                Label(reason, systemImage: "exclamationmark.circle.fill").foregroundStyle(.red)
                if retryable { Button("Retry", action: actions.retry).buttonStyle(LinkButtonStyle()) }
                Button("Delete", action: actions.discard).buttonStyle(LinkButtonStyle()).foregroundStyle(.secondary)
            }
            .font(.caption)
        case .sent:
            if row.endsRun || receipt != nil {
                HStack(spacing: 6) {
                    if row.endsRun { Text(timeText) }
                    if let receipt {
                        if row.endsRun { Text("·") }
                        Text(receipt)
                    }
                }
                .font(.caption2).foregroundStyle(.secondary)
                .padding(.leading, row.isMine ? 0 : avatarSlot + 8)
            }
        }
    }

    private var timeText: String {
        OttDates.parse(message.createdAt).map { ConversationDisplay.clock($0) } ?? ""
    }
}

struct ReactionChips: View {
    let reactions: [ReactionSummaryDto]
    let isMine: Bool
    let leading: CGFloat
    let react: (String) -> Void

    var body: some View {
        HStack(spacing: 4) {
            ForEach(reactions, id: \.code) { reaction in
                Button { react(reaction.code) } label: {
                    HStack(spacing: 3) {
                        Text(Reactions.emoji(for: reaction.code))
                        if reaction.count > 1 || !reaction.mine { Text("\(reaction.count)").font(.caption.monospacedDigit()) }
                        else { Text("1").font(.caption.monospacedDigit()) }
                    }
                    .padding(.horizontal, 7).padding(.vertical, 2)
                    .background(Capsule().fill(reaction.mine ? Color.accentColor.opacity(0.22) : Color.primary.opacity(0.08)))
                    .overlay(Capsule().strokeBorder(reaction.mine ? Color.accentColor : .clear, lineWidth: 1))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(reaction.code) \(reaction.count)")
            }
        }
        .padding(.leading, leading)
    }
}

struct SystemLineView: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.caption).foregroundStyle(.secondary)
            .multilineTextAlignment(.center)
            .padding(.horizontal, 24).padding(.vertical, 4)
            .frame(maxWidth: .infinity)
    }
}

struct DayHeaderView: View {
    let label: String

    var body: some View {
        Text(label)
            .font(.caption.weight(.medium)).foregroundStyle(.secondary)
            .padding(.horizontal, 10).padding(.vertical, 3)
            .background(Capsule().fill(Color.primary.opacity(0.07)))
            .frame(maxWidth: .infinity)
            .padding(.vertical, 6)
    }
}

/// An attachment in a bubble: icon, file name and size. (Inline image preview and download are the
/// next step; `MediaServices.downloader` already gives the signed view URL.)
struct MediaChip: View {
    let media: MediaDto
    let isMine: Bool

    private var symbol: String {
        if media.contentType.hasPrefix("image/") { return "photo" }
        if media.contentType.hasPrefix("video/") { return "play.rectangle" }
        return "doc"
    }

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: symbol)
            VStack(alignment: .leading, spacing: 0) {
                Text(media.filename ?? "Attachment").lineLimit(1)
                Text(ByteCountFormatter.string(fromByteCount: Int64(media.sizeBytes), countStyle: .file)).font(.caption2).opacity(0.7)
            }
        }
        .accessibilityElement(children: .combine)
    }
}
