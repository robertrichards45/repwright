import SwiftUI
import WidgetKit

// The iPhone app writes a small JSON summary to the shared App Group under "today".
// Fields are optional so an older summary never breaks the widget.
struct TodaySummary: Codable {
  var name: String?
  var when: String?
  var minutes: Int?
  var exercises: Int?
  var done: Int?
  var planned: Int?
  var active: Bool?
  var updated: Double?
}

let appGroup = "group.com.robert.repwright"
let crimson = Color(red: 210 / 255, green: 15 / 255, blue: 42 / 255)
let steel = Color(red: 201 / 255, green: 205 / 255, blue: 211 / 255)
let forged = Color(red: 11 / 255, green: 11 / 255, blue: 12 / 255)

func loadSummary() -> TodaySummary? {
  guard let text = UserDefaults(suiteName: appGroup)?.string(forKey: "today"),
        let data = text.data(using: .utf8) else { return nil }
  return try? JSONDecoder().decode(TodaySummary.self, from: data)
}

struct TodayEntry: TimelineEntry {
  let date: Date
  let summary: TodaySummary?
}

struct TodayProvider: TimelineProvider {
  func placeholder(in context: Context) -> TodayEntry {
    TodayEntry(date: Date(), summary: TodaySummary(name: "Today's workout", when: "Today", minutes: 45, exercises: 8, done: 0, planned: 4, active: false))
  }
  func getSnapshot(in context: Context, completion: @escaping (TodayEntry) -> Void) {
    completion(TodayEntry(date: Date(), summary: nil))
  }
  func getTimeline(in context: Context, completion: @escaping (Timeline<TodayEntry>) -> Void) {
    // The app reloads the widget whenever its data changes; refresh hourly as a fallback.
    let next = Calendar.current.date(byAdding: .hour, value: 1, to: Date()) ?? Date().addingTimeInterval(3600)
    completion(Timeline(entries: [TodayEntry(date: Date(), summary: nil)], policy: .after(next)))
  }
}

struct ProgressRing: View {
  let done: Int
  let planned: Int
  var lineWidth: CGFloat = 6
  var body: some View {
    let fraction = planned > 0 ? min(1, Double(done) / Double(planned)) : 0
    ZStack {
      Circle().stroke(steel.opacity(0.25), lineWidth: lineWidth)
      Circle().trim(from: 0, to: fraction).stroke(crimson, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round)).rotationEffect(.degrees(-90))
      Text("\(done)/\(planned)").font(.system(size: 12, weight: .bold)).minimumScaleFactor(0.6)
    }
  }
}

struct TodayWidgetView: View {
  @Environment(\.widgetFamily) var family
  let entry: TodayEntry

  var title: String { entry.summary?.name ?? "Open BeyondRep" }
  var subtitle: String {
    guard let s = entry.summary else { return "Open the app to load your plan" }
    if s.active == true { return "Workout in progress" }
    var parts: [String] = []
    if let when = s.when { parts.append(when) }
    if let m = s.minutes, m > 0 { parts.append("\(m) min") }
    if let e = s.exercises, e > 0 { parts.append("\(e) exercises") }
    return parts.joined(separator: " · ")
  }

  var body: some View {
    switch family {
    case .accessoryCircular:
      ProgressRing(done: entry.summary?.done ?? 0, planned: entry.summary?.planned ?? 0, lineWidth: 4)
    case .accessoryRectangular:
      VStack(alignment: .leading, spacing: 2) {
        Text(entry.summary?.active == true ? "IN PROGRESS" : (entry.summary?.when ?? "BEYONDREP").uppercased()).font(.caption2).bold()
        Text(title).font(.headline).lineLimit(1)
        Text(subtitle).font(.caption2).lineLimit(1)
      }
    case .systemMedium:
      HStack(spacing: 14) {
        details
        Spacer(minLength: 0)
        VStack(spacing: 4) {
          ProgressRing(done: entry.summary?.done ?? 0, planned: entry.summary?.planned ?? 0).frame(width: 64, height: 64)
          Text("This week").font(.caption2).foregroundColor(steel)
        }
      }
    default:
      details
    }
  }

  var details: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(spacing: 4) {
        Image(systemName: "dumbbell.fill").foregroundColor(crimson)
        Text(entry.summary?.active == true ? "IN PROGRESS" : (entry.summary?.when ?? "TODAY").uppercased()).font(.caption2).bold().foregroundColor(crimson)
      }
      Text(title).font(.system(size: 17, weight: .bold)).foregroundColor(.white).lineLimit(2).minimumScaleFactor(0.8)
      Text(subtitle).font(.caption).foregroundColor(steel).lineLimit(2)
      Spacer(minLength: 0)
      HStack(spacing: 4) {
        Image(systemName: entry.summary?.active == true ? "play.circle.fill" : "play.fill")
        Text(entry.summary?.active == true ? "Resume" : "Start")
      }
      .font(.caption.bold()).foregroundColor(.white)
      .padding(.horizontal, 10).padding(.vertical, 5)
      .background(Capsule().fill(crimson))
    }
  }
}

// First release is a Home Screen shortcut. Keep titles and workout
// progress out of the widget until their visibility is deliberately enabled.
struct WorkoutShortcutView: View {
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Label("BEYONDREP", systemImage: "figure.strengthtraining.traditional")
        .font(.caption.weight(.bold)).foregroundStyle(crimson)
      Spacer(minLength: 0)
      Text("Open workout").font(.headline).foregroundStyle(steel)
      Text("Today or in progress").font(.caption).foregroundStyle(steel)
    }
    .padding(12)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
  }
}

struct TodayWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "BeyondRepToday", provider: TodayProvider()) { _ in
      WorkoutShortcutView()
        .widgetURL(URL(string: "repwright://workout"))
        .containerBackground(for: .widget) { forged }
    }
    .configurationDisplayName("BeyondRep Workout")
    .description("Open today's workout or return to one in progress.")
    .supportedFamilies([.systemSmall, .systemMedium])
  }
}
