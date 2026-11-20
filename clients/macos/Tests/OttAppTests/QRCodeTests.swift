import AppKit
import Foundation
import OttDomain
import Testing
@testable import OttAppUI

/// F1, F2: the QR the sheets draw is the link that was asked for, readable by a QR detector (what a phone does).
@Suite struct QRCodeTests {
    /// The generator's own image has no quiet zone; a camera frame always does, so give the detector one.
    private func framed(_ image: NSImage) -> NSImage {
        let margin: CGFloat = 24
        let size = NSSize(width: image.size.width + margin * 2, height: image.size.height + margin * 2)
        let canvas = NSImage(size: size)
        canvas.lockFocus()
        NSColor.white.setFill()
        NSRect(origin: .zero, size: size).fill()
        image.draw(in: NSRect(x: margin, y: margin, width: image.size.width, height: image.size.height))
        canvas.unlockFocus()
        return canvas
    }

    @Test func aFriendLinkRoundTrips() throws {
        let link = InviteLink.friend(token: "AbCdEfGhIjKlMnOpQrStUvWxYz012345").url(origin: "https://chat.phufamily.com")
        let image = try #require(QRCode.image(for: link, side: 200))
        #expect(QRCode.decode(framed(image)) == link)
        #expect(InviteLink.parse(QRCode.decode(framed(image)) ?? "") == .friend(token: "AbCdEfGhIjKlMnOpQrStUvWxYz012345"))
    }

    @Test func aGroupLinkRoundTripsAtASmallSize() throws {
        let link = InviteLink.group(token: "ZyXwVuTsRqPoNmLkJiHgFeDcBa987654").url()
        let image = try #require(QRCode.image(for: link, side: 120))
        #expect(QRCode.decode(framed(image)) == link)
    }

    @Test func theImageIsWholePixelScaled() throws {
        let image = try #require(QRCode.image(for: "https://chat.phufamily.com/add/AbCdEfGhIjKlMnOpQrStUvWxYz012345", side: 200))
        #expect(image.size.width == image.size.height)
        #expect(image.size.width <= 200 && image.size.width > 0)
    }
}
