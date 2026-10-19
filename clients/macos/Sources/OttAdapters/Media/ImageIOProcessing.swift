import Foundation
import OttApplication
import OttPlatform

/// `ImageProcessingPort` over ImageIO.
public struct ImageIOProcessing: ImageProcessingPort {
    private let processor: ImageProcessor

    public init(processor: ImageProcessor = ImageProcessor()) { self.processor = processor }

    public func downscaled(_ data: Data, contentType: String, maxEdge: Int) throws -> ProcessedImage? {
        do {
            return try processor.downscaled(data, mimeType: contentType, maxEdge: maxEdge).map(Self.map)
        } catch {
            throw Self.map(error)
        }
    }

    public func avatar(_ data: Data, panX: Double, panY: Double, maxEdge: Int, maxBytes: Int) throws -> ProcessedImage {
        do {
            return Self.map(try processor.avatar(data, panX: panX, panY: panY, maxEdge: maxEdge, maxBytes: maxBytes))
        } catch {
            throw Self.map(error)
        }
    }

    private static func map(_ image: RenderedImage) -> ProcessedImage {
        ProcessedImage(data: image.data, contentType: image.mimeType, width: image.width, height: image.height)
    }

    private static func map(_ error: any Error) -> ImageProcessingError {
        (error as? ImageProcessorError) == .encodeFailed ? .encodeFailed : .unreadable
    }
}
