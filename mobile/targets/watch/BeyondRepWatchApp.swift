import SwiftUI
import WatchConnectivity

// What the phone sends (application context, key "payload", a JSON string). Read-only on the watch:
// the phone stays the single place where workouts are logged and saved.
struct WatchToday: Codable {
  var name: String?
  var when: String?
  var minutes: Int?
  var exercises: Int?
  var done: Int?
  var planned: Int?
  var active: Bool?
}

struct WatchLive: Codable {
  var workout: String?
  var exercise: String?
  var set: Int?
  var sets: Int?
  var target: String?
  var restEnd: Double?
  var next: String?
  var completed: Int?
  var total: Int?
}

struct WatchPayload: Codable {
  var today: WatchToday?
  var live: WatchLive?
  var updated: Double?
}

final class PhoneLink: NSObject, ObservableObject, WCSessionDelegate {
  @Published var payload: WatchPayload?
  private let key = "beyondrep.payload"

  override init() {
    super.init()
    if let data = UserDefaults.standard.data(forKey: key), let saved = try? JSONDecoder().decode(WatchPayload.self, from: data) {
      payload = saved
    }
    if WCSession.isSupported() {
      let session = WCSession.default
      session.delegate = self
      session.activate()
    }
  }

  private func apply(_ context: [String: Any]) {
    guard let text = context["payload"] as? String, text.count <= 4000, let data = text.data(using: .utf8),
          let next = try? JSONDecoder().decode(WatchPayload.self, from: data) else { return }
    UserDefaults.standard.set(data, forKey: key)
    DispatchQueue.main.async { self.payload = next }
  }

  func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
    if activationState == .activated && !session.receivedApplicationContext.isEmpty { apply(session.receivedApplicationContext) }
  }

  func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
    apply(applicationContext)
  }
}

@main
struct BeyondRepWatchApp: App {
  @StateObject private var link = PhoneLink()
  var body: some Scene {
    WindowGroup {
      ContentView().environmentObject(link)
    }
  }
}

struct ProgressRing: View {
  let done: Int
  let planned: Int
  var body: some View {
    let fraction = planned > 0 ? min(1, Double(done) / Double(planned)) : 0
    ZStack {
      Circle().stroke(Color.white.opacity(0.15), lineWidth: 6)
      Circle().trim(from: 0, to: fraction).stroke(Color.accentColor, style: StrokeStyle(lineWidth: 6, lineCap: .round)).rotationEffect(.degrees(-90))
      Text(planned > 0 ? "\(done)/\(planned)" : "\(done)").font(.system(size: 14, weight: .bold, design: .rounded))
    }
    .frame(width: 46, height: 46)
    .accessibilityLabel(planned > 0 ? "\(done) of \(planned) workouts this week" : "\(done) workouts this week")
  }
}

struct ContentView: View {
  @EnvironmentObject var link: PhoneLink

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 8) {
        if let live = link.payload?.live, live.exercise != nil {
          LiveView(live: live)
        } else if let today = link.payload?.today {
          TodayView(today: today)
        } else {
          Text("BeyondRep").font(.headline).foregroundColor(.accentColor)
          Text("Open BeyondRep on your iPhone to send today's workout to your watch.").font(.footnote).foregroundColor(.secondary)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }
}

struct TodayView: View {
  let today: WatchToday
  var body: some View {
    Text((today.when ?? "Today").uppercased()).font(.caption2).foregroundColor(.accentColor)
    Text(today.name ?? "No workout").font(.headline).lineLimit(2)
    HStack(spacing: 10) {
      ProgressRing(done: today.done ?? 0, planned: today.planned ?? 0)
      VStack(alignment: .leading, spacing: 2) {
        if let minutes = today.minutes { Text("About \(minutes) min").font(.footnote) }
        if let count = today.exercises { Text("\(count) exercises").font(.footnote).foregroundColor(.secondary) }
      }
    }
    Text("Start and log your workout on your iPhone.").font(.caption2).foregroundColor(.secondary)
  }
}

struct LiveView: View {
  let live: WatchLive
  var body: some View {
    Text((live.workout ?? "Workout").uppercased()).font(.caption2).foregroundColor(.accentColor).lineLimit(1)
    Text(live.exercise ?? "").font(.headline).lineLimit(2)
    if let set = live.set, let sets = live.sets { Text("Set \(set) of \(sets)").font(.body.weight(.semibold)) }
    if let target = live.target, !target.isEmpty { Text(target).font(.footnote) }
    if let end = live.restEnd, end / 1000 > Date().timeIntervalSince1970 {
      HStack(spacing: 4) {
        Text("Rest").font(.footnote).foregroundColor(.secondary)
        Text(timerInterval: Date()...Date(timeIntervalSince1970: end / 1000), countsDown: true).font(.system(.title3, design: .rounded).monospacedDigit()).foregroundColor(.accentColor)
      }
    }
    if let next = live.next, !next.isEmpty { Text("Next: \(next)").font(.caption2).foregroundColor(.secondary).lineLimit(1) }
    if let completed = live.completed, let total = live.total, total > 0 {
      ProgressView(value: Double(min(completed, total)), total: Double(total)).tint(.accentColor)
      Text("\(completed) of \(total) sets done").font(.caption2).foregroundColor(.secondary)
    }
  }
}
