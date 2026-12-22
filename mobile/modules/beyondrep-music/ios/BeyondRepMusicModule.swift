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
    Events("onOtherAudio")
    OnStartObserving {
      guard self.otherAudioObserver == nil else { return }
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
    OnStopObserving {
      if let observer = self.otherAudioObserver { NotificationCenter.default.removeObserver(observer) }
      self.otherAudioObserver = nil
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
