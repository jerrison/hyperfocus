import ActivityKit
import SwiftUI
import WidgetKit
import SuperfocusKit

func formatElapsed(_ ms: Double) -> String {
    let total = max(0, Int(ms / 1000))
    let hours = total / 3600
    let minutes = (total % 3600) / 60
    let seconds = total % 60
    if hours > 0 {
        return String(format: "%d:%02d:%02d", hours, minutes, seconds)
    }
    return String(format: "%d:%02d", minutes, seconds)
}

struct FocusTimerText: View {
    let state: FocusActivityAttributes.ContentState
    let font: Font

    var body: some View {
        Group {
            if state.paused || state.chronometerBase == nil {
                Text(formatElapsed(state.elapsedMs))
            } else {
                Text(
                    timerInterval: Date(timeIntervalSince1970: (state.chronometerBase ?? 0) / 1000)...Date.distantFuture,
                    countsDown: false
                )
            }
        }
        .font(font.monospacedDigit())
        .foregroundStyle(.white)
    }
}

struct FocusControls: View {
    let state: FocusActivityAttributes.ContentState

    var body: some View {
        HStack(spacing: 8) {
            if state.paused {
                Link(destination: URL(string: "superfocus://focus")!) {
                    Label("Resume", systemImage: "play.fill")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 12)
                        .frame(minHeight: 44)
                        .background(Color.white.opacity(0.18))
                        .clipShape(Capsule())
                }
                .accessibilityLabel("Resume focus in Superfocus")
            } else {
                Button(intent: PauseFocusIntent()) {
                    Label("Pause", systemImage: "pause.fill")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 12)
                        .frame(minHeight: 44)
                        .background(Color.white.opacity(0.18))
                        .clipShape(Capsule())
                }
                .accessibilityLabel("Pause focus")
            }
            Button(intent: EndFocusIntent()) {
                Label("End", systemImage: "stop.fill")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 12)
                    .frame(minHeight: 44)
                    .background(Color.white.opacity(0.18))
                    .clipShape(Capsule())
            }
            .accessibilityLabel("End focus")
        }
    }
}

func focusAccent(_ context: ActivityViewContext<FocusActivityAttributes>) -> Color {
    Color(SuperfocusTheme.accent(for: context.state.goalColor ?? context.attributes.goalColor))
}

struct FocusLockScreenView: View {
    let context: ActivityViewContext<FocusActivityAttributes>

    var body: some View {
        let accent = focusAccent(context)
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                ZStack {
                    Circle()
                        .fill(accent.opacity(0.28))
                        .frame(width: 36, height: 36)
                    Image(systemName: "timer")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(accent)
                }
                VStack(alignment: .leading, spacing: 1) {
                    Text(context.state.title)
                        .font(.headline)
                        .foregroundStyle(.white)
                        .lineLimit(1)
                    Text(context.state.paused ? "Paused" : "Focusing")
                        .font(.caption)
                        .foregroundStyle(.white.opacity(0.78))
                }
                Spacer(minLength: 8)
                FocusTimerText(state: context.state, font: .title2.weight(.bold))
            }
            FocusControls(state: context.state)
        }
        .padding(16)
        .widgetURL(URL(string: "superfocus://focus"))
    }
}

struct FocusLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: FocusActivityAttributes.self) { context in
            FocusLockScreenView(context: context)
                .activityBackgroundTint(Color(red: 0.09, green: 0.09, blue: 0.11))
                .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    HStack(spacing: 6) {
                        Image(systemName: "timer")
                            .foregroundStyle(focusAccent(context))
                        Text(context.state.title)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.white)
                            .lineLimit(1)
                    }
                }
                DynamicIslandExpandedRegion(.trailing) {
                    FocusTimerText(state: context.state, font: .title3.weight(.semibold))
                }
                DynamicIslandExpandedRegion(.bottom) {
                    HStack(spacing: 8) {
                        Text(context.state.paused ? "Paused" : "Focusing")
                            .font(.caption)
                            .foregroundStyle(.white.opacity(0.78))
                        Spacer(minLength: 8)
                        FocusControls(state: context.state)
                    }
                }
            } compactLeading: {
                Image(systemName: "timer")
                    .foregroundStyle(focusAccent(context))
            } compactTrailing: {
                FocusTimerText(state: context.state, font: .caption.weight(.semibold))
            } minimal: {
                Image(systemName: "timer")
                    .foregroundStyle(focusAccent(context))
            }
            .widgetURL(URL(string: "superfocus://focus"))
            .keylineTint(focusAccent(context))
        }
    }
}
