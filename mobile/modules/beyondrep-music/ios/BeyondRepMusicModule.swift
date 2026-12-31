import AVFoundation
import ExpoModulesCore
import MediaPlayer
import MusicKit
import UIKit

// Like Alice, use the system player; no streaming API key and no external navigation.
//
// Audio session ownership (owner report 2026-12-28: music still cutting out). The phone has ONE audio session for the
// whole app. Before this, four parts of BeyondRep set it in turn: the wake/dictation microphone (playAndRecord), the
// Coach cue player (playback), the web page's own sounds (WebKit: ambient, media playback, or a video-chat mode) and
// the rest sound. Every switch between them made iOS reconfigure the audio hardware, which is the skip or drop you
// hear in Apple Music or Spotify, and each switch also looked like a "route change" that restarted the microphone,
// which switched again. CoachAudio below now owns the session: one configuration (play and record, mixed with other
// apps, AirPods kept in music quality) that never changes category. Coach's voice, timer tones and the phone voice
// all play here; the web page plays nothing itself in this app.
public class BeyondRepMusicModule: Module {
  private var player: MPMusicPlayerController { MPMusicPlayerController.systemMusicPlayer }
  private var otherAudioObserver: NSObjectProtocol?
  private var routeChangeObserver: NSObjectProtocol?
  private var interruptionObserver: NSObjectProtocol?

  // The best installed voice for the phone's English (an enhanced or premium voice if the person downloaded one).
  static func coachVoice() -> AVSpeechSynthesisVoice? {
    let current = AVSpeechSynthesisVoice.currentLanguageCode()
    let language = current.hasPrefix("en") ? current : "en-US"
    let voices = AVSpeechSynthesisVoice.speechVoices().filter { $0.language == language }
    // Premium voices exist from iOS 16; this module still builds for iOS 15.1.
    if #available(iOS 16.0, *), let premium = voices.first(where: { $0.quality == .premium }) { return premium }
    return voices.first { $0.quality == .enhanced } ?? AVSpeechSynthesisVoice(language: language)
  }

