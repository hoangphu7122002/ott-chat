import Foundation
import OttDomain
import OttKernel

/// What a person is told when a QR or an invite link does not work (F1, F2; D-175, D-176). The server answers
/// one 404 for every link that cannot be used, and these words say one thing for it, so the screen cannot
/// tell the cases apart either.
public enum InviteMessages {
    public static let linkInvalid = "This link does not work any more. Ask for a new one."
    public static let removed = "The group owner removed you from this group. Ask them to add you back."
    public static let notALink = "That is not a friend or group link from ott chat."

    /// A message for any error a link call can throw.
    public static func message(_ error: any Error) -> String {
        if let api = error as? APIError, let server = api.serverError {
            if server.status == 404 || server.status == 400 { return linkInvalid }
            if server.status == 403, server.detail?["reason"] == .string(removedFromGroupReason) { return removed }
            if server.isBlocked { return "You cannot add this person." }
        }
        return (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
    }
}
