import SwiftUI
import WatchConnectivity
import WatchKit
import WidgetKit
import AVFoundation
import UserNotifications

// MARK: - Data from the phone
// Application context, key "payload", a JSON string. Read-only on the watch:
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
  var restStart: Double?
  var key: String?
  var canLog: Bool?
  var next: String?
  var completed: Int?
  var total: Int?
  var workoutId: String?
  var controlKey: String?
  var canDefer: Bool?
  var paused: Bool?
  var kind: String?
  // Cardio interval clock state. The Watch only needs the current phase and
  // end time; the iPhone remains the durable source of truth for each round.
  var phase: String?
  var phaseStart: Double?
  var phaseEnd: Double?
  var round: Int?
  var rounds: Int?
  // Structured values of the current set (newer iPhone builds): shown weight and unit, planned reps, rest after it.
  var w: Double?
  var u: String?
  var r: Int?
  var rest: Int?
  // The sets after this one, in the order the iPhone expects them, up to the first one the watch can't log.
  var upcoming: [WatchUpcoming]?
}

struct WatchUpcoming: Codable {
  var key: String?
  var ex: String?
  var set: Int?
  var sets: Int?
  var w: Double?
  var u: String?
  var r: Int?
  var rest: Int?
  var canLog: Bool?
}

// One set as the watch shows it, from the iPhone's current set or its look-ahead.
struct ShownSet: Equatable {
  let key: String?
  let exercise: String
  let set: Int
  let sets: Int
  let w: Double?
  let u: String?
  let r: Int?
  let rest: Int
  let canLog: Bool
}

// A set logged on the watch that the iPhone hasn't confirmed yet. Saved on the watch, so a relaunch keeps it.
struct PendingSet: Codable, Equatable {
  let actionId: String
  let key: String
  let workoutId: String
  let exercise: String
  let at: Double
  var received: Bool
  var restStart: Double?
  var restEnd: Double?
}

// What the live screens show: the iPhone's workout with the watch's own unconfirmed sets applied on top.
struct LiveState {
  let live: WatchLive
  let current: ShownSet?
  let nextExercise: String?
  let restStart: Date?
  let restEnd: Date?
  let restIsLocal: Bool
  let phaseStart: Date?
  let phaseEnd: Date?
  let phase: String?
  let round: Int?
  let rounds: Int?
  let pending: Int
  let unreceived: Int
  let completed: Int
  let total: Int
  // The watch has moved past the set the iPhone last reported, so iPhone-bound controls (skip, next) would be stale.
  let advanced: Bool
}

func formatWeight(_ value: Double) -> String {
  value.truncatingRemainder(dividingBy: 1) == 0 ? String(Int(value)) : String(format: "%.1f", value)
}

struct WatchPayload: Codable {
  var rev: Int?
  var today: WatchToday?
  // Short plan summary from the iPhone, sent with Coach questions so they're answered while the iPhone app sleeps.
  var brief: String?
  var live: WatchLive?
  var updated: Double?
  // The person saves finished workouts to Apple Health: a watch workout session then saves the workout itself.
  var healthSave: Bool?
  // Today has a planned workout that can be started from the watch.
  var canStart: Bool?
  var endedWorkoutId: String?
  var ackActionId: String?
  var ackStatus: String?
  var ackMessage: String?
  // Receipts for the last several watch actions: queued sets are applied together when the iPhone opens BeyondRep.
  var acks: [[String]]?
}

final class PhoneLink: NSObject, ObservableObject, WCSessionDelegate {
  static let shared = PhoneLink()
  @Published var payload: WatchPayload?
  @Published var notice: String?
  @Published private(set) var phoneReachable = false
  // Sets logged on the watch, oldest first, until the iPhone confirms each one. The watch moves on to the next set
  // right away, so a locked or distant iPhone never blocks the workout on the wrist.
  @Published private(set) var pendingSets: [PendingSet] = []
  // A weight change carries to the remaining sets of that exercise (exercise name -> change from the planned weight).
  @Published private(set) var weightCarry: [String: Double] = [:]
  // Bumped when a rest ends, so the live screen switches from the countdown back to the set.
  @Published private(set) var restTick = 0
  @Published private(set) var lastPayloadAt: Date?
  private var controlActionID: String?
  private var restWork: DispatchWorkItem?
  private var notificationsAsked = false
  private let key = "beyondrep.payload"
  private let pendingKey = "beyondrep.pendingSets"

  override init() {
    super.init()
    if let data = UserDefaults.standard.data(forKey: key), let saved = try? JSONDecoder().decode(WatchPayload.self, from: data) {
      payload = saved
    }
    if let data = UserDefaults.standard.data(forKey: pendingKey), let saved = try? JSONDecoder().decode([PendingSet].self, from: data) {
      // Nothing older than six hours: that workout is long over.
      let cutoff = Date().timeIntervalSince1970 * 1000 - 6 * 3600_000
      pendingSets = saved.filter { $0.at > cutoff }
    }
    if WCSession.isSupported() {
      let session = WCSession.default
      session.delegate = self
      session.activate()
      phoneReachable = session.isReachable
    }
  }

  var connectionLabel: String {
    guard WCSession.isSupported() else { return "WatchConnectivity unavailable" }
    switch WCSession.default.activationState {
    case .activated: return phoneReachable ? "iPhone connected" : "iPhone not in range"
    case .inactive: return "Connecting to iPhone…"
    case .notActivated: return "Open BeyondRep on iPhone"
    @unknown default: return "Checking iPhone connection…"
    }
  }

  private func apply(_ context: [String: Any]) {
    guard let text = context["payload"] as? String, text.count <= 16384, let data = text.data(using: .utf8),
          let next = try? JSONDecoder().decode(WatchPayload.self, from: data) else { return }
    // Both application context and delayed complications enter here. Compare
    // and commit on the same queue so two arrivals cannot both pass the fence.
    DispatchQueue.main.async { self.applyOnMain(next, data: data) }
  }

  private func applyOnMain(_ next: WatchPayload, data: Data) {
    if let prevRev = payload?.rev, let nextRev = next.rev, nextRev < prevRev { return }
    UserDefaults.standard.set(data, forKey: key)
    withAnimation(.easeInOut(duration: 0.3)) { self.payload = next }
    lastPayloadAt = Date(timeIntervalSince1970: (next.updated ?? Date().timeIntervalSince1970 * 1000) / 1000)
    if let id = next.ackActionId, let status = next.ackStatus, id == controlActionID,
       ["applied", "duplicate", "rejected"].contains(status) {
      controlActionID = nil
      if status == "rejected" {
        notice = next.ackMessage ?? "Not applied. Check your iPhone."
        WKInterfaceDevice.current().play(.failure)
      } else {
        notice = nil
        WKInterfaceDevice.current().play(.success)
      }
    }
    reconcilePending(with: next)
    if next.live != nil && self.notice?.hasPrefix("Starting") == true { self.notice = nil }
    // Keep the watch workout session in step with the phone's workout.
    Task { @MainActor in
      let tracker = WorkoutTracker.shared
      if let id = next.live?.workoutId {
        if tracker.running { tracker.adopt(id) }
        else if WorkoutTracker.enabled { await tracker.start(workoutId: id, activityType: next.live?.kind) }
        if next.live?.paused == true { tracker.pause() }
        else { tracker.resume() }
      } else if tracker.running && tracker.workoutId != nil && (next.endedWorkoutId == tracker.workoutId || next.today?.active != true) {
        await tracker.end(save: next.healthSave == true)
      }
      if tracker.waitingTooLong { await tracker.end(save: false) }
    }
  }

