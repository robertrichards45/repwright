import SwiftUI
import AVFoundation
import WatchKit
import Security
import WatchConnectivity

// Talk to Coach on the watch (owner request 2026-12-21): one tap opens the microphone, the person just talks
// ("done", "got 6 at 175", "skip rest", "how long left?"), and the watch acts on what Coach understood.
// Same Coach as the iPhone (owner request 2026-12-22): workout controls (log set, skip rest, pause, resume, finish,
// start) are done by the watch itself; anything else (swap an exercise, change the plan, nutrition, questions) goes to
// the iPhone's own Coach, with its tools, memory and chat, and its changes are confirmed on the watch. When the
// iPhone can't be reached, the watch's own short answer is used instead.
// The clip goes straight from the watch to BeyondRep's server, so workout controls work with the iPhone locked in a pocket. Sets are logged the
// same way as the watch's Log set button: saved on the watch until the iPhone confirms them.

struct VoiceConfig: Codable {
  var consent: Bool
  var origin: String?
  var pass: String?
  var provider: String?
  var units: String?
  var coach: String?
  var style: String?
  var voice: String?
  var intensity: String?
  var adult: Bool?
}

// The settings the iPhone sends (only with the person's AI consent), kept in the watch's Keychain.
enum VoiceConfigStore {
  private static let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                            kSecAttrService as String: "com.robert.repwright.watchvoice",
                                            kSecAttrAccount as String: "config"]
  static func save(_ json: String) {
    guard let data = json.data(using: .utf8), let config = try? JSONDecoder().decode(VoiceConfig.self, from: data) else { return }
    SecItemDelete(base as CFDictionary)
    guard config.consent else { return }
    var add = base
    add[kSecValueData as String] = data
    add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    SecItemAdd(add as CFDictionary, nil)
  }
  static func load() -> VoiceConfig? {
    var query = base
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var out: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &out) == errSecSuccess, let data = out as? Data,
          let config = try? JSONDecoder().decode(VoiceConfig.self, from: data), config.consent,
          config.origin?.hasPrefix("https://") == true, !(config.pass ?? "").isEmpty else { return nil }
    return config
  }
}

