import ExpoModulesCore
import HealthKit
import WatchConnectivity

// Keeps the latest status for the watch. Application context replaces the previous value, so the watch
// always shows the newest state even if it was asleep while the phone sent updates.
final class BeyondRepWatchLink: NSObject, WCSessionDelegate {
  static let shared = BeyondRepWatchLink()
  weak var module: BeyondRepWatchModule?
  private var pending: String?
  // Sequence the transport from the phone, not the reloaded web view.
  // The same stamped packet is used for application context and complications.
  private let summaryLock = NSRecursiveLock()
  private let summaryRevisionKey = "beyondrep.watchSummaryRevision"
  private var latestSummary: (input: String, stamped: String)?
  // Watch taps queued with transferUserInfo can arrive before the web app is ready (or while the phone app is
  // in the background), so they wait here, saved to disk, until the web app asks for them.
  private let queueKey = "beyondrep.watchActions"
  private let lock = NSLock()
  private var coachReplies: [String: ([String: Any]) -> Void] = [:]
  private var seenCoachIDs: [String] = []
  private var voicePending: (id: String, reply: ([String: Any]) -> Void)?
  private var voiceClip: (id: String, bytes: Data, expires: Date)?

  func takePending() -> [[String: Any]] {
    lock.lock(); defer { lock.unlock() }
    let list = UserDefaults.standard.array(forKey: queueKey) as? [[String: Any]] ?? []
    UserDefaults.standard.removeObject(forKey: queueKey)
    return list
  }
  private func enqueue(_ item: [String: Any]) {
    lock.lock()
    var list = UserDefaults.standard.array(forKey: queueKey) as? [[String: Any]] ?? []
    if let id = item["actionId"] as? String, !id.isEmpty,
       list.contains(where: { ($0["actionId"] as? String) == id }) {
      lock.unlock()
      return
    }
    list.append(item)
    UserDefaults.standard.set(Array(list.suffix(30)), forKey: queueKey)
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
    guard WCSession.isSupported(), let data = json.data(using: .utf8),
          var payload = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return false }
    summaryLock.lock(); defer { summaryLock.unlock() }
    let defaults = UserDefaults.standard
    let previous = defaults.integer(forKey: summaryRevisionKey)
    guard previous >= 0, previous < Int.max - 1 else { return false }
    // A clock floor also makes the first upgraded payload newer than legacy
    // JS sequence numbers. After that the persisted counter tolerates clock rollback.
    let revision = max(previous + 1, Int(Date().timeIntervalSince1970 * 1000))
    payload["rev"] = revision
    guard let stampedData = try? JSONSerialization.data(withJSONObject: payload),
          let stamped = String(data: stampedData, encoding: .utf8), stamped.count <= 16384 else { return false }
    defaults.set(revision, forKey: summaryRevisionKey)
    latestSummary = (json, stamped)
    pending = stamped
    return flushSummary(WCSession.default)
  }

  private func flushSummary(_ session: WCSession) -> Bool {
    summaryLock.lock(); defer { summaryLock.unlock() }
    guard let stamped = pending else { return false }
    guard session.activationState == .activated else { start(); return false }
    guard session.isPaired && session.isWatchAppInstalled else { return false }
    do { try session.updateApplicationContext(["payload": stamped]); pending = nil; return true }
    catch { return false }
  }

  // A complication may arrive late. Reuse the exact context revision, and
  // never send out an older snapshot under a freshly issued revision.
  func updateComplication(_ json: String) -> Bool {
    guard WCSession.isSupported() else { return false }
    summaryLock.lock(); defer { summaryLock.unlock() }
    guard let latest = latestSummary, latest.input == json, pending == nil else { return false }
    let session = WCSession.default
    guard session.activationState == .activated, session.isPaired, session.isWatchAppInstalled, session.isComplicationEnabled,
          session.remainingComplicationUserInfoTransfers > 3 else { return false }
    session.transferCurrentComplicationUserInfo(["payload": latest.stamped])
    return true
  }

  // Talk to Coach settings for the watch (consent, server, access code). Guaranteed delivery; only the newest copy
  // stays queued. Never part of the status payload, which the watch shares with its watch-face complication.
  private var lastVoiceConfig: String?
  private var pendingVoiceConfig: String?
  func setVoiceConfig(_ json: String) -> Bool {
    guard WCSession.isSupported(), json.utf8.count <= 2000,
          (try? JSONSerialization.jsonObject(with: Data(json.utf8))) is [String: Any] else { return false }
    summaryLock.lock(); pendingVoiceConfig = json; summaryLock.unlock()
    return flushVoiceConfig(WCSession.default)
  }
  // Held until the session is active and the watch app is installed (the web app only resends when it changes).
  private func flushVoiceConfig(_ session: WCSession) -> Bool {
    summaryLock.lock(); defer { summaryLock.unlock() }
    guard let json = pendingVoiceConfig else { return true }
    guard session.activationState == .activated else { start(); return false }
    guard session.isPaired, session.isWatchAppInstalled else { return false }
    if json != lastVoiceConfig {
      for transfer in session.outstandingUserInfoTransfers where transfer.userInfo["voiceConfig"] != nil { transfer.cancel() }
      session.transferUserInfo(["voiceConfig": json])
      lastVoiceConfig = json
    }
    pendingVoiceConfig = nil
    return true
  }
  func sessionWatchStateDidChange(_ session: WCSession) {
    if session.activationState == .activated { _ = flushSummary(session); _ = flushVoiceConfig(session) }
  }

  func status() -> [String: Bool] {
    guard WCSession.isSupported() else { return ["supported": false, "activated": false, "paired": false, "installed": false, "reachable": false] }
    let session = WCSession.default
    let active = session.activationState == .activated
    return ["supported": true, "activated": active, "paired": active && session.isPaired,
            "installed": active && session.isWatchAppInstalled, "reachable": active && session.isReachable]
  }

  func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
    if activationState == .activated { _ = flushSummary(session); _ = flushVoiceConfig(session) }
    DispatchQueue.main.async { self.module?.sendEvent("onWatchReachabilityChanged", ["reachable": activationState == .activated && session.isReachable]) }
  }
  func sessionReachabilityDidChange(_ session: WCSession) {
    if session.activationState == .activated { _ = flushSummary(session) }
    DispatchQueue.main.async { self.module?.sendEvent("onWatchReachabilityChanged", ["reachable": session.isReachable]) }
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
    if message["action"] as? String == "coachVoice" {
      DispatchQueue.main.async { self.receiveCoachVoice(message, reply: replyHandler) }
      return
    }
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
    // A Confirm or Cancel tapped on the Watch names the change it answers; the web app checks it is still that change.
    let changeId = (message["changeId"] as? String).map { String($0.prefix(80)) } ?? ""
    let answer = message["answer"] as? String ?? ""
    guard changeId.isEmpty || ["confirm", "cancel"].contains(answer) else { fail("Invalid answer. Ask again."); return }
    guard !seenCoachIDs.contains(id), coachReplies.isEmpty, let module = self.module else {
      fail("Coach is busy or your request was already received. Check your iPhone."); return
    }
    voiceClip = nil
    if let pending = voicePending {
      voicePending = nil
      pending.reply(["id": pending.id, "error": "A new Coach request started."])
    }
    seenCoachIDs.append(id)
    if seenCoachIDs.count > 100 { seenCoachIDs.removeFirst() }
    coachReplies[id] = reply
    module.sendEvent("onWatchCoachRequest", ["id": id, "text": text, "workoutId": workoutId, "key": key, "at": at, "changeId": changeId, "answer": changeId.isEmpty ? "" : answer])
    DispatchQueue.main.asyncAfter(deadline: .now() + 20) {
      self.completeCoachRequest(id, text: "Coach did not confirm a reply. Check your iPhone before retrying.", ok: false)
    }
  }
  func completeCoachRequest(_ id: String, text: String, ok: Bool, speakable: Bool = false, confirmId: String = "", confirmTitle: String = "") {
    DispatchQueue.main.async {
      guard let reply = self.coachReplies.removeValue(forKey: id) else { return }
      var out: [String: Any] = ["id": id, "ok": ok, "speakable": speakable, "text": String(text.prefix(600))]
      if !confirmId.isEmpty { out["confirmId"] = String(confirmId.prefix(80)); out["confirmTitle"] = String(confirmTitle.prefix(80)) }
      reply(out)
    }
  }
  // Audio is fetched only for a confirmed response; chunks are transient and never queued.
  private func receiveCoachVoice(_ message: [String: Any], reply: @escaping ([String: Any]) -> Void) {
    let id = message["id"] as? String ?? ""
    let fail: (String) -> Void = { reason in reply(["id": id, "error": reason]) }
    guard UUID(uuidString: id) != nil, seenCoachIDs.contains(id),
          let offset = message["offset"] as? Int, offset >= 0, offset < 2097152 else {
      fail("Invalid voice request."); return
    }
    if let clip = voiceClip, clip.id == id, clip.expires > Date() {
      sendVoiceChunk(id: id, bytes: clip.bytes, offset: offset, reply: reply)
      return
    }
    guard offset == 0, voicePending == nil, let module = module else {
      fail("Voice reply expired or is busy."); return
    }
    voiceClip = nil
    voicePending = (id, reply)
    module.sendEvent("onWatchCoachVoice", ["id": id])
    DispatchQueue.main.asyncAfter(deadline: .now() + 16) {
      guard self.voicePending?.id == id else { return }
      self.completeCoachVoice(id, audio: "", error: "AI voice timed out.")
    }
  }
  private func sendVoiceChunk(id: String, bytes: Data, offset: Int, reply: ([String: Any]) -> Void) {
    guard offset < bytes.count else { reply(["id": id, "error": "Invalid audio offset."]); return }
    let end = min(bytes.count, offset + 49152)
    reply(["id": id, "offset": offset, "total": bytes.count, "chunk": bytes.subdata(in: offset..<end)])
  }
  func completeCoachVoice(_ id: String, audio: String, error: String) {
    DispatchQueue.main.async {
      guard let pending = self.voicePending, pending.id == id else { return }
      self.voicePending = nil
      guard error.isEmpty, audio.utf8.count <= 2796204, let bytes = Data(base64Encoded: audio),
            !bytes.isEmpty, bytes.count <= 2097152 else {
        pending.reply(["id": id, "error": error.isEmpty ? "AI audio unavailable." : String(error.prefix(150))]); return
      }
      self.voiceClip = (id, bytes, Date().addingTimeInterval(45))
      self.sendVoiceChunk(id: id, bytes: bytes, offset: 0, reply: pending.reply)
      DispatchQueue.main.asyncAfter(deadline: .now() + 45) {
        if self.voiceClip?.id == id { self.voiceClip = nil }
      }
    }
  }
  func clearCoachVoice() {
    DispatchQueue.main.async {
      self.voiceClip = nil
      if let pending = self.voicePending {
        self.voicePending = nil
        pending.reply(["id": pending.id, "error": "Open BeyondRep on your iPhone."])
      }
    }
  }
  private func emitHeartRateSamples(_ samples: [[String: Any]], workoutId: String) {
    for sample in samples.prefix(240) {
      guard let bpm = sample["bpm"] as? Int, bpm > 30, bpm < 230,
            let at = sample["at"] as? Double, at.isFinite else { continue }
      DispatchQueue.main.async { self.module?.sendEvent("onWatchHeartRate", ["bpm": bpm, "workoutId": workoutId, "at": at]) }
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
    if action == "hrBatch" {
      guard let id = message["workoutId"] as? String, id.count <= 100,
            let samples = message["samples"] as? [[String: Any]], !samples.isEmpty else { return false }
      if via == "transfer" {
        enqueue(["action": action, "key": id, "workoutId": id, "samples": samples,
                 "at": (message["at"] as? Double) ?? Date().timeIntervalSince1970 * 1000, "via": via])
      } else {
        emitHeartRateSamples(samples, workoutId: id)
      }
      return true
    }
    guard ["logSet", "startWorkout", "workoutEnded", "skipRest", "skipExercise", "finishWorkout",
           "pauseWorkout", "resumeWorkout", "nextExercise", "previousExercise"].contains(action),
          let key = message["key"] as? String, key.count <= 150 else { return false }
    var item: [String: Any] = ["action": action, "key": key, "at": (message["at"] as? Double) ?? Date().timeIntervalSince1970 * 1000, "via": via]
    if ["nextExercise", "skipExercise", "skipRest"].contains(action) {
      guard via == "message", let controlKey = message["controlKey"] as? String, controlKey.count <= 66,
            let sentAt = message["at"] as? Double, sentAt.isFinite,
            abs(Date().timeIntervalSince1970 * 1000 - sentAt) <= 12000 else { return false }
      item["controlKey"] = controlKey
    }
    if action == "startWorkout" {
      guard via == "message", key == "today",
            let id = message["actionId"] as? String, UUID(uuidString: id) != nil,
            let sentAt = message["at"] as? Double, sentAt.isFinite,
            abs(Date().timeIntervalSince1970 * 1000 - sentAt) <= 12000 else { return false }
    }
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
  // Taps queued while the phone was out of reach, and the watch's "workout ended" result.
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
    Events("onWatchAction", "onWatchActionsPending", "onWatchHeartRate", "onWatchCoachRequest", "onWatchCoachVoice", "onWatchReachabilityChanged")
    OnCreate {
      BeyondRepWatchLink.shared.module = self
      BeyondRepWatchLink.shared.start()
    }
    Function("update") { (json: String) -> Bool in
      guard json.count <= 16384 else { return false }
      return BeyondRepWatchLink.shared.send(json)
    }
    Function("completeCoachRequest") { (id: String, text: String, ok: Bool, speakable: Bool, confirmId: String, confirmTitle: String) in
      BeyondRepWatchLink.shared.completeCoachRequest(id, text: text, ok: ok, speakable: speakable, confirmId: confirmId, confirmTitle: confirmTitle)
    }
    Function("completeCoachVoice") { (id: String, audio: String, error: String) in
      BeyondRepWatchLink.shared.completeCoachVoice(id, audio: audio, error: error)
    }
    Function("clearCoachVoice") { BeyondRepWatchLink.shared.clearCoachVoice() }
    Function("status") { () -> [String: Bool] in BeyondRepWatchLink.shared.status() }
    Function("setVoiceConfig") { (json: String) -> Bool in BeyondRepWatchLink.shared.setVoiceConfig(json) }
    Function("takePending") { () -> [[String: Any]] in BeyondRepWatchLink.shared.takePending() }
    AsyncFunction("startWatchWorkout") { (promise: Promise) in
      BeyondRepWatchLink.shared.startWatchWorkout { ok in promise.resolve(ok) }
    }
    Function("updateComplication") { (json: String) -> Bool in
      guard json.count <= 16384 else { return false }
      return BeyondRepWatchLink.shared.updateComplication(json)
    }
  }
}
