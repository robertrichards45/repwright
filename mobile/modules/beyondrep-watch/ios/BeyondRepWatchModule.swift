import ExpoModulesCore
import HealthKit
import WatchConnectivity

// Keeps the latest status for the watch. Application context replaces the previous value, so the watch
// always shows the newest state even if it was asleep while the phone sent updates.
final class BeyondRepWatchLink: NSObject, WCSessionDelegate {
  static let shared = BeyondRepWatchLink()
  weak var module: BeyondRepWatchModule?
  private var pending: String?
  // Watch taps queued with transferUserInfo can arrive before the web app is ready (or while the phone app is
  // in the background), so they wait here, saved to disk, until the web app asks for them.
  private let queueKey = "beyondrep.watchActions"
  private let lock = NSLock()
  private var coachReplies: [String: ([String: Any]) -> Void] = [:]
  private var seenCoachIDs: [String] = []

  func takePending() -> [[String: Any]] {
    lock.lock(); defer { lock.unlock() }
    let list = UserDefaults.standard.array(forKey: queueKey) as? [[String: Any]] ?? []
    UserDefaults.standard.removeObject(forKey: queueKey)
    return list
  }
  private func enqueue(_ item: [String: Any]) {
    lock.lock()
    var list = UserDefaults.standard.array(forKey: queueKey) as? [[String: Any]] ?? []
    list.append(item)
    UserDefaults.standard.set(Array(list.suffix(20)), forKey: queueKey)
    lock.unlock()
    DispatchQueue.main.async { self.module?.sendEvent("onWatchActionsPending", [:]) }
  }

  func start() {
    guard WCSession.isSupported() else { return }
    let session = WCSession.default
    if session.delegate == nil { session.delegate = self }
    if session.activationState != .activated { session.activate() }
  }

  func send(_ json: String) -> Bool {
    guard WCSession.isSupported() else { return false }
    let session = WCSession.default
    guard session.activationState == .activated else { pending = json; start(); return false }
    guard session.isPaired && session.isWatchAppInstalled else { return false }
    do { try session.updateApplicationContext(["payload": json]); return true } catch { return false }
  }

  // Wakes the watch app in the background so the watch face complication refreshes even when the watch app is
  // closed. Apple allows about 50 a day, so the caller sends only when the face would show something different,
  // and a small reserve is kept.
  func updateComplication(_ json: String) -> Bool {
    guard WCSession.isSupported() else { return false }
    let session = WCSession.default
    guard session.activationState == .activated, session.isPaired, session.isWatchAppInstalled, session.isComplicationEnabled,
          session.remainingComplicationUserInfoTransfers > 3 else { return false }
    session.transferCurrentComplicationUserInfo(["payload": json])
    return true
  }

  func status() -> [String: Bool] {
    guard WCSession.isSupported() else { return ["supported": false, "activated": false, "paired": false, "installed": false, "reachable": false] }
    let session = WCSession.default
    let active = session.activationState == .activated
    return ["supported": true, "activated": active, "paired": active && session.isPaired,
            "installed": active && session.isWatchAppInstalled, "reachable": active && session.isReachable]
  }

