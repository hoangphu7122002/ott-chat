import Foundation
import Testing
@testable import OttApplication
import OttDomain
import OttKernel

@Suite struct MediaLimitsTests {
    @Test func acceptedTypesAndKinds() {
        #expect(MediaLimits.kind(forContentType: "image/png") == .image)
        #expect(MediaLimits.kind(forContentType: "video/mp4") == .video)
        #expect(MediaLimits.kind(forContentType: "application/pdf") == .document)
        #expect(MediaLimits.kind(forContentType: "video/quicktime") == nil)
        #expect(MediaLimits.kind(forContentType: "image/heic") == nil)
        #expect(MediaLimits.contentType(forExtension: "MP4") == "video/mp4")
        #expect(MediaLimits.contentType(forExtension: "docx") == nil)
    }

    @Test func sizeLimitsPerKind() {
        let mb = 1024 * 1024
        #expect(MediaLimits.validate(contentType: "image/jpeg", sizeBytes: 10 * mb) == .success(.image))
        #expect(MediaLimits.validate(contentType: "image/jpeg", sizeBytes: 10 * mb + 1) == .failure(.tooLarge(kind: .image, maxBytes: 10 * mb)))
        #expect(MediaLimits.validate(contentType: "video/mp4", sizeBytes: 25 * mb) == .success(.video))
        #expect(MediaLimits.validate(contentType: "video/mp4", sizeBytes: 25 * mb + 1) == .failure(.tooLarge(kind: .video, maxBytes: 25 * mb)))
        #expect(MediaLimits.validate(contentType: "application/pdf", sizeBytes: 25 * mb + 1) == .failure(.tooLarge(kind: .document, maxBytes: 25 * mb)))
        #expect(MediaLimits.validate(contentType: "application/zip", sizeBytes: 10) == .failure(.unsupportedType))
        #expect(MediaLimits.validate(contentType: "image/png", sizeBytes: 0) == .failure(.empty))
    }

    @Test func avatarLimitsMatchTheContract() {
        #expect(AvatarLimits.maxEdgePx == 512)
        #expect(AvatarLimits.maxBytes == 512 * 1024)
    }
}

@Suite struct MediaUploaderTests {
    private func uploader(chat: FakeChat, transfer: FakeTransfer, images: FakeImages = FakeImages()) -> MediaUploader {
        MediaUploader(chat: chat, transfer: transfer, images: images, poster: FakePoster())
    }

    @Test func documentRequestsUrlThenPostsThenReturnsKey() async throws {
        let chat = FakeChat(), transfer = FakeTransfer()
        let url = try tempFile(named: "Report.pdf")
        let file = try PickedFile.inspect(url)
        let result = try await uploader(chat: chat, transfer: transfer).upload(file: file, conversationId: "c1") { _ in }

        #expect(chat.uploadRequests == [MediaUploadUrlRequest(contentType: "application/pdf", sizeBytes: 64, filename: "Report.pdf")])
        #expect(transfer.uploads.count == 1)
        #expect(transfer.uploads[0].payload.filename == "Report.pdf")
        #expect(result.kind == .document)
        #expect(result.media.key == transfer.uploads[0].target.key)
        #expect(result.media.filename == "Report.pdf")
        #expect(result.media.posterKey == nil)
    }

    @Test func videoUploadsAPosterFirstAndCarriesItsKeyAndDuration() async throws {
        let chat = FakeChat(), transfer = FakeTransfer()
        let file = try PickedFile.inspect(try tempFile(named: "clip.mp4"))
        let result = try await uploader(chat: chat, transfer: transfer).upload(file: file, conversationId: "c1") { _ in }

        #expect(transfer.uploads.count == 2)
        #expect(chat.uploadRequests[0].contentType == "image/jpeg")
        #expect(chat.uploadRequests[0].filename == "clip.mp4.poster.jpg")
        #expect(chat.uploadRequests[1].contentType == "video/mp4")
        #expect(result.media.durationMs == 4200)
        #expect(result.media.posterKey == transfer.uploads[0].target.key)
        #expect(result.media.key == transfer.uploads[1].target.key)
    }