  public func definition() -> ModuleDefinition {
    Name("BeyondRepMusic")

    // Ask with the media library first; if iPhone answers without showing anything (owner report 2026-12-19: no
    // pop-up and no Media & Apple Music switch in Settings), ask again through MusicKit, which presents the same
    // Apple Music permission on current iOS versions.
    AsyncFunction("authorize") { (promise: Promise) in
      MPMediaLibrary.requestAuthorization { status in
        if status == .authorized { promise.resolve(true); return }
        Task { @MainActor in
          let music = await MusicAuthorization.request()
          promise.resolve(music == .authorized || MPMediaLibrary.authorizationStatus() == .authorized)
        }
      }
    }.runOnQueue(.main)

    // Why access is missing, so the app can say exactly what to change: "denied" (the person said no; Settings
    // switch), "restricted" (Screen Time or device limits), "notDetermined" (never asked), "authorized".
    Function("authorizationStatus") { () -> String in
      switch MPMediaLibrary.authorizationStatus() {
      case .authorized: return "authorized"
      case .denied: return "denied"
      case .restricted: return "restricted"
      case .notDetermined: return "notDetermined"
      @unknown default: return "unknown"
      }
    }

    // Read-only: another app (Apple Music, Spotify, a podcast) is playing. Never activates or changes the session.
    Function("otherAudioPlaying") { () -> Bool in AVAudioSession.sharedInstance().isOtherAudioPlaying }

    // Tells the web app the moment another app's music starts or stops (owner report 2026-12-22: music still
    // cutting out). Until now the page only learned this from a check every 10 seconds, and a sound it played in
    // between took over as main media and stopped the music. Read-only; never changes the audio session.
    // Coach's spoken "rest is over", written to a sound file the rest notification plays (owner request 2026-12-22:
    // Coach says every time that rest is over, then the music comes back). A notification sound lowers music while
    // it plays and iPhone brings it back by itself, with the screen locked too. Rendered on the phone with an
    // installed voice: free, offline, nothing sent anywhere. Writes only Library/Sounds/coach-*.caf; never touches
    // the audio session. Resolves the file's path, or nil.
    AsyncFunction("renderSpeechSound") { (text: String, name: String, promise: Promise) in
      guard !text.isEmpty, text.count <= 300, name.range(of: "^coach-[A-Za-z0-9-]{1,60}$", options: .regularExpression) != nil,
            let library = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask).first else {
        promise.resolve(nil); return
      }
      let fm = FileManager.default
      let dir = library.appendingPathComponent("Sounds", isDirectory: true)
      try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
      // Keep the folder small: the two newest coach sounds stay (one may still be waiting in a notification).
      if let items = try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.contentModificationDateKey]) {
        let date = { (url: URL) -> Date in (try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast }
        let coach = items.filter { $0.lastPathComponent.hasPrefix("coach-") }.sorted { date($0) > date($1) }
        for old in coach.dropFirst(2) { try? fm.removeItem(at: old) }
      }
      let url = dir.appendingPathComponent("\(name).caf")
      try? fm.removeItem(at: url)
      let utterance = AVSpeechUtterance(string: text)
      utterance.voice = BeyondRepMusicModule.coachVoice()
      // One writer per line, touched only on its own serial queue; the callbacks keep it alive until it's done.
      let job = CoachSoundJob(url: url, promise: promise)
      job.synth.write(utterance) { buffer in
        guard let pcm = buffer as? AVAudioPCMBuffer else { return }
        job.queue.sync { job.take(pcm) }
      }
      job.queue.asyncAfter(deadline: .now() + 6) { job.finish(false) }
    }.runOnQueue(.main)

    // CoachAudio: the one place the audio session is set (see the note at the top of this file).
    Function("audioAvailable") { () -> Bool in true }
    AsyncFunction("audioPrepare") { () -> Bool in CoachAudio.shared.ensure() }.runOnQueue(.main)
    Function("audioBusy") { () -> Bool in CoachAudio.shared.busy }
    AsyncFunction("audioStop") { () in CoachAudio.shared.stop() }.runOnQueue(.main)
    // A Coach clip (base64 mp3 or wav). duck: other apps' music is lowered while it plays and comes back after.
    // Resolves when it finishes (true) or is stopped or fails (false).
    AsyncFunction("audioPlay") { (base64: String, duck: Bool, promise: Promise) in
      guard base64.count <= 4_000_000, let data = Data(base64Encoded: base64) else { promise.resolve(false); return }
      CoachAudio.shared.play(data: data, duck: duck) { promise.resolve($0) }
    }.runOnQueue(.main)
    // A sound file already on the phone (Coach's rest-over line in Library/Sounds).
    AsyncFunction("audioPlayFile") { (path: String, duck: Bool, promise: Promise) in
      guard path.range(of: "/Library/Sounds/coach-[A-Za-z0-9-]{1,60}\\.caf$", options: .regularExpression) != nil,
            let data = FileManager.default.contents(atPath: path.hasPrefix("file://") ? String(path.dropFirst(7)) : path) else {
        promise.resolve(false); return
      }
      CoachAudio.shared.play(data: data, duck: duck) { promise.resolve($0) }
    }.runOnQueue(.main)
    // A short timer tone, mixed with the music (never lowers or stops it).
    AsyncFunction("audioTone") { (frequency: Double, seconds: Double, volume: Double, promise: Promise) in
      CoachAudio.shared.tone(frequency: frequency, seconds: seconds, volume: volume) { promise.resolve($0) }
    }.runOnQueue(.main)
    // The phone voice (what the web page's speech used to do), in the same session.
    AsyncFunction("audioSpeak") { (text: String, voice: String, rate: Double, pitch: Double, volume: Double, duck: Bool, promise: Promise) in
      CoachAudio.shared.speak(text: text, voice: voice, rate: rate, pitch: pitch, volume: volume, duck: duck) { promise.resolve($0) }
    }.runOnQueue(.main)

    OnCreate {
      NotificationCenter.default.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { _ in
        CoachAudio.shared.ensure()
      }
    }

    Events("onOtherAudio", "onAudioRouteChange", "onAudioInterruption")
    OnStartObserving {
      if self.otherAudioObserver == nil {
        self.otherAudioObserver = NotificationCenter.default.addObserver(
          forName: AVAudioSession.silenceSecondaryAudioHintNotification, object: nil, queue: .main
        ) { [weak self] note in
          var other = AVAudioSession.sharedInstance().isOtherAudioPlaying
          if let raw = note.userInfo?[AVAudioSessionSilenceSecondaryAudioHintTypeKey] as? UInt,
             let type = AVAudioSession.SilenceSecondaryAudioHintType(rawValue: raw) {
            other = type == .begin
          }
          self?.sendEvent("onOtherAudio", ["other": other])
        }
      }
      if self.routeChangeObserver == nil {
        self.routeChangeObserver = NotificationCenter.default.addObserver(
          forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main
        ) { [weak self] note in
          let rawReason = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt ?? 0
          let reason = AVAudioSession.RouteChangeReason(rawValue: rawReason)
          let outputs = AVAudioSession.sharedInstance().currentRoute.outputs
          let hasBluetooth = outputs.contains { [.bluetoothA2DP, .bluetoothHFP, .bluetoothLE].contains($0.portType) }
          let port = outputs.first?.portType.rawValue ?? "unknown"
          let reasonLabel: String
          switch reason {
          case .newDeviceAvailable: reasonLabel = "new_device"
          case .oldDeviceUnavailable: reasonLabel = "device_unavailable"
          case .categoryChange: reasonLabel = "category_change"
          case .override: reasonLabel = "override"
          default: reasonLabel = "other"
          }
          // Our own session changes (ducking for Coach's voice, the microphone starting) post "category change" and
          // "override". They're not a headphone change; telling the web app made it restart the wake microphone,
          // which changed the session again (a loop that cut the music). Only real device changes go on.
          if reason == .categoryChange || reason == .override || reason == .routeConfigurationChange { return }
          if reason == .newDeviceAvailable || reason == .oldDeviceUnavailable { CoachAudio.shared.ensure() }
          self?.sendEvent("onAudioRouteChange", ["reason": reasonLabel, "hasBluetooth": hasBluetooth, "outputPort": port])
        }
      }
      if self.interruptionObserver == nil {
        self.interruptionObserver = NotificationCenter.default.addObserver(
          forName: AVAudioSession.interruptionNotification, object: nil, queue: .main
        ) { [weak self] note in
          guard let rawType = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
                let type = AVAudioSession.InterruptionType(rawValue: rawType) else { return }
          let rawOpts = note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
          let shouldResume = AVAudioSession.InterruptionOptions(rawValue: rawOpts).contains(.shouldResume)
          CoachAudio.shared.interruption(began: type == .began, resume: shouldResume)
          self?.sendEvent("onAudioInterruption", [
            "type": type == .began ? "began" : "ended",
            "shouldResume": type == .ended ? shouldResume : false,
          ])
        }
      }
    }
    OnStopObserving {
      if let observer = self.otherAudioObserver { NotificationCenter.default.removeObserver(observer) }
      if let observer = self.routeChangeObserver { NotificationCenter.default.removeObserver(observer) }
      if let observer = self.interruptionObserver { NotificationCenter.default.removeObserver(observer) }
      self.otherAudioObserver = nil
      self.routeChangeObserver = nil
      self.interruptionObserver = nil
    }

    AsyncFunction("command") { (action: String, kind: String, term: String) -> [String: Any] in
      guard MPMediaLibrary.authorizationStatus() == .authorized else {
        return ["ok": false, "reason": "permission"]
      }
      let player = self.player
      switch action {
      case "search":
        let clean = term.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty, clean.count <= 120 else { return ["ok": false, "reason": "query"] }
        let order = kind == "any" ? ["playlist", "artist", "album", "song"] : [kind]
        for candidate in order {
          guard let items = self.find(kind: candidate, term: clean), !items.isEmpty else { continue }
          player.setQueue(with: MPMediaItemCollection(items: items))
          player.shuffleMode = candidate == "artist" ? .songs : .off
          player.play()
          return ["ok": true, "state": "starting", "count": items.count, "kind": candidate]
        }
        return ["ok": false, "reason": "not-in-library"]
      case "play":
        if player.nowPlayingItem == nil {
          let items = Array((MPMediaQuery.songs().items ?? []).shuffled().prefix(500))
          guard !items.isEmpty else { return ["ok": false, "reason": "empty-library"] }
          player.setQueue(with: MPMediaItemCollection(items: items))
          player.shuffleMode = .songs
        }
        player.play()
        return ["ok": true, "state": "starting"]
      case "resume":
        guard player.nowPlayingItem != nil else { return ["ok": false, "reason": "empty-queue"] }
        player.play()
      case "pause": player.pause()
      case "stop": player.stop()
      case "next":
        guard player.nowPlayingItem != nil else { return ["ok": false, "reason": "empty-queue"] }
        player.skipToNextItem()
      case "previous":
        guard player.nowPlayingItem != nil else { return ["ok": false, "reason": "empty-queue"] }
        player.skipToPreviousItem()
      case "status": break
      // Music-app controls: shuffle, repeat, scrubbing and the library's playlists.
      case "shuffle":
        player.shuffleMode = term == "on" ? .songs : .off
      case "repeat":
        player.repeatMode = term == "one" ? .one : term == "all" ? .all : .none
      case "seek":
        guard let item = player.nowPlayingItem, let seconds = Double(term), seconds >= 0 else { return ["ok": false, "reason": "query"] }
        player.currentPlaybackTime = min(seconds, max(0, item.playbackDuration - 1))
      case "playlists":
        let names = (MPMediaQuery.playlists().collections ?? []).compactMap { $0.value(forProperty: MPMediaPlaylistPropertyName) as? String }
        return ["ok": true, "playlists": Array(names.prefix(100))]
      case "playlist":
        let clean = term.trimmingCharacters(in: .whitespacesAndNewlines)
        let q = MPMediaQuery.playlists()
        q.addFilterPredicate(MPMediaPropertyPredicate(value: clean, forProperty: MPMediaPlaylistPropertyName, comparisonType: .equalTo))
        guard !clean.isEmpty, let items = q.collections?.first?.items, !items.isEmpty else { return ["ok": false, "reason": "not-in-library"] }
        player.setQueue(with: MPMediaItemCollection(items: items))
        player.play()
      default: return ["ok": false, "reason": "unsupported"]
      }
      return self.status()
    }.runOnQueue(.main)
  }

  private func status() -> [String: Any] {
    let state: String
    switch player.playbackState {
    case .playing: state = "playing"
    case .paused: state = "paused"
    case .stopped: state = "stopped"
    default: state = "other"
    }
    let item = player.nowPlayingItem
    var result: [String: Any] = ["ok": true, "state": state, "title": item?.title ?? "", "artist": item?.artist ?? "",
      "album": item?.albumTitle ?? "", "duration": item?.playbackDuration ?? 0, "position": item == nil ? 0 : player.currentPlaybackTime,
      "shuffle": player.shuffleMode == .off ? "off" : "on",
      "repeat": player.repeatMode == .one ? "one" : player.repeatMode == .all ? "all" : "off",
      "index": player.indexOfNowPlayingItem == NSNotFound ? -1 : player.indexOfNowPlayingItem]
    // Small cover art for the now-playing card (about 160 px, JPEG).
    if let art = item?.artwork?.image(at: CGSize(width: 160, height: 160)), let data = art.jpegData(compressionQuality: 0.7), data.count < 60_000 {
      result["artwork"] = "data:image/jpeg;base64," + data.base64EncodedString()
    }
    return result
  }

  private func find(kind: String, term: String) -> [MPMediaItem]? {
    let q: MPMediaQuery
    let property: String
    switch kind {
    case "playlist": q = MPMediaQuery.playlists(); property = MPMediaPlaylistPropertyName
    case "artist": q = MPMediaQuery.songs(); property = MPMediaItemPropertyArtist
    case "album": q = MPMediaQuery.songs(); property = MPMediaItemPropertyAlbumTitle
    case "song": q = MPMediaQuery.songs(); property = MPMediaItemPropertyTitle
    default: return nil
    }
    q.addFilterPredicate(MPMediaPropertyPredicate(value: term, forProperty: property, comparisonType: .contains))
    if kind == "playlist" { return q.collections?.first?.items }
    return q.items
  }
}

