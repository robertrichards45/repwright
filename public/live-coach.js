window.RWLiveCoach = (() => {
  function open({sheet, closeSheet, context, style, voice, voiceSetting, passcode, unavailable, previewOnly = false,
    previewAvailable = true, speechTurn, native, onSelection, onDispose}) {
    const catalog = window.RWGuided;
    const styles = catalog?.styleLabels || {calm:"Calm",motivational:"Motivational",intense:"Intense",gymBro:"Gym Bro"};
    const voices = catalog?.voices || ["marin","cedar","coral","verse","sage"];
    const options = (keys, label) => keys.map(key=>`<option value="${key}">${label(key)}</option>`).join("");
    const dialog = sheet(`<h3>${previewOnly ? "Coach voice" : "Talk to Coach"}</h3>
      <div class="grid2"><label class="f">Delivery<select id="liveCoachStyle">${options(Object.keys(styles),key=>styles[key])}</select></label>
        <label class="f">Voice<select id="liveCoachVoice"><option value="auto">Match the delivery style</option>${options(voices,key=>key[0].toUpperCase()+key.slice(1))}</select></label></div>
      <div class="row"><button class="btn" id="liveCoachPreview">Play voice sample</button></div>
      ${previewOnly ? '<p class="small mute">Each style reads the same line so you can compare its delivery.</p>' : ''}
      ${previewOnly ? "" : `<p>Start a two-way conversation about your workout. Speak naturally and interrupt the coach whenever you need to.</p>
      <p class="small mute">Live voice sends microphone audio and workout context to OpenAI. Mute or end the call to close the mic. Tap to speak uses iPhone dictation for one question at a time and sends its transcript to your configured AI.</p>`}
      <audio id="liveCoachAudio" autoplay playsinline></audio>
      <p id="liveCoachStatus" role="status"></p>
      <div class="row"><button class="btn pri" id="liveCoachStart" ${previewOnly ? "hidden" : ""}>Start live voice</button>
        <button class="btn" id="liveCoachTurn" ${previewOnly || !speechTurn ? "hidden" : ""}>Tap to speak</button>
        <button class="btn" id="liveCoachSound" hidden>Enable speaker</button>
        <button class="btn" id="liveCoachMute" aria-pressed="false" hidden>Mute mic</button>
        <button class="btn" id="liveCoachEnd" hidden>End conversation</button>
        <button class="btn ghost" id="liveCoachClose">Close</button></div>`);
    const audio = dialog.querySelector("#liveCoachAudio");
    const status = dialog.querySelector("#liveCoachStatus");
    const start = dialog.querySelector("#liveCoachStart");
    const sound = dialog.querySelector("#liveCoachSound");
    const mute = dialog.querySelector("#liveCoachMute");
    const end = dialog.querySelector("#liveCoachEnd");
    const styleSelect = dialog.querySelector("#liveCoachStyle");
    const voiceSelect = dialog.querySelector("#liveCoachVoice");
    const preview = dialog.querySelector("#liveCoachPreview");
    const turn = dialog.querySelector("#liveCoachTurn");
    styleSelect.value = Object.hasOwn(styles,style) ? style : "motivational";
    voiceSelect.value = voiceSetting === "auto" ? "auto" : voices.includes(voice) ? voice : "auto";
    const selection = () => ({style:styleSelect.value, voice:voiceSelect.value === "auto" ? catalog?.styleVoices[styleSelect.value] || "marin" : voiceSelect.value});
    styleSelect.onchange = voiceSelect.onchange = () => {
      if (call || speech) return;
      stopPlayback();
      if (previewAvailable) status.textContent = "";
      onSelection?.(styleSelect.value,voiceSelect.value);
    };
    const blocked = unavailable || (!window.RTCPeerConnection || !navigator.mediaDevices?.getUserMedia
      ? "Live voice needs microphone and WebRTC support. Open Repwright on your iPhone or in Safari." : "");
    let call = null, playback = null, speech = null;
    const history = [];
    function controls() {
      const busy = !!(call || speech);
      start.hidden = previewOnly || !!call;
      turn.hidden = previewOnly || !speechTurn || !!call;
      turn.disabled = !!speech;
      preview.disabled = busy || !previewAvailable;
      voiceSelect.disabled = styleSelect.disabled = busy;
    }
    function stopPlayback() {
      playback?.controller.abort();
      if (playback?.url) URL.revokeObjectURL(playback.url);
      if (playback?.device) window.speechSynthesis.cancel();
      playback = null;
      audio.pause();
      audio.srcObject = null;
      if (audio.getAttribute?.("src")) audio.removeAttribute("src");
      sound.hidden = true;
    }
    async function speak(message, settings) {
      stopPlayback();
      const current = playback = {controller:new AbortController()};
      if (previewAvailable) {
        try {
          const response = await fetch(message ? "/api/guided-voice" : "/api/voice", {method:"POST",
            headers:{"content-type":"application/json", "x-rw-pass":passcode, "x-rw-provider":"openai"},
            signal:AbortSignal.any([current.controller.signal,AbortSignal.timeout(15000)]),
            body:JSON.stringify({...settings,text:message}),
          });
          if (!response.ok) throw new Error(response.status === 401 ? "Enter your Repwright passcode in Settings → AI features." : "The AI voice could not play.");
          const blob = await response.blob();
          if (playback !== current || !dialog.isConnected || document.hidden) return;
          current.url = URL.createObjectURL(blob);
          audio.src = current.url;
          try { await audio.play(); } catch { if (playback === current) sound.hidden = false; }
          return current;
        } catch (error) {
          if (playback !== current || current.controller.signal.aborted) return;
          if (!message) throw error;
        }
      }
      if (message && window.speechSynthesis && window.SpeechSynthesisUtterance) {
        const cue = new window.SpeechSynthesisUtterance(message);
        cue.rate = settings.style === "calm" ? .86 : settings.style === "intense" ? 1.09 : 1;
        current.device = true;
        window.speechSynthesis.speak(cue);
      }
    }
    function stopSpeech() {
      if (!speech) return;
      if (speech.listening) native({type:"guidedStop"});
      clearTimeout(speech.timeout);
      speech.controller.abort();
      speech = null;
    }
    function listenOnce() {
      if (!speechTurn || speech || call || document.hidden) return;
      stopPlayback();
      const current = speech = {controller:new AbortController(), listening:true, id:`voice-${Date.now()}-${Math.random()}`};
      controls();
      status.textContent = "Listening for one question…";
      current.timeout = setTimeout(() => {
        if (speech !== current) return;
        stopSpeech(); controls();
        status.textContent = "Mic off. Tap to speak when you’re ready.";
      },18000);
      native({type:"guidedListen", id:current.id});
    }
    async function receiveSpeech(event) {
      const current = speech;
      if (!current?.listening || current.id !== event.detail?.id) return;
      clearTimeout(current.timeout);
      current.listening = false;
      const words = event.detail.text;
      try {
        if (!words) { status.textContent = event.detail.notice || "No question heard. Tap to try again."; return; }
        status.textContent = "Coach is thinking…";
        const messages = [...history,{role:"user",content:words}].slice(-10);
        const result = await speechTurn(messages,current.controller.signal);
        if (current !== speech || document.hidden || !dialog.isConnected) return;
        history.splice(0,history.length,...messages,{role:"assistant",content:result});
        status.textContent = result;
        await speak(result,selection());
      } catch (error) {
        if (speech === current) status.textContent = error.message || "Couldn’t reply. Tap to try again.";
      } finally {
        if (speech === current) { speech = null; controls(); }
      }
    }

    function stop(message) {
      const previous = call;
      call = null;
      if (previous) {
        clearTimeout(previous.timeout);
        previous.abort.abort();
        previous.stream?.getTracks().forEach(track => track.stop());
        previous.events?.close();
        previous.peer?.close();
      }
      stopSpeech();
      stopPlayback();
      mute.hidden = end.hidden = true;
      controls();
      status.textContent = message;
    }

    async function play(current) {
      try {
        await audio.play();
        if (call === current) sound.hidden = true;
      } catch {
        if (call === current) sound.hidden = false;
      }
    }

    async function connect() {
      if (call || speech || blocked || previewOnly) return;
      stopPlayback();
      const selected = selection();
      const current = {abort:new AbortController()};
      call = current;
      current.timeout = setTimeout(() => stop("The voice connection timed out. Try again."), 30000);
      controls();
      end.hidden = false;
      status.textContent = "Waiting for microphone access…";
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio:{echoCancellation:true, noiseSuppression:true, autoGainControl:true},
        });
        if (call !== current || !dialog.isConnected || document.hidden) {
          stream.getTracks().forEach(track => track.stop());
          if (call === current) stop("Conversation ended.");
          return;
        }
        current.stream = stream;
        status.textContent = "Connecting to your coach…";
        const peer = current.peer = new RTCPeerConnection();
        const events = current.events = peer.createDataChannel("oai-events");
        peer.ontrack = ({track, streams}) => {
          if (call !== current) return;
          audio.srcObject = streams[0] || new MediaStream([track]);
          void play(current);
        };
        peer.onconnectionstatechange = () => {
          if (call === current && peer.connectionState === "failed") stop("The voice connection dropped. Start a new conversation.");
        };
        events.onclose = () => {
          if (call === current) stop("The voice connection closed. Start a new conversation.");
        };
        events.onopen = () => {
          if (call !== current) return;
          clearTimeout(current.timeout);
          mute.hidden = false;
          mute.textContent = "Mute mic";
          mute.setAttribute("aria-pressed", "false");
          status.textContent = "Connected. Ask your coach a question.";
          events.send(JSON.stringify({type:"response.create"}));
        };
        events.onmessage = event => {
          if (call !== current) return;
          let data;
          try { data = JSON.parse(event.data); } catch { return; }
          switch (data.type) {
            case "input_audio_buffer.speech_started": status.textContent = "Listening…"; break;
            case "input_audio_buffer.speech_stopped": status.textContent = "Coach is thinking…"; break;
            case "output_audio_buffer.started": status.textContent = "Coach is speaking…"; break;
            case "output_audio_buffer.stopped": status.textContent = "Connected. Ask a follow-up anytime."; break;
            case "error": stop("The voice service ended the conversation. Try again."); break;
          }
        };
        stream.getAudioTracks().forEach(track => peer.addTrack(track, stream));
        const offer = await peer.createOffer();
        await peer.setLocalDescription(offer);
        if (call !== current) return;
        const response = await fetch("/api/live-coach", {
          method:"POST",
          headers:{"content-type":"application/json", "x-rw-pass":passcode, "x-rw-provider":"openai"},
          signal:current.abort.signal,
          body:JSON.stringify({sdp:peer.localDescription.sdp, context, ...selected}),
        });
        if (!response.ok) {
          const failure = await response.json().catch(() => ({}));
          if (call === current) stop(failure.error || "Live Coach is unavailable. Try again.");
          return;
        }
        const sdp = await response.text();
        if (call === current) await peer.setRemoteDescription({type:"answer", sdp});
      } catch (error) {
        if (call !== current) return;
        stop(error.name === "NotAllowedError" || error.name === "SecurityError"
          ? "Microphone access was blocked. Allow it for Repwright and try again."
          : "Could not connect to Live Coach. Check your connection and microphone, then retry.");
      }
    }

    start.disabled = !!blocked;
    status.textContent = (!previewOnly && blocked) || (!previewAvailable && previewOnly ? "An OpenAI connection and app passcode are needed for voice samples." : "");
    controls();
    start.onclick = connect;
    turn.onclick = listenOnce;
    preview.onclick = async () => {
      if (call || speech || !previewAvailable) return;
      const settings = selection();
      status.textContent = "Generating sample…";
      try {
        const sample = await speak(null,settings);
        if (!call && !speech && sample && playback === sample) status.textContent = `${styles[settings.style]} · ${settings.voice}`;
      } catch (error) { if (!call && !speech) status.textContent = error.message; }
    };
    sound.onclick = async () => {
      if (call) void play(call);
      else if (playback) { try { await audio.play(); sound.hidden = true; } catch {} }
    };
    mute.onclick = () => {
      const tracks = call?.stream?.getAudioTracks();
      if (!tracks?.length) return;
      const muted = tracks[0].enabled;
      tracks.forEach(track => { track.enabled = !muted; });
      mute.textContent = muted ? "Unmute mic" : "Mute mic";
      mute.setAttribute("aria-pressed", String(muted));
    };
    end.onclick = () => stop("Conversation ended.");
    dialog.querySelector("#liveCoachClose").onclick = closeSheet;
    const background = () => { if (document.hidden && (call || speech || playback)) stop("Voice stopped when Repwright left the foreground."); };
    const observer = new MutationObserver(() => { if (!dialog.isConnected) dispose(); });
    function leave() {
      if (dialog.isConnected) closeSheet();
      dispose();
    }
    let disposed = false;
    function dispose() {
      if (disposed) return;
      disposed = true;
      stop("Conversation ended.");
      observer.disconnect();
      window.removeEventListener("hashchange", leave);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("rw-guided-result", receiveSpeech);
      document.removeEventListener("visibilitychange", background);
      onDispose?.();
    }
    observer.observe(document.body, {childList:true});
    window.addEventListener("hashchange", leave);
    window.addEventListener("pagehide", leave);
    window.addEventListener("rw-guided-result", receiveSpeech);
    document.addEventListener("visibilitychange", background);
  }
  return {open};
})();
