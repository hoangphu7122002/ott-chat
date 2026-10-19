import CoreGraphics
import Foundation
import ImageIO
import Testing
import OttAdapters
import OttApplication
import OttDomain
import OttPlatform

/// A generated test image: a gradient, so a resize has something to resample.
func makeImageData(width: Int, height: Int, type: String = "public.png") -> Data {
    let space = CGColorSpace(name: CGColorSpace.sRGB)!
    let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    for x in stride(from: 0, to: width, by: max(1, width / 16)) {
        context.setFillColor(CGColor(red: Double(x) / Double(width), green: 0.4, blue: 0.7, alpha: 1))
        context.fill(CGRect(x: x, y: 0, width: max(1, width / 16), height: height))
    }
    let image = context.makeImage()!
    let out = NSMutableData()
    let destination = CGImageDestinationCreateWithData(out, type as CFString, 1, nil)!
    CGImageDestinationAddImage(destination, image, nil)
    CGImageDestinationFinalize(destination)
    return out as Data
}

func imageSize(_ data: Data) -> (Int, Int)? {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil),
          let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
          let w = props[kCGImagePropertyPixelWidth] as? Int, let h = props[kCGImagePropertyPixelHeight] as? Int else { return nil }
    return (w, h)
}

@Suite struct MultipartFormTests {
    private let fields = ["key": "uploads/u/abc", "policy": "P", "x-amz-signature": "S", "Content-Type": "image/png", "acl": "private"]

    @Test func everyFieldIsPresentAndTheFileIsLast() throws {
        let form = MultipartForm(boundary: "BOUND", fields: fields, filename: "a b.png", fileContentType: "image/png", fileData: Data("FILEBYTES".utf8))
        let body = String(decoding: form.body(), as: UTF8.self)

        for (name, value) in fields {
            #expect(body.contains("Content-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(value)\r\n"), "missing field \(name)")
        }
        let filePart = try #require(body.range(of: "name=\"file\"; filename=\"a b.png\""))
        for name in fields.keys {
            let field = try #require(body.range(of: "name=\"\(name)\""))
            #expect(field.lowerBound < filePart.lowerBound, "\(name) must precede the file")
        }
        // Nothing but the closing boundary follows the file bytes.
        #expect(body.hasSuffix("Content-Type: image/png\r\n\r\nFILEBYTES\r\n--BOUND--\r\n"))
        #expect(body.components(separatedBy: "name=\"file\"").count == 2)
        #expect(form.contentTypeHeader == "multipart/form-data; boundary=BOUND")
    }

    @Test func fieldsAreSortedSoTheBodyIsDeterministic() {
        let a = MultipartForm(boundary: "B", fields: fields, filename: "f", fileContentType: "x/y", fileData: Data()).body()
        let b = MultipartForm(boundary: "B", fields: fields, filename: "f", fileContentType: "x/y", fileData: Data()).body()
        #expect(a == b)
    }

    @Test func binaryFileBytesAreCopiedUnchanged() {
        let bytes = Data((0...255).map { UInt8($0) })
        let body = MultipartForm(boundary: "B", fields: [:], filename: "f.bin", fileContentType: "application/octet-stream", fileData: bytes).body()
        #expect(body.range(of: bytes) != nil)
    }

    @Test func filenameQuotesAreEscaped() {
        let body = String(decoding: MultipartForm(boundary: "B", fields: [:], filename: "a\"b\r\nc.pdf", fileContentType: "application/pdf", fileData: Data()).body(), as: UTF8.self)
        #expect(body.contains("filename=\"a%22b%0D%0Ac.pdf\""))
    }
}

@Suite struct ContentDispositionTests {
    @Test func plainAndQuoted() {
        #expect(ContentDisposition.filename(from: "attachment; filename=\"Invoice 1.pdf\"") == "Invoice 1.pdf")
        #expect(ContentDisposition.filename(from: "attachment; filename=report.pdf") == "report.pdf")
    }

    @Test func extendedWinsAndDecodesUtf8() {
        let header = "attachment; filename=\"fallback.pdf\"; filename*=UTF-8''H%C3%B3a%20%C4%91%C6%A1n.pdf"
        #expect(ContentDisposition.filename(from: header) == "Hóa đơn.pdf")
    }

    @Test func aSemicolonInsideQuotesIsNotASeparator() {
        #expect(ContentDisposition.filename(from: "attachment; filename=\"a;b.pdf\"") == "a;b.pdf")
    }