// One watch Coach reply, streamed (premium pass 2026-12-23). The first line is Coach's decision (JSON), shown and acted
// on at once; the rest is the Coach voice as 16-bit mono PCM at 24 kHz, played while it is still arriving, so the watch
// starts speaking about a second after the decision instead of after a second request and a whole WAV download.
// A server that answers with plain JSON (no voice, an error, or an older release) is passed to onPlain unchanged.
final class CoachReplyStream: NSObject, URLSessionDataDelegate, @unchecked Sendable {
  private let queue: OperationQueue = { let q = OperationQueue(); q.maxConcurrentOperationCount = 1; return q }()
  private var session: URLSession?
  private var task: URLSessionDataTask?
  private var status = 0
  private var streaming = false
  private var head = Data()
  private var body = Data()
  private var decided = false
  private var play = false
  private var pending = Data()
  private var scheduled = 0
  private var ended = false
  private var stopped = false
  // True while playback is paused because the stream fell behind; it resumes once a cushion has arrived again.
  private var refilling = false
  private var engine: AVAudioEngine?
  private var node: AVAudioPlayerNode?
  private let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 24000, channels: 1, interleaved: false)
  // Called on the main thread.
  var onDecision: (([String: Any]) -> Bool)?
  var onPlain: ((Int, [String: Any]) -> Void)?
  var onFailure: (() -> Void)?
  var onSpoken: (() -> Void)?

  func start(_ request: URLRequest) {
    let s = URLSession(configuration: .default, delegate: self, delegateQueue: queue)
    session = s
    task = s.dataTask(with: request)
    task?.resume()
  }

  func cancel() {
    queue.addOperation { [self] in
      stopped = true
      task?.cancel()
      session?.invalidateAndCancel()
      node?.stop(); engine?.stop()
      node = nil; engine = nil
    }
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                  completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
    let http = response as? HTTPURLResponse
    status = http?.statusCode ?? 0
    streaming = status == 200 && (http?.value(forHTTPHeaderField: "Content-Type") ?? "").hasPrefix("application/vnd.beyondrep.watch-reply")
    completionHandler(.allow)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    if stopped { return }
    guard streaming else { if body.count < 256_000 { body.append(data) }; return }
    guard decided else {
      guard let newline = data.firstIndex(of: 0x0A) else {
        head.append(data)
        if head.count > 64_000 { stopped = true; task?.cancel() }
        return
      }
      head.append(data[data.startIndex..<newline])
      decided = true
      let json = (try? JSONSerialization.jsonObject(with: head)) as? [String: Any] ?? [:]
      let gate = DispatchSemaphore(value: 0)
      var speak = false
      DispatchQueue.main.async { speak = self.onDecision?(json) ?? false; gate.signal() }
      gate.wait()
      play = speak
      if play { audio(Data(data[data.index(after: newline)...])) }
      return
    }
    if play { audio(data) }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    if stopped { return }
    guard streaming else {
      let json = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] ?? [:]
      let failed = error != nil && body.isEmpty, code = status
      stopped = true
      self.session?.finishTasksAndInvalidate()
      DispatchQueue.main.async { if failed { self.onFailure?() } else { self.onPlain?(code, json) } }
      return
    }
    guard decided else {
      stopped = true
      self.session?.finishTasksAndInvalidate()
      DispatchQueue.main.async { self.onFailure?() }
      return
    }
    if play, pending.count >= 2 { schedule(pending.prefix(pending.count & ~1)) }
    pending.removeAll()
    ended = true
    resumeIfRefilling()
    finishIfDone()
  }

  // 24 kHz 16-bit mono is 48,000 bytes a second. The watch's connection (often through the iPhone) arrives in
  // bursts, so a 0.2 s head start kept running dry mid-sentence and the voice chopped. Start after 0.75 s,
  // schedule 0.25 s pieces, and if the stream still falls behind, pause cleanly and wait for 0.5 s more
  // instead of stuttering through every gap.
  private static let headStart = 36_000, piece = 12_000, refill = 24_000

  private func audio(_ data: Data) {
    pending.append(data)
    let waitingToStart = engine == nil || refilling
    if waitingToStart && pending.count < (engine == nil ? Self.headStart : Self.refill) { return }
    while pending.count >= Self.piece {
      schedule(pending.prefix(Self.piece))
      pending.removeFirst(Self.piece)
    }
    resumeIfRefilling()
  }

  private func resumeIfRefilling() {
    guard refilling, scheduled > 0, !stopped else { return }
    refilling = false
    node?.play()
  }

  private func schedule(_ bytes: Data) {
    guard let format, !stopped else { return }
    if engine == nil {
      let session = AVAudioSession.sharedInstance()
      try? session.setCategory(.playback, mode: .default, options: [.duckOthers])
      try? session.setActive(true)
      let e = AVAudioEngine(), n = AVAudioPlayerNode()
      e.attach(n)
      e.connect(n, to: e.mainMixerNode, format: format)
      do { try e.start() } catch { play = false; return }
      n.play()
      engine = e; node = n
    }
    let frames = bytes.count / 2
    guard frames > 0, let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frames)),
          let out = buffer.floatChannelData?[0] else { return }
    buffer.frameLength = AVAudioFrameCount(frames)
    bytes.withUnsafeBytes { raw in
      for i in 0..<frames { out[i] = Float(Int16(littleEndian: raw.loadUnaligned(fromByteOffset: i * 2, as: Int16.self))) / 32768 }
    }
    scheduled += 1
    node?.scheduleBuffer(buffer) { [weak self] in
      guard let self else { return }
      self.queue.addOperation {
        self.scheduled -= 1
        // Ran out before the stream finished: pause instead of playing silence between late pieces.
        if self.scheduled == 0, !self.ended, !self.stopped, !self.refilling { self.refilling = true; self.node?.pause() }
        self.finishIfDone()
      }
    }
  }

  private func finishIfDone() {
    guard ended, scheduled == 0, !stopped else { return }
    stopped = true
    node?.stop(); engine?.stop()
    node = nil; engine = nil
    session?.finishTasksAndInvalidate()
    DispatchQueue.main.async { self.onSpoken?() }
  }
}