  func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
    if activationState == .activated, let json = pending { pending = nil; _ = send(json) }
  }
  // "Log set" from the watch. Only a known action and a short set key are passed on; the web app checks the
  // key against the workout before logging anything.
  // A live tap from the watch. It can arrive while the phone is locked, when the web app inside can't run yet, so
  // it's saved to disk first (same queue as taps delivered later) and handed over once the app is in front.
  func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
    _ = keepTap(message, via: "message")
  }
  // Newer watch builds ask for a receipt, so they can say the tap is safe on the phone.
  func session(_ session: WCSession, didReceiveMessage message: [String: Any], replyHandler: @escaping ([String: Any]) -> Void) {
    if message["action"] as? String == "coachRequest" {
      DispatchQueue.main.async { self.receiveCoach(message, reply: replyHandler) }
      return
    }
    replyHandler(["received": keepTap(message, via: "message")])
  }
  // Live only; never persist or replay a dictated command.
  private func receiveCoach(_ message: [String: Any], reply: @escaping ([String: Any]) -> Void) {
    let id = message["id"] as? String ?? ""
    let fail: (String) -> Void = { text in reply(["id": id, "ok": false, "text": text]) }
    guard UUID(uuidString: id) != nil,
          let text = message["text"] as? String, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
          text.utf16.count <= 400, let at = message["at"] as? Double,
          abs(Date().timeIntervalSince1970 * 1000 - at) <= 15000,
          let workoutId = message["workoutId"] as? String, workoutId.count <= 100,
          let key = message["key"] as? String, key.count <= 145 else {
      fail("Invalid or expired request. Ask again."); return
    }
    guard !seenCoachIDs.contains(id), coachReplies.isEmpty, let module = self.module else {
      fail("Coach is busy or your request was already received. Check your iPhone."); return
    }
    seenCoachIDs.append(id)
    if seenCoachIDs.count > 100 { seenCoachIDs.removeFirst() }
    coachReplies[id] = reply
    module.sendEvent("onWatchCoachRequest", ["id": id, "text": text, "workoutId": workoutId, "key": key, "at": at])
    DispatchQueue.main.asyncAfter(deadline: .now() + 20) {
      self.completeCoachRequest(id, text: "Coach did not confirm a reply. Check your iPhone before retrying.", ok: false)
    }
  }
  func completeCoachRequest(_ id: String, text: String, ok: Bool) {
    DispatchQueue.main.async {
      guard let reply = self.coachReplies.removeValue(forKey: id) else { return }
      reply(["id": id, "ok": ok, "text": String(text.prefix(600))])
    }
  }
  private func keepTap(_ message: [String: Any], via: String) -> Bool {
    guard let action = message["action"] as? String else { return false }
    // Live heart rate from the watch's workout session: passed straight on, never stored here.
    if action == "hr" {
      guard let bpm = message["bpm"] as? Int, bpm > 30, bpm < 230 else { return false }
      let id = (message["workoutId"] as? String).map { String($0.prefix(100)) } ?? ""
      DispatchQueue.main.async { self.module?.sendEvent("onWatchHeartRate", ["bpm": bpm, "workoutId": id, "at": Date().timeIntervalSince1970 * 1000]) }
      return true
    }
    guard ["logSet", "startWorkout", "workoutEnded", "skipRest", "skipExercise", "finishWorkout"].contains(action),
          let key = message["key"] as? String, key.count <= 130 else { return false }
    var item: [String: Any] = ["action": action, "key": key, "at": (message["at"] as? Double) ?? Date().timeIntervalSince1970 * 1000, "via": via]
    if action == "workoutEnded" { item["saved"] = (message["saved"] as? Bool) == true }
    if action == "logSet" {
      if let raw = message["repDelta"] {
        guard let reps = raw as? Int, (-20...20).contains(reps) else { return false }
        item["repDelta"] = reps
      }
      if let raw = message["weightDelta"] {
        guard let weight = raw as? Double, weight.isFinite, (-100.0...100.0).contains(weight) else { return false }
        item["weightDelta"] = weight
      }
    }
    if let id = message["actionId"] as? String, !id.isEmpty, id.count <= 100 { item["actionId"] = id }

    enqueue(item)
    return true
  }
  // Taps queued while the phone was out of reach, starts from the watch, and the watch's "workout ended" result.
  func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any]) {
    _ = keepTap(userInfo, via: "transfer")
  }

  // Launch the watch app straight into a workout session when a BeyondRep workout starts on the phone.
  func startWatchWorkout(_ done: @escaping (Bool) -> Void) {
    guard HKHealthStore.isHealthDataAvailable(), WCSession.isSupported(), WCSession.default.isPaired, WCSession.default.isWatchAppInstalled else { done(false); return }
    let config = HKWorkoutConfiguration()
    config.activityType = .traditionalStrengthTraining
    config.locationType = .indoor
    HKHealthStore().startWatchApp(with: config) { ok, _ in done(ok) }
  }
  func sessionDidBecomeInactive(_ session: WCSession) {}
  func sessionDidDeactivate(_ session: WCSession) { session.activate() }
}

public class BeyondRepWatchModule: Module {
  public func definition() -> ModuleDefinition {
    Name("BeyondRepWatch")
    Events("onWatchAction", "onWatchActionsPending", "onWatchHeartRate", "onWatchCoachRequest")
    OnCreate {
      BeyondRepWatchLink.shared.module = self
      BeyondRepWatchLink.shared.start()
    }
    Function("update") { (json: String) -> Bool in
      guard json.count <= 4000 else { return false }
      return BeyondRepWatchLink.shared.send(json)
    }
    Function("completeCoachRequest") { (id: String, text: String, ok: Bool) in
      BeyondRepWatchLink.shared.completeCoachRequest(id, text: text, ok: ok)
    }
    Function("status") { () -> [String: Bool] in BeyondRepWatchLink.shared.status() }
    Function("takePending") { () -> [[String: Any]] in BeyondRepWatchLink.shared.takePending() }
    AsyncFunction("startWatchWorkout") { (promise: Promise) in
      BeyondRepWatchLink.shared.startWatchWorkout { ok in promise.resolve(ok) }
    }
    Function("updateComplication") { (json: String) -> Bool in
      guard json.count <= 4000 else { return false }
      return BeyondRepWatchLink.shared.updateComplication(json)
    }
  }
}
