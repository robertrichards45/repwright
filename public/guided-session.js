window.RWGuidedSession = (() => {
  function install(api) {
    const {state, currentSet, setNumber, previousLoad, completeSet, saveState, render, sheet, closeSheet, toast, esc, native, aiCall, coachSystem, blobToB64, playWorkoutPrompt, saveHeartRate} = api;
    let session = null, request = null, audio = null, listenId = 0, listenTimer, heartRate = null;
    const heartQuestion = "What was your average heart rate? Say the number, or say skip.";
    const enabled = () => session && state().ACTIVE?.id === session.workout;
    const canListen = () => !!window.RW_NATIVE?.guidedCoach;
    const heartRateOn = () => enabled() && session.askHeartRate && canListen();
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
      clearHeartRate();
      clearTimeout(listenTimer);
      session.lineRequest?.abort();
      silence();
      native({type:"guidedStop"});
      session = null;
      render();
    }
    function status(text) {
      if (!enabled()) return;
      session.status = text;
      const output = document.querySelector("#guidedStatus");
      if (output) output.textContent = text;
      const intervalOutput = document.querySelector("#intervalHeartStatus");
      if (intervalOutput && heartRate) intervalOutput.textContent = text;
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
      if (!enabled()) return;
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
    function currentHeartRate(target = heartRate) {
      const workout = state().ACTIVE;
      return heartRateOn() && target && heartRate === target && workout === target.workout &&
        workout.exercises.includes(target.exercise) && !target.exercise.skipped && target.exercise.kind === "cardio" &&
        target.exercise.sets.includes(target.set) && !target.set.hr && target.valid();
    }
    function clearHeartRate() {
      if (!heartRate) return;
      heartRate.prompt?.abort();
      heartRate = null;
      if (session?.listening?.heartRate) {
        clearTimeout(listenTimer);
        session.listening = null;
        native({type:"guidedStop"});
      }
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
    async function askHeartRate(exercise, set, valid = () => set.done) {
      clearHeartRate();
      if (!heartRateOn() || document.hidden || set.hr || !valid()) return false;
      const scope = session;
      const target = heartRate = {workout:state().ACTIVE, exercise, set, valid, prompt:new AbortController()};
      const signal = target.prompt.signal;
      status(heartQuestion);
      if (scope.listening) return true;
      silence();
      let spoken = false;
      if (audioReady()) {
        try {
          scope.heartAudio ||= await voiceBlob(heartQuestion, scope, AbortSignal.any([signal, AbortSignal.timeout(4000)]));
          spoken = await playWorkoutPrompt(scope.heartAudio, signal);
        } catch { /* Use the device voice if the coach audio is unavailable. */ }
      }
      if (!spoken && currentHeartRate(target) && !signal.aborted) spoken = await speakOnDevice(heartQuestion, signal);
      if (currentHeartRate(target) && !signal.aborted) {
        if (spoken) listen();
        else status("Tap Heart rate or Voice check-in and say your BPM.");
      }
      return true;
    }
    async function logHeartRate(text, target = heartRate) {
      if (!currentHeartRate(target)) return;
      if (/^\s*(?:skip|no reading|don['’]t know)[.!?]?\s*$/i.test(text)) {
        status("Heart rate skipped.");
        clearHeartRate();
        return;
      }
      const bpm = RWGuided.parseHeartRate(text);
      if (!bpm) return status("Say your heart rate as a number, or say skip.");
      const value = String(bpm);
      target.set.hr = value;
      try { await saveHeartRate(); }
      catch {
        if (target.set.hr === value) delete target.set.hr;
        if (heartRate === target) status("Couldn’t save heart rate. Try again.");
        return;
      }
      if (heartRate === target) {
        status(`Saved ${bpm} bpm.`);
        clearHeartRate();
      }
      if (state().ACTIVE === target.workout) {
        const ei = target.workout.exercises.indexOf(target.exercise), si = target.exercise.sets.indexOf(target.set);
        const input = document.querySelector(`input[data-in="hr"][data-ei="${ei}"][data-si="${si}"]`);
        if (input && target.set.hr === value) input.value = value;
      }
    }
    function lead() {
      const lines = session.lines;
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
      if (!enabled() || currentHeartRate()) return;
      const n = currentSet();
      if (n?.e.kind === "cardio") session.cardioAt = Date.now() + 120000;
      const opening = rest && n ? lead() + " " : "";
      return say(opening + describe(n));
    }
    function afterSet(set, exercise) {
      if (!enabled()) return;
      if (exercise?.kind === "cardio" && heartRateOn() && !set.hr) {
        void askHeartRate(exercise, set);
        return;
      }
      clearHeartRate();
      const filmed = cameraSet();
      if (filmed?.z === set) {
        render();
        void say(`How did that ${filmed.e.name} set feel? Too hard, about right, or too easy?`);
      } else if (!state().restEnd && !session.applying) void nextCue();
    }
    function cardioTick(now) {
      if (!enabled() || !session.cardio || session.listening || currentHeartRate() || state().restEnd || document.hidden) return;
      if (currentSet()?.e.kind !== "cardio") { session.cardioAt = null; return; }
      if (!session.cardioAt) session.cardioAt = now + 120000;
      if (now < session.cardioAt) return;
      session.cardioAt = now + 120000;
      void say(lead());
    }
    function open() {
      if (!state().ACTIVE) return toast("Start a workout to use Guided Coach.");
      const {S} = state();
      const settings = sheet(`<h3>Guided Coach</h3><p>Hear the next set and rest cues. Check in from the workout or ask Siri to run a shortcut named “Workout Coach Check-in” that opens <code>repwright://coach/check-in</code>. Repwright opens its mic briefly for each check-in.</p>
        <p class="small mute">For a noisy gym, use headphones with a microphone close to your mouth. Check-ins use on-device dictation on the updated iPhone app. Spoken coaching sends the cue text to OpenAI.</p>
        <label class="switch"><input type="checkbox" id="guideSpoken" ${audioReady() ? "checked" : ""}> Speak workout cues</label>
        <label class="switch"><input type="checkbox" id="guideCardio"> Encourage me during cardio</label>
        <label class="switch"><input type="checkbox" id="guideHeartRate" ${S.settings.guideHeartRate && canListen() ? "checked" : ""} ${canListen() ? "" : "disabled"}> Ask for my heart rate during cardio</label>
        <p class="small mute">${canListen() ? "After a hard interval or a completed cardio set, the coach asks for your BPM and briefly listens for your answer. Say skip if you don’t have a reading." : "Voice heart-rate entry is available in the iPhone app with on-device dictation."}</p>
        <p class="small mute">${audioReady() ? "Music can keep playing during spoken cues in the updated iPhone app." : "You can use text now. Spoken cues require an OpenAI connection and app passcode."}</p>
        <div class="row"><button class="btn pri" id="guideStart">Start guided workout</button><button class="btn" data-act="close">Cancel</button></div>`);
      settings.querySelector("#guideStart").onclick = () => {
        const A = state().ACTIVE;
        if (!A) { closeSheet(); return; }
        session = {
          workout:A.id, style:S.voiceStyle || "motivational", voice:RWGuided.preferredVoice(S),
          spoken:settings.querySelector("#guideSpoken").checked, cardio:settings.querySelector("#guideCardio").checked,
          askHeartRate:canListen() && settings.querySelector("#guideHeartRate").checked,
          line:Math.floor(Math.random() * 6), status:"Guided Coach is ready.", history:[],
        };
        if (canListen() && Boolean(S.settings.guideHeartRate) !== session.askHeartRate) {
          S.settings.guideHeartRate = session.askHeartRate;
          void saveState();
        }
        closeSheet(); render();
        void loadEncouragement(session);
        if (!state().restEnd) void nextCue();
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
      if (!enabled() || session.listening || session.applying || document.hidden || !canListen()) return;
      const heart = currentHeartRate() ? heartRate : null;
      heart?.prompt.abort();
      silence();
      const id = ++listenId;
      session.listening = {id, target:targetKey(currentSet()), heartRate:heart};
      status(heart ? "Listening for your BPM…" : "Listening for one command…");
      native({type:"guidedListen", id});
      listenTimer = setTimeout(() => {
        if (!enabled() || session.listening?.id !== id) return;
        session.listening = null;
        native({type:"guidedStop"});
        status("Mic off. Check in again or type it.");
      }, 18000);
    }
    function listenForHeartRate() {
      if (currentHeartRate()) listen();
    }
    const targetKey = n => n?.e.sets[n.si]?.id;
    window.addEventListener("rw-guided-result", event => {
      if (!enabled() || !session.listening || session.listening.id !== event.detail?.id) return;
      clearTimeout(listenTimer);
      const {target, heartRate:heart} = session.listening;
      session.listening = null;
      if (heart && event.detail.text) void logHeartRate(event.detail.text, heart);
      else if (!heart && event.detail.text && target === targetKey(currentSet())) void submit(event.detail.text);
      else status(event.detail.notice || "The next set changed. Check in again.");
    });
    window.addEventListener("rw-guided-wake", () => {
      if (!enabled()) { toast("Turn on Guided Coach inside a workout first."); return; }
      listen();
    });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden || !session) return;
      clearHeartRate();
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
      const z = n.e.sets[n.si];
      Object.assign(z, old.values);
      session.applying = true;
      try { await completeSet(n.ei, n.si, {usePlaceholders:false}); }
      finally { if (enabled()) session.applying = false; }
      if (!enabled() || currentHeartRate()) return;
      const rest = state().restEnd;
      const text = rest ? `Got it. Take ${Math.max(1, Math.round((rest - Date.now()) / 1000))} seconds to catch your breath.` : "Logged. " + describe(currentSet());
      if (!rest && currentSet()?.e.kind === "cardio") session.cardioAt = Date.now() + 120000;
      return say(text);
    }
    async function submit(text) {
      if (!enabled() || !text || session.applying) return;
      if (currentHeartRate()) return logHeartRate(text);
      const {ACTIVE,S} = state();
      const command = RWGuided.parse(text);
      const n = currentSet();
      if (command.type === "confirm") return confirm();
      if (command.type === "cancel") { session.pending = null; render(); return say("Canceled."); }
      if (command.type === "next") return say(state().restEnd ? "You’re still resting. " + describe(n) : describe(n));
      if (command.type === "set" || command.type === "cardio") {
        if (!n || state().restEnd) return say("Wait for the rest timer or check your remaining sets.");
        if (command.type === "cardio" && n.e.kind === "cardio") {
          return propose({kind:"set", set:targetKey(n), values:{min:String(command.minutes)}}, `${n.e.name}, ${command.minutes} minutes. Confirm or cancel.`);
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
        return propose({kind:"set", set:targetKey(n), values:{w:String(load), r:String(command.reps), u:unit}},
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
      status("Thinking…");
      try {
        const messages = [...scope.history, {role:"user", content:command.text}].slice(-8);
        const system = coachSystem() + "\nReply in one or two conversational sentences, without markdown. You cannot log sets or change weights. The next set in the workout log is: " + describe(n);
        const answer = await aiCall({task:"coach", system, messages}, "guided workout questions");
        if (session !== scope || !enabled()) return;
        scope.history = [...messages, {role:"assistant", content:answer.text}].slice(-8);
        return say(answer.text);
      } catch {
        if (session === scope && enabled()) status("The coach couldn’t answer that right now.");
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
    return {open, stop, controls, type, listen, submit, nextCue, afterSet, cardioTick, reviewCamera, applySaved, forgetLoad, enabled, heartRateOn, askHeartRate, clearHeartRate, listenForHeartRate};
  }
  return {install};
})();
