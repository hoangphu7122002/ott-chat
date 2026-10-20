import Foundation
import Observation
import OttDomain
import OttKernel

/// Why an attachment failed, in words for the person, and whether trying again can help.
public struct AttachmentFailure: Sendable, Hashable {
    public let message: String
    /// false: the file itself is refused (wrong type, too large), so retry would fail the same way.
    public let canRetry: Bool
    public init(message: String, canRetry: Bool) { self.message = message; self.canRetry = canRetry }

    static func from(_ error: any Error) -> AttachmentFailure {
        if let rejection = error as? AttachmentRejection {
            return AttachmentFailure(message: rejection.localizedDescription, canRetry: false)
        }
        return AttachmentFailure(message: error.localizedDescription, canRetry: true)
    }
}

/// Per-attachment state, as an explicit enum (plan L10). Impossible states cannot be built.
public enum AttachmentState: Sendable, Equatable {
    /// The file chooser is open; no file yet.
    case picking
    /// Validating, downscaling an image, drawing a video's poster frame.
    case processing
    /// 0...1. Stays at 1 while the message that carries the key is being sent.
    case uploading(Double)
    case sent
    case failed(AttachmentFailure)

    public var isFinished: Bool {
        switch self {
        case .sent, .failed: true
        default: false
        }
    }

    /// The legal edges. Anything else is refused and the state stays put.
    ///
    ///     picking    -> processing | failed
    ///     processing -> uploading | failed
    ///     uploading  -> uploading (progress, never backwards) | sent | failed
    ///     failed     -> processing (retry)
    ///     sent       -> (end)
    public static func isLegal(from: AttachmentState, to: AttachmentState) -> Bool {
        switch (from, to) {
        case (.picking, .processing), (.picking, .failed): true
        case (.processing, .uploading), (.processing, .failed): true
        case let (.uploading(old), .uploading(new)): new >= old
        case (.uploading, .sent), (.uploading, .failed): true
        case (.failed, .processing): true
        default: false
        }
    }
}

public struct Attachment: Identifiable, Sendable, Equatable {
    public let id: String
    public let conversationId: String
    public internal(set) var file: PickedFile?
    public internal(set) var state: AttachmentState
    /// Minted once, so a retried send is idempotent on the server (FR-4.4).
    public let clientMsgId: String
    /// Set once the bytes are in storage. A retry after a failed send reuses it instead of uploading again.
    public internal(set) var uploaded: UploadedMedia?
    public internal(set) var sentMessage: MessageDto?
}

/// Attachments being sent in one window: pick, process, upload, send. The views read `items`
/// and call `attach` / `retry` / `remove`; they never touch a port.
@MainActor @Observable
public final class AttachmentStore {
    public private(set) var items: [Attachment] = []

    /// Called with the message the server stored, so the chat can show it without waiting for sync.
    @ObservationIgnored public var onSent: (@MainActor (MessageDto) -> Void)?

    @ObservationIgnored private let uploader: any MediaUploading
    @ObservationIgnored private let chat: any ChatAPIPort
    @ObservationIgnored private var tasks: [String: Task<Void, Never>] = [:]
    /// Where each attachment's private copy of its file lives (`stagingDirectory/<id>/`).
    @ObservationIgnored private var staged: Set<String> = []

    /// Picked files are copied here. The importer's security scope ends with the pick, but a retry
    /// minutes later still has to read the file.
    public static let stagingDirectory = FileManager.default.temporaryDirectory.appendingPathComponent("ott-attachments", isDirectory: true)

    public init(uploader: any MediaUploading, chat: any ChatAPIPort) {
        self.uploader = uploader; self.chat = chat
    }

    public func attachment(_ id: String) -> Attachment? { items.first { $0.id == id } }

    public func items(in conversationId: String) -> [Attachment] { items.filter { $0.conversationId == conversationId } }

    /// The file chooser opened. Pair with `picked` or `cancelPicking`.
    @discardableResult
    public func beginPicking(conversationId: String) -> String {
        let id = UUID().uuidString.lowercased()
        items.append(Attachment(id: id, conversationId: conversationId, file: nil, state: .picking, clientMsgId: Ids.newClientMsgId()))
        return id
    }

    public func cancelPicking(_ id: String) {
        guard attachment(id)?.state == .picking else { return }
        items.removeAll { $0.id == id }
    }

