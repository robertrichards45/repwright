import ExpoModulesCore
import MediaPlayer

// Like Alice, use the system player; no streaming API key and no external navigation.
// Do not activate or reconfigure AVAudioSession here. Coach owns microphone routing.
public class BeyondRepMusicModule: Module {
  private var player: MPMusicPlayerController { MPMusicPlayerController.systemMusicPlayer }

  public func definition() -> ModuleDefinition {
    Name("BeyondRepMusic")

    AsyncFunction("authorize") { (promise: Promise) in
      MPMediaLibrary.requestAuthorization { status in promise.resolve(status == .authorized) }
    }.runOnQueue(.main)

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
    return ["ok": true, "state": state, "title": item?.title ?? "", "artist": item?.artist ?? ""]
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