// Writes one spoken line to a CAF file (16-bit linear PCM, which notification sounds accept). All state is used
// only on `queue`.
private final class CoachSoundJob: @unchecked Sendable {
  let synth = AVSpeechSynthesizer()
  let queue = DispatchQueue(label: "beyondrep.coach-sound")
  private let url: URL
  private let promise: Promise
  private var file: AVAudioFile?
  private var finished = false

  init(url: URL, promise: Promise) {
    self.url = url
    self.promise = promise
  }

  func take(_ pcm: AVAudioPCMBuffer) {
    if finished { return }
    if pcm.frameLength == 0 { finish(true); return }
    do {
      if file == nil {
        let settings: [String: Any] = [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: pcm.format.sampleRate,
          AVNumberOfChannelsKey: pcm.format.channelCount, AVLinearPCMBitDepthKey: 16,
          AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false]
        file = try AVAudioFile(forWriting: url, settings: settings, commonFormat: pcm.format.commonFormat, interleaved: pcm.format.isInterleaved)
      }
      try file?.write(from: pcm)
    } catch {
      finish(false)
    }
  }

  func finish(_ ok: Bool) {
    if finished { return }
    finished = true
    let wrote = file != nil
    file = nil   // closes and flushes the file before anyone reads it
    let path = url.path
    promise.resolve(ok && wrote && FileManager.default.fileExists(atPath: path) ? path : nil)
  }
}

