import CoreMotion
import Foundation
import SwiftUI

enum WatchRepExercise {
  case curl, hammerCurl, shoulderPress, lateralRaise, benchPress, tricepsExtension, row

  static func from(_ name: String) -> WatchRepExercise? {
    let value = name.lowercased()
    if value.contains("hammer curl") { return .hammerCurl }
    if value.contains("curl") { return .curl }
    if value.contains("shoulder press") || value.contains("overhead press") { return .shoulderPress }
    if value.contains("lateral raise") { return .lateralRaise }
    if value.contains("bench press") { return .benchPress }
    if value.contains("triceps") || value.contains("extension") { return .tricepsExtension }
    if value.contains("row") { return .row }
    return nil
  }
}

/// Local-only assisted counting. It reports suggestions but never logs a set.
@MainActor
final class RepMotionCapture: ObservableObject {
  @Published private(set) var suggestedReps = 0
  @Published private(set) var confidence = 0.0
  @Published private(set) var supported = false

  private let motion = CMMotionManager()
  private var exercise: WatchRepExercise?
  private var baseline = 0.0
  private var filtered = 0.0
  private var phase = 0
  private var highAt: TimeInterval?
  private var count = 0

  func start(for name: String) {
    stop()
    guard let exercise = WatchRepExercise.from(name), motion.isDeviceMotionAvailable else { return }
    self.exercise = exercise
    supported = true
    motion.deviceMotionUpdateInterval = 1.0 / 30.0
    motion.startDeviceMotionUpdates(to: .main) { [weak self] sample, _ in
      guard let self, let sample else { return }
      self.ingest(sample.userAcceleration.x, y: sample.userAcceleration.y, z: sample.userAcceleration.z,
                  timestamp: sample.timestamp)
    }
  }

  func stop() {
    motion.stopDeviceMotionUpdates()
    exercise = nil
    suggestedReps = 0
    confidence = 0
    supported = false
    baseline = 0
    filtered = 0
    phase = 0
    highAt = nil
    count = 0
  }

  private func ingest(_ x: Double, y: Double, z: Double, timestamp: TimeInterval) {
    let value: Double
    switch exercise {
    case .curl?, .hammerCurl?, .tricepsExtension?, .row?: value = y
    case .shoulderPress?, .lateralRaise?: value = z
    case .benchPress?: value = x
    case nil: return
    }
    if highAt == nil && baseline == 0 && filtered == 0 {
      baseline = value
      filtered = value
      return
    }
    baseline += (value - baseline) * 0.025
    filtered += (value - filtered) * 0.35
    let signal = filtered - baseline
    let threshold = 0.20
    if phase == 0, signal >= threshold {
      phase = 1
      highAt = timestamp
    } else if phase == 1, signal <= -threshold {
      phase = 2
    } else if phase == 2, signal >= threshold {
      let duration = timestamp - (highAt ?? timestamp)
      let tempo = max(0.0, 1.0 - abs(duration - 1.4) / 2.8)
      let amplitude = min(1.0, abs(signal) / (threshold * 2.0))
      let score = max(0.0, min(1.0, 0.55 * tempo + 0.45 * amplitude))
      phase = 1
      highAt = timestamp
      confidence = score
      if duration >= 0.35, duration <= 8.0, score >= 0.82 {
        count += 1
        suggestedReps = count
      }
    }
  }
}