  // Heart-rate samples travel in a small durable batch. This avoids dropping
  // readings when the iPhone is locked or briefly out of range while keeping
  // the Watch UI and radio work light.
  func sendHeartRateBatch(_ samples: [[String: Any]], workoutId: String?) {
    guard !samples.isEmpty, WCSession.default.activationState == .activated else { return }
    let message: [String: Any] = ["action": "hrBatch", "key": workoutId ?? "", "workoutId": workoutId ?? "", "samples": samples]
    if WCSession.default.isReachable {
      WCSession.default.sendMessage(message, replyHandler: nil) { _ in
        WCSession.default.transferUserInfo(message)
      }
    } else {
      WCSession.default.transferUserInfo(message)
    }
  }

  // Whether the watch saved the workout to Apple Health; guaranteed delivery so the phone knows to skip (or make)
  // its own save.
  func sendWorkoutEnded(id: String, saved: Bool) {
    guard WCSession.default.activationState == .activated else { return }
    WCSession.default.transferUserInfo(["action": "workoutEnded", "key": id, "saved": saved, "at": Date().timeIntervalSince1970 * 1000])
  }

  // The phone saves the workout first. A confirmed workout summary, not
  // this tap, starts the Watch's bound HealthKit session.
  func startWorkout() {
    guard controlActionID == nil else { return }
    guard WCSession.isSupported(), WCSession.default.activationState == .activated,
          WCSession.default.isReachable else {
      notice = "Open BeyondRep on your iPhone to start."
      return
    }
    let actionId = UUID().uuidString
    controlActionID = actionId
    notice = "Starting on your iPhone…"
    let message: [String: Any] = ["action": "startWorkout", "key": "today",
                                  "actionId": actionId, "at": Date().timeIntervalSince1970 * 1000]
    let unavailable = {
      DispatchQueue.main.async {
        guard self.controlActionID == actionId else { return }
        self.controlActionID = nil
        self.notice = "Could not confirm the start. Check your iPhone."
      }
    }
    WCSession.default.sendMessage(message, replyHandler: { reply in
      if reply["received"] as? Bool != true { unavailable() }
    }, errorHandler: { _ in unavailable() })
    DispatchQueue.main.asyncAfter(deadline: .now() + 15) { unavailable() }
  }

  // Log the set the watch is showing. The watch saves it, moves on to the next set and starts the rest right away;
  // the iPhone applies it (checking it is still that exact set) live, or later in order if it is locked or away.
  func logSet(_ shown: ShownSet, repDelta: Int = 0, weightDelta: Double = 0) {
    guard shown.canLog, let setKey = shown.key, let workoutId = payload?.live?.workoutId, !workoutId.isEmpty,
          !pendingSets.contains(where: { $0.key == setKey }) else { return }
    guard WCSession.isSupported(), WCSession.default.activationState == .activated else {
      notice = "Couldn't reach your iPhone. Log it there."
      WKInterfaceDevice.current().play(.failure)
      return
    }
    let now = Date().timeIntervalSince1970 * 1000
    let actionId = UUID().uuidString
    var pending = PendingSet(actionId: actionId, key: setKey, workoutId: workoutId, exercise: shown.exercise, at: now, received: false)
    if shown.rest > 0 { pending.restStart = now; pending.restEnd = now + Double(shown.rest) * 1000 }
    pendingSets.append(pending)
    if weightDelta != 0 { weightCarry[shown.exercise] = weightDelta } else { weightCarry.removeValue(forKey: shown.exercise) }
    savePending()
    notice = nil
    WKInterfaceDevice.current().play(.success)
    var msg: [String: Any] = ["action": "logSet", "key": setKey, "actionId": actionId, "at": now]
    if repDelta != 0 { msg["repDelta"] = repDelta }
    if weightDelta != 0 { msg["weightDelta"] = weightDelta }
    let message = msg
    if WCSession.default.isReachable {
      // The reply only says the iPhone has the tap saved; the set itself is confirmed by the next update.
      // Anything else goes to the guaranteed queue (the iPhone ignores a repeat of the same actionId).
      WCSession.default.sendMessage(message, replyHandler: { reply in
        if reply["received"] as? Bool == true { DispatchQueue.main.async { self.markReceived(actionId) } }
        else { WCSession.default.transferUserInfo(message) }
      }, errorHandler: { _ in WCSession.default.transferUserInfo(message) })
    } else {
      WCSession.default.transferUserInfo(message)
    }
    scheduleRestAlerts()
    publishToFace()
  }

  private func markReceived(_ actionId: String) {
    guard let i = pendingSets.firstIndex(where: { $0.actionId == actionId }) else { return }
    pendingSets[i].received = true
    savePending()
  }

  private func savePending() {
    if let data = try? JSONEncoder().encode(pendingSets) { UserDefaults.standard.set(data, forKey: pendingKey) }
  }

  // Each iPhone update settles the watch's own sets: a receipt (applied, already logged, or not added), or the
  // iPhone has moved past that set or that workout. A set the iPhone refused is no longer shown as done.
  private func reconcilePending(with next: WatchPayload) {
    var receipts: [String: String] = [:]
    for ack in next.acks ?? [] where ack.count == 2 { receipts[ack[0]] = ack[1] }
    if let id = next.ackActionId, let status = next.ackStatus { receipts[id] = status }
    let live = next.live
    let keys = Set(([live?.key] + (live?.upcoming ?? []).map { $0.key }).compactMap { $0 })
    var refused: String?
    let before = pendingSets
    pendingSets.removeAll { p in
      if let status = receipts[p.actionId] {
        if status == "rejected" && refused == nil {
          refused = (next.ackActionId == p.actionId ? next.ackMessage : nil) ?? "A set from your Watch wasn't added. Check your iPhone."
        }
        return true
      }
      return live?.workoutId != p.workoutId || !keys.contains(p.key)
    }
    if live?.workoutId == nil { weightCarry = [:] }
    if pendingSets != before { savePending() }
    if let refused {
      notice = refused
      WKInterfaceDevice.current().play(.failure)
    }
    scheduleRestAlerts()
    publishToFace()
  }

