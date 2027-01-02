window.RWLiveCoach = (() => {
  const LIVE_IDLE_SECONDS = 60;
  const LIVE_WORKOUT_IDLE_SECONDS = 180;
  const LIVE_IDLE_GRACE_MS = 12000;
  const RECENT_SPEECH_MS = 5000;
  const LIVE_LIMIT_MINUTES = 12;
  const LIVE_WORKOUT_LIMIT_MINUTES = 45;
  const MAX_WORKOUT_ROLLOVERS = 4;
  const LIVE_POLICY_REFRESH_MS = 60000;
  const FEEDBACK_LISTEN_MS = 20000;
  const LIVE_RECONNECT_GRACE_MS = 8000;
  const LIVE_BARGE_DEBOUNCE_MS = 260;
  const LIVE_AUDIO_RECOVERY_MS = 280;
  const LIVE_ACTION_QUEUE_MAX = 128;
  // Both sides of the recent live conversation, kept in memory only (never stored), so a call that ended on
  // the idle timer, or a voice sheet closed and reopened, picks up where it left off for a short while.
  const LIVE_CARRY_MS = 20 * 60000;
  const carried = {turns:[], at:0};

  function open({sheet, closeSheet, context, style, voice, intensity, adult, voiceSetting, passcode, unavailable, deviceAccessEnabled=false, deviceAccessRequired=false, getLiveStartBlock = null, refreshForegroundHealth = null, emergencyPaused = null, refreshEmergencyPause = null, explicitStartOnly = false, previewOnly = false,
    previewAvailable = true, replyAudioAvailable = previewAvailable, changeTurn = null, onUnifiedTool = null, onEnd = null, deviceRoutineReadback = false, allowDeviceFallback = false, allowRoutineVoice = allowDeviceFallback, speechTurn, commandTurn, pairedReadback, savedPortionForm, typedAssistanceForm, typedRestFollowing, typedTimedSet, typedNumberedSide, typedSetRest, typedNamedSwap, pendingCommand, getReviewId, feedback, lastSetFeedback, setCapture, onTranscript = null, traceEvent, onRealtimeTurn, onDeviceCheckIn = !!speechTurn, native, onSelection, onDispose, onAudioReleased, onVoiceStarting, autoStart = false, wakeStart = false, trailingCommand = null, wakeOrdinarySet, wakeShortcutAllowed, scopedFeedbackPeerMute, mayStart = () => true, onVoiceConsent, useText, planReview, coachName = "Coach", responseTimeoutMs = 12000}) {
    const LIVE_RESPONSE_TIMEOUT_MS = Number.isFinite(responseTimeoutMs) && responseTimeoutMs > 0 ? responseTimeoutMs : 12000;
    const catalog = window.RWGuided;
    const styles = catalog?.styleLabels || window.RWPersonalities?.labels || {motivational:"Motivational"};
    const voices = catalog?.voices || ["marin","cedar","coral","verse","sage"];
    const options = (keys, label) => keys.map(key=>`<option value="${key}">${label(key)}</option>`).join("");
    const savedStyle = Object.hasOwn(styles,style) ? style : "motivational";
    const savedVoice = voiceSetting === "auto" ? "auto" : voices.includes(voice) ? voice : "auto";
    const safeName = String(coachName || "Coach").replace(/[<>&"]/g, "");
    const opener = previewOnly ? null : document.activeElement;
    const openerRoute = window.location?.hash;
    const dialog = sheet(`${previewOnly ? "" : `<div class="fp-voice" data-state="idle" aria-hidden="true"><span class="fp-orb"><i></i><i></i><i></i><i></i><i></i></span><b class="fp-voice-state">Ready</b></div>`}<h3>${previewOnly ? "Coach voice" : `Talk to ${safeName}`}</h3>
      ${previewOnly ? `<div class="grid2"><label class="f">Delivery<select id="liveCoachStyle">${options(Object.keys(styles),key=>styles[key])}</select></label>
        <label class="f">Voice<select id="liveCoachVoice"><option value="auto">Match the delivery style</option>${options(voices,key=>key[0].toUpperCase()+key.slice(1))}</select></label></div>
        <label class="f">Sample<select id="liveCoachSample"><option value="neutral">Same line for every style</option><option value="rally">Encouragement in this style</option><option value="set">Set confirmation</option><option value="rest">Rest cue</option><option value="pain">Pain response (calm in every style)</option></select></label>
        <div class="row"><button class="btn" id="liveCoachPreview">Play voice sample</button><button class="btn ghost" id="liveCoachPreviewStop">Stop</button>
        <button class="btn pri" type="button" id="liveCoachPreviewApply" disabled>Use these settings</button></div>
        <p class="small mute">Compare samples without changing your saved Coach. Choose Use these settings to keep this delivery and voice.</p>` : `<p class="small mute" id="liveCoachDelivery" data-style="${savedStyle}">Delivery: ${styles[savedStyle]}</p>`}
      ${previewOnly ? "" : `<p>${commandTurn ? "Log a set, change your rest, or ask a workout question." : "Start a two-way conversation about your workout."}</p>
      <p class="small mute">${commandTurn ? "Workout commands run on this device. General questions and AI-spoken replies use the cloud when enabled. " : ""}Live voice shares microphone audio and workout context with OpenAI. ${setCapture ? "A set is only logged after you tap Confirm set." : "It doesn’t save workout entries."} Don’t use live Coach while driving. It closes after ${LIVE_IDLE_SECONDS} seconds of inactivity or ${LIVE_LIMIT_MINUTES} minutes per call. <a href="#settings/coach">Coach settings</a></p>`}
      <audio id="liveCoachAudio" autoplay playsinline></audio>
      <p id="liveCoachStatus" role="status"></p>
      ${deviceAccessRequired ? '<a class="btn pri" href="#settings/ai">Connect this device</a>' : ""}
      ${previewOnly ? "" : `<p class="small mute" id="liveCoachLimitNotice" role="status" hidden></p>`}
      ${feedback ? `<p id="liveCoachFeedbackHold" class="small mute" hidden>Type your check-in below to save it to the workout without ending live voice.</p>
      <div class="stack" id="liveCoachFeedback" hidden>
        <p id="liveCoachFeedbackQuestion" role="status"></p>
        <form id="liveCoachFeedbackForm" class="row coach-entry">
          <input id="liveCoachFeedbackText" aria-label="Workout feedback" maxlength="400" autocomplete="off">
          <button class="btn pri" id="liveCoachFeedbackSave" type="submit">Save feedback</button>
        </form>
        <div class="row"><button class="btn" id="liveCoachFeedbackSpeak">Tap to answer</button>
          <button class="btn ghost" id="liveCoachFeedbackStop" hidden>Stop feedback mic</button>
          <button class="btn ghost" id="liveCoachFeedbackSkip">Skip feedback</button></div>
      </div>` : ""}
      ${setCapture ? `<section class="card stack" id="liveCoachSetReview" aria-label="Review set to log" hidden>
        <p class="small" id="liveCoachSetSummary"></p><div class="row">
        <button type="button" class="btn pri" id="liveCoachSetSave">Confirm set</button>
        <button type="button" class="btn" id="liveCoachSetCancel">Cancel set review</button></div></section>` : ""}
      ${!previewOnly && planReview ? `<div class="row" id="liveCoachPlanReview" hidden>
        <p class="small" id="liveCoachPlanReviewTitle"></p>
        <button type="button" class="btn pri" id="liveCoachOpenPlanReview">Review plan change</button>
      </div>` : ""}
      ${!previewOnly && pendingCommand ? `<div class="row" id="liveCoachPending" hidden>
        <p class="small" id="liveCoachPendingText"></p>
        <button class="btn pri" id="liveCoachConfirm">Confirm</button>
        <button class="btn" id="liveCoachCancel">Cancel</button>
      </div>` : ""}
      ${!previewOnly && commandTurn ? `<form id="liveCoachCommand" class="row coach-entry">
        <input id="liveCoachText" aria-label="Command or question" placeholder="Try “log six reps”" maxlength="160" autocomplete="off">
        <button class="btn pri" id="liveCoachSend" type="submit">Send</button></form>` : ""}
      <div class="row"><button class="btn pri" id="liveCoachStart" ${previewOnly ? "hidden" : ""}>Start live voice</button>
        <button class="btn" id="liveCoachTurn" ${previewOnly || !onDeviceCheckIn ? "hidden" : ""}>Tap to speak</button>
        <button class="btn" id="liveCoachSound" hidden>Enable speaker</button>
        <button class="btn" id="liveCoachMute" aria-pressed="false" hidden>Mute mic</button>
        <button class="btn" id="liveCoachEnd" hidden>End conversation</button>
        ${lastSetFeedback ? '<button class="btn" id="liveCoachLastSetFeedback" hidden>Log last set feedback</button>' : ""}
        ${!previewOnly && useText ? '<button class="btn ghost" id="liveCoachUseText">Use text</button>' : ""}
        <button class="btn ghost" id="liveCoachClose">Close</button></div>`, {onDismiss: endForegroundCall, focusFirst:!wakeStart});
    const audio = dialog.querySelector("#liveCoachAudio");
    audio?.addEventListener?.("playing", () => orbSet?.("speaking"));
    const status = dialog.querySelector("#liveCoachStatus");
    const limitNotice = dialog.querySelector("#liveCoachLimitNotice");
    const orbEl = dialog.querySelector?.(".fp-voice");
    const orb = orbEl && typeof orbEl.querySelector === "function" && orbEl.dataset ? orbEl : null, orbLabel = orb?.querySelector(".fp-voice-state");
    const orbSet = state => { if (!orb || !orbLabel) return; orb.dataset.state = state; orbLabel.textContent = {idle:"Ready", listening:"Listening", thinking:"Thinking", speaking:"Speaking"}[state]; };
    const orbFromStatus = () => { if (!orb) return; const t = (status.textContent || "").toLowerCase(); orbSet(/listening|i'?m listening|go ahead/.test(t) ? "listening" : /thinking|connecting|waiting/.test(t) ? "thinking" : /reading|speaking/.test(t) ? "speaking" : "idle"); };
    audio?.addEventListener?.("pause", orbFromStatus); audio?.addEventListener?.("ended", orbFromStatus);
    let orbObserver;
    if (orb && typeof MutationObserver === "function") { try { orbObserver=new MutationObserver(orbFromStatus);orbObserver.observe(status, {childList:true, characterData:true, subtree:true}); } catch {} }
    const start = dialog.querySelector("#liveCoachStart");
    const sound = dialog.querySelector("#liveCoachSound");
    const mute = dialog.querySelector("#liveCoachMute");
    const end = dialog.querySelector("#liveCoachEnd");
    const styleSelect = dialog.querySelector("#liveCoachStyle");
    const voiceSelect = dialog.querySelector("#liveCoachVoice");
    const preview = dialog.querySelector("#liveCoachPreview");
    const previewApply = previewOnly && dialog.querySelector("#liveCoachPreviewApply");
    const turn = dialog.querySelector("#liveCoachTurn");
    const form = commandTurn ? dialog.querySelector("#liveCoachCommand") : null;
    const textInput = form && dialog.querySelector("#liveCoachText");
    const wakeDraft = wakeStart && typeof trailingCommand === "string" ? trailingCommand.trim().slice(0,120) : "";
    const sendButton = form && dialog.querySelector("#liveCoachSend");
    const planReviewPanel = planReview && dialog.querySelector("#liveCoachPlanReview");
    const planReviewTitle = planReviewPanel && dialog.querySelector("#liveCoachPlanReviewTitle");
    const planReviewButton = planReviewPanel && dialog.querySelector("#liveCoachOpenPlanReview");
    const pending = pendingCommand && dialog.querySelector("#liveCoachPending");
    const pendingText = pending && dialog.querySelector("#liveCoachPendingText");
    const confirmButton = pending && dialog.querySelector("#liveCoachConfirm");
    const cancelButton = pending && dialog.querySelector("#liveCoachCancel");
    const setReview=setCapture&&dialog.querySelector("#liveCoachSetReview");
    const setSummary=setReview&&dialog.querySelector("#liveCoachSetSummary");
    const setSave=setReview&&dialog.querySelector("#liveCoachSetSave");
    const setCancel=setReview&&dialog.querySelector("#liveCoachSetCancel");
    let setDraft=null,setSaving=false,setRetryTimer,assistanceTopic=false;
    const setReviewLifetime=45000;
    const freshReview=draft=>!!draft&&Date.now()-draft.reviewedAt>=0&&Date.now()-draft.reviewedAt<setReviewLifetime;
    const retainReviewOn=new Set(["peer-failed","channel-closed","provider-error","microphone-ended"]);
    const lastFeedback = lastSetFeedback && dialog.querySelector("#liveCoachLastSetFeedback");
    const feedbackCard = feedback && dialog.querySelector("#liveCoachFeedback");
    const feedbackHold = feedback && dialog.querySelector("#liveCoachFeedbackHold");
    const feedbackQuestion = feedbackCard && dialog.querySelector("#liveCoachFeedbackQuestion");
    const feedbackForm = feedbackCard && dialog.querySelector("#liveCoachFeedbackForm");
    const feedbackText = feedbackCard && dialog.querySelector("#liveCoachFeedbackText");
    const feedbackSave = feedbackCard && dialog.querySelector("#liveCoachFeedbackSave");
    const feedbackSpeak = feedbackCard && dialog.querySelector("#liveCoachFeedbackSpeak");
    const feedbackStop = feedbackCard && dialog.querySelector("#liveCoachFeedbackStop");
    const feedbackSkip = feedbackCard && dialog.querySelector("#liveCoachFeedbackSkip");
    let displayedReviewId = null;
    let shownFeedback = null, readingFeedback = null, attemptedFeedback, shownNotice = "";
    let locallyMuted = false;
    if(previewOnly){styleSelect.value=savedStyle;voiceSelect.value=savedVoice;}
    const selection = () => {
      const style=previewOnly?styleSelect.value:savedStyle, voice=previewOnly?voiceSelect.value:savedVoice;
      return {style,intensity,adult:adult===true,voice:voice==="auto"?window.RWPersonalities?.get(style)?.autoVoice||catalog?.styleVoices[style]||"marin":voice};
    };
    let appliedStyle=savedStyle, appliedVoice=savedVoice;
    const changedPreviewSelection=()=>Object.hasOwn(styles,styleSelect.value)&&
      (voiceSelect.value==="auto"||voices.includes(voiceSelect.value))&&
      (styleSelect.value!==appliedStyle||voiceSelect.value!==appliedVoice);
    const sampleSelect=previewOnly&&dialog.querySelector("#liveCoachSample");
    if(previewOnly){
      const cancelAudition = () => {
        if (call || speech) return;
        stopPlayback();
        if (previewAvailable) status.textContent = "";
        controls();
      };
      styleSelect.onchange = voiceSelect.onchange = cancelAudition;
      if(sampleSelect)sampleSelect.onchange = cancelAudition;
    }
    if(previewApply)previewApply.onclick=()=>{
      if(call||speech||document.hidden||!dialog.isConnected||!onSelection||!changedPreviewSelection())return;
      appliedStyle=styleSelect.value;
      appliedVoice=voiceSelect.value;
      onSelection(appliedStyle,appliedVoice);
      status.textContent="Settings selected for your next Coach session."+
        (previewAvailable?"":(deviceAccessEnabled?" Voice samples need an OpenAI connection and an approved device.":" Voice samples still need an OpenAI connection and app passcode."));
      controls();
    };
    const unsupported=!window.RTCPeerConnection||!navigator.mediaDevices?.getUserMedia
      ? "Live voice needs microphone and WebRTC support. Open BeyondRep on your iPhone or in Safari." : "";
    let peerMutedMic=false, livePrivacyBlock="", peerCloudRevoked=false;
    const liveStartBlocked=()=>livePrivacyBlock||(getLiveStartBlock?getLiveStartBlock():unavailable)||unsupported;
    let call = null, playback = null, speech = null;
    const noteAudioEvent = event => {
      const current=call;
      if(!current)return;
      current.lastAudioEvent=event;
      if((event==="pause"||event==="stalled"||event==="waiting")&&current.outputSpeech&&
         !current.bargePaused&&current.reconnectTimer==null&&!document.hidden){
        clearTimeout(current.audioRecoveryTimer);
        current.audioRecoveryTimer=setTimeout(()=>{
          if(call===current&&current.outputSpeech&&!current.bargePaused&&audio.paused){
            current.audioRecoveryCount=(current.audioRecoveryCount||0)+1;
            current.stage="audio-recovery";
            if(current.audioRecoveryCount>=2&&current.outputTranscript?.trim()){
              status.textContent="Audio couldn’t play — Coach said: "+current.outputTranscript.trim().slice(0,260);
              try{window.diagRecord?.("voice.playback",{op:"live-coach.audio",outcome:"text_fallback",cause:current.lastAudioEvent||"paused",class:"confirmed"});}catch{}
            }
            void play(current);
          }
        },LIVE_AUDIO_RECOVERY_MS);
      }
    };
    audio?.addEventListener?.("pause",()=>noteAudioEvent("pause"));
    audio?.addEventListener?.("stalled",()=>noteAudioEvent("stalled"));
    audio?.addEventListener?.("waiting",()=>noteAudioEvent("waiting"));
    audio?.addEventListener?.("error",()=>noteAudioEvent("error"));
    audio?.addEventListener?.("playing",()=>noteAudioEvent("playing"));
    const peerMutedPassiveFeedback=new WeakSet();
    let greeted = false, quietHandoff = false;
    if (Date.now() - carried.at > LIVE_CARRY_MS) carried.turns = [];
    const history = carried.turns;
    function actualRealtimeTurn(role,content){
      if(typeof content!=="string"||!content.trim())return;
      try{onRealtimeTurn?.(role,content);}catch{}
      try{traceEvent?.(role==="user"?"Recognized speech":"Coach spoken transcript",role==="user"?"heard":"reply",role==="user"?content:"",role==="assistant"?content:"");}catch{}
    }
    function outputText(current){
      return String(current?.outputTranscript || [...history].reverse().find(t=>t.role==="assistant")?.content || "").slice(-2400);
    }
    function cancelForBarge(current, reason="speech"){
      if(call!==current||!current.outputSpeech||current.reconnectTimer!=null)return false;
      current.outputSpeech=false;
      current.bargePaused=true;
      current.bargedResponse=current.outputResponseId;
      current.bargeConfirmed=true;
      current.bargeReason=reason;
      try{audio.pause();}catch{}
      try{window.RWCoachAudioSession?.shared?.endSpeaking?.("live_voice");}catch{}
      if(current.events?.readyState==="open"&&current.activeResponseId&&current.activeResponseId===current.outputResponseId){
        const response_id=current.activeResponseId;
        current.activeResponseId=null;
        try{current.events.send(JSON.stringify({type:"response.cancel",response_id}));}catch{}
      }
      status.textContent=current.inputSpeech?"Listening…":"Coach is thinking…";
      return true;
    }
    function clearResponseWatchdog(current) {
      if (current?.responseWatchdog) { clearTimeout(current.responseWatchdog); current.responseWatchdog = null; }
    }
    function armResponseWatchdog(current) {
      clearResponseWatchdog(current);
      if (call !== current || current.reconnectTimer != null) return;
      current.responseWatchdog = setTimeout(() => {
        current.responseWatchdog = null;
        if (call !== current || current.outputSpeech || current.actionsDraining || current.reconnectTimer != null) return;
        const waited = current.speechStoppedAt ? Date.now() - current.speechStoppedAt : LIVE_RESPONSE_TIMEOUT_MS;
        current.speechStoppedAt = 0;
        try { window.diagRecord?.("voice.no_response", { op: "live-coach.turn", outcome: "timeout", cause: "response_timeout", ms: waited, class: "confirmed" }); } catch {}
        status.textContent = "Coach didn’t answer in time. Ask again, or log your set on screen.";
      }, LIVE_RESPONSE_TIMEOUT_MS);
    }
    function endSpeech(current,itemId){
      if(!current.inputSpeech || (current.lastInputItem && itemId!==current.lastInputItem))return;
      clearTimeout(current.bargeInTimer);current.bargeInTimer=null;
      current.inputSpeech=false;
      current.speechStoppedAt=Date.now();
      if(current.bargeCandidate)current.bargeCandidate.stoppedAt=current.speechStoppedAt;
      current.speechHandoffUntil=current.speechStoppedAt+RECENT_SPEECH_MS;
      status.textContent="Coach is thinking…";
      armResponseWatchdog(current);
      if(!current.actionsDraining)void drainChangeTools(current);
    }
    function reviewBargeTranscript(current,text){
      const candidate=current?.bargeCandidate;
      if(!candidate||!text||call!==current)return false;
      const VG=window.RWCoachVoiceGuard;
      if(VG&&!VG.usableVoiceTranscript(text)){candidate.suppressed="noise";return false;}
      if(VG?.isPlaybackEcho?.(text,outputText(current))){candidate.suppressed="playback-echo";return false;}
      // The shared guard owns interruption language. The fallback is only a
      // conservative length check for older shells that did not load it.
      const real=VG?.bargeInIsReal?.(text,outputText(current),true) ??
        text.trim().split(/\s+/).length>=2;
      if(!real){candidate.suppressed="background";return false;}
      return cancelForBarge(current,"validated-speech");
    }
    function acceptInputTranscript(current,data,text){
      const VG = window.RWCoachVoiceGuard;
      // Transcription may finish after the reply begins. Only the utterance
      // that overlapped this exact playback may stop it, even without response IDs.
      const candidate=current.bargeCandidate;
      if(candidate && candidate.itemId===data.item_id){
        if(data.item_id)endSpeech(current,data.item_id);
        if(text && current.outputSpeech && candidate.playback===current.playbackEpoch)
          reviewBargeTranscript(current,text);
        current.bargeCandidate=null;
        clearTimeout(current.bargeInTimer);current.bargeInTimer=null;
      }
      const filtered=text && VG && (!VG.usableVoiceTranscript(text)||VG.isPlaybackEcho(text,outputText(current)));
      if(data.item_id && data.item_id===current.lastInputItem){
        current.answerTranscript={id:data.item_id,text:filtered?"":text};
        current.waitForAnswer?.(current.answerTranscript.text);
      }
      return !filtered;
    }
    function remember(role, content) {
      if (typeof content !== "string" || !content.trim()) return;
      const trimmed = content.trim().slice(0,1200);
      history.push({role, content:trimmed, at:Date.now()});
      history.splice(0, Math.max(0, history.length - 10));
      carried.at = Date.now();
      try { window.RWMemoryClient?.recordTurns?.([{role, content:trimmed, channel:"voice"}], {channel:"voice", autoExtract:role === "user"})?.catch?.(()=>{}); } catch {}
    }
    function saveTranscript(role, content, id) {
      const text=typeof content==="string"?content.trim().slice(0,600):"";
      if(!text)return;
      try { onTranscript?.({role,content:text,id:typeof id==="string"?id:undefined}); } catch {}
    }
    function controls() {
      const target = feedback?.get();
      if (readingFeedback && (!target?.handsFree || readingFeedback.key !== target.key)) cancelFeedbackReading();
      if (speech?.automatic && speech.listening && (!target?.handsFree || speech.feedbackKey !== target.key)) {
        stopSpeech();
        status.textContent = "Feedback mic off.";
      }
      const busy = !!(call || speech);
      if(setReview){
        setReview.hidden=!setDraft;
        setSummary.textContent=setDraft?.summary||"";
        setReview.setAttribute("aria-label",setDraft?.kind==="feedback"?"Review set feedback":setDraft?.kind==="typed-active-swap"?"Review workout replacement":"Review set to log");
        setSave.textContent=setDraft?.kind==="feedback"?"Save feedback":setDraft?.kind==="typed-active-swap"?"Make this change":setDraft?.retrying?"Retry saving set":"Confirm set";
        setCancel.textContent=setDraft?.kind==="feedback"?"Cancel feedback review":setDraft?.kind==="typed-active-swap"?"Cancel replacement review":"Cancel set review";
        setSave.disabled=setCancel.disabled=setSaving;
      }
      if (lastFeedback) {
        lastFeedback.hidden = !!target || !lastSetFeedback.available();
        lastFeedback.disabled = !!speech;
        lastFeedback.textContent = call ? "End voice and log last set feedback" : "Log last set feedback";
      }
      const notice = feedback?.notice?.() || "";
      if (!notice) shownNotice = "";
      else if (!busy && notice !== shownNotice) {
        status.textContent = notice;
        shownNotice = notice;
      }
      start.hidden = previewOnly || !!call;
      turn.hidden = previewOnly || !onDeviceCheckIn || locallyMuted || peerMutedMic || !!call;
      turn.disabled = !!speech;
      start.disabled = !!liveStartBlocked() || locallyMuted;
      if (textInput && sendButton) textInput.disabled = sendButton.disabled = busy;
      const plan = planReviewPanel && planReview.get();
      if (planReviewPanel) {
        planReviewPanel.hidden = !plan;
        planReviewTitle.textContent = plan?.title || "";
        planReviewButton.dataset.reviewId = plan?.id || "";
      }
      if (pending) {
        const description = plan ? null : pendingCommand();
        displayedReviewId = description ? getReviewId?.() ?? null : null;
        pending.hidden = !description;
        pendingText.textContent = description && status.textContent !== description ? description : "";
        pendingText.hidden = !pendingText.textContent;
        // During a live call the on-screen Confirm and Cancel decide the proposed change directly (same as saying
        // yes or no), so a spoken "it's waiting for your approval" always has buttons that work.
        confirmButton.disabled = cancelButton.disabled = !!speech || deciding || !!call?.voiceDecision || (!!call && !changeTurn);
      }
      if (feedbackCard) {
        feedbackCard.hidden = !target || !!setDraft?.checkIn;
        feedbackHold.hidden = !target || !call;
        if (target?.key !== shownFeedback?.key) feedbackText.value = target?.draft || "";
        shownFeedback = target;
        const question = target ? [target.name,target.scopeLabel,target.question,target.draft ? "Unsaved answer. Review it before saving." : ""].filter(Boolean).join(" · ") : "";
        if (feedbackQuestion.textContent !== question) feedbackQuestion.textContent = question;
        feedbackText.placeholder = target?.kind === "heartRate" ? "Heart rate (bpm)" : "How it felt";
        feedbackText.inputMode = target?.kind === "heartRate" ? "numeric" : "text";
        feedbackText.disabled = feedbackSave.disabled = feedbackSkip.disabled = !!speech || !target;
        feedbackSpeak.disabled = busy || !target;
        feedbackSpeak.hidden = !!call || !onDeviceCheckIn || locallyMuted || peerMutedMic || peerMutedPassiveFeedback.has(target?.key);
        feedbackStop.hidden = !readingFeedback && !(speech?.automatic && speech.listening);
        feedbackStop.textContent = readingFeedback ? "Stop feedback prompt" : "Stop feedback mic";
        if (onDeviceCheckIn && target?.handsFree && !target.draft && feedback.speak && target.key !== attemptedFeedback && !busy &&
            !playback && !readingFeedback && !locallyMuted && !peerMutedMic && !pendingCommand?.()) {
          void Promise.resolve().then(() => promptForFeedback(target.key));
        }
      }
      if(previewOnly){
        preview.disabled=busy||!previewAvailable;
        voiceSelect.disabled=styleSelect.disabled=busy;
        if(previewApply)previewApply.disabled=busy||!onSelection||!changedPreviewSelection();
      }
    }
    function cancelFeedbackReading() {
      const previous = readingFeedback;
      readingFeedback = null;
      previous?.controller.abort();
    }
    async function promptForFeedback(key) {
      const target = feedback.get();
      if (!onDeviceCheckIn || !dialog.isConnected || document.hidden || !target?.handsFree || target.draft || target.key !== key ||
          attemptedFeedback === key || call || speech || playback || readingFeedback || locallyMuted || pendingCommand?.()) return;
      attemptedFeedback = key;
      const current = readingFeedback = {key,controller:new AbortController()};
      status.textContent = "Coach is reading the feedback question…";
      controls();
      let spoke;
      try { spoke = await feedback.speak(key,current.controller.signal); }
      catch { spoke = false; }
      if (readingFeedback !== current) return;
      readingFeedback = null;
      const after = feedback.get();
      if (spoke && after?.handsFree && after.key === key && dialog.isConnected && !document.hidden) {
        listenOnce(key,true);
      } else {
        if (after?.key === key) status.textContent = "Tap to answer or type your feedback.";
        controls();
      }
    }
    function stopPlayback() {
      cancelFeedbackReading();
      const previous=playback;
      playback=null;
      previous?.controller.abort();
      if (previous?.device) window.speechSynthesis?.cancel();
      const hadSource=audio.srcObject||audio.getAttribute?.("src")||previous?.url;
      audio.onended=null;
      // Do not touch an unused media pipeline while transferring the wake microphone.
      if(hadSource||previous){
        try{audio.pause();audio.srcObject=null;if(audio.getAttribute?.("src"))audio.removeAttribute("src");}catch{}
      }
      // Reset only this element, not the system media player. Detaching a
      // source alone can leave its audio pipeline alive in a WebView.
      if(hadSource)try{audio.load?.();}catch{}
      if(previous?.url)URL.revokeObjectURL(previous.url);
      sound.hidden=true;
    }
    async function speak(message, settings, deviceOnly = false, installedOnly = false, selectedOnly = false, cacheOnly = false, playedDevice = null, selectedReceipt = null) {
      stopPlayback();
      const installedVoice = () => window.RWPersonalities?.pickDeviceVoice(
        (window.speechSynthesis?.getVoices?.() || []).filter(v => v.localService === true),navigator.language);
      // Routine commands require their own opt-in. A requested private note can
      // use explicitly permitted fallback, but must never use network speech.
      const localRequired = deviceOnly || installedOnly;
      const installed = localRequired && (allowRoutineVoice || (installedOnly && !deviceOnly && allowDeviceFallback)) && installedVoice();
      if (localRequired && !installed) return;

      const current = playback = {controller:new AbortController()};
      const receiptCurrent=()=>playback===current&&!current.controller.signal.aborted&&
        dialog.isConnected&&!document.hidden&&selectedReceipt?.current()===true&&!peerCloudRevoked;
      const receiptPolicy=async()=>{
        if(!receiptCurrent()||!await selectedReceipt.verify()||!receiptCurrent())return false;
        const saved=await scopedFeedbackPeerMute?.livePolicy?.();
        return saved?.openAIAllowed===true&&saved.micMuted===false&&receiptCurrent();
      };
      if (!peerCloudRevoked && !deviceOnly && !installedOnly && (message ? replyAudioAvailable : previewAvailable)) {
        try {
          if(selectedReceipt&&!await receiptPolicy()){if(playback===current)stopPlayback();return;}
          const response = await fetch(message ? "/api/guided-voice" : "/api/voice", {method:"POST",
            headers:{"content-type":"application/json", "x-rw-pass":passcode, "x-rw-provider":"openai"},
            signal:AbortSignal.any([current.controller.signal,AbortSignal.timeout(15000)]),
            body:JSON.stringify({...settings,text:message,...(cacheOnly?{cacheOnly:true}:{})}),
          });
           globalThis.RWRecordVoiceDiagnostics?.(response,{op:message?"coach-reply":"voice-preview",personality:settings.style,intensity:settings.intensity});
          if (!response.ok) throw new Error(response.status === 401 ? (deviceAccessEnabled?"Connect this device in Settings → AI features.":"Enter your BeyondRep passcode in Settings → AI features.") : "The AI voice could not play.");
          const blob = await response.blob();
          if (playback !== current || !dialog.isConnected || document.hidden) return;
          if(selectedReceipt&&(!["audio/wav","audio/mpeg"].includes(blob.type)||
             blob.size<1||blob.size>(blob.type==="audio/wav"?2200000:1000000)||!await receiptPolicy())){
            if(playback===current)stopPlayback();return;
          }
          current.url = URL.createObjectURL(blob);
          audio.src = current.url;
          audio.onended = () => {
            if (playback === current) { stopPlayback(); controls(); }
          };
          try { await audio.play(); } catch {
            if (playback===current) {
              if(selectedReceipt)stopPlayback();
              else sound.hidden=false;
            }
          }
          return current;
        } catch (error) {
          if (playback !== current || current.controller.signal.aborted) return;
          if (!message) throw error;
        }
      }
      // A selected voice failure is not consent to speak with the phone.
      // The optional fallback is installed audio only; explicit routine device
      // readback remains a separate choice, and cached-only misses stay quiet.
      if(selectedReceipt){if(playback===current)stopPlayback();return;}
      const fallback = installed || (!deviceOnly && !selectedOnly && allowDeviceFallback && installedVoice());
      if (message && fallback && playback === current && dialog.isConnected && !document.hidden &&
          !current.controller.signal.aborted && window.speechSynthesis && window.SpeechSynthesisUtterance) {
        const cue = window.RWPersonalities?.deviceCue(message, settings.style, intensity, window) || new window.SpeechSynthesisUtterance(message);
        if (fallback) { cue.voice = fallback; cue.lang = fallback.lang; }
        current.device = true;
        const finishDevice = completed => {
          if (playback !== current) return;
          playback = null;
          if(completed&&!current.controller.signal.aborted&&dialog.isConnected&&!document.hidden)playedDevice?.();
          controls();
        };
        cue.onend=()=>finishDevice(true);
        cue.onerror=()=>finishDevice(false);
        window.speechSynthesis.speak(cue);
      } else if (playback === current) {
        playback = null;
      }
    }
    async function speakSelectedWakeReceipt(current,verify){
      // One total budget for both durable checks, cache response and media
      // startup. This optional acknowledgment must not hold the next turn.
      const total=1600, deadline=performance.now()+total;
      const speaking=speak("Set logged.",selection(),false,false,true,true,null,
        {current:()=>performance.now()<deadline&&current(),verify});
      const owner=playback;
      let expiry;
      try{
        await Promise.race([speaking,new Promise(resolve=>{
          expiry=setTimeout(()=>{
            if(owner&&playback===owner)stopPlayback();
            resolve();
          },total);
        })]);
      }finally{clearTimeout(expiry);}
    }
    function stopSpeech(sendStop = native) {
      if (!speech) return;
      if (speech.listening) sendStop({type:"guidedStop"});
      clearTimeout(speech.timeout);
      speech.controller.abort();
      speech = null;
    }
    let wakeReadyCuePlayed = false;
    function wakeCaptureVisible() {
      return wakeStart && dialog.isConnected && !document.hidden && window.location?.hash === openerRoute &&
        !locallyMuted && !peerMutedMic && !call;
    }
    function listenOnce(feedbackKey, automatic = false, deliberate = false, fromWake = false, shortcutDraft = null, feedbackShortcut = null, wakeRetry = false) {
      if (!onDeviceCheckIn || locallyMuted || peerMutedMic || speech || call || document.hidden) return;
      if (feedbackKey) attemptedFeedback = feedbackKey;
      stopPlayback();
      const current = speech = {controller:new AbortController(), listening:true, feedbackKey, feedbackCandidate:feedback?.get(), automatic, fromWake, deliberate, shortcutDraft, feedbackShortcut, wakeRetry, openedAt:fromWake?Date.now():null, id:`voice-${Date.now()}-${Math.random()}`};
      // Only the trusted general Tap to speak can authorize one private
      // exact set preview. Auto prompts and scoped feedback never carry it.
      if(deliberate&&!automatic&&!feedbackKey&&!current.feedbackCandidate&&!setDraft&&!setSaving&&
         !pendingCommand?.()&&dialog.isConnected&&(typedAssistanceForm||typedTimedSet||typedSetRest)){
        const started=Date.now();
        current.assistanceLease={id:current.id,path:location.hash,started,expires:started+18000};
      }
      controls();
      status.textContent = feedbackKey ? "Listening for your feedback…" :
        fromWake ? "Hey Coach heard. Getting the microphone ready…" : "Listening for one check-in…";
      current.timeout = setTimeout(() => {
        if (speech !== current) return;
        stopSpeech(); controls();
        status.textContent = "Mic off. Tap to speak when you’re ready.";
      },automatic ? FEEDBACK_LISTEN_MS : 18000);
      // A follow-up capture explicitly opened by a workout shortcut should
      // keep iPhone's mixing route, without becoming an initial wake turn.
      const preserveMusic=fromWake||!!shortcutDraft||!!feedbackShortcut;
      try{if(native({type:"guidedListen", id:current.id,...(preserveMusic?{source:"wake"}:{})})===false)throw Error("Microphone bridge unavailable");}
      catch{clearTimeout(current.timeout);current.controller.abort();speech=null;controls();status.textContent="Microphone unavailable. Try Tap to speak or type your command.";}
    }
    function reviewWorkoutCheckIn(words) {
      const m=/^(?:please )?(?:answer|save|log|record) (?:my |the |this )?workout check[ -]?in(?:\s*[:.,-]\s*|\s+)(.+)$/i.exec(words.trim());
      if(!m)return null;
      const target=feedback?.get(), note=m[1].trim();
      if(target?.kind!=="effort")return {text:"There’s no workout effort check-in waiting. Nothing was saved."};
      const parsed=window.RWGuided?.parseFeedback?.(note), type=window.RWGuided?.parse?.(note)?.type;
      const effort=target.matches?.(note)||type==="question"&&(parsed?.effort||parsed?.stoppedEarly||parsed?.actualMinutes);
      if(!note||note.length>280||note.includes("?")||!effort)
        return {text:"Give a short answer about how it felt, or type it in the check-in box. Nothing was saved."};
      const expires=Date.now()+45000;
      return {text:"The check-in answer is ready to review. Tap Save feedback. Nothing is saved yet.",
        summary:[target.name,target.scopeLabel,note].filter(Boolean).join(" · "),kind:"feedback",checkIn:true,commit:async()=>{
          if(Date.now()>expires||document.hidden||!dialog.isConnected||feedback.get()?.key!==target.key)
            return {text:"That check-in changed or expired. Nothing was saved."};
          const result=await feedback.answer(target.key,note,new AbortController().signal,"typed");
          return {text:result?.text||"No feedback was saved. Check Plan and try again."};
        }};
    }
    function clearSetDraft() {
      clearTimeout(setRetryTimer);
      setRetryTimer=undefined;
      setDraft=null;
    }
    function canRetrySet(draft) {
      if(setDraft!==draft||!freshReview(draft)||document.hidden||!dialog.isConnected)return false;
      try{return draft.canRetry?.()===true;}catch{return false;}
    }
    function expireRetry(draft) {
      if(setDraft!==draft)return;
      clearSetDraft();
      if(!dialog.isConnected||document.hidden)return;
      controls();
      status.textContent="That set review expired. Check Plan before trying again.";
    }
    // The athlete's own latest words (the transcript of what they said), waiting briefly when this turn's transcript
    // is still on its way. "" when nothing recent was heard.
    async function heardWords() {
      const started = Date.now();
      for (;;) {
        const waiting = history.some(t => t.role === "user" && t.itemId);
        const last = [...history].reverse().find(t => t.role === "user" && !t.itemId && t.content);
        if (!waiting || Date.now() - started > 2500) return last && Date.now() - (last.at || 0) < 30000 ? last.content : "";
        await new Promise(r => setTimeout(r, 120));
      }
    }
    // What was said, for checking that a change was agreed to: the words come from the transcript, not from the model.
    async function agreedTalk(args) {
      if (!args?.agreed && !args?.calls?.some?.(c => c?.agreed)) return {};
      const heard = await heardWords();
      if (!heard) return {talk:[]};
      const said = history.filter(t => t.content), at = said.findLastIndex(t => t.role === "user");
      return {talk:said.slice(0, at + 1).map(({role, content}) => ({role, content})).slice(-14)};
    }
    function reviewSet(words, kind="set") {
      if(!setCapture||setSaving||document.hidden||!dialog.isConnected)return null;
      const result=kind==="feedback"?(reviewWorkoutCheckIn(words)||setCapture.feedback?.(words)):setCapture.review(words);
      if(!result)return null;
      return ownSetDraft(result);
    }
    function ownSetDraft(result){
      // Only this local screen owns the commit; tool output never includes it.
      clearSetDraft();
      setDraft=result.commit?{...result,reviewedAt:Date.now()}:null;
      status.textContent=result.text;
      controls();
      return result;
    }
    async function saveWakeOrdinary(draft,owner,authorized,approval=()=>true){
      const visible=()=>authorized&&approval()&&freshReview(draft)&&draft===setDraft&&dialog.isConnected&&!document.hidden&&
        location.hash===openerRoute&&!locallyMuted&&!call&&(owner?speech===owner&&!owner.controller.signal.aborted:!speech);
      if(setSaving||!visible())return;
      setSaving=true;
      controls();
      try{
        const result=await draft.commit(visible,{shortcut:owner?.shortcutDraft===draft});
        if(!visible())return;
        status.textContent=result.text;
        const passive=result.saved?result.offerFeedback?.():null;
        const receiptOwnsAudio=()=>{
          const pending=feedback?.get?.();
          return visible()&&(!pending||pending.key===passive)&&
            !window.speechSynthesis?.speaking&&!window.speechSynthesis?.pending;
        };
        if(result.saved&&!playback&&receiptOwnsAudio()){
          if(deviceRoutineReadback&&result.receiptAllowed?.()&&typeof result.verifyPhoneReceipt==="function"){
            // This optional installed-voice receipt must not outlive a
            // durable opt-out in another window or a changed workout.
            let expiry, permitted=false;
            try{
              permitted=await Promise.race([result.verifyPhoneReceipt(),
                new Promise(resolve=>{expiry=setTimeout(()=>resolve(false),1600);})]);
            }catch{}
            finally{clearTimeout(expiry);}
            if(permitted===true&&!playback&&receiptOwnsAudio()&&result.receiptAllowed())
              await speak(passive?.completedOnly?"Set saved. Tell Coach how the exercise felt overall.":
                passive?"Set saved. Use the Workout Coach Check-in Shortcut to answer how that set felt.":"Set saved.",
                selection(),true,true,true);
          }else if(!deviceRoutineReadback&&replyAudioAvailable&&result.selectedReceiptAllowed?.())
            await speakSelectedWakeReceipt(()=>receiptOwnsAudio()&&result.selectedReceiptAllowed(),result.selectedReceiptVerify);
        }
      }catch{
        if(visible())status.textContent="I couldn’t verify that the set saved. Check Plan.";
      }finally{
        if(setDraft===draft)clearSetDraft();
        setSaving=false;
        controls();
      }
    }
    if(setReview){
      setSave.onclick=async event=>{
        const draft=setDraft;
        if(!draft||setSaving||document.hidden||!dialog.isConnected)return;
        if(draft.kind==="wake-ordinary")return saveWakeOrdinary(draft,null,event?.isTrusted===true);
        if(["typed-assistance","typed-timed","typed-side","typed-set-rest","typed-active-swap"].includes(draft.kind)&&(!event.isTrusted||call||speech)){
          status.textContent=draft.kind==="typed-active-swap"?"Tap Make this change while Live voice is closed. Nothing changed.":
            "Tap Confirm set while Live voice is closed. Nothing was logged.";
          return;
        }
        if(draft.retrying&&!canRetrySet(draft)){
          clearSetDraft();controls();status.textContent="That set review changed or expired. Nothing was logged.";return;
        }
        setSaving=true;
        controls();
        let result;
        try{result=await draft.commit();}catch{result={text:"The set couldn’t be saved. Check Plan and try again."};}
        finally{setSaving=false;}
        const retry=result?.retry===true&&canRetrySet(draft);
        if(retry){
          draft.retrying=true;
          clearTimeout(setRetryTimer);
          setRetryTimer=setTimeout(()=>expireRetry(draft),setReviewLifetime-(Date.now()-draft.reviewedAt));
        }else if(setDraft===draft)clearSetDraft();
        if(dialog.isConnected&&!document.hidden){
          controls();
          status.textContent=result?.retry===true&&!retry?"That set review changed or expired. Check Plan before trying again.":
            (typeof result==="string"?result:result?.text)||"Check Plan to verify whether the set was saved.";
        }
      };
      setCancel.onclick=()=>{if(!setSaving){
        const response=setDraft?.kind==="feedback"?"Canceled. No feedback was saved.":
          setDraft?.kind==="typed-active-swap"?"Canceled. Nothing changed.":"Canceled. No set was logged.";
        clearSetDraft();controls();status.textContent=response;
      }};
    }
    function assistanceAssent(words,typedTrusted=false){
      if(!assistanceTopic||typeof words!=="string")return false;
      const type=catalog?.parse?.(words)?.type;
      if(!["confirm","cancel"].includes(type)&&
         !/^(?:yes|yeah|yep|sure|okay|ok|confirm|do it|go ahead|apply it|save it|no|nope|cancel)(?:[, .!]+(?:please|go ahead|do it|save it))?[.!]*$/i.test(words))return false;
      if(typedTrusted&&/^(?:no|nope|cancel)[.!]*$/i.test(words)&&setDraft?.kind==="typed-assistance"){
        clearSetDraft();controls();status.textContent="Canceled. Nothing was logged.";
      }else status.textContent=setDraft?.kind==="typed-assistance"
        ?"Tap Confirm set on the review. Nothing was logged.":"No assisted set is waiting for a save. Nothing was logged.";
      return true;
    }
    function stageAssistance(words,authorized){
      const assistance=typedAssistanceForm?.(words,{authorized,
        blocked:!!(setSaving||feedback?.get?.()||pendingCommand?.()||setDraft&&setDraft.kind!=="typed-assistance")});
      if(!assistance)return false;
      assistanceTopic=true;
      if(authorized&&!setSaving&&(!setDraft||setDraft.kind==="typed-assistance"))ownSetDraft(assistance);
      else status.textContent=assistance.text;
      return true;
    }
    const timedRequest=words=>{
      const parsed=typedTimedSet&&catalog?.parse?.(words);
      return ["numbered_timed_set","invalid_numbered_timed_set"].includes(parsed?.type)?parsed:null;
    };
    async function stageExactSet(request,current,authorized,rest=false){
      const kind=rest?"typed-set-rest":"typed-timed";
      if(!authorized||setDraft||setSaving||feedback?.get?.()||pendingCommand?.()){
        status.textContent=rest?"Finish or cancel the current check-in first. Nothing was logged or started.":
          "Use a fresh Tap to speak or type the exact set after the current check-in closes. Nothing was logged.";
        return;
      }
      const visible=()=>!call&&!document.hidden&&dialog.isConnected&&!feedback?.get?.()&&!pendingCommand?.()&&
        (speech===current||(!speech&&setDraft?.kind===kind))&&!current.controller.signal.aborted;
      controls();
      try {
        const draft=await (rest?typedSetRest:typedTimedSet)(request,visible);
        if(draft&&visible())ownSetDraft(draft);
      }catch{
        if(visible())status.textContent=rest?"I couldn’t verify the set and rest preview. Nothing was logged or started.":
          "I couldn’t verify the timed hold. Nothing was logged.";
      }
    }
    let privateProfileStatus=null;
    function clearPrivateProfileStatus(){
      if(privateProfileStatus!==null&&status.textContent===privateProfileStatus)
        status.textContent="Private profile readback closed.";
      privateProfileStatus=null;
    }
    async function runTurn(current, words, spoken, assistanceLease) {
      try {
        const isCurrent = () => current === speech && !document.hidden && dialog.isConnected;
        if(spoken&&(!isCurrent()||current.controller.signal.aborted||call))return;
        clearPrivateProfileStatus();
        if (!words) { status.textContent = "No check-in heard. Tap to try again."; return; }
        if(!current.automatic&&!current.feedbackKey&&!current.feedbackCandidate&&!current.feedbackShortcut)
          try{traceEvent?.(spoken?"Recognized speech":"Typed Coach request","heard",words,"");}catch{}
        if(spoken&&current.feedbackShortcut){
          const result=await current.feedbackShortcut.apply(words);
          if(!isCurrent()||locallyMuted||current.controller.signal.aborted)return;
          status.textContent=result.text;
          if(result.saved&&result.receiptAllowed?.()&&wakeShortcutAllowed?.()===true&&
             !feedback?.get?.()&&!playback&&!readingFeedback&&deviceRoutineReadback&&
             !window.speechSynthesis?.speaking&&!window.speechSynthesis?.pending)
            await speak("Feedback saved.",selection(),true,true,true);
          return;
        }
        if (current.automatic) {
          if (!isCurrent() || current.controller.signal.aborted) return;
          // A short, automatic check-in is permission to hear a bounded answer
          // to this exact prompt, not to treat background speech as an action.
          const checkIn = feedback?.get();
          if (!current.feedbackKey || checkIn?.key !== current.feedbackKey ||
              !["effort","heartRate"].includes(checkIn.kind)) {
            status.textContent = "That check-in expired. Nothing was saved.";
            return;
          }
          const text = typeof words === "string" ? words.trim() : "";
          const command = text && catalog?.parse?.(text)?.type;
          const micOptOut = command === "mute_coach_mic" || command === "pause_coach";
          const reply = !text.includes("?") && (checkIn.kind === "effort"
            ? /^skip[.!]?$/i.test(text) || window.RWCoachActions?.automaticEffortReply?.(text,checkIn.effortScope) === true
            : /^(?:skip|no reading|don['’]t know)[.!]?$/i.test(text) || !!catalog?.parseHeartRate?.(text));
          if (!micOptOut && !reply) {
            status.textContent = "Nothing was saved. Tap to answer or type your feedback.";
            return;
          }
        }
        if(spoken&&setDraft?.kind==="wake-ordinary"&&["mute_coach_mic","pause_coach"].includes(catalog?.parse?.(words)?.type)){
          clearSetDraft();controls();
        }
        if(spoken&&current.shortcutDraft){
          const draft=current.shortcutDraft, valid=()=>draft===setDraft&&freshReview(draft)&&
            draft.shortcutReady?.()===true&&wakeShortcutAllowed?.()===true&&!locallyMuted&&
            !current.feedbackKey&&!current.feedbackCandidate&&!feedback?.get?.();
          if(!valid()){
            status.textContent="That spoken set review changed. Nothing was logged.";
            return;
          }
          const answer=(draft.sameLoad?/^(confirm|cancel) this same[ -]load set[.!]?$/i:
            /^(confirm|cancel) this set[.!]?$/i).exec(String(words).trim());
          if(answer?.[1].toLowerCase()==="confirm")
            return await saveWakeOrdinary(draft,current,true,()=>wakeShortcutAllowed?.()===true&&
              draft.shortcutAllowedNow?.()===true);
          if(answer?.[1].toLowerCase()==="cancel"){
            clearSetDraft();controls();status.textContent="Canceled. Nothing was logged.";return;
          }
          status.textContent="Nothing was logged. Tap Confirm set or tap to speak again.";
          return;
        }
        if(spoken&&setDraft?.kind==="wake-ordinary"){
          const exact=(setDraft.sameLoad?/^confirm this same[ -]load set[.!]?$/i:
            /^(?:confirm this set|confirm)[.!]?$/i).test(String(words).trim());
          if(current.deliberate&&exact&&!current.feedbackKey&&!current.feedbackCandidate)
            return await saveWakeOrdinary(setDraft,current,true);
          if(current.deliberate&&(setDraft.sameLoad?/^cancel(?: this same[ -]load set)?[.!]?$/i:
            /^(?:cancel this set|cancel)[.!]?$/i).test(String(words).trim())){
            clearSetDraft();controls();status.textContent="Canceled. Nothing was logged.";return;
          }
          status.textContent=`Tap Confirm set, or tap to speak again and say confirm ${setDraft.sameLoad?"this same load set":"this set"}. Nothing is saved yet.`;
          return;
        }
        if(spoken&&current.fromWake&&!current.feedbackKey&&!current.feedbackCandidate&&wakeOrdinarySet){
          const review=wakeOrdinarySet(words);
          if(review){
            if(review.sameLoad){
              const began=Date.now(), verified=await review.verifyShortcutDraft();
              if(!isCurrent()||current.controller.signal.aborted||locallyMuted)return;
              if(!verified||!review.canReviewNow()||Date.now()-began>=2500){
                ownSetDraft({text:"The previous set changed. Nothing was logged."});
                return;
              }
            }
            ownSetDraft(review);
            const draft=setDraft, canUseShortcut=draft?.shortcutReady?.()===true;
            const spoken=canUseShortcut?review.shortcutSpoken:review.spoken;
            if(spoken&&deviceRoutineReadback&&!locallyMuted)await speak(spoken,selection(),true,true,true,false,()=>{
              if(canUseShortcut&&setDraft===draft&&freshReview(draft)&&draft.shortcutReady?.()===true){
                draft.shortcutHeard=true;
                status.textContent+=` Or use the Workout Coach Check-in Shortcut and say ‘Confirm ${draft.sameLoad?"this same load set":"this set"}’.`;
              }
            });
            return;
          }
        }
        if(spoken){
          if(!current.automatic&&!current.feedbackKey&&!current.feedbackCandidate&&!feedback?.get?.()&&assistanceAssent(words))return;
          const now=Date.now(),authorized=!!assistanceLease&&!current.automatic&&!current.feedbackKey&&!current.feedbackCandidate&&
            assistanceLease.id===current.id&&assistanceLease.path===location.hash&&now>=assistanceLease.started&&now<assistanceLease.expires;
          // Even blocked assistance stays local; it must never become a
          // general AI question or a scoped exercise-feedback note.
          const setRest=typedSetRest&&catalog?.parse?.(words);
          if(["log_set_with_rest","invalid_set_with_rest"].includes(setRest?.type)){
            await stageExactSet(setRest,current,authorized,true);
            return;
          }
          const timed=timedRequest(words);
          if(timed){await stageExactSet(timed,current,authorized);return;}
          if(["typed-timed","typed-side","typed-set-rest","typed-active-swap"].includes(setDraft?.kind)&&["confirm","cancel"].includes(catalog?.parse?.(words)?.type)){
            status.textContent="Use the buttons on the written review. Nothing was logged.";
            return;
          }
          if(stageAssistance(words,authorized))return;
        }
        // A read-only mixed request stays separate from set reviews,
        // command recognition and the spoken/general provider path.
        if(!current.automatic&&!current.feedbackKey&&pairedReadback){
          const response=pairedReadback(words,{spoken});
          if(response){
            const text=await response;
            if(isCurrent())status.textContent=text;
            return;
          }
        }
        const target = spoken ? current.feedbackCandidate : feedback?.get();
        const key = current.feedbackKey || (target?.matches?.(words) ? target.key : null);
        if(!key&&setCapture?.feedback){
          const note=reviewSet(words,"feedback");
          if(note){
            if(spoken&&note.commit)await speak("Check the feedback on screen, then tap Save feedback.",selection(),deviceRoutineReadback,false,true);
            return;
          }
        }
        if(!key&&setCapture?.local){
          const set=reviewSet(words);
          if(set){
            if(spoken&&set.commit)await speak("Review the set on screen, then tap Confirm set.",selection(),deviceRoutineReadback,false,true);
            return;
          }
        }
        const local = key ? await feedback.answer(key,words,current.controller.signal,
          current.feedbackKey ? (spoken ? "spoken" : "typed") : undefined) :
          await commandTurn?.(words,current.controller.signal,{installedVoicePrivateReadback:true,
            wakeCaptureCurrent:()=>spoken&&current.fromWake&&isCurrent()&&!locallyMuted&&!current.controller.signal.aborted});
        if (!isCurrent()) return;
        if (key || local) {
          status.textContent = local?.text || "Check for a new feedback prompt.";
          if(local?.privateProfileReadback===true)privateProfileStatus=status.textContent;
          if (key && local?.retryFeedback && feedback?.get()?.key === key && feedbackText) {
            // Keep already recognized words on this exact workout prompt, not in AI
            // conversation history. The athlete can review, edit, or explicitly retry.
            feedbackText.value = words.trim().slice(0,400);
            status.textContent += " Your answer is still here to edit or retry.";
          }
          locallyMuted ||= !!local?.muted;
          // Only the fixed generic success cue can leave the local check-in.
          // A cold selected-voice cache stays text-only unless the athlete
          // explicitly chose the phone voice for routine readbacks.
          const line=key?(local?.spokenReceipt==="Feedback saved."?"Feedback saved.":""):status.textContent;
          if(!key&&spoken&&current.fromWake&&local?.privateWakeRecap&&deviceRoutineReadback&&local.recapCurrent?.()===true&&
             !playback&&!readingFeedback&&!window.speechSynthesis?.speaking&&!window.speechSynthesis?.pending)
            await speak(local.privateWakeRecap,selection(),true,true,true);
          else if (spoken && line && !local?.muted && !local?.quiet)
            await speak(line,selection(),deviceRoutineReadback,local?.privateRead === true,!!key,!!key);
          return;
        }
        if (!speechTurn || peerCloudRevoked) {
          status.textContent = "General questions need an internet connection and AI permission. Workout commands still work here.";
          return;
        }
        status.textContent = "Coach is thinking…";
        const messages = [...history.filter(t => t.content).map(({role, content}) => ({role, content})),{role:"user",content:words}].slice(-10);
        const result = await speechTurn(messages,current.controller.signal);
        if (!isCurrent()) return;
        history.splice(0,history.length,...messages,{role:"assistant",content:result});
        carried.at = Date.now();
        status.textContent = result;
        if (spoken) await speak(result,selection());
      } catch (error) {
        if (speech === current) status.textContent = error.message || "Couldn’t reply. Tap to try again.";
      } finally {
        if (speech === current) {
          if(!current.automatic&&!current.feedbackKey&&!current.feedbackCandidate&&!current.feedbackShortcut&&words&&status.textContent)
            try{traceEvent?.("Coach displayed reply","reply","",status.textContent);}catch{}
          speech = null; controls();
        }
      }
    }
    function receiveWakeReady(event) {
      const current=speech;
      if(!current?.listening||!current.fromWake||current.id!==event.detail?.id||!wakeCaptureVisible())return;
      status.textContent="I’m listening. Say one short command.";
      if(!wakeReadyCuePlayed){
        wakeReadyCuePlayed=true;
        native({type:"haptic",style:"listening"});
      }
    }
    async function receiveSpeech(event) {
      const current = speech;
      if (!current?.listening || current.id !== event.detail?.id) return;
      clearTimeout(current.timeout);
      current.listening = false;
      const assistanceLease=current.assistanceLease;
      delete current.assistanceLease;
      if (event.detail.notice) {
        // A bridge failure can carry partial words. It is never a command
        // or confirmation, and cannot leave this interrupted review armed.
        const interruptedSet=setDraft?.kind==="wake-ordinary"&&
          (current.shortcutDraft===setDraft||current.deliberate&&!current.feedbackKey&&!current.feedbackCandidate);
        if(interruptedSet)clearSetDraft();
        // Older installed builds can end on short initial silence. Try once
        // on that exact unrecognized-command result, never on an interruption,
        // permission problem, timeout, route change, or deliberate mic stop.
        const wakeAge=Date.now()-current.openedAt;
        if(!event.detail.text&&current.fromWake&&!current.wakeRetry&&wakeAge>=0&&wakeAge<2800&&
           event.detail.notice==="I didn’t hear a clear command. Check in again or type it."&&wakeCaptureVisible()){
          status.textContent="Trying the microphone once more…";
          current.timeout=setTimeout(()=>{
            if(speech!==current)return;
            current.controller.abort();
            speech=null;
            if(wakeCaptureVisible())listenOnce(undefined,false,false,true,null,null,true);
            else controls();
          },700);
          return;
        }
        status.textContent = current.feedbackKey ? event.detail.notice + " No feedback was saved. Tap to answer again or type it." : interruptedSet ? event.detail.notice + " The set wasn’t logged. Say the set again to start a new review." : event.detail.notice;
        speech = null;
        controls();
        return;
      }
      await runTurn(current,event.detail.text,true,assistanceLease);
    }
    // The answer belongs to the card the athlete actually heard or saw.
    // Never let a later card inherit it, including while a transcript is in flight.
    function decideReview(words,reviewId){
      if(getReviewId && (getReviewId()??null)!==(reviewId??null))
        return {saved:false,text:"The review changed. Check the current proposal before confirming it."};
      return changeTurn(words,{confirm:true,...(getReviewId?{reviewId:reviewId??null}:{})});
    }
    let deciding = false;
    async function decideDuringCall(event, yes) {
      const current = call;
      if (!event?.isTrusted || !current || !changeTurn || deciding || current.voiceDecision || speech || document.hidden) return;
      const reviewId=displayedReviewId;
      deciding = true;
      current.reviewDecisionTurn=current.inputTurn||0;
      current.waitForAnswer?.(""); controls();
      let result = null;
      try { result = await decideReview(yes ? "yes" : "no",reviewId); } catch { result = null; }
      deciding = false;
      if (call === current) {
        status.textContent = result?.text || "I couldn’t apply that. Nothing changed.";
        // Tell the voice model what happened on screen, without making it speak over the athlete.
        try { current.events?.send(JSON.stringify({type:"conversation.item.create", item:{type:"message", role:"user",
          content:[{type:"input_text", text:`(App note, not the athlete speaking) The athlete tapped ${yes ? "Confirm" : "Cancel"} on the proposed change. Result: ${status.textContent}`.slice(0,600)}]}})); } catch {}
        remember("assistant", status.textContent);
        if(current.pendingToolReview){
          settleVoiceReview(current,result);
          if(!current.pendingToolReview)void drainChangeTools(current);
        }
      }
      controls();
    }
    async function sendTyped(words, feedbackKey) {
      if (!words || speech || document.hidden) return;
      // In a live conversation, only the explicit form for the exact
      // local check-in can write. Don't touch the call's audio stream.
      if (call && (!feedbackKey || feedback?.get()?.key !== feedbackKey)) return;
      if (feedbackKey) attemptedFeedback = feedbackKey;
      if (!call) stopPlayback();
      const current = speech = {controller:new AbortController(),listening:false,feedbackKey};
      controls();
      await runTurn(current,words,false);
    }
    if (form) form.onsubmit = async event => {
      event.preventDefault();
      const words = textInput.value.trim();
      if (!words) { textInput.focus(); return; }   // An empty Send opens the keyboard instead of doing nothing.
      if (speech || call || document.hidden) return;
      textInput.value = "";
      const reviewKind=setDraft?.kind;
      const reply=["typed-timed","typed-side","typed-set-rest","typed-active-swap","wake-ordinary"].includes(reviewKind)?
        (/^confirm this set[.!]?$/i.test(words)&&reviewKind==="wake-ordinary"?"confirm":catalog?.parse?.(words)?.type):null;
      if(reply==="confirm"||reply==="cancel"){
        if(event.isTrusted&&reply==="cancel"){clearSetDraft();controls();}
        status.textContent=reviewKind==="typed-active-swap"
          ?(reply==="cancel"?"Canceled. Nothing changed.":"Tap Make this change on the written review. Nothing changed.")
          :(reply==="cancel"?"Nothing was logged.":"Tap Confirm set on the written review. Nothing was logged.");
        return;
      }
      if(setDraft?.kind==="wake-ordinary"){clearSetDraft();controls();}
      if(typedNamedSwap){
        const visible=()=>event.isTrusted&&dialog.isConnected&&!call&&!speech&&!document.hidden&&
          !feedback?.get?.()&&!pendingCommand?.()&&(!setDraft||setDraft.kind==="typed-active-swap");
        const swap=typedNamedSwap(words,visible);
        if(swap){
          if(!event.isTrusted||setSaving)return;
          if(swap.commit&&visible())ownSetDraft(swap);
          else {
            if(setDraft?.kind==="typed-active-swap"){clearSetDraft();controls();}
            status.textContent=swap.text;
          }
          return;
        }
      }
      if(setDraft?.kind==="typed-active-swap"){clearSetDraft();controls();}
      if(typedSetRest){
        const rest=catalog?.parse?.(words);
        if(["log_set_with_rest","invalid_set_with_rest"].includes(rest?.type)){
          if(event.isTrusted!==true||!dialog.isConnected||setSaving)return;
          if(setDraft?.kind==="typed-set-rest"){clearSetDraft();controls();}
          const current=speech={controller:new AbortController(),listening:false};
          try{await stageExactSet(rest,current,true,true);}
          finally{if(speech===current){speech=null;controls();}}
          return;
        }
      }
      if(setDraft?.kind==="typed-set-rest"){clearSetDraft();controls();}
      if(typedNumberedSide){
        const visible=()=>event.isTrusted&&dialog.isConnected&&!call&&!speech&&!document.hidden&&
          !feedback?.get?.()&&!pendingCommand?.()&&(!setDraft||setDraft.kind==="typed-side");
        const side=typedNumberedSide(words,visible);
        if(side){
          if(!event.isTrusted||setSaving)return;
          if(side.commit&&visible())ownSetDraft(side);
          else {
            // A new exact-side request supersedes only an older side
            // review, even if the replacement proves invalid.
            if(setDraft?.kind==="typed-side"){clearSetDraft();controls();}
            status.textContent=side.text;
          }
          return;
        }
      }
      if(setDraft?.kind==="typed-side"){clearSetDraft();controls();}
      const request=timedRequest(words);
      if(request){
        if(event.isTrusted!==true||!dialog.isConnected)return;
        const current=speech={controller:new AbortController(),listening:false};
        try{await stageExactSet(request,current,true);}
        finally{if(speech===current){speech=null;controls();}}
        return;
      }
      if(setDraft?.kind==="typed-timed"){clearSetDraft();controls();}
      const restFollowing=typedRestFollowing&&catalog?.restFollowingRead?.(words);
      if(restFollowing){
        if(event.isTrusted!==true||!dialog.isConnected)return;
        if(setDraft||setSaving||feedback?.get?.()){
          status.textContent="Finish or cancel the current check-in first. Nothing changed.";
          return;
        }
        const current=speech={controller:new AbortController(),listening:false};
        const visible=()=>speech===current&&!current.controller.signal.aborted&&!call&&!document.hidden&&dialog.isConnected;
        controls();
        try{
          const answer=await typedRestFollowing(restFollowing,visible);
          if(answer&&visible())status.textContent=answer;
        }catch{
          if(visible())status.textContent="I couldn’t verify the current lifting rest and following movement together. Nothing changed.";
        }finally{
          if(speech===current){speech=null;controls();if(dialog.isConnected)textInput.focus();}
        }
        return;
      }
      if(assistanceAssent(words,event.isTrusted)||stageAssistance(words,event.isTrusted&&dialog.isConnected))return;
      assistanceTopic=false;
      if(setDraft?.kind==="typed-assistance"){clearSetDraft();controls();}
      // Only the deliberate general keyboard form can open a private food
      // review. Native recognition and model tools use different paths.
      if(event.isTrusted&&dialog.isConnected&&savedPortionForm){
        const food=savedPortionForm(words,{blocked:!!(setDraft||setSaving||feedback?.get?.()||pendingCommand?.())});
        if(food){if(food.message&&dialog.isConnected)status.textContent=food.message;return;}
      }
      await sendTyped(words);
      if (dialog.isConnected && !speech && !call) textInput.focus();
    };
    if(planReviewButton)planReviewButton.onclick=event=>{
      const id=planReviewButton.dataset.reviewId;
      if(!event.isTrusted||document.hidden||!id||planReview.get()?.id!==id)return;
      endForegroundCall();
      planReview.open(id);
    };
    if (pending) {
      confirmButton.onclick = event => call && changeTurn ? decideDuringCall(event, true) : sendTyped("confirm");
      cancelButton.onclick = event => call && changeTurn ? decideDuringCall(event, false) : sendTyped("cancel");
    }
    if (feedbackForm) {
      feedbackForm.onsubmit = event => {
        event.preventDefault();
        if (shownFeedback) void sendTyped(feedbackText.value.trim(),shownFeedback.key);
      };
      feedbackSpeak.onclick = () => { if (shownFeedback&&!peerMutedPassiveFeedback.has(shownFeedback.key)) listenOnce(shownFeedback.key); };
      feedbackSkip.onclick = () => { if (shownFeedback) void sendTyped("skip",shownFeedback.key); };
      feedbackStop.onclick = () => {
        cancelFeedbackReading();
        if (speech?.automatic && speech.listening) stopSpeech();
        status.textContent = "Feedback mic off. Tap to answer or type your feedback.";
        controls();
      };
      feedback.observe(controls);
    }

    // BR3-20: why the call ended goes to the incident journal; deliberate endings are classified as such there.
    // Tells the server the call is over so unused minutes are given back. keepalive lets it finish while the app closes.
    function endServerCall(ended) {
      const id = ended.callId;
      if (!id) return;
      ended.callId = null;
      try { void fetch("/api/live-coach/end", {method:"POST", keepalive:true, headers:{"content-type":"application/json", "x-rw-pass":passcode}, body:JSON.stringify({call:id})}).catch(() => {}); } catch {}
    }
    function stop(message, reason = "user-end", evidence = {}, musicReleaseReason = reason) {
      const previous = call;
      const checkIn = previous && feedback?.get();
      if (previous) quietHandoff = true;
      // Let a hangup relinquish audio instead of handing it straight to a
      // waiting check-in. Keep this check-in available for an explicit answer.
      if (checkIn) attemptedFeedback = checkIn.key;
      const usedAudio=!!(call||speech?.listening||playback||readingFeedback);
      call = null;
      if (previous && typeof window !== "undefined" && typeof window.dispatchEvent === "function" && typeof Event === "function") {
        setTimeout(() => { try { window.dispatchEvent(new Event("rw-coach-wake-resume")); } catch {} }, 150);
      }
      // A provider disconnect stops audio, not an already reviewed local
      // set. Keep only a still-fresh preview; its commit rechecks the exact
      // workout and still requires a tap. Deliberate exits clear the draft.
      const retainable=!!(previous&&!document.hidden&&retainReviewOn.has(reason)&&freshReview(setDraft));
      const retained=retainable&&!setSaving;
      if(!retainable)clearSetDraft();
      if (previous && onEnd) {
        try { onEnd({reason, stage:previous.stage, providerEvent:previous.lastProviderEvent, providerCode:previous.providerCode,
          connectionState:previous.connectionState, audioEvent:previous.lastAudioEvent, audioRecoveryCount:previous.audioRecoveryCount||0,
          bargeIn:previous.bargeConfirmed===true, bargeReason:previous.bargeReason, outputResponseId:previous.outputResponseId,
          outputMs:previous.outputStartedAt ? Math.max(0,(previous.outputEndedAt||Date.now())-previous.outputStartedAt) : 0,
          actionQueue:previous.actionQueue?.length||0, actionQueueRejected:previous.queueRejected||0,
          actionQueueMax:previous.maxActionQueue||0, actionQueueCompleted:previous.actionQueue?.completed||0,
          actionQueueInvalidated:previous.actionQueue?.invalidated||0,
          ...evidence, duration:Date.now() - (previous.startedAt || Date.now()), connected:!!previous.connected,
          online:navigator.onLine !== false, wentOffline:!!previous.wentOffline, audioRouteChanged:Date.now() - (previous.routeChangedAt || 0) < 8000}); } catch {}
      }
      stopSpeech();
      stopPlayback();
      if (previous) {
        audio.muted = false;
        clearTimeout(previous.timeout);
        clearTimeout(previous.idleTimer);
        clearTimeout(previous.limitTimer);
        clearTimeout(previous.limitWarning);
        clearTimeout(previous.reconnectTimer);
        clearTimeout(previous.policyTimer);
        clearTimeout(previous.bargeInTimer);
        clearTimeout(previous.audioRecoveryTimer);
        clearResponseWatchdog(previous);
        endServerCall(previous);
        previous.abort.abort();
        previous.stream?.getTracks().forEach(track => {try{track.stop();}catch{}});
        try{previous.events?.close();}catch{}
        try{previous.peer?.close();}catch{}
        // WebKit's microphone left the app's audio in a video-chat setup; the app puts its own back once it's released.
        if(window.RWNativeAudio?.active)setTimeout(()=>{try{window.RWNativeAudio.reset();}catch{}},700);
        try{previous.releaseLocalMusic?.(musicReleaseReason);}catch{}
        try{window.RWCoachAudioSession?.shared?.release?.("live_voice");}catch{}
      }
      if(usedAudio)onAudioReleased?.();
      if (limitNotice) { limitNotice.hidden = true; limitNotice.textContent = ""; }
      mute.hidden = end.hidden = true;
      controls();
      const reviewNotice=retained?" Your unsaved review is still here. You can confirm it without reconnecting.":"";
      status.textContent = message + reviewNotice + (checkIn&&!retained?" Your workout check-in still needs an answer below.":"");
    }

    function firstToolDelivery(current, id) {
      if (typeof id !== "string" || !id || id.length>128 || current.toolCalls.has(id)) return false;
      if(current.toolCalls.size>=512)current.toolCalls.delete(current.toolCalls.values().next().value);
      current.toolCalls.add(id);
      return true;
    }

    const isReadOnlyVoiceTool = name => name === "beyondrep_read" || name === "beyondrep_coach_analyze" || name === "beyondrep_latest_set";
    const isReviewVoiceTool = name => name === "beyondrep_confirm" || name === "beyondrep_review";
    function queueChangeTool(current,data) {
      if(call!==current||(!changeTurn&&!setCapture&&!onUnifiedTool)||!current.events||!firstToolDelivery(current,data.call_id))return;
      const interruption=current.interruption;
      // A new utterance is not an interruption of an earlier delivered tool
      // call. Fencing on lastInputItem discarded queued changes as soon as the
      // athlete spoke again, which caused long confirmation conversations to
      // stall. Network interruptions and an explicitly barged response still
      // invalidate their work.
      const valid=()=>call===current&&current.interruption===interruption&&
        current.reconnectTimer==null&&!current.awaitingSpeech&&
        (!data.response_id||current.bargedResponse!==data.response_id)&&recoveryReply(current,data.response_id);
      if(!valid())return;
      const source={response:data.response_id,input:current.lastInputItem,turn:current.inputTurn||0};
      const Q=window.RWCoachVoiceGuard?.ActionQueue;
      // A full mutation backlog must leave a slot for its own approval or cancellation.
      const queue=current.actionQueue??=Q?new Q(LIVE_ACTION_QUEUE_MAX+1):[];
      const job={data,valid,source};
      const prioritizeConfirmation=isReviewVoiceTool(data.name)&&current.pendingToolReview;
      const capacity=LIVE_ACTION_QUEUE_MAX+(isReviewVoiceTool(data.name)?1:0);
      const queued=queue.length<capacity && (prioritizeConfirmation?queue.unshift(job):queue.push(job));
      if(!queued){
        current.queueRejected=(current.queueRejected||0)+1;
        current.stage="action-queue-full";
        try{traceEvent?.("Coach action queue","rejected",data.name,"Too many changes are already waiting; no change was saved.");}catch{}
        try{current.events.send(JSON.stringify({type:"conversation.item.create",item:{type:"function_call_output",call_id:data.call_id,output:JSON.stringify({say:"I’m still processing the earlier changes. This request was not saved; please repeat it after the pending changes finish.",saved:false,awaitingAnswer:false})}}));}catch{}
        return;
      }
      current.maxActionQueue=Math.max(current.maxActionQueue||0,queue.length);
      if(!current.actionsDraining&&!current.inputSpeech)void drainChangeTools(current);
    }
    // Use the athlete's own transcript, even if the model paraphrased "no"
    // as approval. Never borrow a previous turn while transcription catches up.
    function reviewAnswer(current,source){
      if(!source.input||source.turn!==current.inputTurn)return "";
      if(current.answerTranscript?.id===source.input)return current.answerTranscript.text;
      return new Promise(resolve=>{
        const finish=text=>{
          if(current.waitForAnswer===finish)current.waitForAnswer=null;
          clearTimeout(timer);
          resolve(text);
        };
        const timer=setTimeout(()=>finish(""),2500);
        current.waitForAnswer=finish;
      });
    }
    function settleVoiceReview(current,result){
      if(result?.pending===true)return;
      current.pendingToolReview=false;
      current.proposalSource=null;
      if(result?.saved===true)return;
      // A declined or unverified prerequisite invalidates the rest of the batch.
      while(current.actionQueue?.length){
        const job=current.actionQueue.shift();
        if(!job.valid())continue;
        const output={saved:false,awaitingAnswer:false,say:"Skipped this step because the earlier change was cancelled or could not be verified."};
        try{current.events.send(JSON.stringify({type:"conversation.item.create",item:{type:"function_call_output",call_id:job.data.call_id,output:JSON.stringify(output)}}));}catch{}
      }
    }
    function requestProviderResponse(current, validFn) {
      if (call !== current || !current.events || (current.events.readyState && current.events.readyState !== "open")) return false;
      if (typeof validFn === "function" && !validFn()) return false;
      if (current.activeResponseId) {
        // OpenAI Realtime rejects overlapping response.create calls with
        // conversation_already_has_active_response. Defer until response.done.
        current.pendingResponseCreate = typeof validFn === "function" ? validFn : () => call === current;
        return false;
      }
      current.pendingResponseCreate = null;
      try {
        current.events.send(JSON.stringify({ type: "response.create" }));
        return true;
      } catch { return false; }
    }
    async function drainChangeTools(current){
      if(deciding||current.actionsDraining)return;
      current.actionsDraining=true;
      let response=null;
      try {
        while(call===current&&current.actionQueue?.length){
          if(current.inputSpeech||current.awaitingSpeech)break;
          const job=current.actionQueue.peek?.()||current.actionQueue[0];
          if(!job)break;
          if(current.pendingToolReview&&job.data.name!=="beyondrep_confirm"&&!isReadOnlyVoiceTool(job.data.name)&&job.data.name!=="beyondrep_review")break;
          current.actionQueue.shift();
          if(!job.valid()){
            if(typeof current.actionQueue.invalidated==="number")current.actionQueue.invalidated++;
            continue;
          }
          if(await runChangeTool(current,job.data,job.valid,job.source)){
            response=job;
            if(typeof current.actionQueue.completed==="number")current.actionQueue.completed++;
            // A proposed change is a deliberate pause point. Keep later mutations
            // ordered behind it, but allow confirmations and read-only tools to jump
            // ahead so users can clarify or confirm a proposed change without stalling.
            if(current.pendingToolReview&&!isReviewVoiceTool(job.data.name)){
              const waiting=Array.isArray(current.actionQueue.items)?current.actionQueue.items:current.actionQueue;
              if(Array.isArray(waiting)&&waiting.length>1){
                const priority=waiting.filter(item=>isReviewVoiceTool(item?.data?.name)||isReadOnlyVoiceTool(item?.data?.name));
                if(priority.length){
                  const remainder=waiting.filter(item=>!isReviewVoiceTool(item?.data?.name)&&!isReadOnlyVoiceTool(item?.data?.name));
                  if(Array.isArray(current.actionQueue.items)) current.actionQueue.items=[...priority,...remainder];
                  else current.actionQueue.splice(0,waiting.length,...priority,...remainder);
                }
              }
              const nextQueued=current.actionQueue.peek?.()||current.actionQueue[0];
              if(!nextQueued||(!isReviewVoiceTool(nextQueued.data.name)&&!isReadOnlyVoiceTool(nextQueued.data.name)))break;
            }
          }
        }
        // Ack each tool separately, but let the model give one compact reply.
        if(response?.valid())requestProviderResponse(current,response.valid);
      }catch{}finally{
        current.actionsDraining=false;
        const next=current.actionQueue?.peek?.()||current.actionQueue?.[0];
        if(call===current&&!current.inputSpeech&&!current.awaitingSpeech&&(isReviewVoiceTool(next?.data?.name)||isReadOnlyVoiceTool(next?.data?.name)))
          void drainChangeTools(current);
      }
    }
    async function runChangeTool(current, data, valid, source) {
      const ledger = current.ledger;
      const claim = ledger ? ledger.claim(data.call_id, data.name) : { kind: "new" };
      if (claim.kind === "replay" || claim.kind === "rejected") {
        if (!valid()) return false;
        try {
          const out = claim.kind === "replay" ? claim.result : { say: claim.result, saved: false };
          current.events.send(JSON.stringify({ type: "conversation.item.create", item: { type: "function_call_output", call_id: data.call_id, output: JSON.stringify(out) } }));
          return true;
        } catch { return false; }
      }
      let args = null;
      try { args = JSON.parse(data.arguments); } catch {}
      let result;
      try {
        // An unreadable instruction cannot stand in for an empty object.
        if (!args || typeof args !== "object" || Array.isArray(args) || Object.hasOwn(args,"tool"))
          throw new Error("Invalid tool arguments");
        const words = data.name === "beyondrep_confirm" ? String(args?.heard || "").slice(0, 80) : String(args?.request || "").slice(0, 300);
        // A set is reviewed only with the numbers the athlete said, not the model's retelling (Dot's finding).
        if(data.name==="beyondrep_review_set"&&setCapture&&words.trim()){
          const heard=await heardWords(), N=window.RWSpokenNumbers;
          result=N&&heard&&!N.sameNumbers(words,heard)
            ?{text:"I didn’t catch the numbers clearly, so nothing was logged. Say the set again, like “8 at 175”."}
            :N&&!heard?{text:"I couldn’t hear that clearly, so nothing was logged. Say the set again."}:reviewSet(words);
        }
        else if(data.name==="beyondrep_review_feedback"&&setCapture?.feedback&&words.trim())result=reviewSet(words,"feedback");
        else if(data.name==="beyondrep_latest_set"&&setCapture?.latest&&args&&typeof args==="object"&&!Array.isArray(args)&&Object.keys(args).length===0)result=await setCapture.latest();
        else if(onUnifiedTool&&data.name==="beyondrep_review"){
          const proposal=current.proposalSource;
          const sameProposal=proposal && (source.turn<=proposal.turn ||
            (source.response && source.response===proposal.response) ||
            (source.input && source.input===proposal.input));
          if(source.turn<=current.reviewDecisionTurn)
            result={ok:false,saved:false,pending:!!current.pendingToolReview,text:"This answer was already handled. No additional change was made."};
          else if(sameProposal)
            result={ok:false,saved:false,pending:true,text:"Nothing was saved. Wait for a new answer to the review."};
          else if(proposal){
            const answer=await reviewAnswer(current,source);
            if(!valid())return false;
            if(getReviewId && (getReviewId()??null)!==(proposal.reviewId??null))
              result={ok:false,saved:false,text:"The review changed. Check the current proposal before confirming it."};
            else if(answer && !deciding && source.turn===current.inputTurn && current.proposalSource===proposal){
              current.reviewDecisionTurn=source.turn;
              current.voiceDecision=true;
              try {
                controls();
                result=await onUnifiedTool(data.name,args,{voice:true,talk:[{role:"user",content:answer}],heard:answer,...(getReviewId?{reviewId:proposal.reviewId??null}:{})});
              } finally {
                current.voiceDecision=false;
                if(call===current)controls();
              }
            }else result={ok:false,saved:false,pending:true,text:"I couldn’t verify your answer. Please repeat it or use the review buttons."};
          }else{
            const expectedReviewId=getReviewId?(getReviewId()??null):undefined;
            const talkMeta=await agreedTalk(args);
            if(!valid())return false;
            if(getReviewId && (getReviewId()??null)!==expectedReviewId)
              result={ok:false,saved:false,text:"The review changed. Check the current proposal before confirming it."};
            else{
              result=await onUnifiedTool(data.name,args,{voice:true,...talkMeta,heard:"",...(getReviewId?{reviewId:expectedReviewId}:{})});
              if(result&&result.pending!==true)current.reviewDecisionTurn=source.turn;
            }
          }
          const left=result&&result.pending!==true&&current.unfinished;
          if(left&&onUnifiedTool&&valid()){
            current.unfinished=null;
            if(result.saved===true&&Date.now()-left.at<10*60e3){
              const more=await onUnifiedTool("beyondrep_batch",{calls:left.calls},{voice:true,heard:""});
              if(valid()&&more){
                if(more.unfinished?.length)current.unfinished={calls:more.unfinished,at:Date.now()};
                if(more.pending){current.proposalSource={...source,turn:current.inputTurn||0,reviewId:more.reviewId??getReviewId?.()??null};current.pendingToolReview=true;}
                result={...result,pending:more.pending===true,question:more.question===true,saved:result.saved===true||more.saved===true,
                  text:`${result.text} THE NEXT PART of the same request ${more.pending?"is NOT saved yet; tell them what it is and ask for a yes":"was run"}: ${more.text}`};
              }
            }
          }
        }
        else if(onUnifiedTool&&/^beyondrep_[a-z_]+$/.test(data.name)&&!["beyondrep_change","beyondrep_confirm","beyondrep_command","beyondrep_review"].includes(data.name)){
          result=await onUnifiedTool(data.name,args,{voice:true,...await agreedTalk(args),heard:data.name==="beyondrep_set"?await heardWords():""});
          if(valid()){
            // Screen-owned flows like beyondrep_problem_report are submitted/closed in the report sheet rather than via beyondrep_confirm, so never lock the voice tool queue on them.
            if(result?.pending===true&&data.name!=="beyondrep_problem_report"&&result?.screenOwned!==true){current.pendingToolReview=true;if(source)current.proposalSource=source;}
            else if(result?.saved===true&&current.pendingToolReview)current.pendingToolReview=false;
            if(result?.unfinished?.length)current.unfinished={calls:result.unfinished,at:Date.now()};
          }
        }
        else if(changeTurn&&["beyondrep_change","beyondrep_confirm"].includes(data.name)&&words.trim()){
          const confirming=data.name==="beyondrep_confirm";
          const proposal=current.proposalSource;
          const sameProposal=proposal && (source.turn<=proposal.turn ||
            (source.response && source.response===proposal.response) ||
            (source.input && source.input===proposal.input));
          // A second provider call ID is not a second answer. Claim the
          // speech turn before dispatch, including when a tap won the race.
          if(confirming&&source.turn<=current.reviewDecisionTurn)
            result={saved:false,pending:!!current.pendingToolReview,text:"This answer was already handled. No additional change was made."};
          else if(confirming&&sameProposal)
            result={text:"Nothing was saved. Wait for a new answer to the review.",pending:true};
          else if(confirming&&proposal){
            const answer=await reviewAnswer(current,source);
            if(!valid())return false;
            if(answer && !deciding && source.turn===current.inputTurn && current.proposalSource===proposal){
              current.reviewDecisionTurn=source.turn;
              current.voiceDecision=true;
              try {
                controls();
                result=await decideReview(answer,proposal.reviewId);
              } finally {
                current.voiceDecision=false;
                if(call===current)controls();
              }
            }else result={text:"I couldn’t verify your answer. Please repeat it or use the review buttons.",pending:true};
          }else result=confirming?await decideReview(words,null):await changeTurn(words,{confirm:false});
          // The rest of "do these three things" runs as soon as the first is answered. It used to be dropped while Coach
          // said everything was saved (real-AI run 7).
          const left=confirming&&result&&result.pending!==true&&current.unfinished;
          if(left&&onUnifiedTool&&valid()){
            current.unfinished=null;
            if(Date.now()-left.at<10*60e3){
              const more=await onUnifiedTool("beyondrep_batch",{calls:left.calls},{voice:true,heard:""});
              if(valid()&&more){
                if(more.unfinished?.length)current.unfinished={calls:more.unfinished,at:Date.now()};
                if(more.pending){current.proposalSource={...source,turn:current.inputTurn||0,reviewId:more.reviewId??getReviewId?.()??null};current.pendingToolReview=true;}
                result={...result,pending:more.pending===true,question:more.question===true,saved:result.saved===true||more.saved===true,
                  text:`${result.text} THE NEXT PART of the same request ${more.pending?"is NOT saved yet; tell them what it is and ask for a yes":"was run"}: ${more.text}`};
              }
            }
          }
        }
      } catch { result = null; }
      if (!valid()) return false;
      // Structured tools and legacy changes share the same review boundary.
      // A deferred proposal must not reuse the answer which unblocked it.
      if(isReviewVoiceTool(data.name)){
        if(current.pendingToolReview)settleVoiceReview(current,result);
      }else if(result?.pending===true&&data.name!=="beyondrep_problem_report"&&result?.screenOwned!==true){
        current.pendingToolReview=true;
        current.proposalSource={...source,turn:current.inputTurn||0,reviewId:result.reviewId??getReviewId?.()??null};
      }
      if(["beyondrep_workout","beyondrep_workout_edit","beyondrep_timer","beyondrep_set","beyondrep_schedule","beyondrep_plan_edit","beyondrep_batch"].includes(data.name)){
        const request=data.name+" "+(typeof data.arguments==="string"?data.arguments:"");
        const actionStatus=result?.saved===true?"saved and verified":result?.pending===true?"review offered":result?"not saved":"result unverified";
        try{traceEvent?.("Coach tool",actionStatus,request,result?.text||"No result was verified.");}catch{}
      }
      // A change the app refused comes back with what to do next, so Coach fixes it instead of giving up out loud. At
      // most two corrected tries for one thing the athlete said; safety holds, questions for them and saves that
      // couldn't be verified are never retried.
      const turnKey = String(current.lastInputItem || "none"); // each retry is a new reply, so count by what they said
      if (current.retryTurn !== turnKey) { current.retryTurn = turnKey; current.retries = 0; }
      const fixable = result?.ok === false && !result.pending && !result.question && !result.needsInput && result.refused !== "safety" && !["unverified","timeout"].includes(result.reason) && data.name !== "beyondrep_set" && !isReviewVoiceTool(data.name);
      const next = !fixable ? null : current.retries++ < 2
        ? result.coachCheck ? "Don't read this out and don't ask them to choose. Pick the best option yourself and send the whole call again now, keeping its other parts; if they asked for it exactly this way, send it again unchanged."
          : "Don't read this out yet. Correct the call, read what you were missing, or use another beyondrep_* tool that gets the same result. Don't repeat the same call."
        : "Stop trying. Tell them briefly what couldn't be done and why.";
      const output = result ? {say:result.text, ...(next ? {next} : {}), ...(typeof result.ok === "boolean" ? {ok:result.ok} : {}), saved:result.saved === true, awaitingAnswer:result.pending === true || result.question === true || result.needsInput === true}
        : {say:"I couldn’t check that against your records. Ask me again or type it in Coach.", saved:false};
      try {
        if (ledger) ledger.finish(data.call_id, output);
        current.events.send(JSON.stringify({type:"conversation.item.create", item:{type:"function_call_output", call_id:data.call_id, output:JSON.stringify(output)}}));
        if (result) { startIdleCountdown(current); controls(); }
        return true;
      } catch {return false;}
    }

    function clearPendingInput(current) {
      current.inputSpeech = false;
      current.speechHandoffUntil = 0;
    }
    function startIdleCountdown(current) {
      clearTimeout(current.idleTimer);
      const idleLimitSec = (commandTurn && wakeStart) ? LIVE_WORKOUT_IDLE_SECONDS : LIVE_IDLE_SECONDS;
      const idleMsg = (commandTurn && wakeStart)
        ? "Live voice ended after 3 minutes without conversation. Start it again when you’re ready."
        : "Live voice ended after a minute without conversation. Start it again when you’re ready.";
      const endIdle = () => {
        if (call === current) stop(idleMsg, "idle");
      };
      current.idleTimer = setTimeout(() => {
        if (call !== current) return;
        const awaitingReply = !current.muted &&
          (current.inputSpeech || current.speechHandoffUntil > Date.now());
        // VAD is only an acoustic hint, not proof of a conversation.
        // It can get one short grace, but cannot refresh this deadline.
        if (current.reconnectTimer == null && (awaitingReply || current.outputSpeech)) {
          current.idleTimer = setTimeout(endIdle,LIVE_IDLE_GRACE_MS);
        } else endIdle();
      }, idleLimitSec * 1000);
    }

    function updateCallMic(current) {
      const paused = current.reconnectTimer != null;
      current.stream?.getAudioTracks().forEach(track => { track.enabled = !paused && !current.muted; });
      mute.textContent = current.muted ? "Unmute mic" : "Mute mic";
      mute.setAttribute("aria-pressed", String(!!current.muted));
    }

    // Realtime VAD is not an audio playback boundary. Track the IDs carried by
    // the ordered data channel so an old response cannot reopen the speaker
    // (or dispatch a tool) just because the member finished repeating a turn.
    function rememberResponseId(ids, id) {
      if (typeof id !== "string" || !id || id.length>128 || ids.has(id)) return false;
      // The call has a hard duration limit. On saturation, fail closed on a
      // future recovery instead of letting an evicted ID look new.
      if(ids.size>=1024) return false;
      ids.add(id);
      return true;
    }
    function recoveryReply(current, id) {
      return !current.recovery || current.recovery.replies.has(id);
    }

    function interrupt(current) {
      if (call !== current || current.reconnectTimer != null) return;
      current.interruption++;
      clearPendingInput(current);
      clearResponseWatchdog(current);
      current.outputSpeech = false;
      current.awaitingSpeech = "start";
      current.outputResponseId = null;
      current.recovery = {item:null, committed:false, speakerOpen:false, replies:new Set()};
      current.reconnectTimer=setTimeout(() => {
        if (call === current) stop("The voice connection dropped. Tap Start to reconnect. Repeat anything Coach didn’t answer.", "peer-failed");
      },LIVE_RECONNECT_GRACE_MS);
      updateCallMic(current);
      // The live element is autoplaying; muting it also covers a remote track
      // that arrives (or a play promise that resolves) in the middle of recovery.
      audio.muted = true;
      audio.pause();
      sound.hidden = true;
      status.textContent = "Voice connection interrupted. The mic is paused while Coach is trying to recover…";
    }

    function restoreConnection(current) {
      if(call !== current || current.reconnectTimer == null || navigator.onLine === false ||
          current.peer?.connectionState !== "connected" || !current.connected ||
          current.events?.readyState === "closed" || current.events?.readyState === "closing") return;
      clearTimeout(current.reconnectTimer);
      current.reconnectTimer = null;
      updateCallMic(current);
      status.textContent = "Voice connection restored. Repeat anything Coach didn’t answer.";
    }

    async function play(current) {
      const canPlay = () => call === current && !current.awaitingSpeech &&
        (!current.recovery || current.recovery.speakerOpen);
      if (!canPlay()) return;
      try {
        await audio.play();
        if (canPlay()) sound.hidden = true;
      } catch {
        if (canPlay()) sound.hidden = false;
      }
    }

    async function connect(explicitConsent=false, rolloverCount=0) {
      if (call || speech || liveStartBlocked() || locallyMuted || previewOnly || !mayStart() || document.hidden || !dialog.isConnected) return;
      if(navigator.onLine === false) {
        status.textContent = "You’re offline. Use the local workout controls, or tap Start when you’re back online.";
        return;
      }
      if(setDraft?.kind==="typed-assistance"){
        if(setSaving)return;
        clearSetDraft();
      }
      assistanceTopic=false;
      stopPlayback();
      audio.muted = false;
      const selected = selection();
      const VG = window.RWCoachVoiceGuard;
      const current = {abort:new AbortController(), greet:!greeted, startedAt:Date.now(),stage:"created",toolCalls:new Set(),seenResponses:new Set(),seenTranscripts:new Set(),
        ledger:VG?.ToolCallLedger ? new VG.ToolCallLedger() : null,
        queueRejected:0,maxActionQueue:0,reviewDecisionTurn:-1,voiceDecision:false,
        rolloverCount,
        interruption:0,requiresRememberedLive:!explicitConsent};
      try{window.RWCoachAudioSession?.shared?.acquire?.("live_voice","live_voice",{duck:false,force:true});}catch{}
      const online = () => restoreConnection(current);
      const offline = () => {
        if(call !== current) return;
        current.wentOffline = true;
        if(current.connected) interrupt(current);
        else stop("You’re offline. Use the local workout controls, or tap Start when you’re back online.", "peer-failed");
      };
      const route = () => { current.routeChangedAt = Date.now(); };
      window.addEventListener?.("offline", offline);
      window.addEventListener?.("online", online);
      navigator.mediaDevices?.addEventListener?.("devicechange", route);
      current.abort.signal.addEventListener?.("abort", () => { window.removeEventListener?.("offline", offline); window.removeEventListener?.("online", online); navigator.mediaDevices?.removeEventListener?.("devicechange", route); });
      call = current;
      current.stage="starting";
      current.timeout = setTimeout(() => {
        if (call === current) stop("The voice connection timed out. Try again.", "connect-timeout");
      }, 30000);
      controls();
      end.hidden = false;
      const currentStart=()=>call===current&&!current.abort.signal.aborted&&dialog.isConnected&&
        !document.hidden&&location.hash===openerRoute;
      const boundedStartCheck=async probe=>{
        let timeout;
        try{
          return await Promise.race([probe(),new Promise(resolve=>{timeout=setTimeout(()=>resolve(null),2500);})]);
        }catch{return null;}
        finally{clearTimeout(timeout);}
      };
      const savedLivePolicy=()=>boundedStartCheck(scopedFeedbackPeerMute.livePolicy);
      const applySavedPolicy=(policy,requireRemembered)=>{
        if(policy?.micMuted===false&&policy.openAIAllowed&&(!requireRemembered||policy.rememberedLive))return true;
        if(policy?.micMuted===true)peerMutedMic=true;
        if(policy?.openAIAllowed===false)peerCloudRevoked=true;
        livePrivacyBlock=!policy?"Coach couldn’t verify access to its microphone.":
          policy.micMuted?"Coach’s microphone is muted.":
          !policy.openAIAllowed?"OpenAI is off in Settings. Live voice isn’t available.":
          "Live voice permission isn’t saved. Check Settings before starting another call.";
        stop(livePrivacyBlock+" You can still type.", "user-end",{},"coach-settings");
        return false;
      };
      if(scopedFeedbackPeerMute){
        status.textContent="Checking Coach’s saved voice permissions…";
        const policy=typeof scopedFeedbackPeerMute.livePolicy==="function"?await savedLivePolicy():null;
        if(!currentStart()||!applySavedPolicy(policy,current.requiresRememberedLive))return;
        current.requiresRememberedLive ||= policy.rememberedLive;
        if(!mayStart()||liveStartBlocked()){stop("Conversation ended.");return;}
      }
      if(explicitConsent&&onVoiceConsent){
        const granted=await boundedStartCheck(onVoiceConsent);
        if(!currentStart())return;
        if(granted===false||granted===null){
          livePrivacyBlock="Coach couldn’t verify access to its microphone.";
          stop(livePrivacyBlock+" You can still type.", "user-end",{},"coach-settings");
          return;
        }
        current.requiresRememberedLive=true;
        if(!mayStart()||liveStartBlocked()){stop("Conversation ended.");return;}
      }
      status.textContent = "Waiting for microphone access…";
      try{current.releaseLocalMusic=onVoiceStarting?.();}catch{}
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio:{echoCancellation:true, noiseSuppression:true, autoGainControl:true},
        });
        if (call !== current || !dialog.isConnected || document.hidden || !mayStart() || liveStartBlocked()) {
          stream.getTracks().forEach(track => track.stop());
          if (call === current) stop("Conversation ended.");
          return;
        }
        current.stream = stream;
        current.stage="microphone-ready";
        const inputTracks = stream.getAudioTracks();
        const stopIfMicrophoneEnded = () => {
          if (call === current && !inputTracks.some(track => track.readyState !== "ended"))
            stop("The microphone stopped. Start live voice again when you’re ready, or use text.", "microphone-ended");
        };
        for (const track of inputTracks)
          track.addEventListener?.("ended", stopIfMicrophoneEnded, {signal:current.abort.signal});
        stopIfMicrophoneEnded();
        if (call !== current) return;
        status.textContent = "Connecting to your coach…";
        current.stage="peer-connecting";
        const peer = current.peer = new RTCPeerConnection();
        const events = current.events = peer.createDataChannel("oai-events");
        peer.ontrack = ({track, streams}) => {
          if (call !== current) return;
          audio.srcObject = streams[0] || new MediaStream([track]);
          void play(current);
        };
        peer.onconnectionstatechange = () => {
          if (call !== current) return;
          current.connectionState=peer.connectionState;
          if (peer.connectionState === "failed" || peer.connectionState === "closed") {
            stop("The voice connection dropped. Tap Start to reconnect. Repeat anything Coach didn’t answer.", "peer-failed");
            return;
          }
          if (peer.connectionState === "disconnected") { current.stage="peer-disconnected"; interrupt(current); }
          else restoreConnection(current);
        };
        events.onclose = () => {
          if (call === current) stop("The voice connection closed. Tap Start to reconnect. Repeat anything Coach didn’t answer.", "channel-closed");
        };
        events.onopen = () => {
          if (call !== current) return;
          current.connected = true;
          current.stage="connected";
          clearTimeout(current.timeout);
          if(endIfEmergencyPaused(current))return;
          scheduleLivePolicyCheck(current);
          startIdleCountdown(current);
          let rolloverCount = current.rolloverCount || 0;
          const tryRollover = (deferred = false) => {
            if (call !== current) return;
            const canRoll = commandTurn && wakeStart && rolloverCount < MAX_WORKOUT_ROLLOVERS && !current.muted &&
              !liveStartBlocked() && mayStart() && !document.hidden && dialog.isConnected && navigator.onLine !== false;
            if (!canRoll) {
              stop("Live voice reached its conversation limit. Start it again when you’re ready.", "limit");
              return;
            }
            if ((current.inputSpeech || current.outputSpeech) && (current.rolloverDeferCount || 0) < 7) {
              current.rolloverDeferCount = (current.rolloverDeferCount || 0) + 1;
              current.limitTimer = setTimeout(() => tryRollover(true), 2000);
              return;
            }
            const nextRoll = rolloverCount + 1;
            stop("Continuing live voice session for your workout…", "rollover");
            void connect(true, nextRoll);
          };
          // The server ends the call when the plan's minutes run out; stop here first, with a reason.
          const sessionLimitMin = Math.min(LIVE_LIMIT_MINUTES, current.allowedSeconds > 0 ? current.allowedSeconds / 60 : LIVE_LIMIT_MINUTES);
          if (limitNotice) current.limitWarning = setTimeout(() => {
            if (call !== current) return;
            limitNotice.hidden = false;
            limitNotice.textContent = commandTurn && wakeStart && rolloverCount < MAX_WORKOUT_ROLLOVERS
              ? "Live voice will refresh seamlessly in about a minute to keep your workout connected."
              : "Live voice reaches its call limit in about a minute.";
          }, Math.max(0, sessionLimitMin - 1) * 60000);
          current.limitTimer = setTimeout(() => tryRollover(false), sessionLimitMin * 60000);
          mute.hidden = false;
          updateCallMic(current);
          if (current.reconnectTimer == null) status.textContent = "Connected. Ask your coach a question.";
          else restoreConnection(current);
          // Opening the mic must not create a paid greeting. Respond to the first real utterance.
        };
        events.onmessage = event => {
          if (call !== current) return;
          let data;
          try { data = JSON.parse(event.data); } catch { return; }
          if(typeof data?.type !== "string") return;
          current.lastProviderEvent=data.type.slice(0,80);
          const recovery = current.recovery;
          if(data.type === "response.created") {
            const id = data.response?.id;
            // Observe response IDs even during the outage. Receiving the same
            // response.created again never makes it eligible for recovery.
            const isNew = rememberResponseId(current.seenResponses,id);
            if (isNew) {
              current.activeResponseId = id;
              current.responseHadOutput = false;
              current.responseHadTool = false;
            }
            if(isNew && recovery?.committed && current.reconnectTimer == null && !current.awaitingSpeech)
              rememberResponseId(recovery.replies,id);
            return;
          }
          if (data.type === "response.done") {
            clearResponseWatchdog(current);
            const resp = data.response || {};
            const termStatus = resp.status || "completed";
            const termReason = resp.status_details?.reason || resp.status_details?.error?.code || null;
            current.lastResponseTermination = { responseId: resp.id || null, status: termStatus, reason: termReason, at: Date.now() };
            if (termStatus === "incomplete" || termStatus === "failed") {
              current.speechStoppedAt = 0;
              current.outputSpeech = false;
              try { window.diagRecord?.("voice.response_failed", { op: "live-coach.response", outcome: termStatus, cause: termReason || "unknown", class: "confirmed" }); } catch {}
              const partial = termStatus === "incomplete" ? String(current.outputTranscript || "").trim().slice(0, 220) : "";
              status.textContent = partial
                ? `Coach’s reply was cut short: ${partial} — ask again to finish.`
                : "Coach couldn’t finish that reply. Ask again, or log your set on screen.";
            } else if (termStatus === "completed" && !current.responseHadOutput && !current.responseHadTool && !current.bargePaused &&
              (!Array.isArray(resp.output) || resp.output.length === 0)) {
              current.speechStoppedAt = 0;
              try { window.diagRecord?.("voice.no_response", { op: "live-coach.response", outcome: "empty_response", cause: "no_audio_or_tool", class: "confirmed" }); } catch {}
              status.textContent = "Coach didn’t answer that turn. Ask again, or log your set on screen.";
            }
            if (current.activeResponseId === resp.id || !resp.id) current.activeResponseId = null;
            current.overlapRecoveryCount = 0;
            if (!current.activeResponseId && current.pendingResponseCreate) {
              const pendingCreate = current.pendingResponseCreate;
              current.pendingResponseCreate = null;
              if (!current.inputSpeech && !current.awaitingSpeech) {
                requestProviderResponse(current, pendingCreate);
              }
            }
            return;
          }
          if (data.type === "response.function_call_arguments.done") {
            clearResponseWatchdog(current);
            current.responseHadTool = true;
            queueChangeTool(current, data);
            return;
          }
          if (data.type !== "error") {
            if(current.reconnectTimer != null) return;
            if(current.muted && (data.type === "input_audio_buffer.speech_started" || data.type === "input_audio_buffer.speech_stopped")) return;
            if(data.type === "input_audio_buffer.committed") {
              if(recovery?.item && data.item_id === recovery.item) recovery.committed = true;
              // Commit is also an end-of-speech signal if VAD lost the stop event.
              if(data.item_id && !current.awaitingSpeech)endSpeech(current,data.item_id);
              // Reserve the athlete's turn now, so a transcript that arrives after Coach's reply still sits before it.
              if(typeof data.item_id === "string" && data.item_id.length <= 128 && !history.some(t => t.itemId === data.item_id)) {
                history.push({role:"user", content:"", itemId:data.item_id}); history.splice(0, Math.max(0, history.length - 12));
              }
              return;
            }
            if(current.awaitingSpeech) {
              if(data.type === "input_audio_buffer.speech_started") {
                const id = data.item_id;
                if(typeof id !== "string" || !id || id.length>128 || id===current.lastInputItem) return;
                recovery.item = id;
                recovery.committed = false;
                current.awaitingSpeech = "end";
              } else if(current.awaitingSpeech === "end" && data.type === "input_audio_buffer.speech_stopped" && data.item_id === recovery.item) {
                current.awaitingSpeech = null;
              } else return;
            }
            if((data.type.startsWith("output_audio_buffer.") || data.type === "response.output_audio_transcript.done" ||
                data.type === "response.audio_transcript.done" || data.type === "response.output_audio_transcript.delta" ||
                data.type === "response.audio_transcript.delta") && !recoveryReply(current,data.response_id)) return;
          }
          switch (data.type) {
            case "input_audio_buffer.speech_started":
              if(data.item_id && current.lastInputItem===data.item_id)break;
              clearResponseWatchdog(current);
              current.waitForAnswer?.("");
              current.answerTranscript=null;
              current.pendingResponseCreate=null;
              current.inputTurn=(current.inputTurn||0)+1;
              current.lastInputItem = data.item_id;
              current.inputSpeech = true;
              current.speechHandoffUntil = 0;
              current.stage="input-vad";
              clearTimeout(current.bargeInTimer);
              current.bargeCandidate={itemId:data.item_id,startedAt:Date.now(),ready:false,
                playback:current.outputSpeech?current.playbackEpoch:null};
              current.bargeInTimer=setTimeout(()=>{
                if(call===current&&current.bargeCandidate){current.bargeCandidate.ready=true;current.stage="input-candidate";}
              },LIVE_BARGE_DEBOUNCE_MS);
              // speech_started is only an acoustic hint. Do not cancel Coach
              // here: speaker echo and short gym noise commonly trigger it.
              // Cancellation happens after a validated transcript below.
              status.textContent = "Listening…";
              break;
            case "input_audio_buffer.speech_stopped":
              endSpeech(current,data.item_id);
              break;
            case "output_audio_buffer.started":
              if(current.bargePaused && (current.inputSpeech || !data.response_id || data.response_id===current.bargedResponse))break;
              if (current.outputSpeech && (!recovery || current.outputResponseId === data.response_id)) break;
              clearResponseWatchdog(current);
              current.responseHadOutput = true;
              current.playbackEpoch=(current.playbackEpoch||0)+1;
              current.outputStartedAt = Date.now();
              current.outputResponseId = data.response_id;
              current.outputTranscript="";
              current.stage="speaking";
              if (current.speechStoppedAt) {
                try { window.RWCoachAudioSession?.shared?.recordLatency?.("speechToReply", Date.now() - current.speechStoppedAt); } catch {}
                current.speechStoppedAt = 0;
              }
              try { window.RWCoachAudioSession?.shared?.beginSpeaking?.("live_voice"); } catch {}
              const resumeAfterBarge=current.bargePaused;
              current.bargePaused=false;current.bargedResponse=null;
              if ((recovery && !recovery.speakerOpen) || resumeAfterBarge) {
                if(recovery)recovery.speakerOpen = true;
                audio.muted = false;
                if(audio.srcObject) void play(current);
              }
              current.outputSpeech = true;
              current.speechHandoffUntil = 0;
              greeted = true;
              startIdleCountdown(current);
              status.textContent = "Coach is speaking…";
              break;
            case "output_audio_buffer.stopped":
              if (!current.outputSpeech || ((recovery || data.response_id && current.outputResponseId) && current.outputResponseId !== data.response_id)) break;
              current.outputSpeech = false;
              current.outputEndedAt=Date.now();
              current.stage="connected";
              try { window.RWCoachAudioSession?.shared?.endSpeaking?.("live_voice"); } catch {}
              startIdleCountdown(current);
              status.textContent = current.inputSpeech ? "Listening…" : current.speechStoppedAt ? "Coach is thinking…" : "Connected. Ask a follow-up anytime.";
              break;
            case "output_audio_buffer.cleared":
              if(current.outputResponseId === data.response_id || (!recovery && (!data.response_id || !current.outputResponseId))) {
                current.outputSpeech = false;
                current.outputEndedAt=Date.now();
                try { window.RWCoachAudioSession?.shared?.endSpeaking?.("live_voice"); } catch {}
              }
              break;
            // RW-09.02: keep what the coach said (the transcript comes with the audio at no extra cost) so a
            // reconnect can pick up the conversation.
            case "response.output_audio_transcript.delta": case "response.audio_transcript.delta":
              if(typeof data.delta === "string" && (!data.response_id || data.response_id===current.outputResponseId))
                current.outputTranscript=(current.outputTranscript||"")+data.delta;
              break;
            case "response.output_audio_transcript.done": case "response.audio_transcript.done": {
              const identity=data.item_id||data.response_id;
              const key=identity?String(identity)+":"+String(data.output_index??0)+":"+String(data.content_index??0):null;
              current.seenOutputTranscripts ||= new Set();
              if(key&&current.seenOutputTranscripts.has(key))break;
              if(key){current.seenOutputTranscripts.add(key);if(current.seenOutputTranscripts.size>100)current.seenOutputTranscripts.delete(current.seenOutputTranscripts.values().next().value);}
              if(typeof data.transcript === "string" && (!current.outputTranscript || current.outputTranscript.length < data.transcript.length))current.outputTranscript=data.transcript;
              current.responseHadOutput = true;
              actualRealtimeTurn("assistant",data.transcript);
              remember("assistant", data.transcript); saveTranscript("assistant",data.transcript,data.response_id); break;
            }
            // What the athlete said, so a restarted call knows both sides, not only Coach's replies.
            case "conversation.item.input_audio_transcription.completed": {
              if (typeof data.item_id === "string" && current.seenTranscripts?.has(data.item_id)) break;
              if (typeof data.item_id === "string") current.seenTranscripts?.add(data.item_id);
              const slot = history.find(t => t.itemId && t.itemId === data.item_id);
              const text = typeof data.transcript === "string" ? data.transcript.trim().slice(0,1200) : "";
              if(!acceptInputTranscript(current,data,text)){
                // A discarded echo must not leave a placeholder that delays the next set.
                if(slot)history.splice(history.indexOf(slot),1);
                break;
              }
              if (text) {
                startIdleCountdown(current);
                actualRealtimeTurn("user",data.transcript);
              }
              if (slot) { slot.content = text; slot.at = Date.now(); delete slot.itemId; carried.at = Date.now();
                try { if (text) window.RWMemoryClient?.recordTurns?.([{role:"user", content:text, channel:"voice"}], {channel:"voice", autoExtract:true})?.catch?.(()=>{}); } catch {}
              }
              else { remember("user", text); saveTranscript("user",text,data.item_id); }
              if(slot) saveTranscript("user",text,data.item_id);
              if(!current.actionsDraining)void drainChangeTools(current);
              break;
            }
            // Coach-modification directive: the model passes words back; the app validates, proposes and saves.
            case "error":
              // Generation can finish between the local cancel and the server receiving it.
              // This is a harmless acknowledgement race, not a lost session.
              if (data.error?.code === "response_cancel_not_active") break;
              // Overlapping response.create race (e.g. server VAD or in-flight function-call turn):
              // keep the live call connected and defer one follow-up response until response.done.
              if (data.error?.code === "conversation_already_has_active_response") {
                current.overlapRecoveryCount = (current.overlapRecoveryCount || 0) + 1;
                if (current.overlapRecoveryCount <= 3 && !current.pendingResponseCreate) {
                  const turnAtOverlap = current.inputTurn;
                  current.pendingResponseCreate = () => call === current && current.inputTurn === turnAtOverlap && !current.inputSpeech && !current.awaitingSpeech;
                }
                break;
              }
              current.providerCode=typeof data.error?.code === "string" ? data.error.code.slice(0,40) : "";
              current.stage="provider-error";
              stop("The voice service ended the conversation. Try again.", "provider-error", {providerCode:typeof data.error?.code === "string" ? data.error.code.slice(0, 40) : ""}); break;
          }
        };
        inputTracks.forEach(track => peer.addTrack(track, stream));
        const offer = await peer.createOffer();
        await peer.setLocalDescription(offer);
        if (call !== current) return;
        if (!mayStart() || liveStartBlocked() || !dialog.isConnected || document.hidden) { stop("Live voice is no longer allowed.", "paused"); return; }
        if(scopedFeedbackPeerMute){
          const policy=await savedLivePolicy();
          if(!currentStart()||!applySavedPolicy(policy,true))return;
        }
        const memoryScope=window.RWMemoryClient?.getState?.().ownerScope;
        if(memoryScope==="locked"){stop("Coach memory is locked. Sign in again.","paused");return;}
        const response = await fetch("/api/live-coach", {
          method:"POST",
          headers:{"content-type":"application/json", "x-rw-pass":passcode, "x-rw-provider":"openai",...(memoryScope ? {"x-rw-memory-scope":memoryScope} : {})},
          signal:current.abort.signal,
          body:JSON.stringify({sdp:peer.localDescription.sdp, context:typeof context === "function" ? context() : context, greet:current.greet && !history.length,
            ...(history.some(t => t.content) ? {recent:history.filter(t => t.content).map(({role, content}) => ({role, content})).slice(-10)} : {}), ...(changeTurn ? {changes:true} : {}), ...(onUnifiedTool ? {unifiedTools:true} : {}), ...(setCapture ? {setCapture:true} : {}), ...selected}),
        });
        if (!response.ok) {
          const failure = await response.json().catch(() => ({}));
          if (call === current) stop(failure.error || "Live Coach is unavailable. Try again.", "provider-error", {providerStatus:response.status});
          return;
        }
        current.callId = response.headers?.get?.("x-rw-voice-call") || null;
        current.allowedSeconds = Number(response.headers?.get?.("x-rw-voice-seconds")) || 0;
        if (call !== current) { endServerCall(current); return; }
        const sdp = await response.text();
        if (call === current) await peer.setRemoteDescription({type:"answer", sdp});
      } catch (error) {
        if (call !== current) return;
        const denied = error.name === "NotAllowedError" || error.name === "SecurityError";
        stop(denied ? "Microphone access was blocked. Allow it for BeyondRep and try again."
          : "Could not connect to Live Coach. Check your connection and microphone, then retry.", denied ? "permission" : "network", {detail:String(error?.name || "Error").slice(0, 40)});
      }
    }

    let lastReadinessText=!previewOnly?liveStartBlocked():"";
    status.textContent=lastReadinessText||(!previewAvailable&&previewOnly?(deviceAccessEnabled?"Voice samples need an OpenAI connection and an approved device.":"An OpenAI connection and app passcode are needed for voice samples."):"");
    const ownsLivePolicy=current=>!!current&&call===current&&current.connected&&
      !current.abort.signal.aborted&&!document.hidden&&dialog.isConnected&&window.location?.hash===openerRoute;
    function endIfEmergencyPaused(current){
      if(!ownsLivePolicy(current)||emergencyPaused?.()!==true)return false;
      stop("Live voice was paused by the server. Written and local workout controls still work.", "paused");
      return true;
    }
    function scheduleLivePolicyCheck(current){
      if(!refreshEmergencyPause||!ownsLivePolicy(current)||current.policyTimer!=null||current.policyChecking)return;
      current.policyTimer=setTimeout(async()=>{
        current.policyTimer=null;
        if(!ownsLivePolicy(current))return;
        current.policyChecking=true;
        try{
          const paused=await refreshEmergencyPause(current.abort.signal);
          if(!ownsLivePolicy(current))return;
          if(paused===true&&endIfEmergencyPaused(current))return;
        }catch{} // Unreachable service or a stale response is not a pause.
        finally{current.policyChecking=false;}
        scheduleLivePolicyCheck(current);
      },LIVE_POLICY_REFRESH_MS);
    }
    function refreshLiveAvailability(){
      if(call){endIfEmergencyPaused(call);return;}
      if(previewOnly||!getLiveStartBlock||speech||document.hidden||!dialog.isConnected)return;
      const next=liveStartBlocked()||"Ready. Tap Start live voice to talk.";
      // A late health response can enable Start, not replace a newer
      // check-in/answer or put the user into a billable voice session.
      if(!status.textContent||status.textContent===lastReadinessText)status.textContent=next;
      lastReadinessText=next;
      controls();
    }
    controls();
    start.onclick=event=>{
      if(explicitStartOnly&&!event?.isTrusted)return;
      if(liveStartBlocked()||!mayStart()||document.hidden||!dialog.isConnected||locallyMuted||call||speech)return;
      return connect(true);
    };
    turn.onclick = event => { if(event?.isTrusted===true)listenOnce(undefined,false,true); };
    // RW-VOICE.22: context samples use the exact style, voice and intensity selected.
    const sampleText = (kind, style) => kind === "rally" ? window.RWPersonalities?.get(style).prompts[0]
      : kind === "set" ? "Bench press, eight reps at one hundred thirty-five pounds. Logged."
      : kind === "rest" ? "Ninety seconds of rest. Breathe, then same setup on the next set."
      : kind === "pain" ? "Stop that movement. Don’t push through pain. We can pick something that feels okay, or end here for today." : null;
    const previewStop = dialog.querySelector("#liveCoachPreviewStop");
    if (previewStop) previewStop.onclick = () => { stopPlayback(); window.speechSynthesis?.cancel(); status.textContent = "Stopped."; };
    if(previewOnly)preview.onclick = async () => {
      if (call || speech || !previewAvailable) return;
      const settings = selection();
      const text = sampleText(sampleSelect?.value, settings.style);
      status.textContent = "Generating sample…";
      try {
        const sample = await speak(text || null,settings);
        if (!call && !speech && sample && playback === sample) status.textContent = `${styles[settings.style]} · ${settings.voice}`;
      } catch (error) { if (!call && !speech) status.textContent = error.message; }
    };
    sound.onclick = async () => {
      if (call) void play(call);
      else if (playback) { try { await audio.play(); sound.hidden = true; } catch {} }
    };
    mute.onclick = () => {
      if (!call?.stream?.getAudioTracks().length) return;
      call.muted = !call.muted;
      if (call.muted) {
        clearPendingInput(call);
        if (call.awaitingSpeech === "end") call.awaitingSpeech = "start";
      }
      updateCallMic(call);
    };
    end.onclick = () => stop("Conversation ended.");
    if (lastFeedback) lastFeedback.onclick = () => {
      if (speech || document.hidden || !lastSetFeedback.available()) return;
      stop("Conversation ended.");
      leave();
      lastSetFeedback.open();
    };
    function endForegroundCall() {
      if (call) stop("Conversation ended.");
    }
    dialog.querySelector("#liveCoachClose").onclick = () => { endForegroundCall(); closeSheet(); };
    if(useText && !previewOnly)dialog.querySelector("#liveCoachUseText").onclick = event => {
      // The intentional switch to text releases the audio lease before the
      // app changes route. Ordinary route changes still use passive disposal.
      if (event.isTrusted && !document.hidden) endForegroundCall();
      useText();
    };
    if(!previewOnly)dialog.querySelector('a[href="#settings/coach"]')?.addEventListener?.("click",event=>{
      // Only the explicit same-tab link hands the local track back to Train.
      // Other sheet disposal and route changes keep their passive behavior.
      if(call&&dialog.isConnected&&!document.hidden&&event.isTrusted&&!event.defaultPrevented&&
         event.button===0&&!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey)
        stop("Conversation ended.","user-end",{},"coach-settings");
    });
    const usedFeedbackShortcuts=new WeakSet();
    async function revokeScopedVoiceOnPeerMute(){
      const originalCall=call, key=speech?.feedbackShortcut?speech.feedbackKey:feedback?.get?.()?.key;
      const requiredLiveAtProbe=originalCall?.requiresRememberedLive===true;
      const visible=()=>dialog.isConnected&&!document.hidden&&location.hash===openerRoute;
      const ownsCall=()=>!!originalCall&&call===originalCall&&!originalCall.abort.signal.aborted&&visible();
      const current=()=>visible()&&openerRoute==="#train"&&key?.passiveShortcut===true&&
        (feedback?.get?.()?.key===key||speech?.feedbackShortcut&&speech.feedbackKey===key)&&!peerMutedPassiveFeedback.has(key);
      if(!ownsCall()&&!current())return;
      const policy=typeof scopedFeedbackPeerMute.livePolicy==="function"?await scopedFeedbackPeerMute.livePolicy():null;
      const muted=policy?policy.micMuted:typeof scopedFeedbackPeerMute.read==="function"?await scopedFeedbackPeerMute.read():
        await scopedFeedbackPeerMute.muted?.();
      const aiOff=policy?.openAIAllowed===false;
      const liveOff=requiredLiveAtProbe&&policy?.rememberedLive===false;
      const endedCall=(muted===true||aiOff||liveOff)&&ownsCall();
      if(endedCall){
        // Only this connection is revoked. Peer opt-in cannot restart it.
        // Keep its exact app-owned music available for a trusted Resume.
        if(muted===true)peerMutedMic=true;
        if(aiOff)peerCloudRevoked=true;
        livePrivacyBlock=muted===true?"Coach’s microphone was muted in another window.":
          aiOff?"OpenAI was turned off in another window.":"Live voice permission was removed in another window.";
        stop("Live voice ended. "+livePrivacyBlock+" You can still type.", "user-end",{},"coach-settings");
      }
      if(muted!==true||!current())return;
      // Do not turn peer unmute into a fresh authorization for this card.
      peerMutedPassiveFeedback.add(key);
      const capture=speech;
      if(capture?.feedbackShortcut&&capture.feedbackKey===key)
        stopSpeech(()=>scopedFeedbackPeerMute.stop(capture.id));
      // Leave the exact manual answer, draft and unrelated talk session alone.
      if(!endedCall&&!speech&&!call)status.textContent="Coach’s microphone was muted in another window. You can still type your feedback.";
      controls();
    }
    const unsubscribeScopedFeedbackMute=scopedFeedbackPeerMute?.subscribe?.(revokeScopedVoiceOnPeerMute);
    async function feedbackCheckInShortcut(){
      const target=feedback?.get?.(), key=target?.key;
      if(!key||typeof key!=="object"||usedFeedbackShortcuts.has(key)||!feedback.prepareShortcut)return;
      let capture;
      const visible=()=>openerRoute==="#train"&&location.hash===openerRoute&&dialog.isConnected&&!document.hidden&&
        onDeviceCheckIn&&!locallyMuted&&!peerMutedMic&&!call&&!playback&&!readingFeedback&&!setSaving&&!setDraft&&
        (!speech||speech.feedbackShortcut===capture&&!speech.controller.signal.aborted)&&
        feedback.get()?.key===key&&!peerMutedPassiveFeedback.has(key)&&wakeShortcutAllowed?.()===true;
      if(!visible()||target.draft||window.speechSynthesis?.speaking||window.speechSynthesis?.pending)return;
      capture=feedback.prepareShortcut(key,visible);
      if(!capture)return;
      usedFeedbackShortcuts.add(key);
      attemptedFeedback=key;
      const arrived=Date.now(), limit=2500;
      let expiry;
      try{
        const verified=await Promise.race([
          capture.verify(),
          new Promise(resolve=>{expiry=setTimeout(()=>resolve(false),limit);})
        ]);
        const elapsed=Date.now()-arrived;
        if(elapsed>=0&&elapsed<limit&&visible()){
          if(verified===true)listenOnce(key,false,false,false,null,capture);
          else if(typeof capture.unavailable==="function")status.textContent=capture.unavailable();
        }
      }catch{/* The pending feedback card remains available for a trusted tap. */}
      finally{clearTimeout(expiry);}
    }
    const wakeConfirmShortcut = async event => {
      const draft=setDraft;
      // The old native bridge injects a null-detail event and has no launch
      // nonce. Only an already-heard exact review can spend this one local
      // capture, once, and only while this foreground panel still owns it.
      const eligible=()=>draft===setDraft&&draft?.kind==="wake-ordinary"&&draft.shortcutHeard&&
        freshReview(draft)&&draft.shortcutReady?.()===true&&wakeShortcutAllowed?.()===true&&
        openerRoute==="#train"&&location.hash===openerRoute&&dialog.isConnected&&!document.hidden&&
        onDeviceCheckIn&&!locallyMuted&&!speech&&!call&&!playback&&!readingFeedback&&!setSaving&&!feedback?.get?.()&&
        !window.speechSynthesis?.speaking&&!window.speechSynthesis?.pending;
      if(!(event instanceof window.CustomEvent)||event.detail!==null)return;
      if(!draft){void feedbackCheckInShortcut();return;}
      if(!eligible()||draft.shortcutTried)return;
      draft.shortcutTried=true;
      const arrived=Date.now();
      if(await draft.verifyShortcutDraft?.()===true&&Date.now()>=arrived&&Date.now()-arrived<2500&&eligible())
        listenOnce(undefined,false,false,false,draft);
    };
    let pendingForegroundHealth=false;
    const background = () => {
      if(document.hidden)clearPrivateProfileStatus();
      if (document.hidden && (call || speech || playback || readingFeedback || setDraft)) stop("Voice stopped when BeyondRep left the foreground.", "background", {hidden:true});
      else if (!document.hidden&&getLiveStartBlock) refreshLiveAvailability();
      else if (feedbackCard) controls();
      if(!document.hidden&&pendingForegroundHealth)foregroundHealth();
    };
    const foregroundHealth = () => {
      if(window.RW_NATIVE?.platform!=="ios"||disposed||!dialog.isConnected||!refreshForegroundHealth)return;
      // AppState active can arrive before WKWebView reports visible. Preserve
      // the readiness-only signal until the still-owned panel is foreground.
      pendingForegroundHealth=document.hidden;
      const visible=()=>!disposed&&dialog.isConnected&&!document.hidden&&!call;
      if(visible())void refreshForegroundHealth?.(visible);
    };
    const observer = new MutationObserver(() => { if (!dialog.isConnected) dispose(); });
    function leave() {
      if (dialog.isConnected) closeSheet();
      dispose();
    }
    let disposed = false;
    function dispose() {
      if (disposed) return;
      disposed = true;
      stop("Conversation ended.", "sheet-closed");
      observer.disconnect();
      orbObserver?.disconnect();
      window.removeEventListener("hashchange", leave);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("rw-coach-memory-scope", leave);
      window.removeEventListener("rw-guided-result", receiveSpeech);
      window.removeEventListener("rw-guided-ready", receiveWakeReady);
      window.removeEventListener("rw-private-physical-readback-revoke",clearPrivateProfileStatus);
      window.removeEventListener("rw-guided-wake", wakeConfirmShortcut);
      window.removeEventListener("rw-coach-readiness", refreshLiveAvailability);
      window.removeEventListener("rw-health-resume", foregroundHealth);
      document.removeEventListener("visibilitychange", background);
      feedback?.observe(undefined);
      unsubscribeScopedFeedbackMute?.();
      onDispose?.({quietHandoff});
      // Closing on the same screen should return a keyboard user to the
      // opener. Never steal focus from a replacement sheet or new view.
      if(opener?.isConnected&&opener!==document.body&&openerRoute===window.location?.hash&&
         !document.hidden&&(!document.activeElement||document.activeElement===document.body)&&!document.querySelector?.("#sheet"))
        opener.focus?.({preventScroll:true});
    }
    observer.observe(document.body, {childList:true});
    window.addEventListener("hashchange", leave);
    window.addEventListener("pagehide", leave);
    window.addEventListener("rw-coach-memory-scope", leave);
    window.addEventListener("rw-guided-result", receiveSpeech);
    if(wakeStart)window.addEventListener("rw-guided-ready", receiveWakeReady);
    window.addEventListener("rw-private-physical-readback-revoke",clearPrivateProfileStatus);
    if(wakeOrdinarySet||feedback?.prepareShortcut)window.addEventListener("rw-guided-wake", wakeConfirmShortcut);
    if(getLiveStartBlock)window.addEventListener("rw-coach-readiness",refreshLiveAvailability);
    if(refreshForegroundHealth)window.addEventListener("rw-health-resume",foregroundHealth);
    document.addEventListener("visibilitychange", background);
    if(!previewOnly&&!document.hidden){
      // Start in the dialog without opening the phone keyboard or mic.
      const heading=dialog.querySelector("h3");
      if(heading){heading.setAttribute("tabindex","-1");if(!wakeStart)heading.focus?.({preventScroll:true});}
    }
    // A recognized wake phrase opens a single local command capture, not a
    // paid streaming session. It never grants a private write lease.
    if(wakeStart&&!previewOnly&&!document.hidden&&dialog.isConnected&&onDeviceCheckIn&&!locallyMuted){
      if(wakeDraft && textInput && !feedback?.get()){textInput.value=wakeDraft;status.textContent="I heard that. Review and send it below.";}
      else if(!speech&&!feedback?.get())listenOnce(undefined,false,false,true);
    }else if(autoStart&&!explicitStartOnly)void connect();
  }
  return {open,exactWakeSameLoad:true,forgetRecent:()=>{carried.turns=[];carried.at=0;}};
})();
