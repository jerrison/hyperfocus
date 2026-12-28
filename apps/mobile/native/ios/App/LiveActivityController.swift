import Foundation
import SuperfocusKit

#if canImport(ActivityKit) && os(iOS)
import ActivityKit

final class LiveActivityController {
    static let shared = LiveActivityController()
    private var queue: Task<Void, Never>?

    private func enqueue(_ operation: @escaping @MainActor () async -> Void) {
        let previous = queue
        queue = Task { @MainActor in
            await previous?.value
            await operation()
        }
    }

    func update(_ state: LiveActivityState) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.enqueue { [weak self] in
                await self?.apply(state)
            }
        }
    }

    @MainActor
    private func apply(_ state: LiveActivityState) async {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        if state.status == "idle" {
            await endActive()
            return
        }
        let title = state.title ?? "Focus session"
        let contentState = FocusActivityAttributes.ContentState(
            title: title,
            goalColor: state.goalColor,
            paused: state.paused,
            elapsedMs: state.elapsedMs,
            chronometerBase: state.chronometerBase,
            status: state.status
        )
        if let activity = Activity<FocusActivityAttributes>.activities.first(where: { $0.activityState == .active }) {
            await activity.update(ActivityContent(state: contentState, staleDate: nil))
            return
        }
        let attributes = FocusActivityAttributes(taskTitle: title, goalColor: state.goalColor)
        do {
            _ = try Activity.request(
                attributes: attributes,
                content: ActivityContent(state: contentState, staleDate: nil),
                pushType: nil
            )
        } catch {
            // Live Activities can be disabled by the system or unavailable in this build.
        }
    }

    func reconcile() {
        let state = SuperfocusStore.shared.liveActivityState()
        if let state, state.status != "idle" {
            update(state)
        } else {
            endAll()
        }
    }

    func endAll() {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.enqueue { [weak self] in
                await self?.endActive()
            }
        }
    }

    @MainActor
    private func endActive() async {
        let dismissal = Date().addingTimeInterval(15 * 60)
        for activity in Activity<FocusActivityAttributes>.activities where activity.activityState == .active {
            await activity.end(nil, dismissalPolicy: .after(dismissal))
        }
    }

    var activeCount: Int {
        Activity<FocusActivityAttributes>.activities.filter { $0.activityState == .active }.count
    }

    var activitiesEnabled: Bool {
        ActivityAuthorizationInfo().areActivitiesEnabled
    }
}
#else
final class LiveActivityController {
    static let shared = LiveActivityController()
    func update(_ state: LiveActivityState) {}
    func reconcile() {}
    func endAll() {}
    var activeCount: Int { 0 }
    var activitiesEnabled: Bool { false }
}
#endif