// A change the iPhone's Coach is waiting for a yes on, confirmed or cancelled from the watch.
struct PhoneChange: Equatable { var id: String; var title: String }

// What the watch did with a voice request, said back to the person.
struct VoiceResult {
  var text: String?
  var failed = false
  var done = false
  var confirmFinish = false
}

@MainActor
final class VoiceCoach: NSObject, ObservableObject, AVAudioPlayerDelegate {
  static let shared = VoiceCoach()
  enum Phase: Equatable { case idle, listening, thinking, answered, failed }
  @Published private(set) var phase: Phase = .idle
  @Published private(set) var level: Double = 0
  @Published private(set) var heard = ""
  @Published private(set) var reply = ""
  @Published var confirmFinish = false
  @Published private(set) var phoneChange: PhoneChange?
  @Published var presented = false
  private var recorder: AVAudioRecorder?
  private var meter: Timer?
  private var started = Date.distantPast
  private var spoke: Date?
  private var quiet: Date?
  private var floor = 0.0
  private var request: Task<Void, Never>?
  private var generation = 0
  // A finished action (set logged, rest skipped) returns to the workout once Coach has said it.
  private var autoClose = false
  private var player: AVAudioPlayer?
  private var speech: Task<Void, Never>?
  private var replyStream: CoachReplyStream?
  private var streamSpeaking = false
  private var fileURL: URL { FileManager.default.temporaryDirectory.appendingPathComponent("coach-voice.m4a") }


  var speakReplies: Bool { UserDefaults.standard.object(forKey: "watchCoachSpeakReplies") as? Bool ?? true }

  func open() { presented = true }

  // Called as soon as the Coach screen appears: the microphone opens straight away, no second button.
  func listen() {
    cancel()
    heard = ""; reply = ""; confirmFinish = false; phoneChange = nil
    guard VoiceConfigStore.load() != nil else {
      fail("Turn on AI Coach in BeyondRep on your iPhone, then open the app there once.")
      return
    }
    phase = .listening
    AVAudioApplication.requestRecordPermission { granted in
      Task { @MainActor in
        guard self.phase == .listening, self.recorder == nil else { return }
        if granted { self.beginRecording() }
        else { self.fail("Allow the microphone for BeyondRep: Settings on your watch → Privacy & Security → Microphone.") }
      }
    }
  }

