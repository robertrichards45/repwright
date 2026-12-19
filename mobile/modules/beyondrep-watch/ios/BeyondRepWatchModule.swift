import ExpoModulesCore
import WatchConnectivity

// Keeps the latest status for the watch. Application context replaces the previous value, so the watch
// always shows the newest state even if it was asleep while the phone sent updates.
final class BeyondRepWatchLink: NSObject, WCSessionDelegate {
  static let shared = BeyondRepWatchLink()
  weak var module: BeyondRepWatchModule?
  private var pending: String?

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
  func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
    guard let action = message["action"] as? String, action == "logSet",
          let key = message["key"] as? String, key.count <= 130 else { return }
    DispatchQueue.main.async { self.module?.sendEvent("onWatchAction", ["action": action, "key": key]) }
  }
  func sessionDidBecomeInactive(_ session: WCSession) {}
  func sessionDidDeactivate(_ session: WCSession) { session.activate() }
}

public class BeyondRepWatchModule: Module {
  public func definition() -> ModuleDefinition {
    Name("BeyondRepWatch")
    Events("onWatchAction")
    OnCreate {
      BeyondRepWatchLink.shared.module = self
      BeyondRepWatchLink.shared.start()
    }
    Function("update") { (json: String) -> Bool in
      guard json.count <= 4000 else { return false }
      return BeyondRepWatchLink.shared.send(json)
    }
    Function("status") { () -> [String: Bool] in BeyondRepWatchLink.shared.status() }
  }
}