// The app's one audio configuration and player. Everything runs on the main queue.
//
// Session: playAndRecord (the wake phrase and dictation need the microphone) + mixWithOthers (other apps' music keeps
// playing) + allowBluetoothA2DP (AirPods stay in music quality; never the call profile, which drops music) +
// defaultToSpeaker. The category never changes. To lower other music while Coach talks, duckOthers is added for that
// clip only; afterwards it's removed and the session is briefly deactivated with notifyOthersOnDeactivation, the way
// iPhone expects, so the music comes back to full volume.
final class CoachAudio: NSObject, AVAudioPlayerDelegate, AVSpeechSynthesizerDelegate, @unchecked Sendable {
  static let shared = CoachAudio()
  static let baseOptions: AVAudioSession.CategoryOptions = [.mixWithOthers, .allowBluetoothA2DP, .defaultToSpeaker]

  private var player: AVAudioPlayer?
  private var done: ((Bool) -> Void)?
  private var ducked = false
  private var interrupted = false
  private var activeUtterance: AVSpeechUtterance?

  func interruption(began: Bool, resume: Bool) {
    interrupted = began
    if began { stop() }
    else if resume { ensure() }
  }
  private var watchdog: DispatchWorkItem?
  private lazy var synth: AVSpeechSynthesizer = {
    let synth = AVSpeechSynthesizer()
    synth.usesApplicationAudioSession = true
    synth.delegate = self
    return synth
  }()

