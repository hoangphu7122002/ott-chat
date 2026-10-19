import CoreGraphics
import Foundation
import ImageIO

/// Pure arithmetic of resizing and cropping, kept apart from ImageIO so it is testable on its own.
public enum ImageGeometry {
    /// A square in source pixels (origin top-left).
    public struct Crop: Sendable, Hashable {
        public let x: Int, y: Int, size: Int
        public init(x: Int, y: Int, size: Int) { self.x = x; self.y = y; self.size = size }
    }

    /// The largest square that fits, placed by `panX`/`panY` (0...1 of the free range, 0.5 centred).
    /// Only the long axis has room. Same rule as the web's `squareCrop`.
    public static func squareCrop(width: Int, height: Int, panX: Double = 0.5, panY: Double = 0.5) -> Crop {
        let size = min(width, height)
        func clamp(_ v: Double) -> Double { min(1, max(0, v)) }
        return Crop(x: Int((Double(width - size) * clamp(panX)).rounded()), y: Int((Double(height - size) * clamp(panY)).rounded()), size: size)
    }

    /// Never larger than the crop (no upscaling a tiny image), never larger than the cap.
    public static func targetEdge(cropSize: Int, maxEdge: Int) -> Int { max(1, min(cropSize, maxEdge)) }

    /// `nil` when the long edge already fits. Else both sides scaled to put the long edge at `maxEdge`.
    public static func fitted(width: Int, height: Int, maxEdge: Int) -> (width: Int, height: Int)? {
        let long = max(width, height)
        guard long > maxEdge, maxEdge > 0 else { return nil }
        let scale = Double(maxEdge) / Double(long)
        return (max(1, Int((Double(width) * scale).rounded())), max(1, Int((Double(height) * scale).rounded())))
    }
}

public struct RenderedImage: Sendable, Hashable {
    public let data: Data
    public let mimeType: String
    public let width: Int
    public let height: Int
}

public enum ImageProcessorError: Error, Sendable, Hashable {
    case unreadable
    case encodeFailed
}

/// ImageIO and CoreGraphics only: no AppKit below the views.
public struct ImageProcessor: Sendable {
    public static let jpegQuality = 0.85

    public init() {}

    private static let webp = "org.webmproject.webp"
    private static let jpeg = "public.jpeg"
    private static let png = "public.png"

    /// Whether ImageIO can write WebP here. It cannot on macOS 14 or 15 (read only), so avatars go out as JPEG.
    public static var canEncodeWebP: Bool {
        (CGImageDestinationCopyTypeIdentifiers() as? [String])?.contains(webp) ?? false
    }

    /// The avatar format this machine can produce: WebP when ImageIO writes it (the contract's preferred type), else JPEG.
    public static var avatarMimeType: String { canEncodeWebP ? "image/webp" : "image/jpeg" }

    /// Shrinks so the long edge is at most `maxEdge`, applying EXIF orientation. PNG stays PNG, JPEG stays JPEG,
    /// WebP stays WebP if it can be written, else becomes JPEG. nil: already small enough, or animated.
    public func downscaled(_ data: Data, mimeType: String, maxEdge: Int) throws -> RenderedImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { throw ImageProcessorError.unreadable }
        guard let (width, height) = Self.pixelSize(source) else { throw ImageProcessorError.unreadable }
        if CGImageSourceGetCount(source) > 1 { return nil }
        guard ImageGeometry.fitted(width: width, height: height, maxEdge: maxEdge) != nil else { return nil }

        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: maxEdge,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { throw ImageProcessorError.unreadable }

        let type: String
        switch mimeType.lowercased() {
        case "image/png": type = Self.png
        case "image/webp": type = Self.canEncodeWebP ? Self.webp : Self.jpeg
        default: type = Self.jpeg
        }
        let source2 = type == Self.jpeg ? Self.flattenedOnWhite(image) ?? image : image
        guard let encoded = Self.encode(source2, type: type, quality: Self.jpegQuality) else { throw ImageProcessorError.encodeFailed }
        return RenderedImage(data: encoded, mimeType: Self.mime(type), width: image.width, height: image.height)
    }

    /// Square crop, at most `maxEdge` px, in `avatarMimeType`, lowering quality until it is at most `maxBytes`.
    public func avatar(_ data: Data, panX: Double, panY: Double, maxEdge: Int, maxBytes: Int) throws -> RenderedImage {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { throw ImageProcessorError.unreadable }
        guard let (width, height) = Self.pixelSize(source) else { throw ImageProcessorError.unreadable }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: max(width, height),
        ]
        guard let full = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary), full.width > 0, full.height > 0 else {
            throw ImageProcessorError.unreadable
        }
        let crop = ImageGeometry.squareCrop(width: full.width, height: full.height, panX: panX, panY: panY)
        guard let square = full.cropping(to: CGRect(x: crop.x, y: crop.y, width: crop.size, height: crop.size)) else { throw ImageProcessorError.unreadable }

        let type = Self.canEncodeWebP ? Self.webp : Self.jpeg
        let edge = ImageGeometry.targetEdge(cropSize: crop.size, maxEdge: maxEdge)
        guard let scaled = Self.draw(square, edge: edge, whiteBackground: type == Self.jpeg) else { throw ImageProcessorError.encodeFailed }

        var last: Data?
        for quality in [Self.jpegQuality, 0.7, 0.55, 0.4, 0.25] {
            guard let encoded = Self.encode(scaled, type: type, quality: quality) else { throw ImageProcessorError.encodeFailed }
            last = encoded
            if encoded.count <= maxBytes { break }
        }
        guard let out = last else { throw ImageProcessorError.encodeFailed }
        return RenderedImage(data: out, mimeType: Self.mime(type), width: edge, height: edge)
    }

    // MARK: - Helpers

    static func pixelSize(_ source: CGImageSource) -> (Int, Int)? {
        guard CGImageSourceGetCount(source) > 0,
              let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let w = props[kCGImagePropertyPixelWidth] as? Int, let h = props[kCGImagePropertyPixelHeight] as? Int,
              w > 0, h > 0 else { return nil }
        return (w, h)
    }

    static func mime(_ type: String) -> String {
        switch type {
        case webp: "image/webp"
        case png: "image/png"
        default: "image/jpeg"
        }
    }

    static func encode(_ image: CGImage, type: String, quality: Double) -> Data? {
        let out = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(out, type as CFString, 1, nil) else { return nil }
        let props: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: quality]
        CGImageDestinationAddImage(destination, image, props as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { return nil }
        return out as Data
    }

    /// Draws `image` into an `edge` x `edge` bitmap (high interpolation).
    static func draw(_ image: CGImage, edge: Int, whiteBackground: Bool) -> CGImage? {
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(data: nil, width: edge, height: edge, bitsPerComponent: 8, bytesPerRow: 0, space: space,
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        context.interpolationQuality = .high
        let rect = CGRect(x: 0, y: 0, width: edge, height: edge)
        if whiteBackground {
            context.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
            context.fill(rect)
        }
        context.draw(image, in: rect)
        return context.makeImage()
    }

    /// JPEG has no alpha: put a transparent PNG or WebP on white, not black.
    static func flattenedOnWhite(_ image: CGImage) -> CGImage? {
        switch image.alphaInfo {
        case .none, .noneSkipFirst, .noneSkipLast: return image
        default: break
        }
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(data: nil, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: 0, space: space,
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        let rect = CGRect(x: 0, y: 0, width: image.width, height: image.height)
        context.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
        context.fill(rect)
        context.draw(image, in: rect)
        return context.makeImage()
    }
}