    @Test func anExpiredPresignAsksForAFreshUrlAndRetriesOnce() async throws {
        let chat = FakeChat(), transfer = FakeTransfer()
        transfer.failuresBeforeSuccess = [403]
        let file = try PickedFile.inspect(try tempFile(named: "a.pdf"))
        let result = try await uploader(chat: chat, transfer: transfer).upload(file: file, conversationId: "c1") { _ in }

        #expect(chat.uploadRequests.count == 2)
        #expect(transfer.uploads.count == 2)
        #expect(result.media.key == transfer.uploads[1].target.key)
    }

    @Test func aSecondExpiryIsAFailureNotALoop() async throws {
        let chat = FakeChat(), transfer = FakeTransfer()
        transfer.failuresBeforeSuccess = [403, 403]
        let file = try PickedFile.inspect(try tempFile(named: "a.pdf"))
        await #expect(throws: UploadError.self) {
            _ = try await uploader(chat: chat, transfer: transfer).upload(file: file, conversationId: "c1") { _ in }
        }
        #expect(transfer.uploads.count == 2)
    }

    @Test func aNonExpiryFailureIsNotRetried() async throws {
        let chat = FakeChat(), transfer = FakeTransfer()
        transfer.failuresBeforeSuccess = [500]
        let file = try PickedFile.inspect(try tempFile(named: "a.pdf"))
        await #expect(throws: UploadError.self) {
            _ = try await uploader(chat: chat, transfer: transfer).upload(file: file, conversationId: "c1") { _ in }
        }
        #expect(transfer.uploads.count == 1)
    }

    @Test func oversizeVideoIsRefusedBeforeAnyRequest() async throws {
        let chat = FakeChat(), transfer = FakeTransfer()
        let url = try tempFile(named: "big.mp4")
        let file = PickedFile(fileURL: url, filename: "big.mp4", contentType: "video/mp4", sizeBytes: 25 * 1024 * 1024 + 1)
        await #expect(throws: AttachmentRejection.tooLarge(kind: .video, maxBytes: 25 * 1024 * 1024)) {
            _ = try await uploader(chat: chat, transfer: transfer).upload(file: file, conversationId: "c1") { _ in }
        }
        #expect(chat.uploadRequests.isEmpty)
    }

    @Test func aBigImageIsDownscaledAndSentUnderTheNewTypeAndName() async throws {
        let chat = FakeChat(), transfer = FakeTransfer()
        let shrunk = ProcessedImage(data: Data(repeating: 9, count: 500), contentType: "image/jpeg", width: 2048, height: 1024)
        let file = PickedFile(fileURL: try tempFile(named: "photo.webp", bytes: 12 * 1024 * 1024), filename: "photo.webp", contentType: "image/webp", sizeBytes: 12 * 1024 * 1024)
        let result = try await uploader(chat: chat, transfer: transfer, images: FakeImages(shrinkTo: shrunk))
            .upload(file: file, conversationId: "c1") { _ in }

        #expect(transfer.uploads[0].payload.data.count == 500)
        #expect(result.media.contentType == "image/jpeg")
        #expect(result.media.filename == "photo.jpg")
        #expect(result.media.sizeBytes == 500)
    }

    @Test func gifIsNeverDownscaled() async throws {
        let chat = FakeChat(), transfer = FakeTransfer()
        let shrunk = ProcessedImage(data: Data(count: 1), contentType: "image/jpeg", width: 1, height: 1)
        let file = try PickedFile.inspect(try tempFile(named: "anim.gif", bytes: 200))
        let result = try await uploader(chat: chat, transfer: transfer, images: FakeImages(shrinkTo: shrunk))
            .upload(file: file, conversationId: "c1") { _ in }
        #expect(result.media.contentType == "image/gif")
        #expect(transfer.uploads[0].payload.data.count == 200)
    }
}

@MainActor
@Suite struct AttachmentStateMachineTests {
    private let failed = AttachmentState.failed(AttachmentFailure(message: "x", canRetry: true))

