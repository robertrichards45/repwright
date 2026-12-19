import ActivityKit
import ExpoModulesCore
import Foundation

// Must match targets/widget/WorkoutActivity.swift field for field; ActivityKit pairs the two by type name.
@available(iOS 16.1, *)
struct BeyondRepWorkoutAttributes: ActivityAttributes {
  public struct ContentState: Codable, Hashable {
    var exercise: String
    var detail: String
    var next: String
    var completed: Int
    var total: Int
    var restStart: Double?
    var restEnd: Double?
    var done: Bool
  }
  var workoutId: String
  var workout: String
}

@available(iOS 16.1, *)
private struct SyncRequest: Decodable {
  var active: Bool
  var workoutId: String?
  var workout: String?
  var state: BeyondRepWorkoutAttributes.ContentState?
}

public class BeyondRepLiveActivityModule: Module {
  public func definition() -> ModuleDefinition {
    Name("BeyondRepLiveActivity")

    // Whether this iPhone can show Live Activities right now (iOS 16.2+, and the person hasn't turned them off).
    Function("available") { () -> Bool in
      if #available(iOS 16.2, *) { return ActivityAuthorizationInfo().areActivitiesEnabled }
      return false
    }

    // One call for everything: {active:false} ends any BeyondRep activity; {active:true, ...} updates the
    // activity for that workout or starts it (ending any left from another workout). Resolves with what happened.
    AsyncFunction("sync") { (json: String, promise: Promise) in
      guard #available(iOS 16.2, *) else { promise.resolve("unsupported"); return }
      guard json.count <= 4000, let data = json.data(using: .utf8),
            let req = try? JSONDecoder().decode(SyncRequest.self, from: data) else { promise.resolve("invalid"); return }
      Task {
        let current = Activity<BeyondRepWorkoutAttributes>.activities
        if !req.active {
          for a in current { await a.end(nil, dismissalPolicy: .immediate) }
          promise.resolve(current.isEmpty ? "none" : "ended")
          return
        }
        guard let id = req.workoutId, let name = req.workout, let state = req.state else { promise.resolve("invalid"); return }
        for a in current where a.attributes.workoutId != id { await a.end(nil, dismissalPolicy: .immediate) }
        let content = ActivityContent(state: state, staleDate: nil)
        if let existing = current.first(where: { $0.attributes.workoutId == id }) {
          await existing.update(content)
          promise.resolve("updated")
          return
        }
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { promise.resolve("disabled"); return }
        do {
          _ = try Activity.request(attributes: BeyondRepWorkoutAttributes(workoutId: id, workout: name), content: content, pushType: nil)
          promise.resolve("started")
        } catch {
          promise.resolve("failed")
        }
      }
    }
  }
}
