import AVFoundation
import ExpoModulesCore
import MediaPlayer
import MusicKit
import UIKit

// Like Alice, use the system player; no streaming API key and no external navigation.
// Do not activate or reconfigure AVAudioSession here. Coach owns microphone routing.
public class BeyondRepMusicModule: Module {
  private var player: MPMusicPlayerController { MPMusicPlayerController.systemMusicPlayer }
  private var otherAudioObserver: NSObjectProtocol?
  private var routeChangeObserver: NSObjectProtocol?
  private var interruptionObserver: NSObjectProtocol?

  // The best installed voice for the phone's English (an enhanced or premium voice if the person downloaded one).
  private static func coachVoice() -> AVSpeechSynthesisVoice? {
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