  private func beginRecording() {
    stopSpeaking()
    do {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.playAndRecord, mode: .default, options: [.mixWithOthers])
      try session.setActive(true)
      try? FileManager.default.removeItem(at: fileURL)
      let settings: [String: Any] = [AVFormatIDKey: Int(kAudioFormatMPEG4AAC), AVSampleRateKey: 16000,
                                     AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 32000,
                                     AVEncoderAudioQualityKey: AVAudioQuality.medium.rawValue]
      let r = try AVAudioRecorder(url: fileURL, settings: settings)
      r.isMeteringEnabled = true
      guard r.record(forDuration: 15) else { throw CocoaError(.featureUnsupported) }
      recorder = r
    } catch {
      fail("The microphone couldn't start. Try again.")
      return
    }
    started = Date(); spoke = nil; quiet = nil; floor = 0; level = 0
    WKInterfaceDevice.current().play(.start)
    meter = Timer.scheduledTimer(withTimeInterval: 0.08, repeats: true) { [weak self] _ in
      Task { @MainActor in self?.tick() }
    }
  }

  // Level for the pulsing microphone, and stop on its own about a second after the person stops talking. The quiet
  // level adapts to the room (gym music), so speech is measured against what the microphone hears without it.
  private func tick() {
    guard phase == .listening, let r = recorder else { return }
    guard r.isRecording else { finishListening(); return }
    r.updateMeters()
    let db = Double(r.averagePower(forChannel: 0))
    level = max(0, min(1, (db + 50) / 45))
    floor = floor == 0 ? db : min(floor + 0.05, db)
    let now = Date()
    if db > floor + 14 && db > -42 { if spoke == nil { spoke = now }; quiet = nil }
    else if spoke != nil && db < floor + 7 { if quiet == nil { quiet = now } }
    if let q = quiet, now.timeIntervalSince(q) > 0.85, let s = spoke, q.timeIntervalSince(s) > 0.25 { finishListening() }
    else if spoke == nil && now.timeIntervalSince(started) > 7 {
      stopRecorder()
      fail("I didn't hear anything. Tap the mic and try again.")
    }
  }

  // Also the tap on the pulsing microphone: send now.
  func finishListening() {
    guard phase == .listening else { return }
    guard recorder != nil else { return }
    stopRecorder()
    guard let data = try? Data(contentsOf: fileURL), data.count > 1500 else {
      fail("I didn't catch that. Tap the mic and try again.")
      return
    }
    send(["audio": data.base64EncodedString()])
  }

  func sendTyped(_ text: String) {
    let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !words.isEmpty, words.utf16.count <= 400 else { return }
    cancel()
    heard = words
    send(["text": words])
  }

  private func send(_ fields: [String: Any]) {
    guard let config = VoiceConfigStore.load(), let origin = config.origin, let url = URL(string: origin + "/api/watch-coach") else {
      fail("Turn on AI Coach in BeyondRep on your iPhone, then open the app there once.")
      return
    }
    phase = .thinking
    WKInterfaceDevice.current().play(.click)
    var body = fields
    body["state"] = PhoneLink.shared.voiceState(coach: config.coach)
    // Ask for the spoken reply in the same response, streamed in the Coach voice chosen on the iPhone.
    // When the iPhone is reachable its own Coach answers anything that isn't a workout control, so the server only
    // voices workout-control replies then.
    body["phone"] = phoneReachable
    // Only what the AI marks "phone" goes to the iPhone's Coach; questions are answered here straight away
    // (owner report 2026-12-23: a schedule question waited on a sleeping iPhone app, then failed).
    body["route"] = "ai"
    if speakReplies {
      body["speak"] = true
      body["style"] = config.style ?? "motivational"
      body["voice"] = config.voice ?? "auto"
      body["intensity"] = config.intensity ?? "normal"
      body["adult"] = config.adult == true
    }
    generation += 1
    let mine = generation
    var req = URLRequest(url: url, timeoutInterval: 25)
    req.httpMethod = "POST"
    req.setValue("application/json", forHTTPHeaderField: "content-type")
    req.setValue(config.pass, forHTTPHeaderField: "x-rw-pass")
    req.setValue(config.provider ?? "openai", forHTTPHeaderField: "x-rw-provider")
    guard let payload = try? JSONSerialization.data(withJSONObject: body) else { fail("Coach couldn't answer. Try again."); return }
    req.httpBody = payload
    let stream = CoachReplyStream()
    stream.onDecision = { [weak self] json in
      MainActor.assumeIsolated {
        guard let self, mine == self.generation, self.phase == .thinking else { return false }
        return self.handle(json, streamed: true)
      }
    }
    stream.onSpoken = { [weak self] in
      MainActor.assumeIsolated {
        guard let self, mine == self.generation else { return }
        self.streamSpeaking = false
        self.finishSpeaking()
      }
    }
    stream.onPlain = { [weak self] status, json in
      MainActor.assumeIsolated {
        guard let self, mine == self.generation, self.phase == .thinking else { return }
        guard status == 200 else { self.fail(Self.message(status, json["error"] as? String)); return }
        _ = self.handle(json, streamed: false)
      }
    }
    stream.onFailure = { [weak self] in
      MainActor.assumeIsolated {
        guard let self, mine == self.generation, self.phase == .thinking || self.streamSpeaking else { return }
        if self.phase == .thinking { self.fail("Coach couldn't be reached. Check that your watch or iPhone is online, then try again.") }
        else { self.streamSpeaking = false; self.finishSpeaking() }
      }
    }
    replyStream = stream
    stream.start(req)
  }

  private static func message(_ status: Int, _ error: String?) -> String {
    switch status {
    case 401: return "Coach couldn't sign in. Open BeyondRep on your iPhone once, then try again."
    case 409: return "Open BeyondRep on your iPhone once to update Coach, then try again."
    case 429: return "Coach is busy right now. Try again in a moment."
    case 503: return error.map { String($0.prefix(140)) } ?? "Coach is unavailable right now."
    default: return "Coach couldn't answer. Try again."
    }
  }

  // The watch carries out the action itself and says what actually happened; Coach's own words follow.
  @discardableResult
  private func handle(_ json: [String: Any], streamed: Bool = false) -> Bool {
    if let words = json["heard"] as? String, !words.isEmpty { heard = words }
    let action = json["action"] as? [String: Any] ?? [:]
    let said = (json["reply"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    // A change the watch can't make, or a question about data it doesn't have: the iPhone's full Coach answers, with
    // this reply as the fallback. Everything else (schedule, today's workout, the set, technique) is answered here.
    // Safety replies and a set refused because its numbers weren't what was said ("checked") stay on the watch.
    if (action["type"] as? String ?? "none") == "none", json["phone"] as? Bool == true, json["safety"] as? Bool != true,
       json["checked"] == nil, !heard.isEmpty, phoneReachable {
      askPhone(heard, fallback: said.isEmpty ? nil : said)
      return false
    }
    let result = PhoneLink.shared.performVoice(action)
    confirmFinish = result.confirmFinish
    let parts = result.failed ? [result.text] : [result.text, said]
    reply = parts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ")
    if reply.isEmpty { reply = "Okay." }
    phase = .answered
    WKInterfaceDevice.current().play(result.failed ? .failure : .success)
    // A done action closes the Coach screen by itself, back to the set or the rest timer: after the spoken reply,
    // or after a few seconds to read it when replies aren't spoken. Answers to questions stay until closed.
    autoClose = result.done && !result.confirmFinish
    // Streamed voice: play it only when the action worked and the server is sending it (audio == "stream").
    let voiceComing = streamed && (json["audio"] as? String) == "stream"
    if result.failed || (streamed && !voiceComing) { finishSpeaking(); return false }
    if voiceComing { streamSpeaking = true; return true }
    speak(reply)
    return false
  }

  private var phoneReachable: Bool {
    WCSession.isSupported() && WCSession.default.activationState == .activated && WCSession.default.isReachable
  }

  // Sends the words (or a Confirm / Cancel for a waiting change) to the iPhone's Coach and shows its reply.
  // Live only: never queued, because a request is answered against the workout as it is right now.
  private func askPhone(_ text: String, change: PhoneChange? = nil, answer: String = "", fallback: String?) {
    guard phoneReachable else {
      if let fallback { show(fallback) } else { fail("Open BeyondRep on your iPhone, then try again.") }
      return
    }
    phase = .thinking
    generation += 1
    let mine = generation
    let live = PhoneLink.shared.payload?.live
    let key = live?.key ?? ""
    var message: [String: Any] = ["action": "coachRequest", "id": UUID().uuidString, "text": String(text.prefix(400)),
                                  "workoutId": key.isEmpty ? "" : (live?.workoutId ?? ""), "key": key,
                                  "at": Date().timeIntervalSince1970 * 1000]
    if let change, ["confirm", "cancel"].contains(answer) { message["changeId"] = change.id; message["answer"] = answer }
    let unreachable: @MainActor () -> Void = {
      guard mine == self.generation, self.phase == .thinking else { return }
      if let fallback { self.show(fallback) } else { self.fail("Coach on your iPhone didn't answer. Check your iPhone, then try again.") }
    }
    WCSession.default.sendMessage(message, replyHandler: { r in
      let said = (r["text"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      let cid = r["confirmId"] as? String ?? "", title = r["confirmTitle"] as? String ?? "", ok = r["ok"] as? Bool == true
      Task { @MainActor in
        guard mine == self.generation, self.phase == .thinking else { return }
        guard !said.isEmpty else { unreachable(); return }
        // The iPhone app is asleep (its Coach can't answer in the background): use Coach's answer from the server,
        // which already has today's workout and the week's plan. Talking to Coach never needs the app open.
        if !ok && cid.isEmpty, let fallback { self.show(fallback); return }
        self.phoneChange = cid.isEmpty ? nil : PhoneChange(id: cid, title: title.isEmpty ? "this change" : title)
        self.show(said, failed: !ok && cid.isEmpty)
      }
    }, errorHandler: { _ in Task { @MainActor in unreachable() } })
    DispatchQueue.main.asyncAfter(deadline: .now() + 22) { Task { @MainActor in unreachable() } }
  }

  // Confirm or Cancel on the watch for the change the iPhone's Coach is waiting on.
  func answerChange(_ confirm: Bool) {
    guard let change = phoneChange else { return }
    stopSpeaking()
    heard = ""
    phoneChange = nil
    askPhone(confirm ? "Confirm" : "Cancel", change: change, answer: confirm ? "confirm" : "cancel", fallback: nil)
  }

  private func show(_ text: String, failed: Bool = false) {
    reply = text
    phase = failed ? .failed : .answered
    autoClose = false
    WKInterfaceDevice.current().play(failed ? .failure : .success)
    if failed { deactivateAudio() } else { speak(text) }
  }

  private func fail(_ text: String) {
    stopRecorder()
    reply = text
    phase = .failed
    WKInterfaceDevice.current().play(.failure)
    deactivateAudio()
  }

  // Spoken in the Coach voice chosen on the iPhone (owner rule: the voice never switches to a system voice). The
  // reply is already on screen and the wrist has tapped; the voice follows when it arrives, or not at all.
  private func speak(_ text: String) {
    guard speakReplies, let config = VoiceConfigStore.load(), let origin = config.origin,
          let url = URL(string: origin + "/api/guided-voice") else { finishSpeaking(); return }
    let mine = generation
    speech = Task { @MainActor in
      do {
        var req = URLRequest(url: url, timeoutInterval: 15)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "content-type")
        req.setValue(config.pass, forHTTPHeaderField: "x-rw-pass")
        req.setValue("openai", forHTTPHeaderField: "x-rw-provider")
        req.httpBody = try JSONSerialization.data(withJSONObject: ["text": String(text.prefix(480)), "style": config.style ?? "motivational",
          "voice": config.voice ?? "auto", "intensity": config.intensity ?? "normal", "adult": config.adult == true])
        let (data, response) = try await URLSession.shared.data(for: req)
        guard mine == self.generation else { return }
        guard self.phase == .answered, (response as? HTTPURLResponse)?.statusCode == 200,
              !data.isEmpty, data.count <= 2_097_152 else { self.finishSpeaking(); return }
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playback, mode: .default, options: [.duckOthers])
        try session.setActive(true)
        let player = try AVAudioPlayer(data: data)
        player.delegate = self
        self.player = player
        guard player.play() else { self.finishSpeaking(); return }
      } catch {
        if mine == self.generation { self.finishSpeaking() }
      }
    }
  }

  nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
    Task { @MainActor in
      guard self.player === player else { return }
      self.finishSpeaking()
    }
  }

  private var isSpeaking: Bool { player?.isPlaying == true || streamSpeaking }

  private func finishSpeaking() {
    player = nil
    deactivateAudio()
    guard autoClose, phase == .answered else { return }
    let mine = generation
    DispatchQueue.main.asyncAfter(deadline: .now() + (speakReplies ? 0.8 : 3.5)) {
      if mine == self.generation, self.phase == .answered, self.autoClose { self.close() }
    }
  }

  private func stopSpeaking() {
    speech?.cancel(); speech = nil
    player?.stop(); player = nil
    replyStream?.cancel(); replyStream = nil
    streamSpeaking = false
  }

  private func stopRecorder() {
    meter?.invalidate(); meter = nil
    recorder?.stop(); recorder = nil
    level = 0
  }

  private func deactivateAudio() {
    guard !isSpeaking else { return }
    try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
  }

  private func cancel() {
    generation += 1
    autoClose = false
    request?.cancel(); request = nil
    stopRecorder()
    stopSpeaking()
  }

  func close() {
    cancel()
    phase = .idle
    confirmFinish = false
    phoneChange = nil
    presented = false
    deactivateAudio()
  }
}