    @Test func pathsCannotEscapeTheTempDirectory() {
        #expect(ContentDisposition.filename(from: "attachment; filename=\"../../etc/passwd\"") == "passwd")
        #expect(ContentDisposition.filename(from: "attachment; filename=\"..\"") == nil)
    }

    @Test func noHeaderNoName() {
        #expect(ContentDisposition.filename(from: nil) == nil)
        #expect(ContentDisposition.filename(from: "inline") == nil)
    }
}

@Suite struct ImageGeometryTests {
    @Test func fitted() {
        #expect(ImageGeometry.fitted(width: 4000, height: 3000, maxEdge: 2048)! == (2048, 1536))
        #expect(ImageGeometry.fitted(width: 3000, height: 4000, maxEdge: 2048)! == (1536, 2048))
        #expect(ImageGeometry.fitted(width: 2048, height: 100, maxEdge: 2048) == nil)
        #expect(ImageGeometry.fitted(width: 10, height: 10, maxEdge: 2048) == nil)
    }

    @Test func squareCropIsCentredByDefaultAndPanned() {
        #expect(ImageGeometry.squareCrop(width: 1000, height: 600) == .init(x: 200, y: 0, size: 600))
        #expect(ImageGeometry.squareCrop(width: 1000, height: 600, panX: 0) == .init(x: 0, y: 0, size: 600))
        #expect(ImageGeometry.squareCrop(width: 1000, height: 600, panX: 1) == .init(x: 400, y: 0, size: 600))
        #expect(ImageGeometry.squareCrop(width: 600, height: 1000, panY: 1) == .init(x: 0, y: 400, size: 600))
        #expect(ImageGeometry.squareCrop(width: 1000, height: 600, panX: 9) == .init(x: 400, y: 0, size: 600))
    }

    @Test func targetEdgeNeverUpscales() {
        #expect(ImageGeometry.targetEdge(cropSize: 3000, maxEdge: 512) == 512)
        #expect(ImageGeometry.targetEdge(cropSize: 200, maxEdge: 512) == 200)
    }

    @Test func posterSeekClampsToJustBeforeTheEnd() {
        #expect(VideoPoster.seekTime(atSeconds: 1, duration: 10) == 1)
        #expect(abs(VideoPoster.seekTime(atSeconds: 1, duration: 0.5) - 0.4) < 1e-9)
        #expect(VideoPoster.seekTime(atSeconds: 1, duration: .nan) == 0)
    }
}

@Suite struct ImageProcessorTests {
    let processor = ImageProcessor()

    @Test func aLargeImageIsDownscaledToTheMaxEdgeKeepingAspect() throws {
        let data = makeImageData(width: 4000, height: 2000)
        let out = try #require(try processor.downscaled(data, mimeType: "image/png", maxEdge: 2048))
        #expect(out.mimeType == "image/png")
        let size = try #require(imageSize(out.data))
        #expect(size.0 == 2048)
        #expect(size.1 == 1024)
        #expect(out.width == 2048 && out.height == 1024)
    }

    @Test func aSmallImageIsLeftAlone() throws {
        #expect(try processor.downscaled(makeImageData(width: 800, height: 600), mimeType: "image/png", maxEdge: 2048) == nil)
    }

    @Test func jpegStaysJpeg() throws {
        let data = makeImageData(width: 3000, height: 3000, type: "public.jpeg")
        let out = try #require(try processor.downscaled(data, mimeType: "image/jpeg", maxEdge: 1000))
        #expect(out.mimeType == "image/jpeg")
        #expect(imageSize(out.data)! == (1000, 1000))
    }

    @Test func avatarIsASquareOfAtMost512() throws {
        let data = makeImageData(width: 2000, height: 1200)
        let out = try processor.avatar(data, panX: 0.5, panY: 0.5, maxEdge: 512, maxBytes: 512 * 1024)
        #expect(imageSize(out.data)! == (512, 512))
        #expect(out.data.count <= 512 * 1024)
        #expect(out.mimeType == ImageProcessor.avatarMimeType)
    }

    @Test func avatarOfATinyImageIsNotUpscaled() throws {
        let out = try processor.avatar(makeImageData(width: 300, height: 200), panX: 0.5, panY: 0.5, maxEdge: 512, maxBytes: 512 * 1024)
        #expect(imageSize(out.data)! == (200, 200))
    }

