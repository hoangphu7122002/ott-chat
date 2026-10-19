import Foundation
import OttApplication
import OttDomain
import OttKernel
import OttPlatform

/// `AuthPort` over Supabase Auth's REST API: `POST {supabaseURL}/auth/v1/token?grant_type=...`.
/// The only direct Supabase call this app makes (AGENTS.md rule 5).
public struct SupabaseAuthAdapter: AuthPort {
    public let supabaseURL: URL
    public let anonKey: String
    private let transport: HTTPTransport
    private let time: any TimeSource

    public init(supabaseURL: URL, anonKey: String, transport: HTTPTransport = HTTPTransport(), time: any TimeSource = SystemTimeSource()) {
        self.supabaseURL = supabaseURL; self.anonKey = anonKey; self.transport = transport; self.time = time
    }

    public func signIn(email: String, password: String) async throws -> AuthTokens {
        try await grant("password", body: ["email": email, "password": password], isSignIn: true)
    }

    public func refresh(refreshToken: String) async throws -> AuthTokens {
        try await grant("refresh_token", body: ["refresh_token": refreshToken], isSignIn: false)
    }

    // MARK: -

    private struct TokenResponse: Decodable {
        let access_token: String
        let refresh_token: String
        let expires_in: Double?
        let expires_at: Double?
        let user: UserResponse
        struct UserResponse: Decodable { let id: String; let email: String? }
    }

    /// Supabase answers errors in two dialects: `{code, error_code, msg}` and `{error, error_description}`.
    private struct ErrorResponse: Decodable {
        let error_code: String?
        let msg: String?
        let error: String?
        let error_description: String?
        let message: String?
    }

    private func grant(_ type: String, body: [String: String], isSignIn: Bool) async throws -> AuthTokens {
        guard let url = URLBuilder.url(base: supabaseURL, path: "/auth/v1/token", query: [URLQueryItem(name: "grant_type", value: type)]) else {
            throw AuthError.malformedResponse
        }
        let request = HTTPRequest(
            method: "POST", url: url,
            headers: ["Content-Type": "application/json", "Accept": "application/json", "apikey": anonKey],
            body: try JSONSerialization.data(withJSONObject: body)
        )

        let response: HTTPResponse
        do {
            response = try await transport.send(request)
        } catch let error as HTTPTransportError {
            switch error {
            case let .unreachable(message): throw AuthError.transport(message)
            case .notHTTP: throw AuthError.malformedResponse
            }
        }

        guard (200..<300).contains(response.status) else {
            let parsed = try? JSONCoding.decoder().decode(ErrorResponse.self, from: response.data)
            let code = parsed?.error_code ?? parsed?.error
            let message = parsed?.msg ?? parsed?.error_description ?? parsed?.message ?? "Sign-in failed (\(response.status))."
            if response.status >= 500 || response.status == 429 || response.status == 408 {
                throw AuthError.unavailable(status: response.status, message: message)
            }
            if isSignIn, code == "invalid_credentials" || code == "invalid_grant" {
                throw AuthError.invalidCredentials(message)
            }
            throw AuthError.rejected(status: response.status, code: code, message: message)
        }

        guard let decoded = try? JSONCoding.decoder().decode(TokenResponse.self, from: response.data) else {
            throw AuthError.malformedResponse
        }
        let expiresAt = decoded.expires_at.map { Date(timeIntervalSince1970: $0) }
            ?? time.now().addingTimeInterval(decoded.expires_in ?? 3600)
        return AuthTokens(
            accessToken: decoded.access_token,
            refreshToken: decoded.refresh_token,
            expiresAt: expiresAt,
            user: AuthUser(id: decoded.user.id, email: decoded.user.email)
        )
    }
}
