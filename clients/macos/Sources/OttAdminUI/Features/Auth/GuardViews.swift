import SwiftUI

/// "Checking access…" while `/admin/me` is out.
public struct CheckingAccessView: View {
    public init() {}
    public var body: some View {
        CenteredCard {
            HStack(spacing: 8) {
                ProgressView().controlSize(.small)
                Text("Checking access…").font(.callout).foregroundStyle(.secondary)
            }
        }
    }
}

/// A signed-in account that `/admin/me` refused (403). Sign out is the only way on.
public struct NotAdminView: View {
    let onSignOut: () -> Void
    public init(onSignOut: @escaping () -> Void) { self.onSignOut = onSignOut }

    public var body: some View {
        CenteredCard {
            VStack(alignment: .leading, spacing: 10) {
                Text("This account is not an admin").font(.title3.weight(.semibold))
                Text("You are signed in, but this account has no access to the admin app.")
                    .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                Button("Sign out", action: onSignOut).padding(.top, 6)
            }
        }
    }
}

/// `/admin/me` could not be answered (network, 5xx). Retry, or sign out.
public struct GuardErrorView: View {
    let message: String
    let onRetry: () -> Void
    let onSignOut: () -> Void
    public init(message: String, onRetry: @escaping () -> Void, onSignOut: @escaping () -> Void) {
        self.message = message; self.onRetry = onRetry; self.onSignOut = onSignOut
    }

    public var body: some View {
        CenteredCard {
            VStack(alignment: .leading, spacing: 10) {
                Text("Could not check this account").font(.title3.weight(.semibold))
                Text("The server could not be reached. Try again.").font(.callout).foregroundStyle(.secondary)
                Text(message).font(.caption).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
                HStack {
                    Button("Try again", action: onRetry).keyboardShortcut(.defaultAction)
                    Button("Sign out", action: onSignOut)
                }
                .padding(.top, 6)
            }
        }
    }
}

/// The backend settings are missing or malformed (no anon key). Nothing can run without them.
public struct ConfigErrorView: View {
    let message: String
    public init(message: String) { self.message = message }

    public var body: some View {
        CenteredCard {
            VStack(alignment: .leading, spacing: 10) {
                Text("The admin app is not configured").font(.title3.weight(.semibold))
                Text(message).font(.callout).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
                Text("Set OTT_SUPABASE_ANON_KEY (and optionally OTT_API_BASE_URL and OTT_SUPABASE_URL) in the environment, or with `defaults write vn.phufamily.ottchat.admin`.")
                    .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}
