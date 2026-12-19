import ExpoModulesCore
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
    replyHandler(["received": keepTap(message, via: "message")])
  }
  private func keepTap(_ message: [String: Any], via: String) -> Bool {
    guard let action = message["action"] as? String, action == "logSet",
          let key = message["key"] as? String, key.count <= 130 else { return false }
    enqueue(["action": action, "key": key, "at": Date().timeIntervalSince1970 * 1000, "via": via])
    return true
  }
  // A tap the watch queued while the phone was out of reach.
  func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any]) {
    guard let action = userInfo["action"] as? String, action == "logSet",
          let key = userInfo["key"] as? String, key.count <= 130 else { return }
    let at = userInfo["at"] as? Double ?? Date().timeIntervalSince1970 * 1000
    enqueue(["action": action, "key": key, "at": at, "via": "transfer"])
  }
  func sessionDidBecomeInactive(_ session: WCSession) {}
  func sessionDidDeactivate(_ session: WCSession) { session.activate() }
}

public class BeyondRepWatchModule: Module {
  public func definition() -> ModuleDefinition {
    Name("BeyondRepWatch")
    Events("onWatchAction", "onWatchActionsPending")
    OnCreate {
      BeyondRepWatchLink.shared.module = self
      BeyondRepWatchLink.shared.start()
    }
    Function("update") { (json: String) -> Bool in
      guard json.count <= 4000 else { return false }
      return BeyondRepWatchLink.shared.send(json)
    }
    Function("status") { () -> [String: Bool] in BeyondRepWatchLink.shared.status() }
    Function("takePending") { () -> [[String: Any]] in BeyondRepWatchLink.shared.takePending() }
    Function("updateComplication") { (json: String) -> Bool in
      guard json.count <= 4000 else { return false }
      return BeyondRepWatchLink.shared.updateComplication(json)
    }
  }
}