    @Test func legalEdges() {
        #expect(AttachmentState.isLegal(from: .picking, to: .processing))
        #expect(AttachmentState.isLegal(from: .picking, to: failed))
        #expect(AttachmentState.isLegal(from: .processing, to: .uploading(0)))
        #expect(AttachmentState.isLegal(from: .processing, to: failed))
        #expect(AttachmentState.isLegal(from: .uploading(0.2), to: .uploading(0.5)))
        #expect(AttachmentState.isLegal(from: .uploading(0.5), to: .sent))
        #expect(AttachmentState.isLegal(from: .uploading(0.5), to: failed))
        #expect(AttachmentState.isLegal(from: failed, to: .processing))
    }

    @Test func illegalEdges() {
        #expect(!AttachmentState.isLegal(from: .picking, to: .sent))
        #expect(!AttachmentState.isLegal(from: .picking, to: .uploading(0)))
        #expect(!AttachmentState.isLegal(from: .processing, to: .sent))
        #expect(!AttachmentState.isLegal(from: .uploading(0.5), to: .uploading(0.2)))
        #expect(!AttachmentState.isLegal(from: .uploading(0.5), to: .processing))
        #expect(!AttachmentState.isLegal(from: .sent, to: .processing))
        #expect(!AttachmentState.isLegal(from: .sent, to: failed))
        #expect(!AttachmentState.isLegal(from: failed, to: .sent))
        #expect(!AttachmentState.isLegal(from: failed, to: .uploading(0)))
    }
}

@MainActor
@Suite struct AttachmentStoreTests {
    private func make(chat: FakeChat = FakeChat(), transfer: FakeTransfer = FakeTransfer()) -> (AttachmentStore, FakeChat, FakeTransfer) {
        let uploader = MediaUploader(chat: chat, transfer: transfer, images: FakeImages(), poster: FakePoster())
        return (AttachmentStore(uploader: uploader, chat: chat), chat, transfer)
    }

    @Test func pickingThenCancelLeavesNothing() {
        let (store, _, _) = make()
        let id = store.beginPicking(conversationId: "c1")
        #expect(store.attachment(id)?.state == .picking)
        store.cancelPicking(id)
        #expect(store.items.isEmpty)
    }

    @Test func aFileGoesPickingProcessingUploadingSentAndSendsAMessageWithTheKey() async throws {
        let (store, chat, transfer) = make()
        var delivered: MessageDto?
        store.onSent = { delivered = $0 }
        let id = store.beginPicking(conversationId: "c1")
        store.picked(id, fileURL: try tempFile(named: "doc.pdf"))
        #expect(store.attachment(id)?.state == .processing)
        await store.finished(id)

        #expect(store.attachment(id)?.state == .sent)
        let request = try #require(chat.sent.first)
        #expect(request.kind == .document)
        #expect(request.body == "")
        #expect(request.media?.key == transfer.uploads[0].target.key)
        #expect(delivered?.clientMsgId == request.clientMsgId)
    }

    @Test func anUnsupportedFileFailsWithoutRetry() async throws {
        let (store, chat, _) = make()
        let id = store.attach(conversationId: "c1", fileURL: try tempFile(named: "notes.docx"))
        await store.finished(id)
        guard case let .failed(failure)? = store.attachment(id)?.state else { Issue.record("expected failed"); return }
        #expect(!failure.canRetry)
        #expect(chat.uploadRequests.isEmpty)
        store.retry(id)
        #expect(store.attachment(id)?.state == .failed(failure))
    }

    @Test func aNetworkFailureCanBeRetriedAndSucceeds() async throws {
        let (store, chat, transfer) = make()
        transfer.failuresBeforeSuccess = [0]
        let id = store.attach(conversationId: "c1", fileURL: try tempFile(named: "doc.pdf"))
        await store.finished(id)
        guard case let .failed(failure)? = store.attachment(id)?.state else { Issue.record("expected failed"); return }
        #expect(failure.canRetry)

        store.retry(id)
        #expect(store.attachment(id)?.state == .processing)
        await store.finished(id)
        #expect(store.attachment(id)?.state == .sent)
        #expect(chat.sent.count == 1)
    }

