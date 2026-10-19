#if os(macOS)
import Carbon.HIToolbox
import Foundation
import Testing
@testable import OttAdapters
import OttApplication

@MainActor
@Suite struct ShellAdapterTests {
    @Test func activationObserverFansOutToEverySubscriberAndTracksActivity() async {
        let observer = ActivationObserver()
        let sync = observer.events()
        let socket = observer.events()
        observer.emit(.appDidResignActive)
        #expect(!observer.isAppActive)
        observer.emit(.appDidBecomeActive)
        #expect(observer.isAppActive)
        observer.emit(.macDidWake)
        var a: [ActivationEvent] = []
        for await event in sync { a.append(event); if a.count == 3 { break } }
        var b: [ActivationEvent] = []
        for await event in socket { b.append(event); if b.count == 3 { break } }
        let expected: [ActivationEvent] = [.appDidResignActive, .appDidBecomeActive, .macDidWake]
        #expect(a == expected)
        #expect(b == expected)
    }

    @Test func defaultHotkeyMapsToOptionCommand() {
        let mapped = CarbonHotkeyAdapter.carbonModifiers(HotkeyCombo.default.modifiers)
        #expect(mapped == UInt32(optionKey | cmdKey))
        #expect(HotkeyCombo.default.keyCode == UInt32(kVK_ANSI_O))
    }

    @Test func notificationAdapterIsInertOutsideABundle() async {
        let adapter = UserNotificationsAdapter()
        adapter.install()
        #expect(await adapter.authorization() == .denied)
        #expect(await adapter.requestAuthorization() == false)
    }
}
#endif