    /// ImageIO on macOS 14 and 15 reads WebP but cannot write it, so the avatar goes out as JPEG.
    @Test func avatarFormatFollowsWhatImageIOCanWrite() {
        #expect(ImageProcessor.avatarMimeType == (ImageProcessor.canEncodeWebP ? "image/webp" : "image/jpeg"))
    }

    @Test func garbageIsUnreadable() {
        #expect(throws: ImageProcessorError.unreadable) { try processor.avatar(Data("not an image".utf8), panX: 0.5, panY: 0.5, maxEdge: 512, maxBytes: 1000) }
        #expect(throws: ImageProcessorError.unreadable) { _ = try processor.downscaled(Data("nope".utf8), mimeType: "image/png", maxEdge: 10) }
    }
}

@Suite struct S3MediaTransferTests {
    @Test func postsFieldsThenFileAndReportsSuccess() async throws {
        let server = StubServer { _ in StubReply(status: 204) }
        let transfer = S3MediaTransfer(transport: FileTransport(session: server.session))
        let target = UploadUrlResponse(url: "https://\(server.host)/bucket", fields: ["key": "k/1", "policy": "p"], key: "k/1")
        try await transfer.upload(target: target, payload: UploadPayload(data: Data("DATA".utf8), filename: "a.pdf", contentType: "application/pdf"), onProgress: { _ in })

        let request = try #require(server.requests.first)
        #expect(request.method == "POST")
        #expect(request.headers["Content-Type"]?.hasPrefix("multipart/form-data; boundary=") == true)
        let body = String(decoding: try #require(request.body), as: UTF8.self)
        #expect(body.contains("name=\"key\"\r\n\r\nk/1"))
        #expect(body.contains("name=\"policy\"\r\n\r\np"))
        #expect(body.range(of: "name=\"policy\"")!.lowerBound < body.range(of: "name=\"file\"")!.lowerBound)
        #expect(request.headers["Authorization"] == nil) // never send the API bearer to S3
    }

    @Test func a403IsAnExpiredUploadError() async throws {
        let server = StubServer { _ in StubReply(status: 403) }
        let transfer = S3MediaTransfer(transport: FileTransport(session: server.session))
        let target = UploadUrlResponse(url: "https://\(server.host)/bucket", fields: [:], key: "k")
        do {
            try await transfer.upload(target: target, payload: UploadPayload(data: Data(count: 4), filename: "a.pdf", contentType: "application/pdf"), onProgress: { _ in })
            Issue.record("expected an error")
        } catch let error as UploadError {
            #expect(error.status == 403)
            #expect(error.expired)
        }
    }

    @Test func downloadKeepsTheContentDispositionFilename() async throws {
        let server = StubServer { _ in
            StubReply(status: 200, headers: ["Content-Disposition": "attachment; filename*=UTF-8''Quarterly%20Report.pdf"], body: Data("PDF".utf8))
        }
        let transfer = S3MediaTransfer(transport: FileTransport(session: server.session))
        let file = try await transfer.download(from: URL(string: "https://\(server.host)/uploads/u/123?sig=1")!, fallbackFilename: "fallback.pdf")
        #expect(file.filename == "Quarterly Report.pdf")
        #expect(file.fileURL.lastPathComponent == "Quarterly Report.pdf")
        #expect(try Data(contentsOf: file.fileURL) == Data("PDF".utf8))
    }

    @Test func downloadFallsBackToTheMediaFilenameThenTheUrl() async throws {
        let server = StubServer { _ in StubReply(status: 200, body: Data("x".utf8)) }
        let transfer = S3MediaTransfer(transport: FileTransport(session: server.session))
        let url = URL(string: "https://\(server.host)/uploads/u/abc123?sig=1")!
        #expect(try await transfer.download(from: url, fallbackFilename: "Invoice.pdf").filename == "Invoice.pdf")
        #expect(try await transfer.download(from: url, fallbackFilename: nil).filename == "abc123")
    }

    @Test func downloadOfA403IsAnAPIError() async throws {
        let server = StubServer { _ in StubReply(status: 403) }
        let transfer = S3MediaTransfer(transport: FileTransport(session: server.session))
        await #expect(throws: APIError.self) { _ = try await transfer.download(from: URL(string: "https://\(server.host)/x")!, fallbackFilename: nil) }
    }
}