    @Test func aFailedAttachmentRetriesFromItsCopyAfterThePickedFileIsGone() async throws {
        let (store, chat, transfer) = make()
        transfer.failuresBeforeSuccess = [0]
        let original = try tempFile(named: "doc.pdf")
        let id = store.attach(conversationId: "c1", fileURL: original)
        let copy = try #require(store.attachment(id)?.file?.fileURL)
        #expect(copy != original)
        await store.finished(id)
        // The importer's access has ended and the file may be moved or deleted by now.
        try FileManager.default.removeItem(at: original)

        store.retry(id)
        await store.finished(id)
        #expect(store.attachment(id)?.state == .sent)
        #expect(chat.sent.count == 1)
        // Sent: the copy is not needed any more.
        #expect(!FileManager.default.fileExists(atPath: copy.path))
    }

    @Test func removeAndResetDeleteTheCopiesAndResetForgetsEverything() async throws {
        let (store, chat, _) = make()
        chat.sendError = APIError.transport("offline")
        store.onSent = { _ in }
        let first = store.attach(conversationId: "c1", fileURL: try tempFile(named: "a.pdf"))
        let second = store.attach(conversationId: "c1", fileURL: try tempFile(named: "b.pdf"))
        await store.finished(first)
        await store.finished(second)
        let firstCopy = try #require(store.attachment(first)?.file?.fileURL)
        let secondCopy = try #require(store.attachment(second)?.file?.fileURL)
        #expect(FileManager.default.fileExists(atPath: firstCopy.path))

        store.remove(first)
        #expect(!FileManager.default.fileExists(atPath: firstCopy.path))
        store.reset()
        #expect(store.items.isEmpty)
        #expect(!FileManager.default.fileExists(atPath: secondCopy.path))
        #expect(store.onSent == nil)
    }

    @Test func aFailedSendRetriesWithoutUploadingAgainAndKeepsTheClientMsgId() async throws {
        let (store, chat, transfer) = make()
        chat.sendError = APIError.transport("offline")
        let id = store.attach(conversationId: "c1", fileURL: try tempFile(named: "doc.pdf"))
        await store.finished(id)
        #expect(store.attachment(id)?.uploaded != nil)
        let clientMsgId = try #require(store.attachment(id)?.clientMsgId)
        guard case .failed? = store.attachment(id)?.state else { Issue.record("expected failed"); return }

        chat.sendError = nil
        store.retry(id)
        await store.finished(id)
        #expect(store.attachment(id)?.state == .sent)
        #expect(transfer.uploads.count == 1)
        #expect(chat.sent.map(\.clientMsgId) == [clientMsgId])
    }

    @Test func removeForgetsTheAttachment() async throws {
        let (store, _, _) = make()
        let id = store.attach(conversationId: "c1", fileURL: try tempFile(named: "doc.pdf"))
        store.remove(id)
        #expect(store.items.isEmpty)
    }

    @Test func clearSentKeepsTheRest() async throws {
        let (store, _, transfer) = make()
        let a = store.attach(conversationId: "c1", fileURL: try tempFile(named: "a.pdf"))
        await store.finished(a)
        transfer.failuresBeforeSuccess = [500]
        let b = store.attach(conversationId: "c1", fileURL: try tempFile(named: "b.pdf"))
        await store.finished(b)
        store.clearSent()
        #expect(store.items.map(\.id) == [b])
    }
}

@Suite struct ProfileServiceTests {
    private func make(images: FakeImages = FakeImages()) -> (ProfileService, FakeChat, FakePeople, FakeTransfer) {
        let chat = FakeChat(), people = FakePeople(), transfer = FakeTransfer()
        return (ProfileService(people: people, chat: chat, transfer: transfer, images: images), chat, people, transfer)
    }

    @Test func displayNameIsTrimmedAndBlankRefused() async throws {
        let (service, _, people, _) = make()
        let profile = try await service.updateDisplayName("  Phu  ")
        #expect(profile.displayName == "Phu")
        #expect(people.updates == [UpdateProfileRequest(displayName: "Phu")])
        await #expect(throws: ProfileError.emptyName) { _ = try await service.updateDisplayName("   ") }
        #expect(people.updates.count == 1)
    }

