import Foundation
import HealthKit
import WatchKit

// Apple Health workout session on the watch during a BeyondRep workout: live heart rate shown on the watch and sent
// to the phone (which records it with the sets), and, when the person saves workouts to Apple Health, the watch
// saves the workout itself (heart rate, calories, rings) under BeyondRep's sync identifier so the phone skips its
// own copy. Only in builds whose watch profile includes HealthKit (Info.plist BeyondRepWorkoutSessions).
@MainActor
final class WorkoutTracker: NSObject, ObservableObject {
  static let shared = WorkoutTracker()
  @Published private(set) var heartRate: Int?
  @Published private(set) var running = false
  @Published private(set) var paused = false
  private let store = HKHealthStore()
  private var session: HKWorkoutSession?
  private var builder: HKLiveWorkoutBuilder?
  // The phone workout this session belongs to. Nil while a start from the watch waits for the phone.
  private(set) var workoutId: String?
  private var pendingWorkoutId: String?
  private var startedAt = Date.distantPast
  private var lastSent = Date.distantPast

  nonisolated static var enabled: Bool {
    (Bundle.main.object(forInfoDictionaryKey: "BeyondRepWorkoutSessions") as? Bool) == true && HKHealthStore.isHealthDataAvailable()
  }

  private func authorize() async -> Bool {
    let share: Set<HKSampleType> = [HKObjectType.workoutType()]
    let read: Set<HKObjectType> = [HKQuantityType(.heartRate), HKQuantityType(.activeEnergyBurned), HKObjectType.workoutType()]
    do { try await store.requestAuthorization(toShare: share, read: read); return true } catch { return false }
  }

  func start(workoutId: String?, activityType: String? = nil, configuration: HKWorkoutConfiguration? = nil) async {
    guard Self.enabled, session == nil else {
      if let workoutId { adopt(workoutId) }
      return
    }
    guard await authorize() else { pendingWorkoutId = nil; return }
    let config = configuration ?? {
      let c = HKWorkoutConfiguration()
      c.activityType = activityType == "cardio" ? .mixedCardio : .traditionalStrengthTraining
      c.locationType = .indoor
      return c
    }()
    do {
      let s = try HKWorkoutSession(healthStore: store, configuration: config)
      let b = s.associatedWorkoutBuilder()
      b.dataSource = HKLiveWorkoutDataSource(healthStore: store, workoutConfiguration: config)
      s.delegate = self
      b.delegate = self
      session = s; builder = b
      self.workoutId = workoutId ?? pendingWorkoutId
      pendingWorkoutId = nil
      running = true
      let now = Date()
      startedAt = now
      s.startActivity(with: now)
      try await b.beginCollection(at: now)
    } catch {
      session?.end(); builder?.discardWorkout(); reset()
    }
  }

  // The phone's workout started (or was already running): tie this session to it.
  func adopt(_ id: String) {
    if running && workoutId == nil { workoutId = id }
    else if !running && workoutId == nil { pendingWorkoutId = id }
  }

  // A start from the watch that the phone never picked up (BeyondRep not opened) ends after 30 minutes unsaved.
  var waitingTooLong: Bool { running && workoutId == nil && Date().timeIntervalSince(startedAt) > 1800 }

  func end(save: Bool) async {
    guard let s = session, let b = builder else { return }
    let id = workoutId
    s.end()
    var saved = false
    do {
      try await b.endCollection(at: Date())
      if save, let id {
        try await b.addMetadata([HKMetadataKeySyncIdentifier: "beyondrep:" + id, HKMetadataKeySyncVersion: 100])
        _ = try await b.finishWorkout()
        saved = true
      } else {
        b.discardWorkout()
      }
    } catch {
      b.discardWorkout()
    }
    reset()
    if let id { PhoneLink.shared.sendWorkoutEnded(id: id, saved: saved) }
  }

  func pause() {
    guard running, !paused, let s = session else { return }
    s.pause()
    paused = true
  }

  func resume() {
    guard running, paused, let s = session else { return }
    s.resume()
    paused = false
  }

  private func reset() {
    session = nil; builder = nil; workoutId = nil; running = false; paused = false; heartRate = nil
  }

  fileprivate func heartRateArrived(_ bpm: Int) {
    heartRate = bpm
    // Every 5 seconds is plenty for per-set averages and keeps the radio quiet.
    if Date().timeIntervalSince(lastSent) >= 5 {
      lastSent = Date()
      PhoneLink.shared.sendHeartRate(bpm, workoutId: workoutId)
    }
  }

  fileprivate func failed() {
    builder?.discardWorkout()
    reset()
  }
}

extension WorkoutTracker: HKWorkoutSessionDelegate {
  nonisolated func workoutSession(_ workoutSession: HKWorkoutSession, didChangeTo toState: HKWorkoutSessionState,
                                  from fromState: HKWorkoutSessionState, date: Date) {
    Task { @MainActor in
      if toState == .paused { WorkoutTracker.shared.paused = true }
      else if toState == .running { WorkoutTracker.shared.paused = false }
    }
  }
  nonisolated func workoutSession(_ workoutSession: HKWorkoutSession, didFailWithError error: Error) {
    Task { @MainActor in WorkoutTracker.shared.failed() }
  }
}

extension WorkoutTracker: HKLiveWorkoutBuilderDelegate {
  nonisolated func workoutBuilderDidCollectEvent(_ workoutBuilder: HKLiveWorkoutBuilder) {}
  nonisolated func workoutBuilder(_ workoutBuilder: HKLiveWorkoutBuilder, didCollectDataOf collectedTypes: Set<HKSampleType>) {
    let type = HKQuantityType(.heartRate)
    guard collectedTypes.contains(type), let q = workoutBuilder.statistics(for: type)?.mostRecentQuantity() else { return }
    let bpm = Int(q.doubleValue(for: HKUnit.count().unitDivided(by: .minute())).rounded())
    guard bpm > 30 && bpm < 230 else { return }
    Task { @MainActor in WorkoutTracker.shared.heartRateArrived(bpm) }
  }
}

// The iPhone can launch the watch app straight into a workout session (HKHealthStore.startWatchApp) when a
// BeyondRep workout starts there.
final class WatchAppDelegate: NSObject, WKApplicationDelegate {
  func handle(_ workoutConfiguration: HKWorkoutConfiguration) {
    Task { @MainActor in
      await WorkoutTracker.shared.start(workoutId: PhoneLink.shared.payload?.live?.workoutId, configuration: workoutConfiguration)
    }
  }
}