  var busy: Bool { (player?.isPlaying ?? false) || synth.isSpeaking }

  // Sets the one configuration if anything changed it (Live Coach's video-chat mode, an interruption, a reset).
  // Setting the same values again does nothing, so this is safe to call often.
  @discardableResult func ensure(duck: Bool? = nil, activate: Bool = true) -> Bool {
    guard !interrupted else { return false }
    let session = AVAudioSession.sharedInstance()
    var options = CoachAudio.baseOptions
    if duck ?? ducked { options.insert(.duckOthers) }
    do {
      if session.category != .playAndRecord || session.mode != .default || session.categoryOptions != options {
        try session.setCategory(.playAndRecord, mode: .default, options: options)
      }
      if activate { try session.setActive(true) }
      return true
    } catch {
      return false
    }
  }

  func stop() {
    watchdog?.cancel(); watchdog = nil
    player?.stop(); player = nil
    activeUtterance = nil
    if synth.isSpeaking { synth.stopSpeaking(at: .immediate) }
    finish(false)
  }

  func play(data: Data, duck: Bool, completion: @escaping (Bool) -> Void) {
    stop()
    guard let next = try? AVAudioPlayer(data: data) else { completion(false); return }
    guard begin(duck: duck, completion: completion) else { return }
    next.delegate = self
    player = next
    guard next.play() else { player = nil; finish(false); return }
    arm(seconds: min(60, max(2, next.duration + 3)))
  }

  func tone(frequency: Double, seconds: Double, volume: Double, completion: @escaping (Bool) -> Void) {
    let f = min(2000, max(100, frequency)), length = min(1.5, max(0.03, seconds)), level = min(1, max(0, volume))
    guard done == nil else { completion(false); return }
    play(data: CoachAudio.toneWave(frequency: f, seconds: length, volume: level), duck: false, completion: completion)
  }

