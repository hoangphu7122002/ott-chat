import Foundation

/// A `multipart/form-data` body for an S3 presigned POST. S3 reads the policy fields in order and
/// stops at the first file part, so **every field goes before the file, and the file is last**
/// (the web client does the same in `uploadToS3`). Fields are sorted by name, so the bytes are
/// deterministic: a `[String: String]` has no order of its own.
public struct MultipartForm: Sendable {
    public let boundary: String
    public let fields: [(name: String, value: String)]
    public let fileFieldName: String
    public let filename: String
    public let fileContentType: String
    public let fileData: Data

    public init(
        boundary: String = "ott-" + UUID().uuidString.lowercased(),
        fields: [String: String],
        fileFieldName: String = "file",
        filename: String,
        fileContentType: String,
        fileData: Data
    ) {
        self.boundary = boundary
        self.fields = fields.sorted { $0.key < $1.key }.map { (name: $0.key, value: $0.value) }
        self.fileFieldName = fileFieldName
        self.filename = filename
        self.fileContentType = fileContentType
        self.fileData = fileData
    }

    public var contentTypeHeader: String { "multipart/form-data; boundary=\(boundary)" }

    public func body() -> Data {
        var out = Data()
        func append(_ string: String) { out.append(Data(string.utf8)) }
        for field in fields {
            append("--\(boundary)\r\n")
            append("Content-Disposition: form-data; name=\"\(Self.quoted(field.name))\"\r\n\r\n")
            append(field.value)
            append("\r\n")
        }
        append("--\(boundary)\r\n")
        append("Content-Disposition: form-data; name=\"\(Self.quoted(fileFieldName))\"; filename=\"\(Self.quoted(filename))\"\r\n")
        append("Content-Type: \(fileContentType)\r\n\r\n")
        out.append(fileData)
        append("\r\n--\(boundary)--\r\n")
        return out
    }

    /// Escapes what would end a quoted header parameter early.
    static func quoted(_ value: String) -> String {
        value
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "\"", with: "%22")
            .replacingOccurrences(of: "\r", with: "%0D")
            .replacingOccurrences(of: "\n", with: "%0A")
    }
}

/// `Content-Disposition` filename (RFC 6266), so a downloaded document keeps its name (QA-7).
public enum ContentDisposition {
    /// `filename*=UTF-8''...` wins over `filename="..."`. nil: no usable name.
    public static func filename(from header: String?) -> String? {
        guard let header else { return nil }
        var plain: String?
        var extended: String?
        for part in splitParameters(header).dropFirst() {
            guard let eq = part.firstIndex(of: "=") else { continue }
            let name = part[..<eq].trimmingCharacters(in: .whitespaces).lowercased()
            var value = part[part.index(after: eq)...].trimmingCharacters(in: .whitespaces)
            if name == "filename*" {
                // charset'language'percent-encoded
                let pieces = value.split(separator: "'", maxSplits: 2, omittingEmptySubsequences: false)
                if pieces.count == 3 { extended = String(pieces[2]).removingPercentEncoding }
            } else if name == "filename" {
                if value.hasPrefix("\""), value.hasSuffix("\""), value.count >= 2 {
                    value = String(value.dropFirst().dropLast())
                    value = value.replacingOccurrences(of: "\\\"", with: "\"").replacingOccurrences(of: "\\\\", with: "\\")
                }
                plain = value
            }
        }
        return [extended, plain].compactMap { $0 }.map(sanitize).first { !$0.isEmpty }
    }

    /// A name from a server must not escape the temp directory.
    public static func sanitize(_ name: String) -> String {
        let last = name.split(whereSeparator: { $0 == "/" || $0 == "\\" }).last.map(String.init) ?? ""
        let cleaned = last.trimmingCharacters(in: .whitespacesAndNewlines)
        return cleaned == "." || cleaned == ".." ? "" : cleaned
    }

    private static func splitParameters(_ header: String) -> [String] {
        var parts: [String] = []
        var current = ""
        var inQuotes = false
        var escaped = false
        for ch in header {
            if escaped { current.append(ch); escaped = false; continue }
            if ch == "\\" && inQuotes { current.append(ch); escaped = true; continue }
            if ch == "\"" { inQuotes.toggle() }
            if ch == ";" && !inQuotes { parts.append(current); current = ""; continue }
            current.append(ch)
        }
        parts.append(current)
        return parts
    }
}
