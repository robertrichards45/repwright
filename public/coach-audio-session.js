// Centralized BeyondRep Audio-Session & Music Coexistence Coordinator (UMD).
// Arbitrates exclusive microphone & playback ownership across wake-phrase listening,
// dictation, Live Coach WebRTC voice, rest-timer announcements, and workout cues,
// while keeping internal and external music (Apple Music / Spotify) ducked and unbroken.
(function (root) {
  "use strict";

  const STATES = Object.freeze({
    IDLE: "idle",
    WAKE_LISTENING: "wake_listening",
    DICTATING: "dictating",
    LIVE_VOICE: "live_voice",
    SPEAKING_CUE: "speaking_cue",
    INTERRUPTED: "interrupted",
    SUSPENDED: "suspended",
  });

  const PRIORITY = Object.freeze({
    idle: 0,
    wake_listening: 1,
    speaking_cue: 2,
    dictating: 3,
    live_voice: 4,
    interrupted: 5,
    suspended: 5,
  });

  const VALID_STATES = new Set(Object.values(STATES));
  const DEFAULT_DUCK_GAIN = 0.22;

  function createAudioSessionCoordinator(options = {}) {
    const now = typeof options.now === "function" ? options.now : Date.now;
    const listeners = new Set();

    let state = STATES.IDLE;
    let owner = null;
    let previousStateBeforeInterrupt = null;
    let musicDucked = false;
    let musicAdapter = options.musicAdapter || null;
    let savedVolume = null;
    let route = { kind: "speaker", bluetooth: false, label: "default" };
    let interruptionReason = null;
    let retryAttempt = 0;
    let retryTimer = null;
    let stateWatchdog = null;
    let speakingWatchdog = null;
    const dictatingTimeoutMs = Number.isFinite(options.dictatingTimeoutMs) ? options.dictatingTimeoutMs : 30000;
    const speakingTimeoutMs = Number.isFinite(options.speakingTimeoutMs) ? options.speakingTimeoutMs : 45000;

    function clearWatchdogs() {
      if (stateWatchdog) { clearTimeout(stateWatchdog); stateWatchdog = null; }
      if (speakingWatchdog) { clearTimeout(speakingWatchdog); speakingWatchdog = null; }
    }

    const metrics = {
      transitions: 0,
      wakeToMicMs: [],
      speechToReplyMs: [],
      duckCount: 0,
      restoreCount: 0,
      interruptions: 0,
      recoveries: 0,
      conflictsPrevented: 0,
    };

    function snapshot() {
      return {
        state,
        owner,
        musicDucked,
        savedVolume,
        route: { ...route },
        interruptionReason,
        retryAttempt,
        metrics: {
          ...metrics,
          avgWakeToMicMs: metrics.wakeToMicMs.length
            ? Math.round(metrics.wakeToMicMs.reduce((a, b) => a + b, 0) / metrics.wakeToMicMs.length)
            : null,
          avgSpeechToReplyMs: metrics.speechToReplyMs.length
            ? Math.round(metrics.speechToReplyMs.reduce((a, b) => a + b, 0) / metrics.speechToReplyMs.length)
            : null,
        },
      };
    }

    function emit(event, detail = {}) {
      const snap = snapshot();
      for (const fn of listeners) {
        try { fn({ event, ...detail, session: snap }); } catch {}
      }
    }

    function subscribe(fn) {
      if (typeof fn !== "function") return () => {};
      listeners.add(fn);
      return () => listeners.delete(fn);
    }

    function setMusicAdapter(adapter) {
      musicAdapter = adapter || null;
    }

    function duckMusic(reason = "coach") {
      if (musicDucked) return true;
      musicDucked = true;
      metrics.duckCount++;
      try {
        if (musicAdapter?.getVolume) {
          const v = musicAdapter.getVolume();
          if (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1) savedVolume = v;
        }
        if (musicAdapter?.duck) musicAdapter.duck(DEFAULT_DUCK_GAIN, reason);
        else if (musicAdapter?.setVolume && savedVolume !== null) {
          musicAdapter.setVolume(Math.min(savedVolume, DEFAULT_DUCK_GAIN));
        }
      } catch {}
      emit("music_ducked", { reason, savedVolume });
      return true;
    }

    function restoreMusic(reason = "coach_done") {
      if (!musicDucked) return false;
      musicDucked = false;
      metrics.restoreCount++;
      const target = savedVolume;
      savedVolume = null;
      try {
        if (musicAdapter?.restore) musicAdapter.restore(target, reason);
        else if (musicAdapter?.setVolume && target !== null) musicAdapter.setVolume(target);
      } catch {}
      emit("music_restored", { reason, restoredVolume: target });
      return true;
    }

    function acquire(nextOwner, nextState, { force = false, duck = false } = {}) {
      if (!nextOwner || typeof nextOwner !== "string") return { ok: false, reason: "invalid_owner" };
      if (!VALID_STATES.has(nextState) || nextState === STATES.IDLE) return { ok: false, reason: "invalid_state" };

      if (state === STATES.SUSPENDED && !force) {
        metrics.conflictsPrevented++;
        return { ok: false, reason: "suspended", currentOwner: owner, currentState: state };
      }
      if (state === STATES.INTERRUPTED && !force) {
        metrics.conflictsPrevented++;
        return { ok: false, reason: "interrupted", currentOwner: owner, currentState: state };
      }

      if (owner && owner !== nextOwner) {
        const curPrio = PRIORITY[state] || 0;
        const nextPrio = PRIORITY[nextState] || 0;
        if (!force && nextPrio <= curPrio) {
          metrics.conflictsPrevented++;
          return { ok: false, reason: "busy", currentOwner: owner, currentState: state };
        }
      }

      const prevState = state;
      const prevOwner = owner;
      state = nextState;
      owner = nextOwner;
      metrics.transitions++;

      if (duck || nextState === STATES.SPEAKING_CUE || nextState === STATES.LIVE_VOICE) {
        duckMusic(nextState);
      } else if (nextState === STATES.WAKE_LISTENING && musicDucked) {
        // Passive wake listening must NEVER hold music ducked.
        restoreMusic("wake_listening");
      }

      emit("acquired", { prevState, prevOwner, state, owner });
      if (stateWatchdog) { clearTimeout(stateWatchdog); stateWatchdog = null; }
      if ((state === STATES.DICTATING || state === STATES.SPEAKING_CUE) && dictatingTimeoutMs > 0) {
        const expectedOwner = owner;
        stateWatchdog = setTimeout(() => {
          stateWatchdog = null;
          if (owner === expectedOwner && (state === STATES.DICTATING || state === STATES.SPEAKING_CUE)) {
            release(expectedOwner, { restore: true });
            emit("state_watchdog_recovered", { owner: expectedOwner });
          }
        }, dictatingTimeoutMs);
        stateWatchdog.unref?.();
      }
      return { ok: true, state, owner, prevState, prevOwner };
    }

    function release(releasingOwner, { restore = true } = {}) {
      if (owner && releasingOwner && owner !== releasingOwner) {
        return { ok: false, reason: "not_owner", currentOwner: owner };
      }
      clearWatchdogs();
      const prevState = state;
      const prevOwner = owner;
      state = STATES.IDLE;
      owner = null;
      metrics.transitions++;
      if (restore && musicDucked) restoreMusic("released");
      emit("released", { prevState, prevOwner, state });
      return { ok: true, prevState, prevOwner };
    }

    function beginSpeaking(speakingOwner) {
      if (owner && speakingOwner && owner !== speakingOwner) return false;
      duckMusic("speaking");
      if (speakingWatchdog) { clearTimeout(speakingWatchdog); speakingWatchdog = null; }
      if (speakingTimeoutMs > 0) {
        const expectedOwner = speakingOwner || owner;
        speakingWatchdog = setTimeout(() => {
          speakingWatchdog = null;
          if (musicDucked) {
            endSpeaking(expectedOwner);
            emit("speaking_watchdog_recovered", { owner: expectedOwner });
          }
        }, speakingTimeoutMs);
        speakingWatchdog.unref?.();
      }
      emit("speaking_started", { owner: speakingOwner || owner });
      return true;
    }

    function endSpeaking(speakingOwner, { keepDucked = false } = {}) {
      if (owner && speakingOwner && owner !== speakingOwner) return false;
      if (speakingWatchdog) { clearTimeout(speakingWatchdog); speakingWatchdog = null; }
      if (!keepDucked) restoreMusic("speaking_ended");
      emit("speaking_ended", { owner: speakingOwner || owner });
      return true;
    }

    function handleInterruption(reason = "system") {
      clearTimeout(retryTimer);
      retryTimer = null;
      clearWatchdogs();
      if (state !== STATES.INTERRUPTED && state !== STATES.SUSPENDED) {
        previousStateBeforeInterrupt = state;
      }
      state = reason === "background" || reason === "locked" ? STATES.SUSPENDED : STATES.INTERRUPTED;
      interruptionReason = String(reason || "system");
      metrics.interruptions++;
      metrics.transitions++;
      restoreMusic("interrupted:" + interruptionReason);
      emit("interrupted", { reason: interruptionReason, previousState: previousStateBeforeInterrupt });
      return snapshot();
    }

    function recover({ resumeState = null, nextOwner = null } = {}) {
      clearTimeout(retryTimer);
      retryTimer = null;
      if (state !== STATES.INTERRUPTED && state !== STATES.SUSPENDED) {
        return { ok: true, state, recovered: false };
      }
      const target = resumeState && VALID_STATES.has(resumeState)
        ? resumeState
        : (previousStateBeforeInterrupt === STATES.WAKE_LISTENING ? STATES.WAKE_LISTENING : STATES.IDLE);
      state = target;
      owner = target === STATES.IDLE ? null : (nextOwner || owner);
      interruptionReason = null;
      previousStateBeforeInterrupt = null;
      retryAttempt = 0;
      metrics.recoveries++;
      metrics.transitions++;
      emit("recovered", { state, owner });
      return { ok: true, state, recovered: true };
    }

    function scheduleRetry(fn, { baseMs = 600, maxMs = 15000, maxAttempts = 5 } = {}) {
      clearTimeout(retryTimer);
      if (retryAttempt >= maxAttempts) {
        emit("retry_exhausted", { attempts: retryAttempt });
        return { scheduled: false, attempt: retryAttempt };
      }
      const delay = Math.min(maxMs, Math.round(baseMs * Math.pow(2, retryAttempt)));
      retryAttempt++;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        try { fn(retryAttempt); } catch {}
      }, delay);
      emit("retry_scheduled", { attempt: retryAttempt, delayMs: delay });
      return { scheduled: true, attempt: retryAttempt, delayMs: delay };
    }

    function resetRetries() {
      clearTimeout(retryTimer);
      retryTimer = null;
      retryAttempt = 0;
    }

    function setRoute(nextRoute = {}) {
      const prev = { ...route };
      route = {
        kind: String(nextRoute.kind || "speaker"),
        bluetooth: nextRoute.bluetooth === true,
        label: String(nextRoute.label || nextRoute.kind || "default"),
      };
      emit("route_changed", { prev, route: { ...route } });
      return { ...route };
    }

    function recordLatency(kind, ms) {
      if (!Number.isFinite(ms) || ms < 0 || ms > 60000) return;
      const arr = kind === "wakeToMic" ? metrics.wakeToMicMs : kind === "speechToReply" ? metrics.speechToReplyMs : null;
      if (!arr) return;
      arr.push(Math.round(ms));
      if (arr.length > 50) arr.shift();
    }

    // Desired iOS AVAudioSession configuration for each state so music never stops unexpectedly.
    function iosAudioPolicy(targetState = state, { preserveMusic = true } = {}) {
      if (targetState === STATES.WAKE_LISTENING) {
        return {
          iosVoiceProcessingEnabled: false,
          iosCategory: {
            category: "playAndRecord",
            mode: "default",
            categoryOptions: ["defaultToSpeaker", "allowBluetoothA2DP", "mixWithOthers"],
          },
        };
      }
      if (targetState === STATES.SPEAKING_CUE) {
        return {
          playsInSilentMode: true,
          interruptionMode: "duckOthers",
          allowsRecording: false,
          shouldPlayInBackground: true,
        };
      }
      if (targetState === STATES.DICTATING) {
        return preserveMusic
          ? {
              iosVoiceProcessingEnabled: false,
              iosCategory: {
                category: "playAndRecord",
                mode: "default",
                categoryOptions: ["defaultToSpeaker", "allowBluetoothA2DP", "mixWithOthers"],
              },
            }
          : {
              iosVoiceProcessingEnabled: true,
              iosCategory: {
                category: "playAndRecord",
                categoryOptions: ["mixWithOthers", "allowBluetooth", "allowBluetoothA2DP", "defaultToSpeaker"],
              },
            };
      }
      return {
        playsInSilentMode: true,
        interruptionMode: "mixWithOthers",
        allowsRecording: false,
        shouldPlayInBackground: true,
      };
    }

    return Object.freeze({
      STATES,
      snapshot,
      subscribe,
      setMusicAdapter,
      duckMusic,
      restoreMusic,
      acquire,
      release,
      beginSpeaking,
      endSpeaking,
      handleInterruption,
      recover,
      scheduleRetry,
      resetRetries,
      setRoute,
      recordLatency,
      iosAudioPolicy,
    });
  }

  const shared = createAudioSessionCoordinator();
  const api = Object.freeze({ STATES, createAudioSessionCoordinator, shared });
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RWCoachAudioSession = api;
})(typeof window !== "undefined" ? window : globalThis);
