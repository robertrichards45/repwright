window.RWGuidedSession = (() => {
  function install(api) {
    const {state, currentSet, setNumber, previousLoad, dispatchAction, actionTarget, saveState, render, sheet, closeSheet, toast, esc, native, aiCall, coachSystem, blobToB64, playWorkoutPrompt, saveHeartRate, saveFeedback} = api;
    let session = null, request = null, audio = null, listenId = 0, listenTimer, prompted = null;
    const heartQuestion = "What was your average heart rate? Say the number, or say skip.";
    const enabled = () => session && state().ACTIVE?.id === session.workout;
    const available = () => enabled() && !session.conversation;
    const canListen = () => !!window.RW_NATIVE?.guidedCoach;
    const heartRateOn = () => available() && session.askHeartRate && canListen();
    const audioReady = () => {
      const {S,SERVER} = state();
      return SERVER.online && SERVER.ai && SERVER.provider === "openai" && !!S.settings.aiPass;
    };
    function silence() {
      request?.abort();
      request = null;
      if (audio) {
        audio.pause();
        URL.revokeObjectURL(audio.src);
        audio = null;
      }
      native({type:"guidedStopCue"});
    }
    function stop() {
      if (!session) return;
      clearPrompt();
      clearTimeout(listenTimer);
      session.lineRequest?.abort();
      session.question?.abort();
      silence();
      native({type:"guidedStop"});
      session = null;
      render();
    }
    function holdConversation() {
      if (!enabled()) return () => {};
      const scope = session;
      const token = {};
      scope.conversation = token;
      clearPrompt();
      clearTimeout(listenTimer);
      scope.listening = null;
      scope.question?.abort();
      silence();
      native({type:"guidedStop"});
      status("Your workout will continue during the Coach conversation.");
      return () => {
        if (session !== scope || scope.conversation !== token || !enabled()) return;
        delete scope.conversation;
        const {S} = state();
        const style = S.voiceStyle || "motivational", voice = RWGuided.preferredVoice(S);
        if (style !== scope.style || voice !== scope.voice) {
          scope.style = style;
          scope.voice = voice;
          scope.promptAudio?.clear();
        }
        status("Coach is ready.");
      };
    }
    function status(text) {
      if (!enabled()) return;
      session.status = text;
      const output = document.querySelector("#guidedStatus");
      if (output) output.textContent = text;
      const intervalOutput = document.querySelector("#intervalHeartStatus");
      if (intervalOutput && prompted?.type === "heartRate") intervalOutput.textContent = text;
    }
    async function voiceBlob(text, scope, signal) {
      const {S} = state();
      const response = await fetch("/api/guided-voice", {
        method:"POST", signal,
        headers:{"content-type":"application/json", "x-rw-provider":"openai", "x-rw-pass":S.settings.aiPass},
        body:JSON.stringify({text:text.slice(0,500), style:scope.style, voice:scope.voice}),
      });
      if (!response.ok) throw new Error("Voice request failed.");
      const blob = await response.blob();
      if (blob.size > 1000000) throw new Error("Voice cue is too large.");
      return blob;
    }
    async function say(text) {
      if (!available()) return;
      status(text);
      if (!session.spoken || session.listening || document.hidden || !audioReady()) return;
      silence();
      const scope = session;
      const controller = request = new AbortController();
      try {
        const blob = await voiceBlob(text, scope, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]));
        if (session !== scope || request !== controller || scope.listening || document.hidden) return;
        if (canListen()) {
          const data = await blobToB64(blob);
          if (session === scope && request === controller && !scope.listening && !document.hidden) native({type:"guidedCue", audio:data});
        } else {
          audio = new Audio(URL.createObjectURL(blob));
          await audio.play();
        }
      } catch {
        if (session === scope && request === controller && !controller.signal.aborted) status(text + " (Audio unavailable.)");
      }
    }
    function currentPrompt(target = prompted) {
      const workout = state().ACTIVE;
      return available() && target && prompted === target && workout === target.workout &&
        workout.exercises.includes(target.exercise) && !target.exercise.skipped &&
        (!target.set || target.exercise.sets.includes(target.set)) && target.valid();
    }
    function clearPrompt() {
      if (!prompted) return;
      prompted.controller.abort();
      prompted = null;
      if (session?.listening?.prompt) {
        clearTimeout(listenTimer);
        session.listening = null;
        native({type:"guidedStop"});
      }
    }
    function endPrompt(target) {
      if (prompted !== target) return;
      clearPrompt();
      target.followUp?.();
    }
    function speakOnDevice(text, signal) {
      const synthesis = window.speechSynthesis;
      if (!synthesis || !window.SpeechSynthesisUtterance || signal.aborted) return false;
      return new Promise(resolve => {
        const cue = new window.SpeechSynthesisUtterance(text);
        const timeout = setTimeout(abort, 7500);
        function finish(spoken) {
          clearTimeout(timeout);
          signal.removeEventListener("abort", abort);
          cue.onend = cue.onerror = null;
          resolve(spoken);
        }
        function abort() { finish(false); synthesis.cancel(); }
        cue.onend = () => finish(true);
        cue.onerror = () => finish(false);
        signal.addEventListener("abort", abort, {once:true});
        try { synthesis.speak(cue); } catch { finish(false); }
      });
    }
    async function askPrompt(options) {
      clearPrompt();
      if (!available() || document.hidden || !options.valid() || options.exercise.skipped) return false;
      const scope = session;
      const target = prompted = {...options, workout:state().ACTIVE, controller:new AbortController()};
      const signal = target.controller.signal;
      status(target.question);
      if (!canListen() || scope.listening) return true;
      silence();
      let spoken = false;
      if (audioReady()) {
        try {
          scope.promptAudio ||= new Map();
          let blob = scope.promptAudio.get(target.question);
          if (!blob) {
            blob = await voiceBlob(target.question, scope, AbortSignal.any([signal, AbortSignal.timeout(4000)]));
            scope.promptAudio.set(target.question, blob);
          }
          spoken = await playWorkoutPrompt(blob, signal);
        } catch { /* Use the device voice if the coach audio is unavailable. */ }
      }
      if (!spoken && currentPrompt(target) && !signal.aborted) spoken = await speakOnDevice(target.question, signal);
      if (currentPrompt(target) && !signal.aborted) {
        if (spoken) listen();
        else if (target.followUp) endPrompt(target);
        else status(target.type === "heartRate" ? "Tap Heart rate or Voice check-in and say your BPM." : "Tap Voice check-in or log how it felt on the exercise card.");
      }
      return true;
    }
    function askHeartRate(exercise, set, valid = () => set.done, followUp) {
      if (!heartRateOn() || set.hr) return false;
      return askPrompt({type:"heartRate", question:heartQuestion, exercise, set, valid:() => !set.hr && valid(), followUp});
    }
    function exerciseDone(exercise, manual = false) {
      if (!enabled() || (!session.askEffort && !manual) || exercise.skipped || ((exercise.feedback?.effort || exercise.feedback?.note) && !manual)) return;
      return askPrompt({type:"effort", exercise, valid:() => true,
        question:"How did that exercise feel overall? Tell me what went well or why you stopped, or say skip."});
    }
    function askSetEffort(exercise, set) {
      const rest = state().restEnd;
      if (!session.askEffort || !rest || rest - Date.now() < 10000 || set.feedback) return;
      return askPrompt({type:"effort", exercise, set, valid:() => set.done && state().restEnd === rest && Date.now() < rest,
        question:"How did that set feel? Too easy, about right, too hard, or say skip."});
    }
    function answerPrompt(text, target = prompted) {
      if (!currentPrompt(target)) return;
      if (target.type === "heartRate") return logHeartRate(text,target);
      if (/^(?:skip|cancel|never mind)[.!?]?$/i.test(text.trim())) {
        status("Feedback skipped.");
        endPrompt(target);
        return;
      }
      const parsed = RWGuided.parseFeedback(text);
      if (!parsed.effort && !parsed.stoppedEarly && !parsed.actualMinutes && !/^(?:i |it felt |my )/i.test(parsed.note)) {
        return status("Say how it felt, tell me why you stopped, or say skip.");
      }
      if (saveFeedback?.(target.exercise, target.set, parsed.note)) {
        endPrompt(target);
        render();
        return say(parsed.effort === "pain" ? "I saved that. Stop the movement if it hurts." : "Got it. I saved how that felt for your next workout.");
      }
    }
    async function logHeartRate(text, target) {
      if (!currentPrompt(target) || target.type !== "heartRate") return;
      if (/^\s*(?:skip|no reading|don['’]t know)[.!?]?\s*$/i.test(text)) {
        status("Heart rate skipped.");
        endPrompt(target);
        return;
      }
      const bpm = RWGuided.parseHeartRate(text);
      if (!bpm) return status("Say your heart rate as a number, or say skip.");
      const value = String(bpm);
      target.set.hr = value;
      try { await saveHeartRate(); }
      catch {
        if (target.set.hr === value) delete target.set.hr;
        if (prompted === target) status("Couldn’t save heart rate. Try again.");
        return;
      }
      if (prompted === target) {
        status(`Saved ${bpm} bpm.`);
        endPrompt(target);
      }
      if (state().ACTIVE === target.workout) {
        const ei = target.workout.exercises.indexOf(target.exercise), si = target.exercise.sets.indexOf(target.set);
        const input = document.querySelector(`input[data-in="hr"][data-ei="${ei}"][data-si="${si}"]`);
        if (input && target.set.hr === value) input.value = value;
      }
    }
    function lead() {
      const exercise = currentSet()?.e;
      const lines = session.lines;
      if (exercise) return RWGuided.exerciseEncouragement(session.style, session.line++, exercise);
      return lines?.length ? lines[session.line++ % lines.length] : RWGuided.encouragement(session.style, session.line++);
    }
    async function loadEncouragement(current) {
      if (!current.spoken || !audioReady()) return;
      const controller = current.lineRequest = new AbortController();
      const {S} = state();
      try {
        const response = await fetch("/api/ai", {
          method:"POST", signal:AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
          headers:{"content-type":"application/json", "x-rw-provider":"openai", "x-rw-pass":S.settings.aiPass},
          body:JSON.stringify({
            task:"json", maxTokens:400,
            system:"Write natural, distinct one-sentence coaching cues. Encourage steady effort and good technique. Never encourage training through pain or prescribe speed, weight, or intensity. Use contractions and ordinary gym language. Write each line as something a coach would say quietly to one lifter beside the rack. Use loud, punchy commands and emphatic punctuation for Intense. For other styles, keep the delivery conversational.",
            prompt:`For the ${current.style} coaching style, return eight varied workout encouragement lines of at most twelve words each as {"lines":["..."]}.`,
          }),
        });
        if (!response.ok || session !== current) return;
        const result = (await response.json()).json?.lines;
        if (Array.isArray(result)) current.lines = [...new Set(result
          .filter(line => typeof line === "string" && line.trim() && line.length <= 120)
          .map(line => line.trim()))].slice(0,8);
      } catch {}
    }
    function describe(n) {
      if (!n) return "All planned sets are logged.";
      const {e, si} = n, z = e.sets[si];
      if (e.kind === "cardio") return `Next up, ${e.name}.${e.target?.reps ? " Target: " + e.target.reps + "." : ""}`;
      return `Next up, ${e.name}, set ${setNumber(e, si)}.${z.r || e.target?.reps ? " Aim for " + (z.r || e.target.reps) + " reps." : ""}${z.w !== "" ? " Load " + z.w + " " + (z.u === "kg" ? "kilograms" : "pounds") + "." : ""}`;
    }
    function nextCue(rest = false) {
      if (!available()) return;
      if (rest && prompted?.type === "effort") clearPrompt();
      if (currentPrompt()) return;
      const n = currentSet();
      if (n?.e.kind === "cardio") session.cardioAt = Date.now() + 120000;
      const opening = rest && n ? lead() + " " : "";
      return say(opening + describe(n));
    }
    function afterSet(set, exercise) {
      if (!available()) return;
      const finished = exercise && exercise.sets.every(z => z.done);
      if (exercise?.kind === "cardio" && heartRateOn() && !set.hr) {
        void askHeartRate(exercise, set, () => set.done, finished ? () => exerciseDone(exercise) : undefined);
        return;
      }
      clearPrompt();
      if (finished && session.askEffort) { void exerciseDone(exercise); return; }
      if (exercise?.kind === "strength" && askSetEffort(exercise,set)) return;
      const filmed = cameraSet();
      if (filmed?.z === set) {
        render();
        void say(`How did that ${filmed.e.name} set feel? Too hard, about right, or too easy?`);
      } else if (!state().restEnd && !session.applying) void nextCue();
    }
    function cardioTick(now, exercise = currentSet()?.e) {
      if (!enabled() || !session.cardio || session.listening || currentPrompt() || state().restEnd || document.hidden) return;
      if (exercise?.kind !== "cardio") { session.cardioAt = null; return; }
      if (!session.cardioAt) session.cardioAt = now + 120000;
      if (now < session.cardioAt) return;
      session.cardioAt = now + 120000;
      void say(RWGuided.exerciseEncouragement(session.style, session.line++, exercise));
    }
    function cardioStarted(exercise, duration) {
      if (!enabled() || !session.cardio) return;
      session.cardioAt = Date.now() + 120000;
      const target = duration.steady ? `You have ${Number((duration.work / 60).toFixed(2))} minutes.` : `Go ${/\bbrisk\b/i.test(exercise.target?.reps) ? "at a brisk pace" : "hard"} for ${duration.work} seconds, then recover for ${duration.recovery}.`;
      return say(`${exercise.name}. ${target}`);
    }
    function beginGuidance(workout, options) {
      const {S} = state();
      session = {workout:workout.id, style:S.voiceStyle || "motivational", voice:RWGuided.preferredVoice(S),
        ...options, line:Math.floor(Math.random() * 6), status:"Guided Coach is ready.", history:[]};
      void loadEncouragement(session);
      if (!state().restEnd && !workout.interval) void nextCue();
    }
    function autoStart() {
      const {ACTIVE,S} = state();
      if (!ACTIVE || ACTIVE.guidanceOff || enabled() || S.settings.guideEffort !== true) return;
      beginGuidance(ACTIVE, {spoken:!!S.settings.guideSpoken, cardio:S.settings.guideCardio !== false,
        askEffort:true, askHeartRate:canListen() && !!S.settings.guideHeartRate});
    }
    function open() {
      if (!state().ACTIVE) return toast("Start a workout to use Guided Coach.");
      const {S} = state();
      const settings = sheet(`<h3>Guided Coach</h3><p>Hear the next set and rest cues. Check in from the workout or ask Siri to run a shortcut named “Workout Coach Check-in” that opens <code>repwright://coach/check-in</code>. Repwright opens its mic briefly for each check-in.</p>
        <p class="small mute">For a noisy gym, use headphones with a microphone close to your mouth. Check-ins use on-device dictation on the updated iPhone app. Spoken coaching sends the cue text to OpenAI.</p>
        <label class="switch"><input type="checkbox" id="guideSpoken" ${(S.settings.guideSpoken ?? audioReady()) ? "checked" : ""}> Speak workout cues</label>
        <label class="switch"><input type="checkbox" id="guideCardio" ${S.settings.guideCardio !== false ? "checked" : ""}> Encourage me during cardio</label>
        <label class="switch"><input type="checkbox" id="guideEffort" ${S.settings.guideEffort !== false ? "checked" : ""}> Ask how lifting sets and completed exercises felt</label>
        <p class="small mute">When enabled, feedback prompts carry into future workouts.</p>
        <label class="switch"><input type="checkbox" id="guideHeartRate" ${S.settings.guideHeartRate && canListen() ? "checked" : ""} ${canListen() ? "" : "disabled"}> Ask for my heart rate during cardio</label>
        <p class="small mute">${canListen() ? "After a hard interval or a completed cardio set, the coach asks for your BPM and briefly listens for your answer. Say skip if you don’t have a reading." : "Voice heart-rate entry is available in the iPhone app with on-device dictation."}</p>
        <p class="small mute">${audioReady() ? "Music can keep playing during spoken cues in the updated iPhone app." : "You can use text now. Spoken cues require an OpenAI connection and app passcode."}</p>
        <div class="row"><button class="btn pri" id="guideStart">Start guided workout</button><button class="btn" data-act="close">Cancel</button></div>`);
      settings.querySelector("#guideStart").onclick = () => {
        const A = state().ACTIVE;
        if (!A) { closeSheet(); return; }
        const options = {spoken:settings.querySelector("#guideSpoken").checked, cardio:settings.querySelector("#guideCardio").checked,
          askEffort:settings.querySelector("#guideEffort")?.checked ?? false,
          askHeartRate:canListen() && settings.querySelector("#guideHeartRate").checked};
        if (canListen()) S.settings.guideHeartRate = options.askHeartRate;
        S.settings.guideEffort = options.askEffort;
        S.settings.guideSpoken = options.spoken;
        S.settings.guideCardio = options.cardio;
        delete A.guidanceOff;
        void saveState();
        closeSheet();
        beginGuidance(A, options);
        render();
      };
    }
    function cameraSet() {
      const camera = session.camera;
      if (!camera || Date.now() - camera.at >= 180000) return null;
      const e = state().ACTIVE.exercises.find(e => e.uid === camera.exercise && !e.skipped);
      const z = e?.sets.find(z => z.id === camera.set && z.t === "n" && z.done);
      return z ? {e,z} : null;
    }
    function controls() {
      if (!enabled()) return `<button class="btn sm pri" data-act="guideStart">Guided Coach</button>`;
      return `<div class="card stack"><b>Guided Coach</b><p id="guidedStatus" role="status" style="margin:0">${esc(session.status)}</p>
        <div class="row">${canListen() ? '<button class="btn sm pri" data-act="guideListen">Voice check-in</button>' : ''}
        <button class="btn sm" data-act="guideType">Type check-in</button>
        ${!session.pending && cameraSet() ? '<button class="btn sm" data-act="guideHard">Too hard</button><button class="btn sm" data-act="guideRight">About right</button><button class="btn sm" data-act="guideEasy">Too easy</button>' : ''}
        ${session.pending ? '<button class="btn sm" data-act="guideConfirm">Confirm</button><button class="btn sm" data-act="guideCancel">Cancel</button>' : ''}
        <button class="btn sm ghost" data-act="guideStop">End guidance</button></div></div>`;
    }
    function type() {
      if (!enabled()) return;
      const view = sheet(`<h3>Coach check-in</h3><p class="small mute">Try “I did six at 135 pounds”, “that felt too hard”, or “what’s next?”</p>
        <form id="guideForm" class="stack"><label class="f">Command or question<input id="guideInput" maxlength="160" autocomplete="off"></label><button class="btn pri">Send</button></form>`);
      view.querySelector("#guideForm").onsubmit = event => {
        event.preventDefault();
        const text = view.querySelector("#guideInput").value.trim();
        if (text) { closeSheet(); void submit(text); }
      };
    }
    function listen() {
      if (!available() || session.listening || session.applying || document.hidden || !canListen()) return;
      const prompt = currentPrompt() ? prompted : null;
      prompt?.controller.abort();
      silence();
      const id = ++listenId;
      session.listening = {id, target:targetKey(currentSet()), prompt};
      status(prompt?.type === "heartRate" ? "Listening for your BPM…" : prompt ? "Listening for your feedback…" : "Listening for one command…");
      native({type:"guidedListen", id});
      listenTimer = setTimeout(() => {
        if (!enabled() || session.listening?.id !== id) return;
        session.listening = null;
        native({type:"guidedStop"});
        status("Mic off. Check in again or type it.");
        if (prompt?.followUp) endPrompt(prompt);
      }, 18000);
    }
    function listenForHeartRate() {
      if (currentPrompt() && prompted.type === "heartRate") listen();
    }
    const targetKey = n => n?.e.sets[n.si]?.id;
    window.addEventListener("rw-guided-result", event => {
      if (!enabled() || !session.listening || session.listening.id !== event.detail?.id) return;
      clearTimeout(listenTimer);
      const {target, prompt} = session.listening;
      session.listening = null;
      if (prompt && event.detail.text) void answerPrompt(event.detail.text, prompt);
      else if (!prompt && event.detail.text && target === targetKey(currentSet())) void submit(event.detail.text);
      else {
        status(event.detail.notice || "The next set changed. Check in again.");
        if (prompt?.followUp) endPrompt(prompt);
      }
    });
    window.addEventListener("rw-guided-wake", () => {
      if (!enabled()) { toast("Turn on Guided Coach inside a workout first."); return; }
      listen();
    });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden || !session) return;
      clearPrompt();
      clearTimeout(listenTimer);
      session.listening = null;
      silence();
      native({type:"guidedStop"});
      status("Mic off. Check in again when ready.");
    });
    function propose(change, text) {
      session.pending = {...change, expiry:Date.now() + 90000};
      status(text);
      render();
      return say(text);
    }
    async function confirm() {
      const old = session.pending;
      session.pending = null;
      if (!old || old.expiry < Date.now()) { render(); return say("There’s nothing current to confirm. Check in again."); }
      const {ACTIVE,S} = state();
      if (old.kind === "load") {
        const target = ACTIVE.exercises.find(e => e.uid === old.exercise && !e.skipped);
        if (!target || !target.sets.some(z => z.id === old.set && z.done)) {
          render(); return say("That completed set has changed. No load was saved.");
        }
        const scope = ACTIVE.programId || "__custom__";
        S.guidedLoads ||= {};
        S.guidedLoads[scope] ||= {};
        S.guidedLoads[scope][target.exId] = {weight:old.weight, unit:old.unit};
        await saveState();
        render();
        return say(`Saved ${old.weight} ${old.unit === "kg" ? "kilograms" : "pounds"} for the next time you do ${target.name} ${ACTIVE.programId ? "in this program" : "in a custom workout"}.`);
      }
      const n = currentSet();
      if (!n || old.set !== targetKey(n) || state().restEnd) { render(); return say("The next set or rest timer changed. Check in again."); }
      const scope = session;
      scope.applying = true;
      let result;
      try { result = await dispatchAction({type:"log_set", target:old.target, values:old.values}); }
      finally { scope.applying = false; }
      if (session !== scope || !enabled()) return;
      if (!result.ok) {
        render();
        return say(result.reason === "storage" ? "That set couldn’t be saved. Check in again to retry."
          : "That set changed or its values are invalid. Check in again.");
      }
      if (!enabled() || currentPrompt()) return;
      const rest = state().restEnd;
      const text = rest ? `Got it. Take ${Math.max(1, Math.round((rest - Date.now()) / 1000))} seconds to catch your breath.` : "Logged. " + describe(currentSet());
      if (!rest && currentSet()?.e.kind === "cardio") session.cardioAt = Date.now() + 120000;
      return say(text);
    }
    async function submit(text) {
      if (!available() || !text || session.applying) return;
      if (currentPrompt()) return answerPrompt(text);
      const {ACTIVE,S} = state();
      const command = RWGuided.parse(text);
      const n = currentSet();
      if (command.type === "confirm") return confirm();
      if (command.type === "cancel") { session.pending = null; render(); return say("Canceled."); }
      if (command.type === "next") return say(state().restEnd ? "You’re still resting. " + describe(n) : describe(n));
      if (command.type === "set" || command.type === "cardio") {
        if (!n || state().restEnd) return say("Wait for the rest timer or check your remaining sets.");
        if (command.type === "cardio" && n.e.kind === "cardio") {
          return propose({kind:"set", set:targetKey(n), target:actionTarget(ACTIVE,n), values:{min:String(command.minutes)}}, `${n.e.name}, ${command.minutes} minutes. Confirm or cancel.`);
        }
        if (command.type !== "set" || n.e.kind !== "strength") return say("That check-in doesn’t match the next exercise. Use the workout fields for this set.");
        const z = n.e.sets[n.si];
        const unit = command.unit || S.settings.units;
        if (unit !== S.settings.units) return say(`Use the workout’s current unit, ${S.settings.units === "kg" ? "kilograms" : "pounds"}.`);
        const previous = previousLoad(n.e, n.si, unit);
        const load = command.bodyweight ? "" : command.load ?? (z.w !== "" ? Number(z.w) : previous);
        if (load === null || (load !== "" && !Number.isFinite(load))) return say("What weight did you use? Say the reps and weight together, or say bodyweight.");
        const amount = load === "" ? " at bodyweight" : ` at ${load} ${unit === "kg" ? "kilograms" : "pounds"}`;
        const usingHistory = command.load === null && !command.bodyweight && z.w === "";
        return propose({kind:"set", set:targetKey(n), target:actionTarget(ACTIVE,n), values:{w:String(load), r:String(command.reps), u:unit}},
          `${n.e.name}, ${command.reps} reps${amount}${usingHistory ? ", using the last logged load" : ""}. Confirm or cancel.`);
      }
      if (command.type === "effort") {
        const filmed = cameraSet();
        if (session.camera && !filmed && Date.now() - session.camera.at < 180000)
          return say("Complete the filmed set in your workout log before checking in.");
        const camera = filmed ? session.camera.evidence : null;
        if (session.camera) { session.camera = null; render(); }
        if (command.easy === null) return say("Keep the current weight.");
        const last = filmed || ACTIVE.exercises.flatMap(e => e.kind === "strength" && !e.skipped
          ? e.sets.filter(z => z.done && z.t === "n" && z.at).map(z => ({e,z})) : [])
          .sort((a,b) => b.z.at - a.z.at)[0];
        const targetReps = Number(String(last?.e.target?.reps || "").match(/^(\d+)/)?.[1]);
        const hitTarget = targetReps > 0 && Number(last?.z.r) >= targetReps;
        const result = last && (!command.easy || hitTarget) && RWGuided.loadProposal(last.z, command.easy, camera);
        if (!result) return say("Keep the current weight for now. I don’t have enough clear evidence to suggest a change.");
        const units = result.unit === "kg" ? "kilograms" : "pounds";
        return propose({kind:"load", exercise:last.e.uid, set:last.z.id, ...result},
          `${last.e.name} felt ${command.easy ? "easy" : "hard"}. Consider going ${command.easy ? "up" : "down"} ${result.step} ${units}, to ${result.weight}. Confirm to save it for a future workout, or cancel.`);
      }
      if (!command.text) return;
      if (!state().SERVER.ai || !state().SERVER.online) return say("I can take set check-ins here. Training questions need an AI connection.");
      const scope = session;
      const controller = new AbortController();
      scope.question?.abort();
      scope.question = controller;
      status("Thinking…");
      try {
        const messages = [...scope.history, {role:"user", content:command.text}].slice(-8);
        const system = coachSystem() + "\nReply in one or two conversational sentences, without markdown. You cannot log sets or change weights. The next set in the workout log is: " + describe(n);
        const answer = await aiCall({task:"coach", system, messages}, "guided workout questions", {signal:controller.signal});
        if (session !== scope || !available() || controller.signal.aborted) return;
        scope.history = [...messages, {role:"assistant", content:answer.text}].slice(-8);
        return say(answer.text);
      } catch {
        if (session === scope && available() && !controller.signal.aborted) status("The coach couldn’t answer that right now.");
      }
    }
    function reviewCamera(exercise, set, summary) {
      if (!enabled()) return;
      const evidence = RWGuided.cameraEvidence(summary);
      session.camera = evidence?.slowing && set.t === "n"
        ? {exercise:exercise.uid, set:set.id, evidence, at:Date.now()}
        : null;
      if (session.camera) void say(`Your last reps of ${exercise.name} slowed down. Log this set, then tell me how it felt.`);
    }
    function applySaved(workout, saved, units) {
      for (const e of workout.exercises) {
        const load = saved?.[workout.programId || "__custom__"]?.[e.exId];
        if (e.kind !== "strength" || !load || load.unit !== units || !(load.weight > 0) || !Number.isFinite(load.weight)) continue;
        if (e.sets.some(z => z.done)) continue;
        for (const z of e.sets) if (z.w === "" && z.t === "n") { z.w = String(load.weight); z.u = load.unit; }
      }
    }
    function forgetLoad(exercise) {
      const {ACTIVE,S} = state();
      const loads = S.guidedLoads?.[ACTIVE?.programId || "__custom__"];
      if (loads && Object.hasOwn(loads, exercise.exId)) {
        delete loads[exercise.exId];
        void saveState();
        toast("Saved guided load removed from future workouts.");
      }
    }
    return {open, stop, holdConversation, controls, type, listen, submit, nextCue, afterSet, cardioTick, reviewCamera, applySaved, forgetLoad, enabled, heartRateOn, askHeartRate, clearHeartRate:clearPrompt, listenForHeartRate, exerciseDone, cardioStarted, autoStart};
  }
  return {install};
})();
