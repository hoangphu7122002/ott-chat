import AppKit
import CoreImage
import CoreImage.CIFilterBuiltins
import SwiftUI

/// A QR code drawn locally with Core Image: the link never leaves the device (no image service), and
/// the result is black on white regardless of the appearance, because scanners need the contrast.
struct QRCodeView: View {
    let text: String
    var side: CGFloat = 200

    var body: some View {
        Group {
            if let image = QRCode.image(for: text, side: side) {
                Image(nsImage: image).interpolation(.none).resizable().frame(width: side, height: side)
            } else {
                RoundedRectangle(cornerRadius: 8).fill(Color.primary.opacity(0.08)).frame(width: side, height: side)
            }
        }
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 10).fill(Color.white))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("QR code")
        .accessibilityValue(text)
    }
}

enum QRCode {
    /// The QR for `text` as a crisp, whole-pixel-scaled image about `side` points wide (error correction M,
    /// the level the web client's generator uses), or nil for text the generator refuses.
    static func image(for text: String, side: CGFloat) -> NSImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage, output.extent.width > 0 else { return nil }
        // One module is one point at scale 1; scale by a whole number so no module is blurred.
        let scale = max(1, (side / output.extent.width).rounded(.down))
        let scaled = output.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        guard let cg = CIContext().createCGImage(scaled, from: scaled.extent) else { return nil }
        return NSImage(cgImage: cg, size: NSSize(width: scaled.extent.width, height: scaled.extent.height))
    }

    /// Reads a QR back out of an image: what a phone camera does. Used by the tests to prove the code drawn here
    /// is the link that was asked for.
    static func decode(_ image: NSImage) -> String? {
        guard let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return nil }
        let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: nil, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])
        let features = detector?.features(in: CIImage(cgImage: cg)) ?? []
        return features.compactMap { ($0 as? CIQRCodeFeature)?.messageString }.first
    }
}
