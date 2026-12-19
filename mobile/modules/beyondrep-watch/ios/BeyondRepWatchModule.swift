import ExpoModulesCore
import WatchConnectivity

// Keeps the latest status for the watch. Application context replaces the previous value, so the watch
// always shows the newest state even if it was asleep while the phone sent updates.
final class BeyondRepWatchLink: NSObject, WCSessionDelegate {
  static let shared = BeyondRepWatchLink()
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
    guard WCSession.isSupported() else { return ["supported": false, "paired": false, "installed": false] }
    let session = WCSession.default
    let active = session.activationState == .activated
    return ["supported": true, "paired": active && session.isPaired, "installed": active && session.isWatchAppInstalled]
  }

  func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
    if activationState == .activated, let json = pending { pending = nil; _ = send(json) }
  }
  func sessionDidBecomeInactive(_ session: WCSession) {}
  func sessionDidDeactivate(_ session: WCSession) { session.activate() }
}

public class BeyondRepWatchModule: Module {
  public func definition() -> ModuleDefinition {
    Name("BeyondRepWatch")
    OnCreate { BeyondRepWatchLink.shared.start() }
    Function("update") { (json: String) -> Bool in
      guard json.count <= 4000 else { return false }
      return BeyondRepWatchLink.shared.send(json)
    }
    Function("status") { () -> [String: Bool] in BeyondRepWatchLink.shared.status() }
  }
}
