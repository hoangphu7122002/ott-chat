import AVFoundation
import CoreGraphics
import Foundation
import ImageIO

public enum VideoPosterError: Error, Sendable, Hashable {
    case unreadable
    case encodeFailed
}

/// FR-5.8: one frame of a video as a JPEG, plus its duration (AVFoundation, no AppKit).
/// The web draws the frame 1 s in, clamped just before the end for a shorter clip.
public struct VideoPoster: Sendable {
    public init() {}

    public struct Frame: Sendable, Hashable {
        public let jpeg: Data
        public let durationMs: Int
    }

    /// Where to seek for a clip of `duration` seconds when `atSeconds` is wanted. Pure.
    public static func seekTime(atSeconds: Double, duration: Double) -> Double {
        guard duration.isFinite, duration > 0 else { return 0 }
        return min(atSeconds, max(duration - 0.1, 0))
    }

    public func frame(of url: URL, atSeconds: Double, maxEdge: Int = 1280) async throws -> Frame {
        let asset = AVURLAsset(url: url)
        let duration: CMTime
        do { duration = try await asset.load(.duration) } catch { throw VideoPosterError.unreadable }
        let seconds = duration.seconds
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: maxEdge, height: maxEdge)
        generator.requestedTimeToleranceBefore = .positiveInfinity
        generator.requestedTimeToleranceAfter = .positiveInfinity

        let time = CMTime(seconds: Self.seekTime(atSeconds: atSeconds, duration: seconds), preferredTimescale: 600)
        let image: CGImage
        do { image = try await generator.image(at: time).image } catch { throw VideoPosterError.unreadable }

        let out = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(out, "public.jpeg" as CFString, 1, nil) else { throw VideoPosterError.encodeFailed }
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { throw VideoPosterError.encodeFailed }
        return Frame(jpeg: out as Data, durationMs: seconds.isFinite ? Int((seconds * 1000).rounded()) : 0)
    }
}
