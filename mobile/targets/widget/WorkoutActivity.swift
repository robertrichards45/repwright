import ActivityKit
import SwiftUI
import WidgetKit

// Live Activity for an active BeyondRep workout: Lock Screen and Dynamic Island.
// The iPhone app (modules/beyondrep-live-activity) starts, updates and ends it. This attributes type must match the
// one in that module field for field; ActivityKit pairs them by name.
struct BeyondRepWorkoutAttributes: ActivityAttributes {
  public struct ContentState: Codable, Hashable {
    var exercise: String
    var detail: String        // "Set 2 of 4 · 185 lb × 8"
    var next: String
    var completed: Int
    var total: Int
    var restStart: Double?    // ms since 1970; the rest ring empties from restStart to restEnd
    var restEnd: Double?
    var done: Bool
  }
  var workoutId: String
  var workout: String
}

private func date(_ ms: Double?) -> Date? { ms.map { Date(timeIntervalSince1970: $0 / 1000) } }

private struct RestCountdown: View {
  let state: BeyondRepWorkoutAttributes.ContentState
  var body: some View {
    if let end = date(state.restEnd), end > Date() {
      let start = date(state.restStart) ?? Date()
      HStack(spacing: 6) {
        Image(systemName: "timer").foregroundStyle(crimson)
        Text("Rest").foregroundStyle(steel)
        Text(timerInterval: min(start, end)...end, countsDown: true).monospacedDigit().bold()
      }
    }
  }
}

private struct LockScreenView: View {
  let context: ActivityViewContext<BeyondRepWorkoutAttributes>
  var body: some View {
    let s = context.state
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        Text(context.attributes.workout).font(.caption).foregroundStyle(steel).lineLimit(1)
        Spacer()
        Text("\(s.completed)/\(s.total) sets").font(.caption).foregroundStyle(steel)
      }
      Text(s.done ? "All sets done" : s.exercise).font(.headline).foregroundStyle(.white).lineLimit(1)
      if !s.done { Text(s.detail).font(.subheadline).foregroundStyle(.white.opacity(0.85)).lineLimit(1) }
      ProgressView(value: Double(s.completed), total: Double(max(s.total, 1))).tint(crimson)
      HStack {
        RestCountdown(state: s).font(.subheadline)
        Spacer()
        if !s.next.isEmpty && !s.done { Text("Next: \(s.next)").font(.caption).foregroundStyle(steel).lineLimit(1) }
      }
    }
    .padding(14)
  }
}

struct WorkoutLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: BeyondRepWorkoutAttributes.self) { context in
      LockScreenView(context: context)
        .activityBackgroundTint(forged)
        .activitySystemActionForegroundColor(.white)
        .widgetURL(URL(string: "repwright://today"))
    } dynamicIsland: { context in
      let s = context.state
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          Text("\(s.completed)/\(s.total)").font(.headline).foregroundStyle(crimson)
        }
        DynamicIslandExpandedRegion(.trailing) {
          if let end = date(s.restEnd), end > Date() {
            Text(timerInterval: Date()...end, countsDown: true).monospacedDigit().frame(width: 56)
          }
        }
        DynamicIslandExpandedRegion(.center) {
          Text(s.done ? "All sets done" : s.exercise).font(.headline).lineLimit(1)
        }
        DynamicIslandExpandedRegion(.bottom) {
          if !s.done { Text(s.detail).font(.subheadline).foregroundStyle(steel).lineLimit(1) }
        }
      } compactLeading: {
        Image(systemName: "dumbbell.fill").foregroundStyle(crimson)
      } compactTrailing: {
        if let end = date(s.restEnd), end > Date() {
          Text(timerInterval: Date()...end, countsDown: true).monospacedDigit().frame(maxWidth: 44)
        } else {
          Text("\(s.completed)/\(s.total)").monospacedDigit()
        }
      } minimal: {
        Image(systemName: "dumbbell.fill").foregroundStyle(crimson)
      }
      .widgetURL(URL(string: "repwright://today"))
      .keylineTint(crimson)
    }
  }
}