  // The live screens: the iPhone's workout with the watch's unconfirmed sets applied on top.
  func liveState() -> LiveState? {
    guard let live = payload?.live, live.exercise != nil else { return nil }
    let pend = pendingSets.filter { $0.workoutId == live.workoutId }
    let logged = Set(pend.map(\.key))
    var entries: [ShownSet] = []
    if let set = live.set {
      entries.append(ShownSet(key: live.key, exercise: live.exercise ?? "", set: set, sets: live.sets ?? set,
                              w: live.w, u: live.u, r: live.r, rest: live.rest ?? 0, canLog: live.canLog == true && live.key != nil))
    }
    for u in live.upcoming ?? [] {
      guard let ex = u.ex, let set = u.set else { continue }
      entries.append(ShownSet(key: u.key, exercise: ex, set: set, sets: u.sets ?? set, w: u.w, u: u.u, r: u.r,
                              rest: u.rest ?? 0, canLog: u.canLog == true && u.key != nil))
    }
    let remaining = Array(entries.drop { entry in entry.key.map { logged.contains($0) } ?? false })
    let current = remaining.first
    let advanced = !pend.isEmpty && current?.key != live.key
    let nextExercise: String? = {
      guard let current else { return nil }
      if let other = remaining.dropFirst().first(where: { $0.exercise != current.exercise }) { return other.exercise }
      return advanced ? nil : (live.next?.isEmpty == false ? live.next : nil)
    }()
    var restStart: Date?, restEnd: Date?, local = false
    if let last = pend.max(by: { $0.at < $1.at }) {
      if let end = last.restEnd { restEnd = Date(timeIntervalSince1970: end / 1000); restStart = last.restStart.map { Date(timeIntervalSince1970: $0 / 1000) }; local = true }
    } else if let end = live.restEnd {
      restEnd = Date(timeIntervalSince1970: end / 1000)
      restStart = Date(timeIntervalSince1970: (live.restStart ?? (end - 90_000)) / 1000)
    }
    let phase = live.phase == "work" || live.phase == "recovery" ? live.phase : nil
    let phaseEnd = phase.flatMap { _ in live.phaseEnd }.map { Date(timeIntervalSince1970: $0 / 1000) }
    let phaseStart = phase.flatMap { _ in live.phaseStart }.map { Date(timeIntervalSince1970: $0 / 1000) }
    return LiveState(live: live, current: current, nextExercise: nextExercise, restStart: restStart, restEnd: restEnd,
                     restIsLocal: local, phaseStart: phaseStart, phaseEnd: phaseEnd, phase: phase,
                     round: live.round, rounds: live.rounds,
                     pending: pend.count, unreceived: pend.filter { !$0.received }.count,
                     completed: (live.completed ?? 0) + pend.count, total: live.total ?? 0, advanced: advanced)
  }

  // Skip a rest the watch started itself (no iPhone round trip needed).
  func skipLocalRest() {
    guard let workoutId = payload?.live?.workoutId,
          let i = pendingSets.lastIndex(where: { $0.workoutId == workoutId }) else { return }
    pendingSets[i].restEnd = Date().timeIntervalSince1970 * 1000
    savePending()
    WKInterfaceDevice.current().play(.click)
    scheduleRestAlerts()
    restTick &+= 1
  }

  // What Coach is told about the wrist: the set the watch shows (with a carried weight change), rest, progress.
  func voiceState(coach: String?) -> [String: Any] {
    var s: [String: Any] = ["canStart": payload?.canStart == true]
    if let coach { s["coach"] = coach }
    if let today = payload?.today?.name { s["today"] = today }
    if let brief = payload?.brief, !brief.isEmpty { s["brief"] = brief }
    guard let state = liveState() else { s["active"] = false; return s }
    s["active"] = true
    s["paused"] = state.live.paused == true
    s["completed"] = state.completed
    s["total"] = state.total
    if let workout = state.live.workout { s["workout"] = workout }
    if let c = state.current {
      s["exercise"] = c.exercise; s["set"] = c.set; s["sets"] = c.sets; s["canLog"] = c.canLog
      if let r = c.r { s["reps"] = r }
      if let w = c.w { s["weight"] = w + (weightCarry[c.exercise] ?? 0); s["unit"] = c.u ?? "lb" }
    }
    if let end = state.phaseEnd, end.timeIntervalSinceNow > 0 {
      s["phase"] = state.phase ?? "work"
      s["phaseLeft"] = Int(end.timeIntervalSinceNow.rounded())
      if let round = state.round { s["round"] = round }
      if let rounds = state.rounds { s["rounds"] = rounds }
    } else if let end = state.restEnd, end.timeIntervalSinceNow > 0 { s["restLeft"] = Int(end.timeIntervalSinceNow.rounded()) }
    if let next = state.nextExercise { s["next"] = next }
    return s
  }

  // Carry out what Coach understood, checked against the set on the wrist, and say what really happened.
  func performVoice(_ action: [String: Any]) -> VoiceResult {
    let type = action["type"] as? String ?? "none"
    switch type {
    case "log_set":
      guard let state = liveState(), let c = state.current, c.canLog, let r = c.r else {
        return VoiceResult(text: "Log this one on your iPhone.", failed: true)
      }
      let reps = (action["reps"] as? NSNumber)?.intValue ?? r
      var weightDelta = weightCarry[c.exercise] ?? 0
      if let said = (action["weight"] as? NSNumber)?.doubleValue {
        guard let planned = c.w else { return VoiceResult(text: "Add the weight on your iPhone. From the watch I can log reps only.", failed: true) }
        weightDelta = said - planned
      }
      let repDelta = reps - r
      guard reps >= 1, (-20...20).contains(repDelta), (-100.0...100.0).contains(weightDelta), (c.w ?? 0) + weightDelta >= 0 else {
        return VoiceResult(text: "That's too far from the plan to log from the watch. Log it on your iPhone.", failed: true)
      }
      logSet(c, repDelta: repDelta, weightDelta: weightDelta)
      guard let key = c.key, pendingSets.contains(where: { $0.key == key }) else {
        return VoiceResult(text: notice ?? "That set wasn't logged. Check your iPhone.", failed: true)
      }
      var text = "Set \(c.set) logged: " + (c.w.map { "\(formatWeight($0 + weightDelta)) \(c.u ?? "") × \(reps)." } ?? "\(reps) reps.")
      if c.rest > 0 { text += " Rest " + (c.rest % 60 == 0 ? "\(c.rest / 60) \(c.rest == 60 ? "minute" : "minutes")." : "\(c.rest) seconds.") }
      return VoiceResult(text: text, done: true)
    case "skip_rest":
      guard let state = liveState(), let end = state.restEnd, end.timeIntervalSinceNow > 0 else {
        return VoiceResult(text: "No rest is running.", done: true)
      }
      if state.restIsLocal { skipLocalRest(); return VoiceResult(text: "Rest skipped.", done: true) }
      if let id = state.live.workoutId, let key = state.live.controlKey {
        sendWorkoutControl("skipRest", workoutId: id, controlKey: key)
        return VoiceResult(text: "Skipping rest.", done: true)
      }
      return VoiceResult(text: "Skip this rest on your iPhone.", failed: true)
    case "pause", "resume":
      guard let id = liveState()?.live.workoutId else { return VoiceResult(text: "No workout is running.", failed: true) }
      sendWorkoutControl(type == "pause" ? "pauseWorkout" : "resumeWorkout", workoutId: id)
      return VoiceResult(text: type == "pause" ? "Pausing your workout." : "Resuming your workout.", done: true)
    case "finish":
      guard liveState()?.live.workoutId != nil else { return VoiceResult(text: "No workout is running.", failed: true) }
      return VoiceResult(text: "Finish the workout?", confirmFinish: true)
    case "start":
      guard payload?.canStart == true, liveState() == nil else { return VoiceResult(text: "Start this one on your iPhone.", failed: true) }
      startWorkout()
      return VoiceResult(text: "Starting today's workout on your iPhone.", done: true)
    default:
      return VoiceResult()
    }
  }

