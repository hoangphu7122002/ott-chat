import OttApplication
import SwiftUI

/// The sidebar's *Online (N)* section (FR-3.10, D-181): friends who are online, a green dot beside
/// each, above the conversations. Drawn only when somebody is online, so a quiet account's sidebar
/// is unchanged. The dot repeats what the heading says; it is not the only signal.
struct OnlineFriendsView: View {
    let store: FriendsOnlineStore

    var body: some View {
        OnlineFriendsContent(friends: store.friends)
    }
}

/// The section's body over plain values, so the snapshot tool can render it without a store.
struct OnlineFriendsContent: View {
    let friends: [OnlineFriend]

    var body: some View {
        if !friends.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                Text("Online (\(friends.count))")
                    .font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                    .padding(.horizontal, 14).padding(.top, 10).padding(.bottom, 4)
                    .accessibilityAddTraits(.isHeader)
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        ForEach(friends) { friend in
                            HStack(spacing: 8) {
                                Circle().fill(.green).frame(width: 8, height: 8).accessibilityHidden(true)
                                Text(friend.displayName).lineLimit(1)
                                Spacer(minLength: 0)
                            }
                            .padding(.horizontal, 14).padding(.vertical, 4)
                            .accessibilityElement(children: .combine)
                            .accessibilityIdentifier("online-friend-\(friend.id)")
                        }
                    }
                }
                .frame(maxHeight: 132)
                Divider().padding(.top, 6)
            }
            .accessibilityIdentifier("online-friends")
        }
    }
}
