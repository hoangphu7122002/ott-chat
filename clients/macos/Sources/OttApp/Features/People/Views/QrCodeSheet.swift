import AppKit
import OttApplication
import OttDomain
import SwiftUI

/// What the QR sheet needs: my QR and the "open a link" flow. One per signed-in user.
struct InviteTools {
    let myQr: MyQrStore
    let openLink: OpenLinkStore
    /// A store per group, made on demand for its owner's invite sheet.
    let groupInvite: (String) -> GroupInviteStore
}

/// Add friends the Zalo way (F1, FR-1.17, D-175): show my QR, or open someone's link by paste. macOS has no
/// camera scanner; a QR scanned on a phone opens `/add/<token>` in the web app, and a link copied from it
/// is pasted here. Opened from the account menu.
struct QrCodeSheet: View {
    let tools: InviteTools
    /// A group link was joined: the shell opens that conversation.
    let onJoined: (String) -> Void
    let close: () -> Void

    private enum Tab: String, CaseIterable, Identifiable {
        case mine = "My QR code"
        case open = "Open a link"
        var id: String { rawValue }
    }

    @State private var tab: Tab = .mine

    var body: some View {
        VStack(spacing: 14) {
            HStack {
                Text("QR code").font(.title3.weight(.semibold))
                Spacer()
                Button("Done", action: close).keyboardShortcut(.cancelAction).buttonStyle(SecondaryButtonStyle())
            }
            Picker("", selection: $tab) {
                ForEach(Tab.allCases) { Text($0.rawValue).tag($0) }
            }
            .pickerStyle(.segmented).labelsHidden()

            switch tab {
            case .mine: MyQrPane(store: tools.myQr)
            case .open: OpenLinkPane(store: tools.openLink, onJoined: onJoined)
            }
            Spacer(minLength: 0)
        }
        .padding(20)
        .frame(width: 420, height: 520)
    }
}

private func copyToPasteboard(_ text: String) {
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(text, forType: .string)
}

private struct MyQrPane: View {
    let store: MyQrStore
    @State private var confirming = false
    @State private var copied = false

    var body: some View {
        VStack(spacing: 12) {
            Text("Let a friend scan this to send you a friend request.")
                .font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center)
            switch store.state {
            case .idle, .loading:
                Spinner().frame(height: 220)
            case let .failed(message):
                StatusView(kind: .error, title: "Could not load your QR code", message: message, actionTitle: "Try again") {
                    Task { await store.load() }
                }
                .frame(height: 220)
            case .loaded:
                if let link = store.link {
                    QRCodeView(text: link)
                    Text(link).font(.caption).foregroundStyle(.secondary).textSelection(.enabled)
                        .multilineTextAlignment(.center).lineLimit(3)
                    HStack(spacing: 8) {
                        Button(copied ? "Copied" : "Copy link") {
                            copyToPasteboard(link)
                            copied = true
                        }
                        .buttonStyle(SecondaryButtonStyle())
                        Button("Regenerate") { confirming = true }
                            .buttonStyle(SecondaryButtonStyle()).disabled(store.isRegenerating)
                    }
                }
                if let error = store.regenerateError {
                    Text("Could not regenerate: \(error)").font(.callout).foregroundStyle(.red)
                }
            }
        }
        .task { await store.load() }
        .onChange(of: store.token) { _, _ in copied = false }
        .confirmationDialog("Regenerate your QR code?", isPresented: $confirming, titleVisibility: .visible) {
            Button("Regenerate") { Task { await store.regenerate() } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("The old QR code and link stop working right away. Share the new one with whoever should find you.")
        }
    }
}

private struct OpenLinkPane: View {
    let store: OpenLinkStore
    let onJoined: (String) -> Void
    @State private var pasted = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Paste a friend or group link").font(.callout.weight(.medium))
            HStack(spacing: 8) {
                FieldBox { OttTextField(text: $pasted, prompt: "Paste a friend or group link") }
                    .onSubmit(open)
                Button("Paste") { pasted = NSPasteboard.general.string(forType: .string) ?? pasted }
                    .buttonStyle(SecondaryButtonStyle())
            }
            Button("Open", action: open)
                .buttonStyle(PrimaryButtonStyle())
                .disabled(pasted.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || busy)
            result
        }
        .onChange(of: pasted) { _, _ in
            if case .failed = store.state { store.reset() }
        }
        .onChange(of: store.state) { _, state in
            if case let .joined(conversationId) = state { onJoined(conversationId) }
        }
    }

    private var busy: Bool {
        switch store.state { case .resolving, .joining: true default: false }
    }

    private func open() { Task { await store.open(pasted) } }

    @ViewBuilder private var result: some View {
        switch store.state {
        case .idle, .joined:
            EmptyView()
        case .resolving:
            HStack(spacing: 8) { Spinner(size: .mini); Text("Opening the profile…").foregroundStyle(.secondary) }
        case .joining:
            HStack(spacing: 8) { Spinner(size: .mini); Text("Joining…").foregroundStyle(.secondary) }
        case let .failed(message):
            Text(message).font(.callout).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
        case .groupConfirm:
            VStack(alignment: .leading, spacing: 8) {
                Text("Join this group?").font(.headline)
                Text("You were invited with a link. You will see messages sent from the moment you join.")
                    .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                Button("Join group") { Task { await store.joinGroup() } }.buttonStyle(PrimaryButtonStyle())
            }
        case let .person(profile, request):
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 10) {
                    AvatarView(name: profile.displayName, size: 40)
                    Text(profile.displayName).font(.headline).lineLimit(1)
                }
                personAction(profile, request)
            }
        }
    }

    @ViewBuilder private func personAction(_ profile: UserProfileDto, _ request: OpenLinkStore.Request) -> some View {
        if store.isOwnProfile {
            Text("This is you.").foregroundStyle(.secondary)
        } else {
            switch (profile.friendship, request) {
            case (.friends, _), (_, .sent(.accepted)):
                Text("You are friends.").foregroundStyle(.secondary)
            case (.blockedByMe, _):
                Text("You blocked this person.").foregroundStyle(.secondary)
            case (_, .sent):
                Text("Request sent").foregroundStyle(.secondary)
            case (_, .sending):
                HStack(spacing: 8) { Spinner(size: .mini); Text("Sending…").foregroundStyle(.secondary) }
            case let (_, .failed(message)):
                VStack(alignment: .leading, spacing: 6) {
                    Text(message).font(.callout).foregroundStyle(.red)
                    Button("Add friend") { Task { await store.addFriend() } }.buttonStyle(SecondaryButtonStyle())
                }
            default:
                Button(profile.friendship == .incoming ? "Accept friend request" : "Add friend") {
                    Task { await store.addFriend() }
                }
                .buttonStyle(PrimaryButtonStyle())
            }
        }
    }
}