    /// The person chose a file. Starts the pipeline and returns at once; await `finished(_:)` to wait.
    public func picked(_ id: String, fileURL: URL) {
        guard attachment(id)?.state == .picking else { return }
        do {
            // The URL may be security-scoped (file importer): read it now, and keep only our copy.
            let scoped = fileURL.startAccessingSecurityScopedResource()
            defer { if scoped { fileURL.stopAccessingSecurityScopedResource() } }
            var file = try PickedFile.inspect(fileURL)
            // A file over the input cap is refused by the uploader anyway: no point copying it.
            if file.sizeBytes <= MediaUploader.imageInputMaxBytes { file = try stage(file, id: id) }
            update(id) { $0.file = file }
        } catch {
            transition(id, to: .failed(.from(error)))
            return
        }
        start(id)
    }

    /// `beginPicking` and `picked` in one, for a drop or a paste.
    @discardableResult
    public func attach(conversationId: String, fileURL: URL) -> String {
        let id = beginPicking(conversationId: conversationId)
        picked(id, fileURL: fileURL)
        return id
    }

    public func retry(_ id: String) {
        guard case let .failed(failure)? = attachment(id)?.state, failure.canRetry, attachment(id)?.file != nil else { return }
        start(id)
    }

    /// Cancels work in flight and forgets the attachment.
    public func remove(_ id: String) {
        tasks[id]?.cancel()
        tasks[id] = nil
        items.removeAll { $0.id == id }
        unstage(id)
    }

    /// Sign-out: the next account must not see, retry or send this one's files. Cancels work in
    /// flight, forgets every attachment and its copy, and drops the `onSent` hook.
    public func reset() {
        for task in tasks.values { task.cancel() }
        tasks = [:]
        items = []
        for id in staged { unstage(id) }
        onSent = nil
    }

    public func clearSent() { items.removeAll { $0.state == .sent } }

    /// Waits until the pipeline for `id` has ended (sent or failed). For tests and for callers that serialize.
    public func finished(_ id: String) async {
        await tasks[id]?.value
    }

    // MARK: - Pipeline

    private func start(_ id: String) {
        guard transition(id, to: .processing) else { return }
        tasks[id] = Task { [weak self] in await self?.run(id) }
    }

    private func run(_ id: String) async {
        guard let item = attachment(id), let file = item.file else { return }
        do {
            let uploaded: UploadedMedia
            if let done = item.uploaded {
                uploaded = done
            } else {
                uploaded = try await uploader.upload(file: file, conversationId: item.conversationId) { [weak self] stage in
                    Task { @MainActor in self?.apply(stage, to: id) }
                }
                update(id) { $0.uploaded = uploaded }
            }
            try Task.checkCancellation()
            transition(id, to: .uploading(1))
            let message = try await chat.sendMessage(
                conversationId: item.conversationId,
                SendMessageRequest(kind: uploaded.kind.messageKind, body: "", clientMsgId: item.clientMsgId, media: uploaded.media)
            )
            update(id) { $0.sentMessage = message }
            transition(id, to: .sent)
            tasks[id] = nil
            unstage(id)
            onSent?(message)
        } catch is CancellationError {
            tasks[id] = nil
        } catch {
            transition(id, to: .failed(.from(error)))
            tasks[id] = nil
        }
    }

    private func stage(_ file: PickedFile, id: String) throws -> PickedFile {
        let directory = Self.stagingDirectory.appendingPathComponent(id, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let copy = directory.appendingPathComponent(file.filename)
        staged.insert(id)
        try FileManager.default.copyItem(at: file.fileURL, to: copy)
        return PickedFile(fileURL: copy, filename: file.filename, contentType: file.contentType, sizeBytes: file.sizeBytes)
    }

    private func unstage(_ id: String) {
        guard staged.remove(id) != nil else { return }
        try? FileManager.default.removeItem(at: Self.stagingDirectory.appendingPathComponent(id, isDirectory: true))
    }

    private func apply(_ stage: UploadStage, to id: String) {
        switch stage {
        case .processing: break
        case let .uploading(fraction):
            guard let state = attachment(id)?.state else { return }
            if state == .processing {
                transition(id, to: .uploading(fraction))
            } else if case let .uploading(current) = state, fraction > current {
                transition(id, to: .uploading(fraction))
            }
        }
    }

    @discardableResult
    private func transition(_ id: String, to new: AttachmentState) -> Bool {
        guard let index = items.firstIndex(where: { $0.id == id }), AttachmentState.isLegal(from: items[index].state, to: new) else { return false }
        items[index].state = new
        return true
    }

    private func update(_ id: String, _ change: (inout Attachment) -> Void) {
        guard let index = items.firstIndex(where: { $0.id == id }) else { return }
        change(&items[index])
    }
}