  func finishFromVoice() {
    if let id = liveState()?.live.workoutId { sendWorkoutControl("finishWorkout", workoutId: id) }
  }

  // When the rest ends: the screen flips back to the set and the wrist taps. A rest the watch started also posts a
  // notification, which taps the wrist even with the app in the background; for a rest started on the iPhone, the
  // iPhone's own notification is forwarded to the watch while it is locked.
  private func scheduleRestAlerts() {
    restWork?.cancel(); restWork = nil
    let center = UNUserNotificationCenter.current()
    center.removePendingNotificationRequests(withIdentifiers: ["beyondrep.rest"])
    guard let state = liveState(), let end = state.phaseEnd ?? state.restEnd, end.timeIntervalSinceNow > 0.5 else { return }
    let local = state.restIsLocal && state.phase == nil
    let work = DispatchWorkItem { [weak self] in
      guard let self else { return }
      self.restTick &+= 1
      // Runs on the main queue (below), where the app state and the workout session live.
      let tapWrist = MainActor.assumeIsolated {
        WKApplication.shared().applicationState == .active || (!local && WorkoutTracker.shared.running)
      }
      if tapWrist { WKInterfaceDevice.current().play(.notification) }
    }
    restWork = work
    DispatchQueue.main.asyncAfter(deadline: .now() + end.timeIntervalSinceNow, execute: work)
    guard state.restIsLocal, let next = state.current else { return }
    let post = {
      let content = UNMutableNotificationContent()
      content.title = "Rest is over"
      var line = "\(next.exercise) · set \(next.set) of \(next.sets)"
      if let r = next.r { line += next.w.map { " · \(formatWeight($0)) \(next.u ?? "") × \(r)" } ?? " · \(r) reps" }
      content.body = line
      content.sound = .default
      let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1, end.timeIntervalSinceNow), repeats: false)
      center.add(UNNotificationRequest(identifier: "beyondrep.rest", content: content, trigger: trigger))
    }
    if notificationsAsked { post() }
    else {
      notificationsAsked = true
      center.requestAuthorization(options: [.alert, .sound]) { granted, _ in if granted { DispatchQueue.main.async { post() } } }
    }
  }

  // The watch face shows the same progress as the app, including sets the iPhone hasn't confirmed yet.
  private func publishToFace() {
    guard var shown = payload else { return }
    if let state = liveState() {
      var live = state.live
      live.exercise = state.current?.exercise ?? "Sets saved on Watch"
      live.set = state.current?.set
      live.sets = state.current?.sets
      live.completed = state.completed
      live.restEnd = state.restEnd.map { $0.timeIntervalSince1970 * 1000 }
      live.upcoming = nil
      shown.live = live
    }
    if let data = try? JSONEncoder().encode(shown) {
      UserDefaults(suiteName: "group.com.robert.repwright")?.set(data, forKey: "watchPayload")
      WidgetCenter.shared.reloadAllTimelines()
    }
  }

  /// Sends a verified workout control to the phone. The phone remains the
  /// source of truth and applies the action only if the workout is still active.
  func sendWorkoutControl(_ action: String, workoutId: String, controlKey: String? = nil) {
    guard ["skipRest", "skipExercise", "finishWorkout", "pauseWorkout", "resumeWorkout", "nextExercise", "previousExercise"].contains(action),
          !workoutId.isEmpty, WCSession.isSupported(), WCSession.default.activationState == .activated else { return }
    let actionId = UUID().uuidString
    controlActionID = actionId
    var message: [String: Any] = ["action": action, "key": workoutId, "actionId": actionId, "at": Date().timeIntervalSince1970 * 1000]
    if ["skipRest", "skipExercise", "nextExercise"].contains(action) {
      guard let key = controlKey, WCSession.default.isReachable else {
        notice = action == "skipRest" ? "Open BeyondRep on your iPhone to skip rest." : "Open BeyondRep on your iPhone to change exercises."
        return
      }
      message["controlKey"] = key
      notice = "Waiting for iPhone to confirm…"
      WCSession.default.sendMessage(message, replyHandler: { reply in
        guard reply["received"] as? Bool != true else { return }
        DispatchQueue.main.async { if self.controlActionID == actionId { self.notice = "Could not deliver this change. Check your iPhone." } }
      }) { _ in DispatchQueue.main.async {
        if self.controlActionID == actionId { self.notice = "Could not deliver this change. Check your iPhone." }
      } }
      DispatchQueue.main.asyncAfter(deadline: .now() + 15) {
        guard self.controlActionID == actionId else { return }
        self.controlActionID = nil
        self.notice = "Change not confirmed. Check your iPhone before trying again."
      }
      return
    }
    // Behind sets still on their way, a finish (or pause) must not overtake them: the guaranteed queue keeps order.
    let behindQueuedSets = pendingSets.contains { !$0.received && $0.workoutId == workoutId }
    if WCSession.default.isReachable && !behindQueuedSets {
      WCSession.default.sendMessage(message, replyHandler: nil) { _ in
        WCSession.default.transferUserInfo(message)
      }
    } else {
      WCSession.default.transferUserInfo(message)
    }
    switch action {
    case "skipRest": notice = "Skipping rest…"
    case "skipExercise": notice = "Skipping exercise…"
    case "pauseWorkout": notice = "Pausing workout…"
    case "resumeWorkout": notice = "Resuming workout…"
    case "nextExercise": notice = "Next exercise…"
    case "previousExercise": notice = "Previous exercise…"
    default: notice = "Finishing on your iPhone…"
    }
    WKInterfaceDevice.current().play(action == "finishWorkout" ? .start : .click)
  }

  func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
    DispatchQueue.main.async { self.phoneReachable = session.isReachable }
    if activationState == .activated && !session.receivedApplicationContext.isEmpty { apply(session.receivedApplicationContext) }
  }

  func sessionReachabilityDidChange(_ session: WCSession) {
    DispatchQueue.main.async { self.phoneReachable = session.isReachable }
  }

  func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
    apply(applicationContext)
  }

  // Complication updates from the phone (same payload as the application context).
  func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any]) {
    if userInfo["payload"] != nil { apply(userInfo) }
    // Talk to Coach settings from the iPhone: kept in the watch's Keychain (never in the watch-face data).
    if let json = userInfo["voiceConfig"] as? String { VoiceConfigStore.save(json) }
  }

  @MainActor func drainPending() async {
    guard WCSession.isSupported() else { return }
    let session = WCSession.default
    if session.activationState != .activated { session.activate() }
    for _ in 0..<50 {
      if session.activationState == .activated && !session.hasContentPending { break }
      try? await Task.sleep(nanoseconds: 200_000_000)
    }
  }
}

// MARK: - BeyondRep look

extension Color {
  static let brCrimson = Color(red: 0.82, green: 0.06, blue: 0.16)
  static let brEmber = Color(red: 1.0, green: 0.36, blue: 0.24)
  static let brInk = Color(red: 0.04, green: 0.04, blue: 0.05)
  static let brMuted = Color.white.opacity(0.62)
}

