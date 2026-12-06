window.RWLiveCoach = (() => {
  function open({sheet, closeSheet, context, style, voice, saveVoice, passcode, unavailable}) {
    const dialog = sheet(`<h3>Live Coach</h3>
      <p>Ask about your workout, form, exercise swaps, or what to do next. You can interrupt the coach by speaking.</p>
      <p class="small mute">Starting a conversation sends your microphone audio and training context to OpenAI. The microphone stays on until you mute it, end the conversation, or leave this screen.</p>
      <label class="f" id="liveCoachVoiceLabel">Coach voice<select id="liveCoachVoice">
        <option value="marin">Marin</option><option value="cedar">Cedar</option><option value="coral">Coral</option>
      </select></label>
      <audio id="liveCoachAudio" autoplay playsinline></audio>
      <p id="liveCoachStatus" role="status"></p>
      <div class="row"><button class="btn pri" id="liveCoachStart">Start conversation</button>
        <button class="btn" id="liveCoachSound" hidden>Enable speaker</button>
        <button class="btn" id="liveCoachMute" aria-pressed="false" hidden>Mute mic</button>
        <button class="btn" id="liveCoachEnd" hidden>End conversation</button>
        <button class="btn ghost" id="liveCoachClose">Close</button></div>`);
    const voiceLabel = dialog.querySelector("#liveCoachVoiceLabel");
    const voicePicker = dialog.querySelector("#liveCoachVoice");
    if (["marin", "cedar", "coral"].includes(voice)) voicePicker.value = voice;
    voicePicker.onchange = () => saveVoice(voicePicker.value);
    const audio = dialog.querySelector("#liveCoachAudio");
    const status = dialog.querySelector("#liveCoachStatus");
    const start = dialog.querySelector("#liveCoachStart");
    const sound = dialog.querySelector("#liveCoachSound");
    const mute = dialog.querySelector("#liveCoachMute");
    const end = dialog.querySelector("#liveCoachEnd");
    const blocked = unavailable || (!window.RTCPeerConnection || !navigator.mediaDevices?.getUserMedia
      ? "Live voice needs microphone and WebRTC support. Open Repwright on your iPhone or in Safari." : "");
    let call = null;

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
      audio.pause();
      audio.srcObject = null;
      start.hidden = voiceLabel.hidden = false;
      mute.hidden = end.hidden = sound.hidden = true;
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
      if (call || blocked) return;
      const current = {abort:new AbortController()};
      call = current;
      current.timeout = setTimeout(() => stop("The voice connection timed out. Try again."), 30000);
      const selectedVoice = voicePicker.value;
      start.hidden = voiceLabel.hidden = true;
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
          events.send(JSON.stringify({type:"response.create", response:{
            instructions:"Briefly introduce yourself as Repwright’s AI coach. Use the supplied Today context in your greeting. Name the active or scheduled session, acknowledge a completed session, or mention the next scheduled day if today is open. Ask one specific follow-up if useful. Only ask what the athlete is training today if the app has no workout information for today and you need it.",
          }}));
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
          body:JSON.stringify({sdp:peer.localDescription.sdp, context, style, voice:selectedVoice}),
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
    status.textContent = blocked || "Ready when you are.";
    start.onclick = connect;
    sound.onclick = () => { if (call) void play(call); };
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
    const background = () => { if (document.hidden && call) stop("Conversation ended when Repwright left the foreground."); };
    const observer = new MutationObserver(() => { if (!dialog.isConnected) dispose(); });
    function leave() {
      if (dialog.isConnected) closeSheet();
      dispose();
    }
    function dispose() {
      stop("Conversation ended.");
      observer.disconnect();
      window.removeEventListener("hashchange", leave);
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", background);
    }
    observer.observe(document.body, {childList:true});
    window.addEventListener("hashchange", leave);
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", background);
  }
  return {open};
})();
