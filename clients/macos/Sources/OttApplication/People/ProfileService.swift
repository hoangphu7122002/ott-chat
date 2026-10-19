import Foundation
import OttDomain

public enum ProfileError: Error, Sendable, Hashable, LocalizedError {
    case emptyName
    case unsupportedImage
    case imageTooLarge
    case avatarTooLarge

    public var errorDescription: String? {
        switch self {
        case .emptyName: "Enter a name."
        case .unsupportedImage: "Choose a PNG, JPEG, WebP or GIF image."
        case .imageTooLarge: "This image is larger than 20 MB."
        case .avatarTooLarge: "This avatar is still too large after resizing."
        }
    }
}

/// Profile and group-avatar use cases, the same flow as the web's `submitAvatar`:
/// crop and resize here, upload-url, multipart POST to storage, then `PATCH { avatarKey }`.
/// Each attempt asks for a fresh URL, so a retry is calling the method again.
public struct ProfileService: Sendable {
    private let people: any PeopleAPIPort
    private let chat: any ChatAPIPort
    private let transfer: any MediaTransferPort
    private let images: any ImageProcessingPort

    public init(people: any PeopleAPIPort, chat: any ChatAPIPort, transfer: any MediaTransferPort, images: any ImageProcessingPort) {
        self.people = people; self.chat = chat; self.transfer = transfer; self.images = images
    }

    /// `PATCH /me { displayName }`. The name is trimmed; blank is refused here.
    public func updateDisplayName(_ name: String) async throws -> ProfileDto {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw ProfileError.emptyName }
        return try await people.updateMe(UpdateProfileRequest(displayName: trimmed))
    }

    /// Upload-url, POST, `PATCH /me { avatarKey }`. `panX`/`panY` choose the square (0...1, 0.5 centred).
    public func setAvatar(imageData: Data, contentType: String, panX: Double = 0.5, panY: Double = 0.5) async throws -> ProfileDto {
        let avatar = try prepare(imageData, contentType: contentType, panX: panX, panY: panY)
        let key = try await upload(avatar) { try await people.profileAvatarUploadUrl($0) }
        return try await people.updateMe(UpdateProfileRequest(avatarKey: key))
    }

    /// `PATCH /me { avatarUrl: null }`.
    public func removeAvatar() async throws -> ProfileDto {
        try await people.updateMe(UpdateProfileRequest(clearAvatar: true))
    }

    /// Owner only (the server answers 403 to anyone else): upload-url, POST, `PATCH /conversations/:id { avatarKey }`.
    public func setGroupAvatar(conversationId: String, imageData: Data, contentType: String, panX: Double = 0.5, panY: Double = 0.5) async throws {
        let avatar = try prepare(imageData, contentType: contentType, panX: panX, panY: panY)
        let key = try await upload(avatar) { try await chat.conversationAvatarUploadUrl(conversationId: conversationId, $0) }
        try await chat.updateConversation(id: conversationId, UpdateGroupRequest(avatarKey: key))
    }

    /// Owner only: `PATCH /conversations/:id { avatarUrl: null }`.
    public func removeGroupAvatar(conversationId: String) async throws {
        try await chat.updateConversation(id: conversationId, UpdateGroupRequest(clearAvatar: true))
    }

    // MARK: - Internals

    private func prepare(_ data: Data, contentType: String, panX: Double, panY: Double) throws -> ProcessedImage {
        guard AvatarLimits.inputTypes.contains(contentType.lowercased()) else { throw ProfileError.unsupportedImage }
        guard data.count <= AvatarLimits.inputMaxBytes else { throw ProfileError.imageTooLarge }
        let avatar = try images.avatar(data, panX: panX, panY: panY, maxEdge: AvatarLimits.maxEdgePx, maxBytes: AvatarLimits.maxBytes)
        guard avatar.data.count > 0, avatar.data.count <= AvatarLimits.maxBytes else { throw ProfileError.avatarTooLarge }
        return avatar
    }

    private func upload(_ avatar: ProcessedImage, requestUrl: (AvatarUploadUrlRequest) async throws -> UploadUrlResponse) async throws -> String {
        let ext = MediaLimits.fileExtension(forContentType: avatar.contentType) ?? "jpg"
        let payload = UploadPayload(data: avatar.data, filename: "avatar.\(ext)", contentType: avatar.contentType)
        let request = AvatarUploadUrlRequest(contentType: avatar.contentType, sizeBytes: avatar.data.count)
        let first = try await requestUrl(request)
        do {
            try await transfer.upload(target: first, payload: payload, onProgress: { _ in })
            return first.key
        } catch let error as UploadError where error.expired {
            let second = try await requestUrl(request)
            try await transfer.upload(target: second, payload: payload, onProgress: { _ in })
            return second.key
        }
    }
}
