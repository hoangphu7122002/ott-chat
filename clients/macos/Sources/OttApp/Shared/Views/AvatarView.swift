import OttDomain
import SwiftUI

/// Initials on a colour derived from the name. Images arrive with M4.
struct AvatarView: View {
    let name: String
    var size: CGFloat = 36
    var isGroup = false

    private var tint: Color {
        let hues: [Double] = [0.58, 0.08, 0.33, 0.75, 0.95, 0.5, 0.13]
        let sum = name.unicodeScalars.reduce(0) { ($0 &+ Int($1.value)) % 997 }
        return Color(hue: hues[sum % hues.count], saturation: 0.45, brightness: 0.75)
    }

    var body: some View {
        ZStack {
            Circle().fill(tint.gradient)
            if isGroup && DisplayNames.initials(name).isEmpty {
                Image(systemName: "person.2.fill").font(.system(size: size * 0.4)).foregroundStyle(.white)
            } else {
                Text(DisplayNames.initials(name)).font(.system(size: size * 0.38, weight: .semibold)).foregroundStyle(.white)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}
