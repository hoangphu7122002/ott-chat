import Foundation
import Observation
import OttDomain
import OttKernel

/// The system dashboard (D-125, FR-6): the six figures from `/analytics/*` over a 7/30/90-day window.
/// Each figure loads on its own, so one failure does not blank the others. Day series ask for
/// `2 x days` and split it, so each headline figure has the window before it to compare against.
@MainActor
@Observable
public final class DashboardStore {
    public private(set) var window: StatisticsWindow = .default
    public private(set) var messages: Loadable<DailySeries> = .idle
    public private(set) var dau: Loadable<DailySeries> = .idle
    public private(set) var registrations: Loadable<DailySeries> = .idle
    public private(set) var byKind: Loadable<[ContentKindCountDto]> = .idle
    public private(set) var reactions: Loadable<[ReactionCountDto]> = .idle
    public private(set) var topGroups: Loadable<[TopGroupDto]> = .idle
    /// The window on screen, for the caption ("days counted in UTC").
    public private(set) var range: DayRange?

    @ObservationIgnored private let admin: any AdminAPIPort
    @ObservationIgnored private let time: any TimeSource
    @ObservationIgnored private var generation = 0

    public init(admin: any AdminAPIPort, time: any TimeSource = SystemTimeSource()) {
        self.admin = admin; self.time = time
    }

    public var hasStarted: Bool { range != nil }

    public func select(_ next: StatisticsWindow) async {
        guard next != window else { return }
        window = next
        await load()
    }

    public func load() async {
        generation += 1
        let mine = generation
        let days = window.days
        let now = time.now()
        let current = UtcDays.range(days: days, endingAt: now)
        let doubled = UtcDays.range(days: days * 2, endingAt: now)
        range = current
        messages = .loading; dau = .loading; registrations = .loading
        byKind = .loading; reactions = .loading; topGroups = .loading
        let admin = admin

        await withTaskGroup(of: Void.self) { group in
            group.addTask {
                let result = await Self.outcome {
                    DailySeries.split(UtcDays.fillGaps(try await admin.messagesPerDay(from: doubled.from, to: doubled.to).points, days: days * 2, endingAt: now), days: days)
                }
                await self.apply(mine) { $0.messages = result }
            }
            group.addTask {
                let result = await Self.outcome {
                    DailySeries.split(UtcDays.fillGaps(try await admin.dailyActiveUsers(from: doubled.from, to: doubled.to).points, days: days * 2, endingAt: now), days: days)
                }
                await self.apply(mine) { $0.dau = result }
            }
            group.addTask {
                let result = await Self.outcome {
                    DailySeries.split(UtcDays.fillGaps(try await admin.registrationsPerDay(from: doubled.from, to: doubled.to).points, days: days * 2, endingAt: now), days: days)
                }
                await self.apply(mine) { $0.registrations = result }
            }
            group.addTask {
                let result = await Self.outcome { try await admin.byKind(from: current.from, to: current.to).kinds }
                await self.apply(mine) { $0.byKind = result }
            }
            group.addTask {
                let result = await Self.outcome { try await admin.reactionTotals(from: current.from, to: current.to).reactions }
                await self.apply(mine) { $0.reactions = result }
            }
            group.addTask {
                let result = await Self.outcome {
                    Array(try await admin.topGroups(from: current.from, to: current.to).groups.prefix(StatisticsRules.topGroupsLimit))
                }
                await self.apply(mine) { $0.topGroups = result }
            }
        }
    }

    private func apply(_ mine: Int, _ change: @MainActor @Sendable (DashboardStore) -> Void) {
        if mine == generation { change(self) }
    }

    private nonisolated static func outcome<Value: Sendable>(_ operation: @Sendable () async throws -> Value) async -> Loadable<Value> {
        do { return .loaded(try await operation()) } catch {
            return .failed((error as? LocalizedError)?.errorDescription ?? error.localizedDescription)
        }
    }
}