// The microphone: breathes while listening and grows with the voice.
struct PulsingMic: View {
  let level: Double
  let active: Bool
  @State private var breathe = false
  var body: some View {
    ZStack {
      Circle().fill(Color.brCrimson.opacity(0.22))
        .scaleEffect(active ? (breathe ? 1.0 : 0.82) + level * 0.18 : 0.8)
      Circle().fill(Color.brCrimson.opacity(0.42))
        .scaleEffect(active ? 0.72 + level * 0.2 : 0.7)
      Circle().fill(LinearGradient(colors: [Color.brEmber, Color.brCrimson], startPoint: .top, endPoint: .bottom))
        .scaleEffect(0.56)
      Image(systemName: "mic.fill")
        .font(.system(size: 30, weight: .bold))
        .foregroundStyle(.white)
    }
    .animation(.easeOut(duration: 0.12), value: level)
    .onAppear { withAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true)) { breathe = true } }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(active ? "Listening. Tap to send." : "Microphone")
  }
}

// The one Coach button on the main screens: a tap opens the microphone straight away.
struct CoachMicButton: View {
  @EnvironmentObject var voice: VoiceCoach
  let hint: String
  var body: some View {
    Button { voice.open() } label: {
      VStack(spacing: 3) {
        ZStack {
          Circle().fill(LinearGradient(colors: [Color.brEmber, Color.brCrimson], startPoint: .top, endPoint: .bottom))
          Image(systemName: "mic.fill").font(.system(size: 24, weight: .bold)).foregroundStyle(.white)
        }
        .frame(width: 58, height: 58)
        Text("Talk to Coach").font(.system(size: 13, weight: .bold, design: .rounded))
        Text(hint).font(.system(size: 10, design: .rounded)).foregroundStyle(Color.brMuted)
          .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
      }
      .frame(maxWidth: .infinity)
    }
    .buttonStyle(.plain)
    .accessibilityLabel("Talk to Coach")
    .accessibilityHint(hint)
  }
}

