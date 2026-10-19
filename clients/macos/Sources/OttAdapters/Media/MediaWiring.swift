import Foundation
import OttApplication

/// Builds the media and profile services from the chat and people ports plus the platform adapters.
/// Called once from the composition root (excluded from the rule-3 units in ArchitectureTests: it is the seam).
public enum MediaWiring {
    public static func live(chat: any ChatAPIPort, people: any PeopleAPIPort) -> MediaServices {
        let transfer = S3MediaTransfer()
        let images = ImageIOProcessing()
        let uploader = MediaUploader(chat: chat, transfer: transfer, images: images, poster: AVFoundationVideoPoster())
        return MediaServices(
            uploader: uploader,
            downloader: MediaDownloader(chat: chat, transfer: transfer),
            profile: ProfileService(people: people, chat: chat, transfer: transfer, images: images),
            chat: chat
        )
    }
}
