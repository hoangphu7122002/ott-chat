import AppKit
import OttApplication
import OttDomain
import OttKernel
import SwiftUI

/// A group's invite link, for its owner (F2, FR-2.12, D-176). Opened from the thread header.
///
/// **The link is shown once**: the server keeps only a hash, so after it is made the token exists only in this
/// sheet's store; closing the sheet forgets it, and the owner regenerates for another. That is said next to the link.
struct GroupInviteSheet: View {
    let store: GroupInviteStore
    let groupName: String
    let close: () -> Void

    private enum Expiry: String, CaseIterable, Identifiable {
        case oneDay = "1 day", sevenDays = "7 days", thirtyDays = "30 days", never = "Never"
        var id: String { rawValue }
        var request: CreateGroupInviteRequest.Expiry {
            switch self {
            case .oneDay: .days(1)
            case .sevenDays: .days(7)
            case .thirtyDays: .days(30)
            case .never: .never
            }
        }
    }

    private enum Uses: String, CaseIterable, Identifiable {
        case any = "Unlimited", ten = "10 people", fifty = "50 people", hundred = "100 people"
        var id: String { rawValue }
        var maxUses: Int? {
            switch self {
            case .any: nil
            case .ten: 10
            case .fifty: 50
            case .hundred: 100
            }
        }
    }

    @State private var expiry: Expiry = .sevenDays
    @State private var uses: Uses = .any
    @State private var asking: Asking?
    @State private var copied = false

    private enum Asking: Identifiable {
        case regenerate, revoke
        var id: Int { self == .regenerate ? 0 : 1 }
    }

    private var request: CreateGroupInviteRequest { CreateGroupInviteRequest(expiry: expiry.request, maxUses: uses.maxUses) }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("Invite link").font(.title3.weight(.semibold))
                Spacer()
                Button("Done") { store.forgetToken(); close() }.keyboardShortcut(.cancelAction).buttonStyle(SecondaryButtonStyle())
            }
            Text("Anyone who opens the link can join \(groupName). Share it only with people you trust.")
                .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)

            switch store.state {
            case .idle, .loading:
                HStack { Spinner() }.frame(maxWidth: .infinity, minHeight: 120)
            case let .failed(message):
                StatusView(kind: .error, title: "Could not load the invite link", message: message, actionTitle: "Try again") {
                    Task { await store.load() }
                }
            case .loaded:
                content
            }
            if let error = store.actionError {
                Text("Could not change the invite link: \(error)").font(.callout).foregroundStyle(.red)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .padding(20)
        .frame(width: 440, height: 560)
        .task { await store.load() }
        .confirmationDialog(
            asking == .revoke ? "Revoke the invite link?" : "Regenerate the invite link?",
            isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }),
            titleVisibility: .visible
        ) {
            if asking == .revoke {
                Button("Revoke", role: .destructive) { Task { await store.revoke() } }
            } else {
                Button("Regenerate") { Task { await store.create(request) } }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(asking == .revoke
                ? "The link stops working right away. People who already joined stay in the group."
                : "The old link stops working right away. People who already joined stay in the group.")
        }
    }

    @ViewBuilder private var content: some View {
        if let link = store.link {
            VStack(spacing: 10) {
                QRCodeView(text: link, side: 160)
                Text(link).font(.caption).textSelection(.enabled).multilineTextAlignment(.center).lineLimit(3)
                Button(copied ? "Copied" : "Copy link") {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(link, forType: .string)
                    copied = true
                }
                .buttonStyle(SecondaryButtonStyle())
                Text("The link is shown only once, now. Copy it before you close this. Regenerate to get a new one.")
                    .font(.caption).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity)
        }

        if let invite = store.invite {
            VStack(alignment: .leading, spacing: 2) {
                Text("A link is active.").font(.callout.weight(.medium))
                Text(invite.expiresAt.map { "Expires \(Self.when($0))" } ?? "Never expires").font(.callout).foregroundStyle(.secondary)
                Text(invite.maxUses.map { "Joined \(invite.useCount) of \($0)" } ?? "Joined \(invite.useCount)")
                    .font(.callout).foregroundStyle(.secondary)
                if !invite.usable {
                    Text("This link has expired or reached its limit. Regenerate it to share a working one.")
                        .font(.caption).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
                }
            }
            terms
            HStack(spacing: 8) {
                Button("Regenerate") { asking = .regenerate }.buttonStyle(SecondaryButtonStyle()).disabled(store.isBusy)
                Button("Revoke") { asking = .revoke }.buttonStyle(SecondaryButtonStyle()).disabled(store.isBusy)
            }
        } else {
            Text("There is no invite link yet.").foregroundStyle(.secondary)
            terms
            Button("Create invite link") { copied = false; Task { await store.create(request) } }
                .buttonStyle(PrimaryButtonStyle()).disabled(store.isBusy)
        }
    }

    private var terms: some View {
        HStack(spacing: 12) {
            Picker("Expires after", selection: $expiry) { ForEach(Expiry.allCases) { Text($0.rawValue).tag($0) } }
            Picker("Joins allowed", selection: $uses) { ForEach(Uses.allCases) { Text($0.rawValue).tag($0) } }
        }
    }

    private static func when(_ iso: String) -> String {
        guard let date = OttDates.parse(iso) else { return iso }
        return date.formatted(date: .abbreviated, time: .shortened)
    }
}