  func speak(text: String, voice: String, rate: Double, pitch: Double, volume: Double, duck: Bool, completion: @escaping (Bool) -> Void) {
    stop()
    let clean = String(text.prefix(1200))
    guard !clean.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { completion(false); return }
    let utterance = AVSpeechUtterance(string: clean)
    utterance.voice = (voice.isEmpty ? nil : AVSpeechSynthesisVoice(identifier: voice)) ?? BeyondRepMusicModule.coachVoice()
    // Web speech rate 1 = normal; iPhone's normal is AVSpeechUtteranceDefaultSpeechRate.
    let r = Float(min(2.5, max(0.3, rate))) * AVSpeechUtteranceDefaultSpeechRate
    utterance.rate = min(AVSpeechUtteranceMaximumSpeechRate, max(AVSpeechUtteranceMinimumSpeechRate, r))
    utterance.pitchMultiplier = Float(min(2, max(0.5, pitch)))
    utterance.volume = Float(min(1, max(0, volume)))
    guard begin(duck: duck, completion: completion) else { return }
    activeUtterance = utterance
    synth.speak(utterance)
    arm(seconds: min(90, 4 + Double(clean.count) / 8))
  }

  private func begin(duck: Bool, completion: @escaping (Bool) -> Void) -> Bool {
    // Do not tear down the wake microphone's session to start a clip.
    guard ensure(duck: duck) else { completion(false); return false }
    done = completion
    ducked = duck
    return true
  }

  private func arm(seconds: Double) {
    let item = DispatchWorkItem { [weak self] in self?.stop() }
    watchdog = item
    DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: item)
  }

  private func finish(_ ok: Bool) {
    watchdog?.cancel(); watchdog = nil
    activeUtterance = nil
    if ducked {
      ducked = false
      if !interrupted {
        // Drop .duckOthers first via the single setCategory owner, then notify other apps once so
        // Apple Music/Spotify return to full volume without slamming setActive(true) back on the same tick.
        ensure(duck: false, activate: false)
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { [weak self] in
          guard let self = self, !self.interrupted, !self.busy, !self.ducked else { return }
          self.ensure()
        }
      }
    }
    let callback = done
    done = nil
    callback?(ok)
  }

  func audioPlayerDidFinishPlaying(_ p: AVAudioPlayer, successfully flag: Bool) {
    guard p === player else { return }
    player = nil
    finish(flag)
  }

  func audioPlayerDecodeErrorDidOccur(_ p: AVAudioPlayer, error: Error?) {
    guard p === player else { return }
    player = nil
    finish(false)
  }

  func speechSynthesizer(_ s: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    guard utterance === activeUtterance else { return }
    finish(true)
  }
  func speechSynthesizer(_ s: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    guard utterance === activeUtterance else { return }
    finish(false)
  }

  // A sine tone with a soft attack and an exponential fade, as 16-bit mono WAV.
  static func toneWave(frequency: Double, seconds: Double, volume: Double) -> Data {
    let rate = 44100.0, count = Int(rate * seconds)
    var samples = [Int16](repeating: 0, count: count)
    for i in 0..<count {
      let t = Double(i) / rate
      let attack = min(1, t / 0.005), fade = exp(-5 * t / seconds)
      samples[i] = Int16(max(-1, min(1, sin(2 * .pi * frequency * t) * volume * attack * fade)) * 32767)
    }
    var data = Data()
    func put<T>(_ value: T) { var v = value; withUnsafeBytes(of: &v) { data.append(contentsOf: $0) } }
    let bytes = count * 2
    data.append(contentsOf: Array("RIFF".utf8)); put(UInt32(36 + bytes).littleEndian)
    data.append(contentsOf: Array("WAVEfmt ".utf8)); put(UInt32(16).littleEndian); put(UInt16(1).littleEndian); put(UInt16(1).littleEndian)
    put(UInt32(rate).littleEndian); put(UInt32(rate * 2).littleEndian); put(UInt16(2).littleEndian); put(UInt16(16).littleEndian)
    data.append(contentsOf: Array("data".utf8)); put(UInt32(bytes).littleEndian)
    samples.withUnsafeBytes { data.append(contentsOf: $0) }
    return data
  }
}
