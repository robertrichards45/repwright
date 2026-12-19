import SwiftUI
import WidgetKit

// Reads what the watch app saved from the phone (App Group key "watchPayload"). Display only.
struct ComplicationToday: Codable { var name: String?; var when: String?; var done: Int?; var planned: Int? }
struct ComplicationLive: Codable { var exercise: String?; var set: Int?; var sets: Int?; var restEnd: Double?; var completed: Int?; var total: Int? }
struct ComplicationPayload: Codable { var today: ComplicationToday?; var live: ComplicationLive?; var updated: Double? }

struct ComplicationEntry: TimelineEntry {
  let date: Date
  let payload: ComplicationPayload?
}

private let crimson = Color(red: 0.82, green: 0.06, blue: 0.16)
private let ember = Color(red: 1.0, green: 0.36, blue: 0.24)

func loadComplicationPayload() -> ComplicationPayload? {
  guard let data = UserDefaults(suiteName: "group.com.robert.repwright")?.data(forKey: "watchPayload") else { return nil }
  return try? JSONDecoder().decode(ComplicationPayload.self, from: data)
}

struct ComplicationProvider: TimelineProvider {
  func placeholder(in context: Context) -> ComplicationEntry {
    ComplicationEntry(date: .now, payload: ComplicationPayload(today: ComplicationToday(name: "Upper A", when: "Today", done: 2, planned: 4), live: nil, updated: nil))
  }
  func getSnapshot(in context: Context, completion: @escaping (ComplicationEntry) -> Void) {
    completion(ComplicationEntry(date: .now, payload: loadComplicationPayload() ?? placeholder(in: context).payload))
  }
  func getTimeline(in context: Context, completion: @escaping (Timeline<ComplicationEntry>) -> Void) {
    let payload = loadComplicationPayload()
    var entries = [ComplicationEntry(date: .now, payload: payload)]
    // When a rest ends, show the set again without the countdown.
    if let end = payload?.live?.restEnd, end / 1000 > Date().timeIntervalSince1970 {
      entries.append(ComplicationEntry(date: Date(timeIntervalSince1970: end / 1000 + 1), payload: payload))
    }
    completion(Timeline(entries: entries, policy: .after(Date().addingTimeInterval(3600))))
  }
}

struct ComplicationView: View {
  @Environment(\.widgetFamily) var family
  let entry: ComplicationEntry

  // A workout older than three hours is treated as over (the phone may have been closed mid-workout).
  private var live: ComplicationLive? {
    guard let live = entry.payload?.live, live.exercise != nil else { return nil }
    if let updated = entry.payload?.updated, Date().timeIntervalSince1970 - updated / 1000 > 3 * 3600 { return nil }
    return live
  }
  private var restEnd: Date? {
    guard let end = live?.restEnd, end / 1000 > entry.date.timeIntervalSince1970 else { return nil }
    return Date(timeIntervalSince1970: end / 1000)
  }
  private var weekFraction: Double {
    let done = Double(entry.payload?.today?.done ?? 0), planned = Double(entry.payload?.today?.planned ?? 0)
    return planned > 0 ? min(1, done / planned) : (done > 0 ? 1 : 0)
  }

  var body: some View {
    switch family {
    case .accessoryCircular: circular
    case .accessoryRectangular: rectangular
    case .accessoryInline: inline
    default: corner
    }
  }

  @ViewBuilder var circular: some View {
    if let end = restEnd {
      ZStack {
        AccessoryWidgetBackground()
        VStack(spacing: 0) {
          Text("REST").font(.system(size: 8, weight: .heavy, design: .rounded)).foregroundStyle(ember)
          Text(timerInterval: entry.date...end, countsDown: true)
            .font(.system(size: 13, weight: .bold, design: .rounded)).monospacedDigit().multilineTextAlignment(.center)
        }
      }
    } else if let live, let set = live.set, let sets = live.sets {
      Gauge(value: Double(set - 1), in: 0...Double(max(sets, 1))) {
        Image(systemName: "dumbbell.fill")
      } currentValueLabel: {
        Text("\(set)/\(sets)").font(.system(size: 13, weight: .bold, design: .rounded))
      }
      .gaugeStyle(.accessoryCircular).tint(crimson)
    } else {
      Gauge(value: weekFraction) {
        Image(systemName: "figure.strengthtraining.traditional")
      } currentValueLabel: {
        let done = entry.payload?.today?.done ?? 0, planned = entry.payload?.today?.planned ?? 0
        Text(planned > 0 ? "\(done)/\(planned)" : "\(done)").font(.system(size: 13, weight: .bold, design: .rounded))
      }
      .gaugeStyle(.accessoryCircularCapacity).tint(crimson)
    }
  }

  @ViewBuilder var rectangular: some View {
    VStack(alignment: .leading, spacing: 1) {
      if let live {
        Text(live.exercise ?? "Workout").font(.system(.headline, design: .rounded)).lineLimit(1).widgetAccentable()
        if let end = restEnd {
          HStack(spacing: 3) {
            Text("Rest").foregroundStyle(.secondary)
            Text(timerInterval: entry.date...end, countsDown: true).monospacedDigit()
          }.font(.system(.body, design: .rounded))
        } else if let set = live.set, let sets = live.sets {
          Text("Set \(set) of \(sets)").font(.system(.body, design: .rounded))
        } else {
          Text("All sets done").font(.system(.body, design: .rounded))
        }
        if let c = live.completed, let t = live.total, t > 0 {
          ProgressView(value: Double(min(c, t)), total: Double(t)).tint(crimson)
        }
      } else if let today = entry.payload?.today {
        Text((today.when ?? "Today").uppercased()).font(.system(size: 11, weight: .heavy, design: .rounded)).foregroundStyle(ember)
        Text(today.name ?? "No workout").font(.system(.headline, design: .rounded)).lineLimit(1).widgetAccentable()
        if let planned = today.planned, planned > 0 {
          Text("Week \(today.done ?? 0) of \(planned)").font(.system(.caption, design: .rounded)).foregroundStyle(.secondary)
        }
      } else {
        Text("BeyondRep").font(.system(.headline, design: .rounded)).widgetAccentable()
        Text("Open on your iPhone").font(.caption).foregroundStyle(.secondary)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  @ViewBuilder var inline: some View {
    if let end = restEnd {
      Text("Rest \(Text(timerInterval: entry.date...end, countsDown: true))")
    } else if let live, let set = live.set, let sets = live.sets {
      Text("\(live.exercise ?? "Set") \(set)/\(sets)")
    } else if let today = entry.payload?.today {
      Text("\(today.name ?? "Workout") · \(today.when ?? "Today")")
    } else {
      Text("BeyondRep")
    }
  }

  @ViewBuilder var corner: some View {
    Image(systemName: "figure.strengthtraining.traditional")
      .font(.system(size: 20, weight: .semibold))
      .widgetLabel {
        Gauge(value: weekFraction) { Text("Week") }.tint(crimson)
      }
  }
}

@main
struct BeyondRepComplication: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "BeyondRepComplication", provider: ComplicationProvider()) { entry in
      ComplicationView(entry: entry).containerBackground(.clear, for: .widget)
    }
    .configurationDisplayName("BeyondRep")
    .description("Your next workout, the current set and your rest countdown.")
    .supportedFamilies([.accessoryCircular, .accessoryRectangular, .accessoryInline, .accessoryCorner])
  }
}
