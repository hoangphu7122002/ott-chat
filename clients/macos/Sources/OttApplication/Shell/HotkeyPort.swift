import Foundation
import Observation

public struct HotkeyModifiers: OptionSet, Sendable, Hashable {
    public let rawValue: UInt8
    public init(rawValue: UInt8) { self.rawValue = rawValue }
    public static let command = HotkeyModifiers(rawValue: 1 << 0)
    public static let option = HotkeyModifiers(rawValue: 1 << 1)
    public static let control = HotkeyModifiers(rawValue: 1 << 2)
    public static let shift = HotkeyModifiers(rawValue: 1 << 3)
}

/// A key (a virtual key code, `kVK_ANSI_O` = 31) plus modifiers.
public struct HotkeyCombo: Sendable, Hashable {
    public let keyCode: UInt32
    public let modifiers: HotkeyModifiers
    public init(keyCode: UInt32, modifiers: HotkeyModifiers) { self.keyCode = keyCode; self.modifiers = modifiers }

    /// Option-Command-O (L8).
    public static let `default` = HotkeyCombo(keyCode: 31, modifiers: [.option, .command])
}

public enum HotkeyError: Error, Sendable, Equatable, LocalizedError {
    case registrationFailed(Int32)
    public var errorDescription: String? {
        switch self {
        case let .registrationFailed(code): "The shortcut is taken by another app (error \(code))."
        }
    }
}

/// A system-wide hotkey. The adapter uses Carbon `RegisterEventHotKey`, which needs no
/// Accessibility permission (L8).
@MainActor
public protocol HotkeyPort: AnyObject {
    func register(_ combo: HotkeyCombo) throws
    func unregister()
    /// One element per key press.
    func presses() -> AsyncStream<Void>
}

public enum HotkeyState: Sendable, Equatable {
    case off
    case on(HotkeyCombo)
    case failed(String)
}

/// Owns the global show/hide shortcut. `onPress` is the composition root's window toggle.
@MainActor
@Observable
public final class HotkeyStore {
    public private(set) var state: HotkeyState = .off

    @ObservationIgnored private let port: any HotkeyPort
    @ObservationIgnored private let onPress: @MainActor () -> Void
    @ObservationIgnored private var task: Task<Void, Never>?

    public init(port: any HotkeyPort, onPress: @escaping @MainActor () -> Void) {
        self.port = port
        self.onPress = onPress
    }

    deinit { task?.cancel() }

    public func enable(_ combo: HotkeyCombo = .default) {
        port.unregister()
        do {
            try port.register(combo)
            state = .on(combo)
            if task == nil {
                let presses = port.presses()
                task = Task { [weak self] in
                    for await _ in presses {
                        guard let self else { return }
                        self.onPress()
                    }
                }
            }
        } catch {
            state = .failed((error as? LocalizedError)?.errorDescription ?? error.localizedDescription)
        }
    }

    public func disable() {
        port.unregister()
        state = .off
    }
}
