import AppKit
import OttApplication
import SwiftUI

/// Renders every quick-reply state to PNG with `ImageRenderer` (plan L7). `SnapshotTool` calls
/// `QuickReplySnapshots.render(into:)`; an agent then looks at the files.
@MainActor
public enum QuickReplySnapshots {
    private struct NoopSender: TextMessageSenderPort {
        func sendText(conversationId: String, body: String, clientMsgId: String) async throws {}
    }

    private struct FailingSender: TextMessageSenderPort {
        struct Offline: LocalizedError { var errorDescription: String? { "You appear to be offline. Try again." } }
        func sendText(conversationId: String, body: String, clientMsgId: String) async throws { throw Offline() }
    }

    /// Writes `quick-reply-<state>.png` for each state and returns the file URLs.
    @discardableResult
    public static func render(into directory: URL, scale: CGFloat = 2) async throws -> [URL] {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        var written: [URL] = []

        func snap(_ name: String, _ store: QuickReplyStore, dark: Bool = false) throws {
            let view = QuickReplyView(store: store, staticDraft: true)
                .padding(24)
                .background(dark ? Color(white: 0.12) : Color(white: 0.85))
                .environment(\.colorScheme, dark ? .dark : .light)
            let renderer = ImageRenderer(content: view)
            renderer.scale = scale
            guard let image = renderer.nsImage,
                  let tiff = image.tiffRepresentation,
                  let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:])
            else { throw CocoaError(.fileWriteUnknown) }
            let url = directory.appendingPathComponent("quick-reply-\(name).png")
            try png.write(to: url)
            written.append(url)
        }

        let empty = QuickReplyStore(sender: NoopSender())
        empty.show(conversationId: "c1", title: "Lan Anh")
        try snap("empty", empty)

        let short = QuickReplyStore(sender: NoopSender())
        short.show(conversationId: "c1", title: "Lan Anh")
        short.setDraft("On my way, 10 minutes")
        try snap("draft", short)

        let long = QuickReplyStore(sender: NoopSender())
        long.show(conversationId: "c2", title: "Family group with a rather long conversation title that must truncate")
        long.setDraft("Dinner is at seven on Saturday at the usual place, please confirm if you are coming and whether you are bringing anyone along so I can book the right table size for everybody.")
        try snap("long-draft", long)

        let failing = QuickReplyStore(sender: FailingSender())
        failing.show(conversationId: "c1", title: "Lan Anh")
        failing.setDraft("On my way, 10 minutes")
        await failing.send()
        try snap("failed", failing)
        try snap("failed-dark", failing, dark: true)

        return written
    }
}
