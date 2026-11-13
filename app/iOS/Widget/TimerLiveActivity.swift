import ActivityKit
import SwiftUI
import WidgetKit

@main struct BtdWidgets: WidgetBundle {
    var body: some Widget { TimerLiveActivity() }
}

struct TimerLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: TimerActivityAttributes.self) { context in
            LockScreenTimer(state: context.state)
                .padding(16)
                .activityBackgroundTint(Color.black.opacity(0.72))
                .activitySystemActionForegroundColor(.white)
                .widgetURL(TimerActivityLink.open)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Label(context.state.running ? "Timing" : "Paused", systemImage: context.state.running ? "timer" : "pause.fill")
                        .font(.caption).foregroundStyle(.secondary)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Elapsed(state: context.state).font(.title3.monospacedDigit().weight(.semibold))
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(context.state.title).font(.headline).lineLimit(1)
                        TimerButtons(state: context.state)
                    }
                }
            } compactLeading: {
                Image(systemName: context.state.running ? "timer" : "pause.fill").foregroundStyle(Color.accentColor)
            } compactTrailing: {
                Elapsed(state: context.state).monospacedDigit().frame(maxWidth: 56)
            } minimal: {
                Image(systemName: context.state.running ? "timer" : "pause.fill")
            }
            .widgetURL(TimerActivityLink.open)
        }
    }
}

private struct LockScreenTimer: View {
    let state: TimerActivityAttributes.ContentState
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(state.title).font(.headline).lineLimit(2)
                    Text(status).font(.caption).foregroundStyle(.secondary)
                }
                Spacer(minLength: 12)
                Elapsed(state: state).font(.title2.monospacedDigit().weight(.semibold))
            }
            TimerButtons(state: state)
        }
        .foregroundStyle(.white)
    }
    private var status: String {
        if state.running { return state.onThisDevice ? "Timing on this iPhone" : "Timing on another device" }
        return state.away ? "Paused while you were away" : "Paused"
    }
}

/// Counts up by itself while running; a paused timer shows its fixed total.
private struct Elapsed: View {
    let state: TimerActivityAttributes.ContentState
    var body: some View {
        if state.running, let start = state.countFrom {
            Text(timerInterval: start...Date.distantFuture, countsDown: false)
        } else {
            Text(Self.format(state.elapsed))
        }
    }
    static func format(_ seconds: TimeInterval) -> String {
        let total = Int(max(0, seconds))
        return total >= 3600 ? String(format: "%d:%02d:%02d", total / 3600, total / 60 % 60, total % 60)
            : String(format: "%d:%02d", total / 60, total % 60)
    }
}

private struct TimerButtons: View {
    let state: TimerActivityAttributes.ContentState
    var body: some View {
        HStack(spacing: 8) {
            if !state.running {
                Link(destination: TimerActivityLink.resume) { label("Resume", "play.fill") }
            }
            Link(destination: TimerActivityLink.stop) { label("Stop", "stop.fill") }
            Spacer()
        }
    }
    private func label(_ title: String, _ symbol: String) -> some View {
        Label(title, systemImage: symbol).font(.subheadline.weight(.medium))
            .padding(.horizontal, 12).padding(.vertical, 6)
            .background(.white.opacity(0.16), in: Capsule())
    }
}