// A ShapeStyle, so it can be the tab view's container background (watchOS 10).
let brandGradient = LinearGradient(colors: [Color.brCrimson.opacity(0.55), Color.brInk, Color.brInk], startPoint: .top, endPoint: .bottom)

struct Kicker: View {
  let text: String
  var body: some View {
    Text(text.uppercased())
      .font(.system(size: 11, weight: .heavy, design: .rounded))
      .tracking(1.2)
      .foregroundStyle(Color.brEmber)
      .lineLimit(1)
  }
}

struct Ring: View {
  let fraction: Double
  var lineWidth: CGFloat = 7
  var body: some View {
    let f = max(0.001, min(1, fraction))
    ZStack {
      Circle().stroke(Color.white.opacity(0.13), lineWidth: lineWidth)
      Circle()
        .trim(from: 0, to: f)
        .stroke(AngularGradient(colors: [Color.brCrimson, Color.brEmber], center: .center,
                                startAngle: .degrees(0), endAngle: .degrees(360 * f)),
                style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
        .rotationEffect(.degrees(-90))
    }
  }
}

struct Chip: View {
  let icon: String
  let text: String
  var body: some View {
    HStack(spacing: 4) {
      Image(systemName: icon).font(.system(size: 10, weight: .bold))
      Text(text).font(.system(size: 12, weight: .semibold, design: .rounded))
    }
    .foregroundStyle(.white)
    .padding(.horizontal, 8)
    .padding(.vertical, 4)
    .background(Capsule().fill(Color.white.opacity(0.13)))
  }
}

struct SetDots: View {
  let set: Int
  let sets: Int
  var body: some View {
    let count = max(1, min(sets, 12))
    HStack(spacing: 3) {
      ForEach(0..<count, id: \.self) { i in
        Capsule()
          .fill(i < set - 1 ? Color.brCrimson : (i == set - 1 ? Color.white : Color.white.opacity(0.18)))
          .frame(height: 5)
      }
    }
    .accessibilityHidden(true)
  }
}

struct UpdatedFooter: View {
  let updated: Double?
  var body: some View {
    if let updated, updated > 0 {
      HStack(spacing: 3) {
        Image(systemName: "iphone").font(.system(size: 9))
        Text("Updated ")
        Text(Date(timeIntervalSince1970: updated / 1000), style: .time)
      }
      .font(.system(size: 10, design: .rounded))
      .foregroundStyle(Color.brMuted)
    }
  }
}

struct PhoneConnectionBadge: View {
  @EnvironmentObject var link: PhoneLink
  var body: some View {
    HStack(spacing: 4) {
      Circle()
        .fill(link.phoneReachable ? Color.green : Color.orange)
        .frame(width: 6, height: 6)
      Text(link.connectionLabel)
    }
    .font(.system(size: 10, design: .rounded))
    .foregroundStyle(Color.brMuted)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(link.connectionLabel)
  }
}

// MARK: - App

@main
struct BeyondRepWatchApp: App {
  // One link for the whole app: the background task below can run without any window.
  @StateObject private var link = PhoneLink.shared
  @StateObject private var tracker = WorkoutTracker.shared
  @StateObject private var voice = VoiceCoach.shared
  @WKApplicationDelegateAdaptor(WatchAppDelegate.self) private var appDelegate
  var body: some Scene {
    WindowGroup {
      ContentView().environmentObject(link).environmentObject(tracker).environmentObject(voice)
    }
    // The phone sends complication updates with transferCurrentComplicationUserInfo, which wakes the watch app in
    // the background. Stay awake until WatchConnectivity has handed everything over, so the face refreshes.
    .backgroundTask(.watchConnectivity) {
      await PhoneLink.shared.drainPending()
    }
  }
}

struct ContentView: View {
  @EnvironmentObject var link: PhoneLink
  @EnvironmentObject var voice: VoiceCoach

  var body: some View {
    let payload = link.payload
    TabView {
      if let state = link.liveState() {
        LiveNowView(state: state, updated: payload?.updated)
          .containerBackground(brandGradient, for: .tabView)
        WorkoutControlsView(state: state)
          .containerBackground(brandGradient, for: .tabView)
        LiveProgressView(state: state, today: payload?.today)
          .containerBackground(brandGradient, for: .tabView)
      } else if let today = payload?.today {
        TodayView(today: today, updated: payload?.updated)
          .containerBackground(brandGradient, for: .tabView)
      } else {
        EmptyStateView()
          .containerBackground(brandGradient, for: .tabView)
      }
    }
    .tabViewStyle(.verticalPage)
    // Talk to Coach opens straight into listening: no second screen, no second button.
    .sheet(isPresented: $voice.presented) {
      VoiceCoachView().environmentObject(link).environmentObject(voice)
    }
  }
}

// MARK: - Screens

struct EmptyStateView: View {
  var body: some View {
    VStack(spacing: 10) {
      Image(systemName: "figure.strengthtraining.traditional")
        .font(.system(size: 40, weight: .semibold))
        .foregroundStyle(LinearGradient(colors: [Color.brEmber, Color.brCrimson], startPoint: .top, endPoint: .bottom))
      Text("BeyondRep").font(.system(.headline, design: .rounded).weight(.heavy))
      Text("Open BeyondRep on your iPhone once to set up your watch.")
        .font(.system(size: 13, design: .rounded))
        .foregroundStyle(Color.brMuted)
        .multilineTextAlignment(.center)
    }
    .padding(.horizontal, 6)
  }
}

struct TodayView: View {
  @EnvironmentObject var link: PhoneLink
  @AppStorage("watchAssistedRepCounting") private var assistedRepCounting = false
  @AppStorage("watchCoachSpeakReplies") private var speakReplies = true
  let today: WatchToday
  let updated: Double?
  var canStart: Bool { link.payload?.canStart == true }

