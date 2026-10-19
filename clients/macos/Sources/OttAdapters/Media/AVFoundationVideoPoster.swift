import Foundation
import OttApplication
import OttPlatform

/// `VideoPosterPort` over AVFoundation.
public struct AVFoundationVideoPoster: VideoPosterPort {
    private let poster: VideoPoster

    public init(poster: VideoPoster = VideoPoster()) { self.poster = poster }

    public func posterFrame(of fileURL: URL, atSeconds: Double) async throws -> PosterFrame {
        let frame = try await poster.frame(of: fileURL, atSeconds: atSeconds)
        return PosterFrame(data: frame.jpeg, durationMs: frame.durationMs)
    }
}
