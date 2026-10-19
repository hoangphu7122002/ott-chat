#if os(macOS)
import Carbon.HIToolbox
import Foundation
import OttApplication
import OttKernel

/// What the C callback reaches. Not main-actor isolated, so the callback can use it directly.
private final class HotkeyRelay: Sendable {
    let hub = Broadcaster<Void>()
}

/// `HotkeyPort` over Carbon `RegisterEventHotKey` (L8): no Accessibility permission, works while
/// the app is in the background.
@MainActor
public final class CarbonHotkeyAdapter: HotkeyPort {
    private let relay = HotkeyRelay()
    private var hotKey: EventHotKeyRef?
    private var handler: EventHandlerRef?

    public init() {}

    public func presses() -> AsyncStream<Void> { relay.hub.subscribe() }

    public func register(_ combo: HotkeyCombo) throws {
        try installHandler()
        unregister()
        let id = EventHotKeyID(signature: OSType(0x4F54_5443), id: 1) // 'OTTC'
        var ref: EventHotKeyRef?
        let status = RegisterEventHotKey(
            combo.keyCode, Self.carbonModifiers(combo.modifiers), id, GetApplicationEventTarget(), 0, &ref
        )
        guard status == noErr, let ref else { throw HotkeyError.registrationFailed(status) }
        hotKey = ref
    }

    public func unregister() {
        if let hotKey { UnregisterEventHotKey(hotKey) }
        hotKey = nil
    }

    private func installHandler() throws {
        guard handler == nil else { return }
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        var ref: EventHandlerRef?
        let status = InstallEventHandler(
            GetApplicationEventTarget(),
            { _, _, userData in
                guard let userData else { return noErr }
                Unmanaged<HotkeyRelay>.fromOpaque(userData).takeUnretainedValue().hub.send(())
                return noErr
            },
            1, &spec, Unmanaged.passUnretained(relay).toOpaque(), &ref
        )
        guard status == noErr else { throw HotkeyError.registrationFailed(status) }
        handler = ref
    }

    static func carbonModifiers(_ modifiers: HotkeyModifiers) -> UInt32 {
        var result = 0
        if modifiers.contains(.command) { result |= cmdKey }
        if modifiers.contains(.option) { result |= optionKey }
        if modifiers.contains(.control) { result |= controlKey }
        if modifiers.contains(.shift) { result |= shiftKey }
        return UInt32(result)
    }
}
#else
import OttApplication

/// iOS has no global hotkey: no-op.
@MainActor
public final class CarbonHotkeyAdapter: HotkeyPort {
    public init() {}
    public func presses() -> AsyncStream<Void> { AsyncStream { _ in } }
    public func register(_ combo: HotkeyCombo) throws {}
    public func unregister() {}
}
#endif