    @Test func avatarIsUploadUrlThenPostThenPatchWithTheKey() async throws {
        let (service, _, people, transfer) = make()
        let profile = try await service.setAvatar(imageData: Data(count: 100), contentType: "image/png")
        #expect(people.avatarRequests == [AvatarUploadUrlRequest(contentType: "image/jpeg", sizeBytes: 1000)])
        #expect(transfer.uploads.count == 1)
        #expect(transfer.uploads[0].payload.filename == "avatar.jpg")
        #expect(people.updates == [UpdateProfileRequest(avatarKey: "avatars/users/me/1.jpg")])
        #expect(profile.avatarUrl != nil)
    }

    @Test func avatarRetriesOnceOnAnExpiredPresign() async throws {
        let (service, _, people, transfer) = make()
        transfer.failuresBeforeSuccess = [403]
        _ = try await service.setAvatar(imageData: Data(count: 100), contentType: "image/png")
        #expect(people.avatarRequests.count == 2)
        #expect(transfer.uploads.count == 2)
        #expect(people.updates.map(\.avatarKey) == ["avatars/users/me/2.jpg"])
    }

    @Test func avatarRefusesHeicAndHugeInputAndAnOverCapResult() async throws {
        let (service, _, people, _) = make()
        await #expect(throws: ProfileError.unsupportedImage) { _ = try await service.setAvatar(imageData: Data(count: 10), contentType: "image/heic") }
        await #expect(throws: ProfileError.imageTooLarge) { _ = try await service.setAvatar(imageData: Data(count: 21 * 1024 * 1024), contentType: "image/png") }
        let big = ProcessedImage(data: Data(count: AvatarLimits.maxBytes + 1), contentType: "image/jpeg", width: 512, height: 512)
        let (capped, _, _, _) = make(images: FakeImages(avatarResult: big))
        await #expect(throws: ProfileError.avatarTooLarge) { _ = try await capped.setAvatar(imageData: Data(count: 10), contentType: "image/png") }
        #expect(people.updates.isEmpty)
    }

    @Test func removeAvatarSendsTheClearFlag() async throws {
        let (service, _, people, _) = make()
        _ = try await service.removeAvatar()
        #expect(people.updates == [UpdateProfileRequest(clearAvatar: true)])
        #expect(people.updates[0].clearAvatar)
    }

    @Test func groupAvatarUsesTheConversationRoute() async throws {
        let (service, chat, _, transfer) = make()
        try await service.setGroupAvatar(conversationId: "c1", imageData: Data(count: 100), contentType: "image/jpeg")
        #expect(chat.avatarRequests.count == 1)
        #expect(transfer.uploads[0].target.url == "https://s3.example/avatar")
        #expect(chat.updates == [UpdateGroupRequest(avatarKey: "avatars/conversations/c/1")])
        try await service.removeGroupAvatar(conversationId: "c1")
        #expect(chat.updates.last?.clearAvatar == true)
    }
}

@Suite struct MediaDownloaderTests {
    @Test func viewUrlIsCachedUntilNearExpiry() async throws {
        let chat = FakeChat()
        let clock = ManualTimeSource(OttDates.parse("2026-10-19T00:00:00Z")!)
        chat.viewExpiresAt = "2026-10-19T02:00:00Z"
        let downloader = MediaDownloader(chat: chat, transfer: FakeTransfer(), time: clock)

        let first = try await downloader.viewURL(conversationId: "c1", key: "k")
        let again = try await downloader.viewURL(conversationId: "c1", key: "k")
        #expect(first == again)
        #expect(chat.viewRequests.count == 1)

        clock.advance(by: 2 * 3600 - 60) // inside the leeway
        _ = try await downloader.viewURL(conversationId: "c1", key: "k")
        #expect(chat.viewRequests.count == 2)
    }

    @Test func downloadUsesTheMediaFilenameAsFallback() async throws {
        let chat = FakeChat()
        let downloader = MediaDownloader(chat: chat, transfer: FakeTransfer())
        let file = try await downloader.download(conversationId: "c1", media: MediaDto(key: "uploads/u/1", contentType: "application/pdf", sizeBytes: 1, filename: "Invoice.pdf"))
        #expect(file.filename == "Invoice.pdf")
    }
}