struct VoiceCoachView: View {
  @EnvironmentObject var voice: VoiceCoach
  @EnvironmentObject var link: PhoneLink
  var body: some View {
    ScrollView {
      VStack(spacing: 8) {
        switch voice.phase {
        case .idle, .listening:
          Button { voice.finishListening() } label: {
            PulsingMic(level: voice.level, active: voice.phase == .listening).frame(width: 108, height: 108)
          }
          .buttonStyle(.plain)
          Text("Listening…").font(.system(.headline, design: .rounded))
          Text("Say “done”, “got 6 at 175”, “swap this for dumbbells”, or ask anything. Tap the mic to send.")
            .font(.system(size: 11, design: .rounded)).foregroundStyle(Color.brMuted)
            .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
          TextFieldLink(prompt: Text("Type to Coach")) {
            Label("Type instead", systemImage: "keyboard").font(.system(size: 12, design: .rounded))
          } onSubmit: { voice.sendTyped($0) }
        case .thinking:
          ProgressView().tint(Color.brEmber).padding(.top, 20)
          Text("Coach is thinking…").font(.system(.headline, design: .rounded))
          if !voice.heard.isEmpty {
            Text("“\(voice.heard)”").font(.system(size: 12, design: .rounded)).foregroundStyle(Color.brMuted)
              .multilineTextAlignment(.center)
          }
        case .answered, .failed:
          if !voice.heard.isEmpty {
            Text("“\(voice.heard)”").font(.system(size: 12, design: .rounded)).foregroundStyle(Color.brMuted)
              .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
          }
          Text(voice.reply)
            .font(.system(.body, design: .rounded).weight(.semibold))
            .foregroundStyle(voice.phase == .failed ? Color.brEmber : Color.white)
            .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
          if let change = voice.phoneChange {
            Button { voice.answerChange(true) } label: { Label("Confirm", systemImage: "checkmark").frame(maxWidth: .infinity) }
              .tint(Color.brCrimson)
              .accessibilityHint("Saves \(change.title)")
            Button("Cancel") { voice.answerChange(false) }
          } else if voice.confirmFinish {
            Button("Finish workout", role: .destructive) { link.finishFromVoice(); voice.close() }
            Button("Keep going") { voice.close() }
          } else {
            Button { voice.listen() } label: { Label("Talk again", systemImage: "mic.fill").frame(maxWidth: .infinity) }
              .tint(Color.brCrimson)
            Button("Done") { voice.close() }
          }
        }
      }
      .frame(maxWidth: .infinity)
    }
    .onAppear { if voice.phase == .idle { voice.listen() } }
    // Closed by the system's close button or by finishing: stop listening, speaking and any request.
    .onDisappear { voice.close() }
  }
}