  var body: some View {
    let done = today.done ?? 0, planned = today.planned ?? 0
    ScrollView {
      VStack(alignment: .leading, spacing: 8) {
        Kicker(text: today.when ?? "Today")
        Text(today.name ?? "No workout")
          .font(.system(.title3, design: .rounded).weight(.bold))
          .lineLimit(2)
          .minimumScaleFactor(0.7)
        HStack(spacing: 12) {
          ZStack {
            Ring(fraction: planned > 0 ? Double(done) / Double(planned) : (done > 0 ? 1 : 0), lineWidth: 7)
            VStack(spacing: 0) {
              Text(planned > 0 ? "\(done)/\(planned)" : "\(done)")
                .font(.system(size: 16, weight: .heavy, design: .rounded))
                .monospacedDigit()
              Text("WEEK").font(.system(size: 8, weight: .bold, design: .rounded)).foregroundStyle(Color.brMuted)
            }
          }
          .frame(width: 58, height: 58)
          .accessibilityElement(children: .ignore)
          .accessibilityLabel(planned > 0 ? "\(done) of \(planned) workouts this week" : "\(done) workouts this week")
          VStack(alignment: .leading, spacing: 5) {
            if let minutes = today.minutes, minutes > 0 { Chip(icon: "clock.fill", text: "\(minutes) min") }
            if let count = today.exercises, count > 0 { Chip(icon: "dumbbell.fill", text: "\(count) exercises") }
          }
        }
        if canStart { StartWorkoutButton().padding(.top, 2) }
        CoachMicButton(hint: canStart ? "Say “start my workout”, or ask anything" : "Ask anything about your training")
          .padding(.vertical, 4)
        if !canStart {
          Text("Start your workout on your iPhone and it shows up here.")
            .font(.system(size: 11, design: .rounded))
            .foregroundStyle(Color.brMuted)
            .fixedSize(horizontal: false, vertical: true)
        }
        if let notice = link.notice {
          Text(notice).font(.system(size: 12, design: .rounded)).foregroundStyle(Color.brEmber).fixedSize(horizontal: false, vertical: true)
        }
        Toggle("Coach speaks replies", isOn: $speakReplies).font(.system(size: 12, design: .rounded)).tint(Color.brCrimson)
        Toggle("Suggest reps from wrist motion", isOn: $assistedRepCounting)
          .font(.system(size: 12, design: .rounded))
          .tint(Color.brCrimson)
          .accessibilityHint("Uses local wrist motion and never logs a set by itself")
        HeartRateLabel()
        PhoneConnectionBadge()
        UpdatedFooter(updated: updated)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }
}

struct RestCountdown: View {
  let start: Date
  let end: Date
  var body: some View {
    TimelineView(.periodic(from: .now, by: 1)) { context in
      let total = max(1, end.timeIntervalSince(start))
      let left = max(0, end.timeIntervalSince(context.date))
      ZStack {
        Ring(fraction: left / total, lineWidth: 9)
          .animation(.linear(duration: 1), value: left)
        VStack(spacing: 0) {
          Text("REST").font(.system(size: 10, weight: .heavy, design: .rounded)).tracking(1).foregroundStyle(Color.brEmber)
          if end > context.date {
            Text(timerInterval: context.date...end, countsDown: true)
              .font(.system(size: 26, weight: .bold, design: .rounded))
              .monospacedDigit()
              .multilineTextAlignment(.center)
          } else {
            Text("Go").font(.system(size: 26, weight: .heavy, design: .rounded))
          }
        }
      }
    }
  }
}

struct IntervalCountdown: View {
  let start: Date
  let end: Date
  let phase: String
  var body: some View {
    TimelineView(.periodic(from: .now, by: 1)) { context in
      let total = max(1, end.timeIntervalSince(start))
      let left = max(0, end.timeIntervalSince(context.date))
      ZStack {
        Ring(fraction: left / total, lineWidth: 9)
          .animation(.linear(duration: 1), value: left)
        VStack(spacing: 0) {
          Text(phase == "recovery" ? "REST" : "WORK")
            .font(.system(size: 10, weight: .heavy, design: .rounded))
            .tracking(1)
            .foregroundStyle(phase == "recovery" ? Color.brMuted : Color.brEmber)
          if end > context.date {
            Text(timerInterval: context.date...end, countsDown: true)
              .font(.system(size: 24, weight: .bold, design: .rounded))
              .monospacedDigit()
              .multilineTextAlignment(.center)
          } else {
            Text("Go").font(.system(size: 24, weight: .heavy, design: .rounded))
          }
        }
      }
    }
  }
}

// Weight and reps as numbers you can step, for when talking isn't an option: what you tap is what gets saved.
struct SetValuesEditor: View {
  let shown: ShownSet
  @Binding var repDelta: Int
  @Binding var weightDelta: Double
  var body: some View {
    let step = shown.u == "kg" ? 2.5 : 5
    VStack(spacing: 4) {
      if let w = shown.w {
        HStack(spacing: 4) {
          Button { weightDelta = max(max(-100, -w), weightDelta - step) } label: { Image(systemName: "minus") }
            .buttonStyle(.bordered).frame(width: 40)
            .accessibilityLabel("Less weight")
          Text("\(formatWeight(w + weightDelta)) \(shown.u ?? "")")
            .font(.system(size: 18, weight: .heavy, design: .rounded)).monospacedDigit()
            .foregroundStyle(weightDelta == 0 ? Color.white : Color.brEmber)
            .frame(maxWidth: .infinity)
            .minimumScaleFactor(0.6).lineLimit(1)
          Button { weightDelta = min(100, weightDelta + step) } label: { Image(systemName: "plus") }
            .buttonStyle(.bordered).frame(width: 40)
            .accessibilityLabel("More weight")
        }
      }
      if let r = shown.r {
        HStack(spacing: 4) {
          Button { repDelta = max(max(-20, 1 - r), repDelta - 1) } label: { Image(systemName: "minus") }
            .buttonStyle(.bordered).frame(width: 40)
            .accessibilityLabel("One rep fewer")
          Text("\(r + repDelta) reps")
            .font(.system(size: 18, weight: .heavy, design: .rounded)).monospacedDigit()
            .foregroundStyle(repDelta == 0 ? Color.white : Color.brEmber)
            .frame(maxWidth: .infinity)
            .minimumScaleFactor(0.6).lineLimit(1)
          Button { repDelta = min(20, repDelta + 1) } label: { Image(systemName: "plus") }
            .buttonStyle(.bordered).frame(width: 40)
            .accessibilityLabel("One more rep")
        }
      }
    }
  }
}

// Change the numbers by hand and log (the quiet-room fallback to telling Coach).
struct AdjustSetView: View {
  @EnvironmentObject var link: PhoneLink
  @Environment(\.dismiss) private var dismiss
  let shown: ShownSet
  @State private var repDelta = 0
  @State private var weightDelta = 0.0
  var body: some View {
    ScrollView {
      VStack(spacing: 8) {
        Text(shown.exercise).font(.system(.headline, design: .rounded)).lineLimit(2).minimumScaleFactor(0.7)
        Text("Set \(shown.set) of \(shown.sets)").font(.system(size: 12, design: .rounded)).foregroundStyle(Color.brMuted)
        SetValuesEditor(shown: shown, repDelta: $repDelta, weightDelta: $weightDelta)
        Button {
          link.logSet(shown, repDelta: repDelta, weightDelta: weightDelta)
          dismiss()
        } label: { Label("Log set", systemImage: "checkmark").frame(maxWidth: .infinity) }
        .tint(Color.brCrimson)
        .buttonStyle(.borderedProminent)
      }
    }
    .onAppear { weightDelta = link.weightCarry[shown.exercise] ?? 0 }
  }
}

struct LiveNowView: View {
  @EnvironmentObject var link: PhoneLink
  @Environment(\.scenePhase) private var scenePhase
  let state: LiveState
  let updated: Double?
  @AppStorage("watchAssistedRepCounting") private var assistedRepCounting = false
  @StateObject private var repMotion = RepMotionCapture()
  @State private var adjusting = false

  private var live: WatchLive { state.live }

  var body: some View {
    // Re-read every time a rest ends (restTick), so the countdown hands back to the set without an iPhone update.
    let _ = link.restTick
    let resting = (state.restEnd?.timeIntervalSinceNow ?? 0) > 0
    let intervalRunning = (state.phaseEnd?.timeIntervalSinceNow ?? 0) > 0
    let shown = state.current
    ScrollView {
      VStack(alignment: .leading, spacing: 6) {
        Kicker(text: live.paused == true ? "Paused" : live.workout ?? "Workout")
        Text(shown?.exercise ?? (state.pending > 0 ? "Sets saved on Watch" : live.exercise ?? ""))
          .font(.system(.headline, design: .rounded).weight(.bold))
          .lineLimit(2)
          .minimumScaleFactor(0.75)
        if intervalRunning, let end = state.phaseEnd {
          IntervalCountdown(start: state.phaseStart ?? end.addingTimeInterval(-30), end: end,
                            phase: state.phase ?? "work")
            .frame(width: 88, height: 88)
            .frame(maxWidth: .infinity)
          if let round = state.round {
            Text("Round \(round) of \(state.rounds ?? round)")
              .font(.system(size: 12, weight: .semibold, design: .rounded))
              .foregroundStyle(Color.brMuted)
              .frame(maxWidth: .infinity)
          }
          Text(state.phase == "recovery" ? "Next: work" : "Next: recovery")
            .font(.system(size: 12, weight: .semibold, design: .rounded))
            .foregroundStyle(Color.brMuted)
            .frame(maxWidth: .infinity)
        } else if resting, let end = state.restEnd {
          RestCountdown(start: state.restStart ?? end.addingTimeInterval(-90), end: end)
            .frame(width: 88, height: 88)
            .frame(maxWidth: .infinity)
          if let shown {
            Text("Next: set \(shown.set) of \(shown.sets)\(targetText(shown).map { " · " + $0 } ?? "")")
              .font(.system(size: 12, weight: .semibold, design: .rounded))
              .foregroundStyle(Color.brMuted)
              .lineLimit(2)
          }
          CoachMicButton(hint: "Say “skip rest”, or ask anything")
          if state.restIsLocal {
            Button("Skip rest") { link.skipLocalRest() }.font(.system(size: 13, weight: .semibold, design: .rounded))
          } else if let id = live.workoutId, let key = live.controlKey {
            Button("Skip rest") { link.sendWorkoutControl("skipRest", workoutId: id, controlKey: key) }
              .font(.system(size: 13, weight: .semibold, design: .rounded))
          }
        } else if let shown {
          HStack(alignment: .firstTextBaseline, spacing: 4) {
            Text("SET").font(.system(size: 11, weight: .heavy, design: .rounded)).foregroundStyle(Color.brMuted)
            Text("\(shown.set)").font(.system(size: 26, weight: .heavy, design: .rounded)).monospacedDigit()
            Text("/ \(shown.sets)").font(.system(size: 15, weight: .bold, design: .rounded)).foregroundStyle(Color.brMuted)
            Spacer()
            if let target = targetText(shown) ?? (state.advanced ? nil : live.target), !target.isEmpty {
              Text(target).font(.system(size: 15, weight: .bold, design: .rounded)).foregroundStyle(Color.brEmber)
                .lineLimit(1).minimumScaleFactor(0.6)
            }
          }
          SetDots(set: shown.set, sets: shown.sets)
          if assistedRepCounting && repMotion.supported && repMotion.suggestedReps > 0 {
            Text("Wrist count: \(repMotion.suggestedReps) reps").font(.system(size: 11, weight: .semibold, design: .rounded))
              .foregroundStyle(Color.brEmber)
          }
          if shown.canLog {
            CoachMicButton(hint: "Say “done” or “got 6 at 175” when the set is over")
              .padding(.top, 2)
            HStack(spacing: 6) {
              Button { link.logSet(shown, repDelta: 0, weightDelta: link.weightCarry[shown.exercise] ?? 0) } label: {
                Label("Done", systemImage: "checkmark").font(.system(size: 12, weight: .semibold, design: .rounded))
              }
              .accessibilityHint("Logs this set as planned")
              if shown.r != nil {
                Button("Adjust") { adjusting = true }.font(.system(size: 12, weight: .semibold, design: .rounded))
              }
            }
          } else {
            Text("Log this one on your iPhone.")
              .font(.system(size: 12, design: .rounded)).foregroundStyle(Color.brMuted)
            CoachMicButton(hint: "Ask anything")
          }
        } else {
          HStack(spacing: 8) {
            Image(systemName: "checkmark.circle.fill").font(.system(size: 30)).foregroundStyle(Color.brEmber)
            Text(state.pending > 0 ? "Open BeyondRep on your iPhone to save these sets and continue."
                                   : "All sets done. Swipe up to finish, or tell Coach.")
              .font(.system(size: 13, design: .rounded)).foregroundStyle(Color.brMuted)
              .fixedSize(horizontal: false, vertical: true)
          }
          CoachMicButton(hint: "Say “finish my workout”")
        }
        if state.pending > 0 { PendingSetsNote(state: state) }
        if let notice = link.notice {
          Text(notice).font(.system(size: 12, design: .rounded)).foregroundStyle(Color.brEmber).fixedSize(horizontal: false, vertical: true)
        }
        HeartRateLabel()
        PhoneConnectionBadge()
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .sheet(isPresented: $adjusting) {
      if let shown { AdjustSetView(shown: shown).environmentObject(link) }
    }
    .onAppear { if assistedRepCounting, let exercise = currentExercise() { repMotion.start(for: exercise) } }
    .onChange(of: state.current?.exercise) { _, exercise in
      if assistedRepCounting, let exercise { repMotion.start(for: exercise) } else { repMotion.stop() }
    }
    .onChange(of: assistedRepCounting) { _, enabled in
      if enabled, let exercise = currentExercise() { repMotion.start(for: exercise) } else { repMotion.stop() }
    }
    .onChange(of: scenePhase) { _, phase in
      if phase == .active, assistedRepCounting, let exercise = currentExercise() { repMotion.start(for: exercise) }
      else if phase != .active { repMotion.stop() }
    }
    .onDisappear { repMotion.stop() }
  }

  private func currentExercise() -> String? { state.current?.exercise }

  private func targetText(_ shown: ShownSet) -> String? {
    guard let r = shown.r else { return nil }
    let carry = link.weightCarry[shown.exercise] ?? 0
    if let w = shown.w { return "\(formatWeight(w + carry)) \(shown.u ?? "") × \(r)" }
    return "\(r) reps"
  }
}

// Second page: the workout controls, out of the way of the set.
struct WorkoutControlsView: View {
  @EnvironmentObject var link: PhoneLink
  @EnvironmentObject var tracker: WorkoutTracker
  @AppStorage("watchCoachSpeakReplies") private var speakReplies = true
  let state: LiveState
  @State private var confirmingFinish = false
  @State private var showingSync = false
  private var live: WatchLive { state.live }
  var body: some View {
    let resting = (state.restEnd?.timeIntervalSinceNow ?? 0) > 0
    ScrollView {
      VStack(spacing: 6) {
        Kicker(text: "Workout").frame(maxWidth: .infinity, alignment: .leading)
        if let id = live.workoutId, !id.isEmpty {
          Button {
            link.sendWorkoutControl(live.paused == true ? "resumeWorkout" : "pauseWorkout", workoutId: id)
          } label: { Label(live.paused == true ? "Resume" : "Pause", systemImage: live.paused == true ? "play.fill" : "pause.fill").frame(maxWidth: .infinity) }
          // Skip/next act on the iPhone's current exercise: only offered while the watch shows that same set.
          if !state.advanced, state.current != nil, live.canDefer == true, let key = live.controlKey {
            Button { link.sendWorkoutControl("nextExercise", workoutId: id, controlKey: key) } label: {
              Label("Do this exercise later", systemImage: "arrow.uturn.down").frame(maxWidth: .infinity)
            }
          }
          if !state.advanced, state.current != nil, !resting, let key = live.controlKey {
            Button { link.sendWorkoutControl("skipExercise", workoutId: id, controlKey: key) } label: {
              Label("Skip exercise", systemImage: "forward.fill").frame(maxWidth: .infinity)
            }
          }
          Button(role: .destructive) { confirmingFinish = true } label: {
            Label("Finish workout", systemImage: "flag.checkered").frame(maxWidth: .infinity)
          }
        }
        if let notice = link.notice {
          Text(notice).font(.system(size: 12, design: .rounded)).foregroundStyle(Color.brEmber).fixedSize(horizontal: false, vertical: true)
        }
        Button { showingSync = true } label: {
          Label("Sync status", systemImage: "arrow.triangle.2.circlepath")
            .font(.system(size: 12, weight: .semibold, design: .rounded))
            .frame(maxWidth: .infinity)
        }
        Toggle("Coach speaks replies", isOn: $speakReplies).font(.system(size: 12, design: .rounded)).tint(Color.brCrimson)
      }
    }
    .confirmationDialog("Finish workout?", isPresented: $confirmingFinish) {
      Button("Finish workout", role: .destructive) {
        if let id = live.workoutId { link.sendWorkoutControl("finishWorkout", workoutId: id) }
      }
    } message: {
      Text(state.pending > 0 ? "Your iPhone saves every set you logged here, then finishes the workout."
                             : "Your iPhone saves the sets you have logged so far.")
    }
    .sheet(isPresented: $showingSync) {
      WatchSyncStatusView(state: state).environmentObject(link).environmentObject(tracker)
    }
  }
}

struct WatchSyncStatusView: View {
  @EnvironmentObject var link: PhoneLink
  @EnvironmentObject var tracker: WorkoutTracker
  let state: LiveState
  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 8) {
        Kicker(text: "Sync status")
        Label(link.connectionLabel, systemImage: link.phoneReachable ? "checkmark.circle.fill" : "iphone.slash")
          .foregroundStyle(link.phoneReachable ? Color.green : Color.brEmber)
        Label(state.pending == 0 ? "No sets waiting" : "\(state.pending) set\(state.pending == 1 ? "" : "s") waiting on Watch",
              systemImage: state.pending == 0 ? "checkmark" : "clock.arrow.circlepath")
        if let at = link.lastPayloadAt {
          Text("Last phone update \(at, style: .relative)")
            .font(.system(size: 11, design: .rounded)).foregroundStyle(Color.brMuted)
        }
        if let bpm = tracker.heartRate {
          Text("Apple Watch heart rate: \(bpm) BPM")
            .font(.system(size: 12, weight: .semibold, design: .rounded))
        } else {
          Text("Heart rate will appear when the workout session has a reading.")
            .font(.system(size: 11, design: .rounded)).foregroundStyle(Color.brMuted)
        }
        Text("The Watch keeps the countdown and queued sets locally. The iPhone saves the final workout when it reconnects.")
          .font(.system(size: 11, design: .rounded)).foregroundStyle(Color.brMuted)
          .fixedSize(horizontal: false, vertical: true)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .padding(.horizontal, 8)
  }
}

// Sets logged on the watch that the iPhone hasn't confirmed yet, and what will happen to them.
struct PendingSetsNote: View {
  let state: LiveState
  var body: some View {
    let n = state.pending, sets = n == 1 ? "set" : "sets"
    HStack(alignment: .top, spacing: 4) {
      Image(systemName: state.unreceived > 0 ? "clock.arrow.circlepath" : "iphone").font(.system(size: 10, weight: .bold))
      Text(state.unreceived > 0
           ? "\(n) \(sets) saved on your Watch. They go to your iPhone when it's in range."
           : "Your iPhone has \(n) \(sets). They're saved as soon as BeyondRep is open.")
    }
    .font(.system(size: 11, design: .rounded))
    .foregroundStyle(Color.brMuted)
    .fixedSize(horizontal: false, vertical: true)
  }
}

// Live heart rate from the watch's workout session (only while one is running).
struct HeartRateLabel: View {
  @EnvironmentObject var tracker: WorkoutTracker
  var body: some View {
    if let bpm = tracker.heartRate {
      HStack(spacing: 4) {
        Image(systemName: "heart.fill").foregroundStyle(Color.brCrimson)
        Text("\(bpm)").font(.system(size: 16, weight: .heavy, design: .rounded)).monospacedDigit()
        Text("BPM").font(.system(size: 9, weight: .bold, design: .rounded)).foregroundStyle(Color.brMuted)
      }
      .accessibilityElement(children: .ignore)
      .accessibilityLabel("Heart rate \(bpm) beats per minute")
    }
  }
}

struct StartWorkoutButton: View {
  @EnvironmentObject var link: PhoneLink
  var body: some View {
    Button { link.startWorkout() } label: {
      HStack(spacing: 6) {
        Image(systemName: "play.fill")
        Text("Start workout").font(.system(.body, design: .rounded).weight(.bold))
      }
      .frame(maxWidth: .infinity)
    }
    .tint(Color.brCrimson)
    .accessibilityHint("Starts today's planned workout on your iPhone and records heart rate here")
  }
}

struct LiveProgressView: View {
  let state: LiveState
  let today: WatchToday?

  var body: some View {
    let completed = state.completed, total = state.total
    VStack(alignment: .leading, spacing: 8) {
      Kicker(text: "Progress")
      HStack(spacing: 12) {
        ZStack {
          Ring(fraction: total > 0 ? Double(completed) / Double(total) : 0, lineWidth: 8)
          VStack(spacing: 0) {
            Text(total > 0 ? "\(Int((Double(min(completed, total)) / Double(total) * 100).rounded()))%" : "–")
              .font(.system(size: 17, weight: .heavy, design: .rounded))
              .monospacedDigit()
            Text("SETS").font(.system(size: 8, weight: .bold, design: .rounded)).foregroundStyle(Color.brMuted)
          }
        }
        .frame(width: 64, height: 64)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(completed) of \(total) sets done")
        VStack(alignment: .leading, spacing: 2) {
          Text("\(completed) of \(total)").font(.system(size: 15, weight: .bold, design: .rounded)).monospacedDigit()
          Text("sets done").font(.system(size: 12, design: .rounded)).foregroundStyle(Color.brMuted)
        }
      }
      if let next = state.nextExercise, !next.isEmpty {
        HStack(spacing: 6) {
          Image(systemName: "arrow.forward.circle.fill").foregroundStyle(Color.brEmber)
          VStack(alignment: .leading, spacing: 0) {
            Text("NEXT").font(.system(size: 9, weight: .heavy, design: .rounded)).foregroundStyle(Color.brMuted)
            Text(next).font(.system(size: 13, weight: .semibold, design: .rounded)).lineLimit(1)
          }
        }
      }
      if let done = today?.done, let planned = today?.planned, planned > 0 {
        Chip(icon: "calendar", text: "Week \(done)/\(planned)")
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}
