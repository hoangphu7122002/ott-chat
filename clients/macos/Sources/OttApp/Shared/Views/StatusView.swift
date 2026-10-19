import SwiftUI

/// Empty, loading and error states share one centred layout.
struct StatusView: View {
    enum Kind { case loading, empty, error }

    let kind: Kind
    let title: String
    var message: String?
    var systemImage: String?
    var actionTitle: String?
    var action: (() -> Void)?

    var body: some View {
        VStack(spacing: 10) {
            switch kind {
            case .loading:
                ProgressView().controlSize(.regular)
            case .empty:
                Image(systemName: systemImage ?? "bubble.left.and.bubble.right")
                    .font(.system(size: 34, weight: .light)).foregroundStyle(.secondary)
            case .error:
                Image(systemName: systemImage ?? "exclamationmark.triangle")
                    .font(.system(size: 30, weight: .light)).foregroundStyle(.orange)
            }
            Text(title).font(.headline).multilineTextAlignment(.center)
            if let message {
                Text(message).font(.callout).foregroundStyle(.secondary)
                    .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            }
            if let actionTitle, let action {
                Button(actionTitle, action: action).buttonStyle(SecondaryButtonStyle()).padding(.top, 4)
            }
        }
        .padding(24)
        .frame(maxWidth: 320, maxHeight: .infinity)
        .frame(maxWidth: .infinity)
    }
}
