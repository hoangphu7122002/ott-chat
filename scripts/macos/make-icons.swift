// Draws the two app icons (chat, admin) as .iconset PNGs. Run via make-icons.sh, which packs them
// with iconutil into clients/macos/Resources/*.icns. Colours are the web client's accent tokens.
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let accent = CGColor(red: 0x00 / 255, green: 0x68 / 255, blue: 0xFF / 255, alpha: 1)
let accentStrong = CGColor(red: 0x00 / 255, green: 0x40 / 255, blue: 0xB0 / 255, alpha: 1)
let navy = CGColor(red: 0x16 / 255, green: 0x22 / 255, blue: 0x3B / 255, alpha: 1)
let navyDeep = CGColor(red: 0x0A / 255, green: 0x10 / 255, blue: 0x1E / 255, alpha: 1)
let white = CGColor(red: 1, green: 1, blue: 1, alpha: 1)

/// Everything is drawn on a 1024 canvas and scaled; macOS icons sit inside an 824 squircle.
func tile(_ ctx: CGContext, top: CGColor, bottom: CGColor) {
    let rect = CGRect(x: 100, y: 100, width: 824, height: 824)
    let path = CGPath(roundedRect: rect, cornerWidth: 185, cornerHeight: 185, transform: nil)
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -10), blur: 24, color: CGColor(gray: 0, alpha: 0.35))
    ctx.addPath(path); ctx.setFillColor(bottom); ctx.fillPath()
    ctx.restoreGState()
    ctx.saveGState()
    ctx.addPath(path); ctx.clip()
    let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: [top, bottom] as CFArray, locations: [0, 1])!
    ctx.drawLinearGradient(gradient, start: CGPoint(x: 512, y: 924), end: CGPoint(x: 512, y: 100), options: [])
    ctx.restoreGState()
}

/// A speech bubble with a tail at the lower left, and three dots.
func bubble(_ ctx: CGContext, in rect: CGRect, fill: CGColor, dots: CGColor) {
    let path = CGMutablePath()
    path.addRoundedRect(in: rect, cornerWidth: rect.height * 0.42, cornerHeight: rect.height * 0.42)
    path.move(to: CGPoint(x: rect.minX + rect.width * 0.18, y: rect.minY + 20))
    path.addLine(to: CGPoint(x: rect.minX + rect.width * 0.06, y: rect.minY - rect.height * 0.22))
    path.addLine(to: CGPoint(x: rect.minX + rect.width * 0.42, y: rect.minY + 20))
    path.closeSubpath()
    ctx.addPath(path); ctx.setFillColor(fill); ctx.fillPath()
    let r = rect.height * 0.085
    for i in -1...1 {
        let c = CGPoint(x: rect.midX + CGFloat(i) * r * 3.4, y: rect.midY)
        ctx.addEllipse(in: CGRect(x: c.x - r, y: c.y - r, width: 2 * r, height: 2 * r))
    }
    ctx.setFillColor(dots); ctx.fillPath()
}

func drawChat(_ ctx: CGContext) {
    tile(ctx, top: accent, bottom: accentStrong)
    bubble(ctx, in: CGRect(x: 232, y: 330, width: 560, height: 400), fill: white, dots: accent)
}

func drawAdmin(_ ctx: CGContext) {
    tile(ctx, top: navy, bottom: navyDeep)
    // Shield
    let s = CGMutablePath()
    s.move(to: CGPoint(x: 512, y: 800))
    s.addCurve(to: CGPoint(x: 272, y: 700), control1: CGPoint(x: 430, y: 760), control2: CGPoint(x: 350, y: 720))
    s.addLine(to: CGPoint(x: 272, y: 500))
    s.addCurve(to: CGPoint(x: 512, y: 210), control1: CGPoint(x: 272, y: 360), control2: CGPoint(x: 390, y: 270))
    s.addCurve(to: CGPoint(x: 752, y: 500), control1: CGPoint(x: 634, y: 270), control2: CGPoint(x: 752, y: 360))
    s.addLine(to: CGPoint(x: 752, y: 700))
    s.addCurve(to: CGPoint(x: 512, y: 800), control1: CGPoint(x: 674, y: 720), control2: CGPoint(x: 594, y: 760))
    s.closeSubpath()
    ctx.addPath(s); ctx.setFillColor(accent); ctx.fillPath()
    bubble(ctx, in: CGRect(x: 352, y: 420, width: 320, height: 220), fill: white, dots: accent)
}

func writePNG(_ draw: (CGContext) -> Void, size: Int, to url: URL) {
    let ctx = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
                        space: CGColorSpace(name: CGColorSpace.sRGB)!,
                        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    ctx.scaleBy(x: CGFloat(size) / 1024, y: CGFloat(size) / 1024)
    draw(ctx)
    let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(dest, ctx.makeImage()!, nil)
    CGImageDestinationFinalize(dest)
}

let out = URL(fileURLWithPath: CommandLine.arguments[1])
for (name, draw) in [("AppIcon", drawChat), ("AdminIcon", drawAdmin)] {
    let set = out.appendingPathComponent("\(name).iconset")
    try FileManager.default.createDirectory(at: set, withIntermediateDirectories: true)
    for base in [16, 32, 128, 256, 512] {
        writePNG(draw, size: base, to: set.appendingPathComponent("icon_\(base)x\(base).png"))
        writePNG(draw, size: base * 2, to: set.appendingPathComponent("icon_\(base)x\(base)@2x.png"))
    }
}
