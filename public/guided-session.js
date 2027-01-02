window.RWGuidedSession = (() => {
  function install(api) {
    const {state, localRestReview, restTimerEditIntent, restTimerAlias, localQuestionAnswer, intentClassify, intentActionText, localIntervalReview, intervalEditIntent,currentSet,guidedSetIssue, lastLoggedSet, setFeedbackStatus,nextSetIdentityRequested,readNextSetIdentity,guidedLastSetStatusMode,readGuidedLastSetStatus,setRirStatusRequested,privateSetStatusRequested=setRirStatusRequested, incompleteNumberedSetHelp, typedReviewHint, repeatSameLoadIntent, repeatSameLoadHelp, actualRirIntent, rirReviewHelp, completeSetRirHelp, cardioMetricPairHelp, cardioMetricPairIntent, openWorkoutEditor, changeTurn, guidedPlanReview, voicePlanReview, renderInlinePlanReview, musicTurn, noteReportedCoachCutoff, briefTurn, intervalNextRead, restFollowingTurn, savedPortionTurn, phaseGuideTurn, captureAuthoredPhaseStep, prepareSpokenNumberedSide, prepareSpokenAmrap, captureBrowserGpsShortcut, startCompletedRecapVoice, openRecoveredRestFeedback, restFeedbackPolicyWriter, optionalWorkoutCueAudioReady, steadyHandoffAudioReady, workingSetSkipIntent, prepareWorkingSetSkip, prepareGuidedOccupiedSubstitute, prepareGuidedWarmupSet, prepareGuidedCardioSplit, prepareGuidedFutureCardioSplit, prepareGuidedCooldownRoutine, offerGuidedExactSkipUndo, namedSetCorrectionIntent, pastNamedSetCorrection, prepareNamedSetCorrection, offerGuidedNamedCorrectionUndo, builtInTimedHold, setNumber, previousLoad, dispatchAction, adjustForTime, actionTarget, workoutTarget, previewOccupiedNextStation, supportsIncrease, saveState, render, sheet, closeSheet, toast, esc, native, aiCall, coachSystem, blobToB64, playWorkoutPrompt, playRestWorkoutClip, savePromptAnswer, enableGuidanceForWorkout, refreshSetFeedbackDrafts, phaseActivityFits, presentPainReadOnly} = api;
    const privateSetVoiceReview=p=>p?.kind==="named-set-voice"||p?.kind==="planned-set-skip-voice"||p?.kind==="warmup-set-voice"||p?.kind==="occupied-substitute-voice"||p?.kind==="cardio-split-voice"||p?.kind==="cooldown-routine-voice";
    const privateMetric=type=>type==="record_cardio_metric_pair"||type==="record_set_rir";
    const restEdit=type=>restTimerEditIntent?.(type)??type==="skip_rest_timer";
    const intervalEdit=type=>intervalEditIntent?.(type)===true;
    const timerEdit=type=>restEdit(type)||intervalEdit(type);
    const localRestCommand=type=>type==="get_rest_timer"||type==="get_workout_countdown"||timerEdit(type);
    const timedSetIntent=type=>type==="numbered_timed_set"||type==="invalid_numbered_timed_set";
    const timedSetWrite=type=>type==="log_timed_set";
    const setWithRestIntent=type=>type==="log_set_with_rest"||type==="invalid_set_with_rest";
    const setWithRestWrite=type=>type==="log_set_with_rest";
    function exactSetRestFeedback(command,review){
      if(!Object.hasOwn(command,"setRir")&&!Object.hasOwn(command,"setEffort"))
        return review.rir===undefined&&review.effort===undefined;
      const feedback=RWGuided.setEffortFeedback(command.setEffort);
      return !!feedback&&feedback.effort!=="pain"&&review.rir===command.setRir&&review.effort===feedback.effort;
    }
    const separateSetRestCopy="Review the rest timer and the set separately. Nothing was saved or changed.";
    const separateSetRestReply=words=>/^(?:yes|yeah|yep|sure|ok|okay|confirm|do it|go ahead|apply it|save it|sounds good|no|nope|cancel)[.! ]*$/i.test(words.trim());
    const plannedIntervalWrite=type=>type==="start_reviewed_planned_intervals";
    const plannedSteadyWrite=type=>type==="start_reviewed_planned_steady";
    const plannedCardioWrite=type=>plannedSteadyWrite(type)||plannedIntervalWrite(type);
    const steadyClockWrite=type=>type==="apply_pause_steady_cardio"||type==="apply_resume_steady_cardio";
    const freshSteadyReview=type=>plannedSteadyWrite(type)||steadyClockWrite(type);
    const steadyClockNoWrite="Steady cardio timer unchanged. Check Plan.";
    const steadyStopWrite=type=>type==="stop_reviewed_steady_cardio";
    const intervalStopWrite=type=>type==="stop_reviewed_interval_block";
    const scopedCardioWrite=type=>plannedCardioWrite(type)||steadyClockWrite(type)||steadyStopWrite(type)||intervalStopWrite(type);
    const doneWithCardioRequest=text=>/^i(?:['’]m| am) done with cardio[.!]?$/i.test(text.trim());
    const decimalDigit="(?:zero|one|two|three|four|five|six|seven|eight|nine|[0-9])";
    const plainMileageReport=new RegExp(String.raw`^i (?:went|did) (?:[0-9]{1,4}(?:\.[0-9]{1,3})?|\.[0-9]{1,3}|(?:zero )?point ${decimalDigit}(?: ${decimalDigit}){0,2}) (?:miles?|mi)[.!]?$`,"i");
    const activeMileageNoWrite="Distance wasn’t saved. In Plan, use the matching cardio row’s Distance field. Choose Miles and whether it’s for that round or the running machine total.";
    const intervalStopNoWrite="No interval block was stopped. Check the exact timer in Plan.";
    const steadyStopNoWrite="No cardio was stopped. Use the steady cardio timer in Plan or request a fresh review.";
    const plannedIntervalNoWrite="Start the planned interval block in Plan, or request a new spoken review. No interval timer started.";
    const plannedSteadyNoWrite="Start steady cardio in Plan, or request a fresh spoken review. No steady cardio timer started.";
    const cardioNoWrite=type=>steadyClockWrite(type)?steadyClockNoWrite:intervalStopWrite(type)?intervalStopNoWrite:steadyStopWrite(type)?steadyStopNoWrite:plannedSteadyWrite(type)?plannedSteadyNoWrite:plannedIntervalNoWrite;
    const completedDistanceWrite=type=>type==="save_completed_cardio_distance";
    const completedDistanceNoWrite="Distance wasn’t saved. Start a fresh distance review or use the matching field in Plan.";
    const exerciseRecoveryWrite=type=>type==="recover_exercise_feedback";
    const earlierBpm=(type)=>type==="save_prior_interval_bpm";
    const namedSideVoice=type=>type==="save_spoken_numbered_side";
    const namedAmrapVoice=type=>type==="save_spoken_amrap";
    const exactStrengthVoice=type=>namedSideVoice(type)||namedAmrapVoice(type);
    const amrapNoWrite="No AMRAP set was logged. Use Plan or start a fresh Guided Shortcut review.";
    const strengthNoWrite=type=>namedAmrapVoice(type)?amrapNoWrite:sideVoiceNoWrite;
    const sideVoiceNoWrite="No side was logged. Use Plan or start a fresh Guided Shortcut review.";
    const earlierBpmNoWrite="No interval heart rate was logged. Use Plan or start a fresh Guided Shortcut review.";
    const exerciseRecoveryNoWrite="Nothing was saved. Review the unsaved answer in Plan or start a fresh voice review.";
    const isSpokenSupersetRound=pending=>pending?.kind==="superset-round-voice";
    const supersetRoundRequest=/^add (?:a|one) superset round[.!]?$/i;
    const supersetRoundResponse=/^(confirm|cancel) this superset round[.!]?$/i;
    const scopedWrite=type=>timedSetWrite(type)||setWithRestWrite(type)||scopedCardioWrite(type)||exerciseRecoveryWrite(type)||completedDistanceWrite(type);
    const resting=()=>state().restPaused||state().restEnd>0;
    let steadyHandoffAudio = null, naturalRestHandoffAudio=null;
    let session = null, request = null, audio = null, listenId = 0, listenTimer, prompted = null;
    // The iPhone bridge echoes the ID. Do not reuse the same ID after
    // a WebView reload, even when the athlete resumes the same workout.
    const captureDocument = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
    let nativeRoutineCueUntil = 0, finishedRoutineSay = null;
    const {remainingWorkRequested,currentLiftCountRequested,readRemainingWork,remainingAudioWindow}=api;
    let typedPortionLease=null, routeEpoch=0, privateReviewEpoch=0, remainingPeerEpoch=0, remainingVoice=null;
    let phaseCueVisitStarted=Date.now();
    const manualPortionTap=Symbol("on-screen Guided Voice check-in");
    const scopedReviewPlaybackProof=Symbol("completed private workout review summary");
    function revokeTypedPortionLease() {
      if(session?.listening?.foodTap)delete session.listening.foodTap;
      if(!typedPortionLease)return;
      typedPortionLease.revoked=true;
      typedPortionLease=null;
    }
    // Do not lose recognized words if this tab reloads before its exact set
    // save finishes. Keep temporary retry text out of the workout and AI history.
    const feedbackDraftStorage = "beyondrep.set-feedback-retry.v1", setFeedbackDrafts = new Map(), pendingFeedbackWrites = new Map();
    try {
      const entries = JSON.parse(window.sessionStorage.getItem(feedbackDraftStorage) || "[]");
      if (Array.isArray(entries)) for (const [key,note] of entries) {
        if (typeof key === "string" && typeof note === "string" && note.trim())
          setFeedbackDrafts.set(key,note.slice(0,400));
      }
    } catch {} // Storage can be disabled; the in-memory retry still works.
    function syncSetFeedbackDrafts() {
      try {
        const entries=new Map(setFeedbackDrafts);
        for(const [key,{note}] of pendingFeedbackWrites) entries.set(key,note);
        if (entries.size) window.sessionStorage.setItem(feedbackDraftStorage,JSON.stringify([...entries]));
        else window.sessionStorage.removeItem(feedbackDraftStorage);
      } catch {}
    }
    function setFeedbackDraftKey(exercise,set,legacy=false) {
      const active=state().ACTIVE;
      if (!manualGuidanceKey(active) || !exercise?.uid || !set?.id || !Number.isSafeInteger(set.at) || set.at<=0 ||
          !active.exercises.includes(exercise) || active.exercises.filter(e=>e?.uid===exercise.uid).length!==1 ||
          !exercise.sets.includes(set) || exercise.sets.filter(row=>row?.id===set.id).length!==1) return null;
      return JSON.stringify(legacy?[active.id,exercise.uid,set.id,set.at]:[active.id,active.start,exercise.uid,set.id,set.at]);
    }
    function unsavedSetFeedback(exercise,set) {
      const key=setFeedbackDraftKey(exercise,set);
      if (!key || exercise.skipped || !set.done || set.feedback) return "";
      return setFeedbackDrafts.get(key) || setFeedbackDrafts.get(setFeedbackDraftKey(exercise,set,true)) || "";
    }
    function discardSetFeedback(exercise,set) {
      const key=setFeedbackDraftKey(exercise,set);
      if(!key||pendingFeedbackWrites.has(key))return false;
      const removed=setFeedbackDrafts.delete(key);
      const legacyRemoved=setFeedbackDrafts.delete(setFeedbackDraftKey(exercise,set,true));
      if(removed||legacyRemoved){
        syncSetFeedbackDrafts();
        refreshSetFeedbackDrafts?.();
      }
      if(prompted?.set===set&&set)delete prompted.retryText;
      return removed||legacyRemoved;
    }
    async function saveReviewedSetFeedback(target,note) {
      const {workout,exercise,set}=target||{}, key=setFeedbackDraftKey(exercise,set);
      if(!key||typeof note!=="string"||!note.trim()||note.length>400||
         !validPromptTarget(target)||set.done!==true||set.feedback)return {ok:false,reason:"changed"};
      if(unsavedSetFeedback(exercise,set))return {ok:false,reason:"draft",draft:true};
      if(pendingFeedbackWrites.has(key))return {ok:false,reason:"busy"};
      const staged={note};
      pendingFeedbackWrites.set(key,staged);
      // This is the explicitly reviewed answer only. Rescue a same-tab
      // reload during a write without treating the draft as a saved set.
      syncSetFeedbackDrafts();
      let result;
      try{result=await savePromptAnswer(target,note,{verifyReviewedSet:true});}
      catch{result={ok:false,reason:"storage"};}
      if(pendingFeedbackWrites.get(key)!==staged)return result;
      pendingFeedbackWrites.delete(key);
      if(!result.ok&&["storage","busy","unverified"].includes(result.reason)&&state().ACTIVE===workout&&
         setFeedbackDraftKey(exercise,set)===key&&set.done===true&&!set.feedback&&!exercise.skipped)
        setFeedbackDrafts.set(key,staged.note);
      syncSetFeedbackDrafts();
      refreshSetFeedbackDrafts?.();
      return {...result,draft:!result.ok&&setFeedbackDrafts.has(key)};
    }
    function pendingSetFeedbackDrafts() {
      const active = state().ACTIVE;
      return (active?.exercises || []).flatMap((exercise,ei) => exercise.skipped ? [] :
        exercise.sets.flatMap((set,si) => unsavedSetFeedback(exercise,set) ? [{exercise,set,ei,si}] : []));
    }
    const exerciseDraftStorage="beyondrep.exercise-feedback-retry.v1";
    const exerciseFeedbackDrafts=new Map(), pendingExerciseWrites=new Map();
    try {
      const entries=JSON.parse(window.sessionStorage.getItem(exerciseDraftStorage)||"[]");
      if(Array.isArray(entries))for(const entry of entries){
        if(!Array.isArray(entry))continue;
        const [key,note]=entry;
        if(typeof key==="string"&&typeof note==="string"&&note.trim())exerciseFeedbackDrafts.set(key,note.slice(0,400));
      }
    } catch {}
    function syncExerciseFeedbackDrafts(){
      try{
        const entries=new Map(exerciseFeedbackDrafts);
        for(const [key,{note}] of pendingExerciseWrites)entries.set(key,note);
        if(entries.size)window.sessionStorage.setItem(exerciseDraftStorage,JSON.stringify([...entries]));
        else window.sessionStorage.removeItem(exerciseDraftStorage);
      }catch{}
    }
    function exerciseFeedbackDraftKey(exercise){
      const workout=state().ACTIVE, rows=exercise?.sets, feedback=exercise?.feedback;
      // The cardio timer's mechanical early-stop flag isn't a written or
      // rated answer. Keep it intact while recovering the athlete's note.
      const marker=exercise?.kind==="cardio"&&feedback&&Object.keys(feedback).length===1&&typeof feedback.stoppedEarly==="boolean";
      if(!manualGuidanceKey(workout)||typeof exercise?.uid!=="string"||!exercise.uid||
         typeof exercise.exId!=="string"||!exercise.exId||exercise.skipped||feedback!=null&&!marker||
         !workout.exercises.includes(exercise)||workout.exercises.filter(row=>row?.uid===exercise.uid).length!==1||
         !Array.isArray(rows)||!rows.some(row=>row?.done===true)||
         rows.some(row=>typeof row?.id!=="string"||!row.id||row.done===true&&!Number.isFinite(row.at))||
         new Set(rows.map(row=>row.id)).size!==rows.length)return null;
      return JSON.stringify([workout.id,workout.start,exercise.uid,exercise.exId,marker?feedback.stoppedEarly:null,
        rows.map(row=>[row.id,row.done===true,row.at??null,row.t??null,row.w??null,row.r??null,
          row.u??null,row.sec??null,row.min??null,row.hr??null])]);
    }
    function unsavedExerciseFeedback(exercise){
      const key=exerciseFeedbackDraftKey(exercise);
      return key?(pendingExerciseWrites.get(key)?.note||exerciseFeedbackDrafts.get(key)||""):"";
    }
    function pendingExerciseFeedbackDrafts(){
      return (state().ACTIVE?.exercises||[]).flatMap((exercise,ei)=>unsavedExerciseFeedback(exercise)?[{exercise,ei}]:[]);
    }
    function discardExerciseFeedback(exercise){
      const key=exerciseFeedbackDraftKey(exercise);
      if(!key||pendingExerciseWrites.has(key)||!exerciseFeedbackDrafts.delete(key))return false;
      if(prompted?.exercise===exercise&&!prompted.set)delete prompted.retryText;
      syncExerciseFeedbackDrafts();
      refreshSetFeedbackDrafts?.();
      return true;
    }
    function pruneExerciseFeedbackDrafts(){
      if(!exerciseFeedbackDrafts.size&&!pendingExerciseWrites.size)return;
      const keys=new Set((state().ACTIVE?.exercises||[]).map(exerciseFeedbackDraftKey));
      let changed=false;
      for(const entries of [exerciseFeedbackDrafts,pendingExerciseWrites]){
        for(const key of entries.keys())if(!keys.has(key))changed=entries.delete(key)||changed;
      }
      if(changed)syncExerciseFeedbackDrafts();
    }
    function pruneSetFeedbackDrafts() {
      pruneHeartRateDrafts();
      pruneExerciseFeedbackDrafts();
      if (!setFeedbackDrafts.size && !pendingFeedbackWrites.size) return;
      const valid=new Set((state().ACTIVE?.exercises||[]).flatMap(exercise=>exercise.skipped ? [] :
        exercise.sets.filter(set=>set.done&&!set.feedback).flatMap(set=>[
          setFeedbackDraftKey(exercise,set),setFeedbackDraftKey(exercise,set,true)])));
      let changed=false;
      for(const entries of [setFeedbackDrafts,pendingFeedbackWrites]){
        for (const key of entries.keys()) if (!valid.has(key)) changed=entries.delete(key)||changed;
      }
      if(changed)syncSetFeedbackDrafts();
    }
    const guidedResumeStorage="beyondrep.guided-resume.v1";
    function manualGuidanceKey(workout){
      return typeof workout?.id==="string"&&workout.id&&Number.isFinite(workout.start)&&workout.start>0
        ? JSON.stringify([workout.id,workout.start]):null;
    }
    function clearManualGuidance(){
      try{window.sessionStorage.removeItem(guidedResumeStorage);}catch{}
    }
    function rememberManualGuidance(workout){
      const key=manualGuidanceKey(workout);
      if(!key)return;
      try{window.sessionStorage.setItem(guidedResumeStorage,key);}catch{}
    }
    function matchesManualGuidance(workout){
      try{
        const saved=window.sessionStorage.getItem(guidedResumeStorage);
        if(!saved)return false;
        if(workout?.guidanceOff||saved!==manualGuidanceKey(workout)){clearManualGuidance();return false;}
        return true;
      }catch{return false;}
    }
    function offersManualResume(workout){
      return window.location?.hash==="#train"&&!enabled()&&matchesManualGuidance(workout)&&!autoStartEnabled();
    }
    const heartQuestion = RWGuided.heartRateCue;
    const enabled = () => session && state().ACTIVE?.id === session.workout && state().ACTIVE?.start === session.workoutStart;
    const available = () => enabled() && (!session.conversation || !!session.localTurn);
    const canListen = () => !!window.RW_NATIVE?.guidedCoach;
    const micMuted = () => !!state().S.settings.coachMicMuted;
    // Apple Watch/Health import owns cardio heart rate when it is enabled.
    // Do not open a competing spoken/manual BPM prompt in that mode; the
    // saved workout will be filled from the watch samples after finishing.
    const healthHeartRateOn = () => window.RW_NATIVE?.heartRateAuto === true &&
      state().S?.settings?.autoHeartRateSince;
    const heartRateOn = () => enabled() && session.askHeartRate && !session.quiet &&
      !healthHeartRateOn() && api.automaticHeartRate?.() !== true;
    const audioReady = () => {
      const {S,SERVER} = state();
      const voiceProvider=SERVER.voiceProvider || (SERVER.provider === "openai" ? "openai" : null);
      return SERVER.online && SERVER.ai && !!voiceProvider && !(SERVER.disabled || []).includes("cloud-voice") && S.settings.aiConsent === true &&
        S.settings.aiConsentProvider === "openai" && (!SERVER.passcode || !!S.settings.aiPass);
    };
    function silence() {
      steadyHandoffAudio?.abort();
      naturalRestHandoffAudio?.abort();
      request?.abort();
      request = null;
      if (audio) {
        audio.pause();
        URL.revokeObjectURL(audio.src);
        audio = null;
      }
      nativeRoutineCueUntil=0;
      finishedRoutineSay=null;
      native({type:"guidedStopCue"});
    }
    function stop() {
      clearManualGuidance();
      revokeTypedPortionLease();
      if (!session) return;
      clearPrompt();
      clearTimeout(listenTimer);
      session.question?.abort();
      silence();
      native({type:"guidedStop"});
      session = null;
      render();
    }
    function setMicMuted(muted) {
      const {S} = state();
      S.settings.coachMicMuted = muted;
      if (muted) {
        privateReviewEpoch++;
        const checkIn = currentPrompt() && ["effort","heartRate"].includes(prompted.type) ? prompted : null;
        if (checkIn) {
          // Cancel both the outgoing voice and the current recognition turn,
          // without discarding the exact workout question or any in-flight save.
          checkIn.controller.abort();
        } else clearPrompt();
        clearTimeout(listenTimer);
        if (session) {
          session.listening = null;
          session.pending = null;
          delete session.privateSetUndo;
        }
        silence();
        native({type:"guidedStop"});
        status(checkIn ? "Microphone muted. Open Type check-in to answer the current question."
          : "Coach’s microphone is muted. Type check-ins or unmute it with the button.");
      } else status("Coach’s microphone is available for check-ins.");
      void saveState();
      render();
    }
    const effortScope = target => target?.type === "effort"
      ? target.set ? "set" : target.exercise?.kind === "cardio" ? "cardio-exercise" : "exercise"
      : null;
    function holdConversation() {
      if (!enabled()) return () => {};
      privateReviewEpoch++;
      revokeTypedPortionLease();
      const scope = session;
      if(privateSetVoiceReview(scope.pending)||exactStrengthVoice(scope.pending?.command?.type))scope.pending=null;
      delete scope.privateSetUndo;
      const token = {};
      const ownsPanel = () => session === scope && scope.conversation === token && enabled();
      if (currentPrompt() && prompted.type !== "confirmation") scope.deferredPrompt = prompted;
      scope.conversation = token;
      clearPrompt();
      clearTimeout(listenTimer);
      scope.listening = null;
      scope.question?.abort();
      silence();
      native({type:"guidedStop"});
      status("Your workout will continue during the Coach conversation.");
      const release = ({quietHandoff = false} = {}) => {
        if (!ownsPanel()) return;
        delete scope.conversation;
        const {S} = state();
        const style = S.voiceStyle || "motivational", voice = RWGuided.preferredVoice(S);
        if (style !== scope.style || voice !== scope.voice) {
          scope.style = style;
          scope.voice = voice;
          scope.promptAudio?.clear();
        }
        status(micMuted() ? "Coach’s microphone is muted." : "Coach is ready.");
        const deferred = scope.deferredPrompt;
        delete scope.deferredPrompt;
        const cardioHandoff = scope.cardioHandoff;
        delete scope.cardioHandoff;
        if (document.hidden) { scope.restCueDue = false; return; }
        if (validPromptTarget(deferred)) void askPrompt({...deferred,quietHandoff,textOnly:quietHandoff || !!deferred.panelSpoken || !!deferred.textOnly});
        else if (scope.restCueDue && !resting()) void nextCue(true,quietHandoff||scope.restCueDue==="written");
        else {
          const handoff=cardioHandoff?.message();
          if(handoff)status(handoff);
        }
        scope.restCueDue = false;
      };
      release.notice = () => {
        if(ownsPanel()&&token.feedbackUndoNotice&&!validPromptTarget(scope.deferredPrompt))
          return "Set was undone. Feedback check-in closed. Nothing was saved.";
        if(ownsPanel()&&!validPromptTarget(scope.deferredPrompt)){
          const handoff=scope.cardioHandoff?.message();
          if(handoff)return handoff;
        }
        const notice = scope.restNotice;
        if (!ownsPanel() || scope.quiet || !notice || resting()) return "";
        const next = currentSet(), phase = phaseCue(next);
        if (notice.set !== targetKey(next) || notice.kind !== restNoticeKind(phase) || notice.phaseMessage !== phase?.message) return "";
        return "Rest is over. " + (phase?.message || describe(next));
      };
      release.pending = () => ownsPanel() && scope.pending?.expiry > Date.now()
        ? scope.pending.description : "";
      const privateReview=()=>scope.pending?.repeatSameLoad===true||privateMetric(scope.pending?.command?.type)||scopedWrite(scope.pending?.command?.type)||timerEdit(scope.pending?.command?.type);
      release.privateApproval = after => ownsPanel()&&privateReview()&&scope.pending.expiry>Date.now()&&scope.pending.createdAt>after;
      release.revokePrivateReview = () => {if(ownsPanel()&&privateReview())scope.pending=null;};
      release.revokeUnrelatedReview=()=>{if(ownsPanel())invalidateUnscopedPainReview(scope);};
      const isEffortReply = text => {
        const value = text.trim();
        if (!value || value.includes("?")) return false;
        const description = /^(?:it|that|the set|the exercise|this set) felt\b|^(?:i )?(?:struggled|had to stop|stopped|couldn['’]t finish|felt pain)\b/i;
        const rating = /^(?:(?:too |very |really |pretty )?(?:easy|hard|tough|comfortable|manageable|good|fine)|(?:about|just) right)(?:[.!]*$|[,;]|\s+(?:but|because|though|until|overall)\b)/i;
        return description.test(value) || rating.test(value);
      };
      const feedback = () => ownsPanel() && !scope.quiet && !document.hidden && validPromptTarget(scope.deferredPrompt)
        ? scope.deferredPrompt : null;
      release.feedback = () => {
        const target = feedback();
        return target ? {key:target, question:target.question, kind:target.type, name:target.exercise?.name,
          effortScope:effortScope(target),
          scopeLabel:target.type==="effort" ? target.set
            ? `Set ${setNumber(target.exercise,target.exercise.sets.indexOf(target.set))} feedback`
            : "Overall exercise feedback" : "",
          draft:target.type==="effort" ? unsavedSetFeedback(target.exercise,target.set) : "",
          matches:text => {
            if (target.type !== "effort") return false;
            const command=RWGuided.parse(text).type;
            return command === "effort" || (command === "question" && isEffortReply(text));
          },
          handsFree:!target.passiveShortcut && scope.spoken && canListen() && !micMuted()} : null;
      };
      release.speakFeedback = (key,signal) => {
        const target = feedback();
        if (!target || target !== key || !scope.spoken || !canListen() || micMuted()) return false;
        target.panelSpoken = true;
        if(target.finalSetFollowUp||target.finalSetOverall){
          // A transferred final check-in is still a continuation of the same
          // local sequence; its exercise label stays in the panel, not TTS.
          return speakChainedEffort(target,scope,signal,()=>feedback()===target&&
            !target.textOnly&&!target.quietHandoff);
        }
        if(target.type==="heartRate")return speakHeartRate(target,scope,signal,()=>feedback()===target&&
          !target.textOnly&&!target.quietHandoff);
        const stable=stableReviewVoice(target);
        return speakPrompt([target.exercise?.name,target.question].filter(Boolean).join(". "),scope,signal,
          stable?()=>feedback()===target&&!micMuted():undefined,stable);
      };
      release.offerPassiveSetFeedback = (workout,exercise,set,visible,overallOnly=false) => {
        if(!workout||!exercise||!set||!visible()||!ownsPanel()||scope.pending||scope.deferredPrompt||currentPrompt())return null;
        const final=exercise.sets.every(row=>row.done===true);
        if(!scope.askEachSet){
          if(!final||lastLoggedSet(workout)?.set!==set)return null;
          void exerciseDone(exercise);
          return scope.deferredPrompt?.exercise===exercise&&!scope.deferredPrompt.set?scope.deferredPrompt:null;
        }
        if(overallOnly)return null;
        const noOverall=()=>!final||(!exercise.feedback&&!unsavedExerciseFeedback(exercise));
        const deadline=state().restEnd, exact=workoutTarget(workout), visit=routeEpoch;
        const consent=()=>scope.spoken&&scope.askEffort&&!scope.quiet&&!micMuted()&&
          state().S.settings.guideConfirmationMic===true&&restPhoneReadbackEnabled();
        const valid=()=>session===scope&&enabled()&&state().ACTIVE===workout&&routeEpoch===visit&&
          window.location?.hash==="#train"&&!document.hidden&&consent()&&workoutTarget(workout)===exact&&
          workout.restEnd===deadline&&state().restEnd===deadline&&deadline>Date.now()&&!state().restPaused&&
          workout.restSource?.exercise===exercise.uid&&workout.restSource?.set===set.id&&workout.restSource?.at===set.at&&
          noOverall()&&base.valid();
        if((!final&&!exercise.sets.some(row=>row.done===false))||deadline-Date.now()<10000||
           (final&&(exercise.kind!=="strength"||exercise.assisted||exercise.timed||exercise.sides||exercise.group||
             set.t!=="n"||set.side||set.excludeFromWorkout)))return null;
        const base=setEffortPrompt(exercise,set,true);
        if(!valid())return null;
        // This is the existing exact feedback card, not afterSet() or a
        // prompt-to-mic chain. Closing Talk can hand it back only as text.
        const target=scope.deferredPrompt={...base,workout,valid,passiveShortcut:true,textOnly:true};
        token.refreshFeedback?.();
        return target;
      };
      release.prepareFeedbackShortcut = (key, visible) => {
        const target=feedback(), workout=state().ACTIVE, set=target?.set, exercise=target?.exercise;
        const deadline=state().restEnd, since=Date.now(), visit=routeEpoch, expected=workoutTarget(workout);
        const ownsRest=()=>state().restEnd===deadline&&workout?.restEnd===deadline&&deadline>Date.now()&&
          workout?.restSource?.exercise===exercise?.uid&&workout?.restSource?.set===set?.id&&
          workout?.restSource?.at===set?.at&&!state().restPaused;
        const valid=()=>visible()&&feedback()===target&&ownsPanel()&&state().ACTIVE===workout&&
          workoutTarget(workout)===expected&&routeEpoch===visit&&window.location?.hash==="#train"&&
          !document.hidden&&!micMuted()&&!scope.applying&&!scope.localTurn&&scope.spoken&&
          state().S.settings.guideConfirmationMic===true&&restPhoneReadbackEnabled()&&
          Date.now()>=since&&Date.now()-since<18000&&ownsRest();
        if(!target||key!==target||target.type!=="effort"||!set?.id||!exercise?.uid||exercise.kind!=="strength"||
           exercise.assisted||exercise.timed||exercise.sides||exercise.group||set.t!=="n"||set.side||
           set.done!==true||!Number.isFinite(set.at)||set.feedback||set.excludeFromWorkout||target.finalSetFollowUp||
           workout.exercises.filter(row=>row.uid===exercise.uid).length!==1||
           workout.exercises.flatMap(row=>row.sets).filter(row=>row.id===set.id).length!==1||!valid())return null;
        const updatedWriter=()=>restFeedbackPolicyWriter===true&&window.RWDB?.guardsRestFeedbackShortcutPolicy===true&&
          typeof window.RWDB.restFeedbackShortcutAllowed==="function";
        const policyAllowed=()=>updatedWriter()?window.RWDB.restFeedbackShortcutAllowed().catch(()=>false):Promise.resolve(false);
        const unavailable=()=>updatedWriter()?"This voice check-in is unavailable. Nothing was saved. Use Plan to enter feedback manually.":
          "This voice check-in needs an app update. Nothing was saved. When done training, use Settings → Reload app update.";
        return {verify:async()=>valid()&&
            workoutTarget(await window.RWDB.get("kv","active").catch(()=>null))===expected&&await policyAllowed()&&valid(),
          unavailable,
          apply:async words=>{
            if(!valid())return {text:"That check-in expired. Nothing was saved."};
            if(!await policyAllowed())return {text:unavailable()};
            if(!valid())return {text:"That check-in expired. Nothing was saved."};
            const noWrite={text:"Nothing was saved. Give one exact set rating with optional reps in reserve, or use Tap to answer."};
            const text=typeof words==="string"?words.trim():"";
            const reply=/^(?:(?:this set|the set|that(?: set)?) (?:felt|was) )?(too easy|about right|too hard)[.!]?$/i.exec(text);
            // Only single, unambiguous verdicts in this exact owned prompt.
            // Never retain the utterance or interpret other commands as ratings.
            const rating=reply?{"too easy":"Too easy","about right":"About right","too hard":"Too hard"}[reply[1].toLowerCase()]:
              /^that felt easy[.!]?$/i.test(text)?"Too easy":
              /^(?:that felt hard|a little too heavy)[.!]?$/i.test(text)?"Too hard":null;
            // A short answer to this one owned card can instead give both
            // actual values. Keep only structured values, never the utterance.
            const anchored=/^(?:this set|that set|that) (?:felt|was) /i.test(text);
            const pair=anchored?RWGuided.parseSetEffortRir(text.replace(/^(?:that set|that) /i,"this set ")):null;
            const paired=pair&&!pair.invalid;
            if((!rating&&!paired)||!valid())return noWrite;
            const result=await savePromptAnswer(target,paired?"":rating,{verifyReviewedSet:true,
              exactTalkFeedbackLease:valid,requireRestFeedbackShortcutPolicy:true,...(paired?{exactTalkRir:pair}:{})});
            if(!result?.ok)return {text:result?.reason==="unverified"?
              "I couldn’t verify whether the feedback saved. Check Plan before trying again.":noWrite.text};
            if(scope.deferredPrompt===target)delete scope.deferredPrompt;
            token.refreshFeedback?.();
            return {text:`Saved feedback for ${exercise.name}, set ${setNumber(exercise,exercise.sets.indexOf(set))}.`+
                (paired?` ${pair.rir} reps in reserve saved.`:""),
              saved:true,receiptAllowed:()=>ownsPanel()&&!document.hidden&&!micMuted()&&state().ACTIVE===workout&&
                routeEpoch===visit&&ownsRest()&&deadline-Date.now()>=8000&&restPhoneReadbackEnabled()};
          }};
      };
      release.observeFeedback = listener => { token.refreshFeedback = listener; };
      release.answerFeedback = async (key,text,signal,entry) => {
        const deferred = feedback();
        if (!deferred || deferred !== key || signal.aborted) return {text:"That check-in expired. Your answer wasn’t saved."};
        const command = RWGuided.parse(text).type;
        if (command === "mute_coach_mic" || command === "pause_coach") return release.command(text,signal);
        if (scope.localTurn || scope.applying) return {text:"Coach is finishing your last command."};
        const turn = scope.localTurn = {signal,text:""};
        delete scope.deferredPrompt;
        const target = prompted = {...deferred, controller:new AbortController()};
        try {
          const explicit = entry === "typed" || (entry === "spoken" && command === "question" && !text.includes("?"));
          await answerPrompt(text,target,explicit);
          return {text:turn.text || "No feedback was saved. Try again on the exercise card.",
            spokenReceipt:turn.spokenReceipt,quiet:turn.quiet===true,
            retryFeedback:prompted === target && validPromptTarget(deferred)};
        } finally {
          if (prompted === target) {
            clearPrompt();
            if (ownsPanel() && !scope.deferredPrompt && validPromptTarget(deferred)) scope.deferredPrompt = deferred;
          }
          scope.localTurn = null;
          token.refreshFeedback?.();
        }
      };
      release.command = async (text, signal, capabilities) => {
        if (!ownsPanel() || signal.aborted) return {text:"The workout changed."};
        const feedbackStatus = setFeedbackStatus?.(text);
        if (feedbackStatus) {
          const answer=await feedbackStatus;
          if(!ownsPanel()||signal.aborted)return {text:"The workout changed.",quiet:true};
          return capabilities?.installedVoicePrivateReadback === true
            ? {text:answer,privateRead:true} : {text:"Check Plan or History to see set feedback.",quiet:true};
        }
        if(RWGuided.isUnscopedPresentPain?.(text)){
          invalidateUnscopedPainReview(scope);
          return {text:presentPainReadOnly,quiet:true};
        }
        const parsed = RWGuided.parse(text);
        if(parsed.separateActions){
          rejectSeparateSetRest(scope);
          return {text:separateSetRestCopy,quiet:true};
        }
        if(scope.separateSetRestAt!=null&&Date.now()-scope.separateSetRestAt<90000&&separateSetRestReply(text))
          return {text:"Open the exact workout review before making a change.",quiet:true};
        if(setWithRestIntent(parsed.type)||setWithRestWrite(scope.pending?.command?.type)&&["confirm","cancel"].includes(parsed.type))
          return {text:"Close this conversation and use Guided Coach in Plan to review the exact set and one-time rest. Nothing was logged or started.",quiet:true};
        if(parsed.type==="workout_editor"){
          return {text:"For today, open Plan. For an earlier workout, open History. For a future workout, open Plan. Nothing changed.",
            privateRead:true,quiet:capabilities?.installedVoicePrivateReadback!==true};
        }
        // An older cached panel might send returned text to cloud speech.
        // Do not hand it a private note unless it explicitly supports installed-only playback.
        if (parsed.type === "workout_phase_read" && parsed.mode === "saved" && capabilities?.installedVoicePrivateReadback !== true)
          return {text:"Open the warm-up card in Plan to see the saved note.",quiet:true};
        // A bare "yes"/"no" with nothing pending is a reply to the coach: the conversation keeps it.
        if ((parsed.type === "question"&&!actualRirIntent?.(text)) || (parsed.casual && !scope.pending)) return null;
        // RW-08.03: filler or a bare wake word: shown, never spoken (spoken replies can use paid voice).
        if (parsed.type === "ignore") return {text:"I didn’t catch a question. Go ahead when you’re ready.", quiet:true};
        if (session !== scope || scope.conversation !== token || signal.aborted) return {text:"The workout changed."};
        if (scope.localTurn || scope.applying) return {text:"Coach is finishing your last command."};
        // A reviewed metric can survive moving from Train into the
        // conversation panel. A deliberate spoken confirmation there
        // must not send the private status to cloud speech.
        const quiet=cardioMetricPairIntent?.(parsed.type)||!!actualRirIntent?.(text)||privateMetric(scope.pending?.command?.type)||scopedWrite(scope.pending?.command?.type)||timerEdit(scope.pending?.command?.type);
        const turn = scope.localTurn = {signal,text:"",quiet};
        try {
          await submit(text);
          return {text:turn.text || "Check the workout screen for the result.", muted:micMuted(), privateRead:turn.privateRead,
            quiet:!!turn.quiet||!!turn.privateRead&&capabilities?.installedVoicePrivateReadback!==true};
        } finally { scope.localTurn = null; }
      };
      return release;
    }
    // RW-08.01: self-echo and duplicate guard. The phone can pick up the coach's own voice right after it
    // speaks; a transcript that is mostly the coach's recent words, or the same words twice within two
    // seconds, is dropped before it can become a command or a paid AI question.
    const recentLines = [];
    let lastHeard = null;
    const words = text => String(text || "").toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
    function rememberLine(text) {
      recentLines.push({words:words(text), at:Date.now(), mayHaveSpoken:session.spoken});
      if (recentLines.length > 6) recentLines.shift();
    }
    function heardOwnVoice(text, omitWritten = false) {
      const said = words(text), now = Date.now();
      if (said.length < 3) return false;
      // An echo repeats the coach's words in order; a real reply only shares some of them.
      const run = line => {
        let best = 0;
        for (let i = 0; i < said.length; i++) for (let j = 0; j < line.length; j++) {
          let k = 0;
          while (said[i + k] && said[i + k] === line[j + k]) k++;
          if (k > best) best = k;
        }
        return best;
      };
      return recentLines.some(line => (!omitWritten || line.mayHaveSpoken) && now - line.at < 15000 && run(line.words) >= Math.max(3, Math.ceil(said.length * 0.8)));
    }
    // A silent written set preview is not an echo on a fresh, deliberate
    // check-in. Only the simple measured working-set command can use this
    // exception; potential spoken lines and normal replay checks still apply.
    function isSilentMeasuredSet(text,target){
      const match=/^([1-9]\d{0,2}) reps? at (\d{1,4}(?:\.\d{1,2})?)\s*(lb|lbs|pounds?|kg|kilograms?)[.!]?$/i.exec(text);
      if(!match||Number(match[1])>200||Number(match[2])<=0||Number(match[2])>2000||
         (/^k/i.test(match[3])?"kg":"lb")!==state().S.settings.units)return false;
      const next=currentSet(), lift=next?.e, row=lift?.sets?.[next.si];
      return !!target&&target===targetKey(next)&&lift?.kind==="strength"&&!lift.timed&&!lift.assisted&&
        !lift.sides&&!lift.group&&row?.t==="n"&&row.done!==true;
    }
    function repeatedResult(text) {
      const key = words(text).join(" "), now = Date.now();
      const repeat = !!key && lastHeard?.key === key && now - lastHeard.at < 2000;
      lastHeard = {key, at:now};
      return repeat;
    }
    function ownsPlanReview(id) {
      const ref=session?.voicePlanReview;
      const active=state().ACTIVE;
      return !!(id && ref?.id===id && enabled() && ref.visit===routeEpoch && !document.hidden &&
        window.location?.hash==="#train" && active?.id===ref.workout && active?.start===ref.start &&
        voicePlanReview?.()?.id===id);
    }
    function planReviewOutcome(id,text){
      if(session?.voicePlanReview?.id!==id || window.location?.hash!=="#train")return;
      render();
      status(text,true);
    }
    function status(text, privateOnly=false) {
      if (!enabled()) return;
      if(!privateOnly)rememberLine(text);
      session.status = text;
      if (session.localTurn) session.localTurn.text = text;
      const output = document.querySelector("#guidedStatus");
      if (output) output.textContent = text;
      const intervalOutput = document.querySelector("#intervalHeartStatus");
      if (!privateOnly && intervalOutput && prompted?.type === "heartRate") intervalOutput.textContent = text;
    }
    // RW-VOICE.17: audio for lines already heard this session (and the preloaded recurring lines) replays from memory.
    const clipCache = new Map(), CLIP_LIMIT = 40;
    const missedPreloads = new Map(), PRELOAD_MISS_MS = 120000;
    const preloadInFlight = new Set(), foregroundVoice = new Map();
    const clipKey = (text, scope) => [scope.style, scope.voice, coachPrefs().intensity, coachPrefs().adult === true, text.slice(0,500)].join("|");
    const hasChosenCoachVoice=()=>{
      const {S}=state();
      return S.voiceEngine!=="device"&&(S.voiceEngine==="auto"||RWGuided.voices.includes(S.voiceEngine)||
        !S.voiceEngine&&RWGuided.voices.includes(S.liveCoachVoice));
    };
    function effortPhoneReadbackAllowed() {
      const {S}=state();
      // With no cloud selection, this is the athlete's existing installed
      // voice, not a switch away from a chosen Coach voice.
      const cloudChosen=S.voiceEngine!=="device" &&
        (hasChosenCoachVoice()||
         (S.settings.aiConsent===true&&S.settings.aiConsentProvider==="openai"));
      return S.settings.deviceVoiceFallback!==false && (!cloudChosen || S.settings.deviceRoutineReadback===true);
    }
    function automaticEffortPhoneAllowed() {
      const {S}=state();
      // The routine-command setting is not consent to replace a chosen
      // Coach voice during a proactive set conversation.
      return S.settings.deviceVoiceFallback!==false && (S.voiceEngine==="device"||
        !hasChosenCoachVoice()&&!(S.settings.aiConsent===true&&S.settings.aiConsentProvider==="openai"));
    }
    function selectedEffortVoice(scope) {
      const {S}=state();
      return S.voiceEngine !== "device" && (S.voiceStyle || "motivational") === scope.style &&
        RWGuided.preferredVoice(S) === scope.voice;
    }
    function selectedEffortCacheAllowed(scope) {
      const {S,SERVER}=state();
      const policy=SERVER.cacheVoiceHealth??SERVER; // Prior verified policy authorizes only local cache replay.
      return selectedEffortVoice(scope) && ["openai", "elevenlabs"].includes(policy.voiceProvider || policy.provider) && S.settings.aiConsent === true && S.settings.aiConsentProvider === policy.provider &&
        !(policy.disabled || []).includes("cloud-voice") && (!policy.passcode || !!S.settings.aiPass);
    }
    function cachedSelectedEffort(text,scope) {
      return RWGuided.isRecurringCue(text) && selectedEffortCacheAllowed(scope) ? clipCache.get(clipKey(text,scope)) : null;
    }
    function rememberClip(key, blob) {
      missedPreloads.delete(key);
      clipCache.delete(key); clipCache.set(key, blob);
      while (clipCache.size > CLIP_LIMIT) clipCache.delete(clipCache.keys().next().value);
    }
    function preloadAllowed() {
      const nav = typeof navigator !== "undefined" ? navigator : {};
      return !document.hidden && audioReady() && state().SERVER.guidedCueLookup === true &&
        nav.onLine !== false && !nav.connection?.saveData;
    }
    function preloadScopeAllowed(scope) {
      return session === scope && enabled() && scope.spoken && !scope.quiet && !scope.conversation &&
        selectedEffortVoice(scope) && preloadAllowed();
    }
    async function preloadRecurring(scope) {
      const lines = window.RWGuided?.recurringCues || [];
      for (const line of lines) {
        if (!preloadScopeAllowed(scope)) return;
        const key = clipKey(line, scope);
        if (clipCache.has(key) || preloadInFlight.has(key) || foregroundVoice.has(key) || missedPreloads.get(key) > Date.now()) continue;
        missedPreloads.delete(key);
        preloadInFlight.add(key);
        try {
          const blob = await fetchVoice(line,scope,AbortSignal.timeout(15000),true);
          // A foreground cue remains independent of the cheap lookup and may
          // have populated this exact clip while the lookup was pending.
          if (!preloadScopeAllowed(scope) || clipKey(line,scope) !== key || clipCache.has(key)) continue;
          if (blob) rememberClip(key,blob);
          else {
            missedPreloads.set(key, Date.now() + PRELOAD_MISS_MS);
            while (missedPreloads.size > CLIP_LIMIT) missedPreloads.delete(missedPreloads.keys().next().value);
          }
        } catch { return; }
        finally { preloadInFlight.delete(key); }
      }
    }
    async function voiceBlob(text, scope, signal) {
      const key = clipKey(text, scope);
      const cached = clipCache.get(key);
      if (cached) { rememberClip(key, cached); return cached; }
      foregroundVoice.set(key, (foregroundVoice.get(key) || 0) + 1);
      try {
        const blob = await fetchVoice(text, scope, signal);
        rememberClip(key, blob);
        return blob;
      } finally {
        const count = foregroundVoice.get(key);
        if (count > 1) foregroundVoice.set(key, count - 1);
        else foregroundVoice.delete(key);
      }
    }
    async function fetchVoice(text, scope, signal, cacheOnly=false) {
      if(!audioReady() || signal.aborted || document.hidden)throw new Error("Cloud voice is off.");
      const {S} = state();
      const response = await fetch("/api/guided-voice", {
        method:"POST", signal,
        headers:{"content-type":"application/json", "x-rw-provider":"openai", "x-rw-pass":S.settings.aiPass},
        body:JSON.stringify({text:text.slice(0,500), style:scope.style, voice:scope.voice, intensity:coachPrefs().intensity, adult:coachPrefs().adult, ...(cacheOnly?{cacheOnly:true}:{})}),
      });
      if (cacheOnly && response.status===404) return null;
      globalThis.RWRecordVoiceDiagnostics?.(response,{op:cacheOnly?"guided-cache":"guided-voice",personality:scope.style,intensity:coachPrefs().intensity});
      if (!response.ok || !audioReady() || signal.aborted || document.hidden) throw new Error("Voice request failed.");
      const blob = await response.blob();
      if (blob.size > (blob.type === "audio/wav" ? 2200000 : 1000000)) throw new Error("Voice cue is too large.");
      return blob;
    }
    async function say(text, explicit = false, localPhaseFallback = false, privateRead = false, spokenText = text, cachedOnly = false, preferSelected = false) {
      if (!available()) return;
      status(text);
      // On demand permits a deliberate reply; Quiet also has its mic muted
      // and keeps even a typed check-in readable without acquiring speech.
      if(session.conversation||session.quiet&&(!explicit||micMuted())||!session.spoken||session.listening||document.hidden)return;
      const cloudReady = !privateRead && audioReady();
      const {S} = state(), scope = session, visit = routeEpoch, path = window.location?.hash;
      const key = cachedOnly ? clipKey(spokenText,scope) : null;
      // This receipt never generates audio. Cached playback must still match
      // the actual chosen voice, style and consent, including after offline.
      const cachedStillAllowed = () => !privateRead && available() && scope===session &&
        !scope.quiet && routeEpoch===visit && (preferSelected||state().S.settings.deviceRoutineReadback!==true) &&
        selectedEffortCacheAllowed(scope) && clipKey(spokenText,scope)===key;
      const cached=cachedOnly&&cachedStillAllowed() ? clipCache.get(key) : null;
      if(cachedOnly&&!cached)return;
      if (!cloudReady && !cached && (!(localPhaseFallback || privateRead) || S.settings.deviceVoiceFallback === false)) return;
      silence();
      const controller = request = new AbortController();
      // A delayed cue belongs to the visit that requested it, even if the
      // same workout is still open after leaving and returning to Train.
      const owned = () => session===scope && request===controller && !controller.signal.aborted &&
        routeEpoch===visit && window.location?.hash===path && !scope.listening && !document.hidden &&
        (!cachedOnly || cachedStillAllowed());
      if (!cloudReady && !cached) {
        // These cues are already built locally. Do not select a network-backed OS voice.
        try { return await speakOnDevice(spokenText, controller.signal, scope.style, true); }
        finally { if(request===controller)finishedRoutineSay=controller; }
      }
      const mixer=window.RWCoachAudioSession?.shared;
      let lease;
      const holds=()=>{
        if(!lease?.ok)return false;
        const snap=mixer.snapshot();
        return snap.sessionId===lease.sessionId&&snap.owner==="guided_cue"&&snap.state==="speaking_cue";
      };
      const release=()=>{if(holds())mixer.release("guided_cue",{sessionId:lease.sessionId});};
      const stopClip=()=>{
        if(holds()&&window.RWNativeAudio?.active)window.RWNativeAudio.stop?.();
        release();
      };
      try {
        const blob = cached||await voiceBlob(spokenText, scope, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]));
        if (!owned()) return;
        lease=mixer?.acquire("guided_cue","speaking_cue",{duck:true});
        if(mixer&&!lease?.ok)return status(text+" (Audio busy.)");
        controller.signal.addEventListener("abort",stopClip,{once:true});
        if(window.RWNativeAudio?.active&&typeof window.RWNativeAudio.clip==="function"){
          // Audio-owner builds report completion. Don't hold the duck until a watchdog fires.
          let played=false;
          try { played=await window.RWNativeAudio.clip(blob,{duck:true,alive:()=>owned()&&(!mixer||holds())}); }
          finally { controller.signal.removeEventListener("abort",stopClip);release(); }
          if(!played&&owned())status(text+" (Audio unavailable.)");
        } else if (canListen()) {
          const data = await blobToB64(blob);
          if (!owned()||mixer&&!holds())return release();
          // Older bridges do not send a completion event.
          nativeRoutineCueUntil=Date.now()+45000;
          native({type:"guidedCue", audio:data, format:blob.type === "audio/wav" ? "wav" : "mp3"});
        } else {
          audio = new Audio(URL.createObjectURL(blob));
          audio.addEventListener?.("ended",release,{once:true});
          audio.addEventListener?.("error",release,{once:true});
          await audio.play();
        }
      } catch {
        release();
        if (owned()) status(text + " (Audio unavailable.)");
      } finally { if(request===controller)finishedRoutineSay=controller; }
    }
    function restPhoneReadbackEnabled() {
      const {settings}=state().S;
      return settings.deviceRoutineReadback===true && settings.deviceVoiceFallback!==false;
    }
    function sayPrivateRest(text) {
      if(session?.localTurn)session.localTurn.quiet=true;
      // The exact countdown and review stay on this device. Don't silently
      // substitute the phone voice just because the reply is private.
      if(!restPhoneReadbackEnabled())return status(text);
      return say(text,true,false,true);
    }
    // Every saved or skipped check-in is confirmed even when no voice clip can play: a success tap on the iPhone and
    // a brief on-screen note wherever the athlete is looking (the Coach panel may be scrolled away mid-set).
    function feedbackConfirmed(line){
      native({type:"haptic",style:"success"});
      try{toast(line);}catch(_){}
    }
    function announceRoutineReceipt(text,line,deviceLine=line,{phoneVoice=false}={}){
      // Keep the full result on-screen. Use only the already preloaded
      // selected voice, never a paid request or surprise phone voice.
      // When the phone's voice is the chosen Coach voice, the receipt uses it too: the question was just spoken in that
      // voice, so silence afterwards sounded like nothing was written down.
      if(state().S.settings.deviceRoutineReadback===true||phoneVoice&&state().S.voiceEngine==="device")
        return say(text,false,false,true,deviceLine);
      return say(text,false,false,false,line,true);
    }
    async function playSelectedFeedbackReceipt(target,line,text) {
      if(typeof line!=="string"||!RWGuided.isRecurringCue?.(line))return;
      const scope=session, visit=routeEpoch, recognition=listenId;
      const key=clipKey(line,scope), started=Date.now();
      const owned=()=>enabled()&&session===scope&&routeEpoch===visit&&recognition===listenId&&
        target.workout===state().ACTIVE&&target.exercise.sets.includes(target.set)&&
        lastLoggedSet(target.workout)?.set===target.set&&target.set.done&&target.set.at===target.feedbackReceiptAt&&
        scope.status===text&&!document.hidden&&!scope.quiet&&scope.spoken&&
        state().S.settings.guideSpoken===true&&!micMuted()&&!scope.pending&&!scope.listening&&!scope.applying&&!scope.conversation&&
        (!prompted||prompted===target)&&(!audio||audio.paused)&&
        api.warmupHandoffAudioReady?.()!==false&&
        !document.querySelector('#sheet,dialog[open],[role="dialog"][aria-modal="true"]')&&
        selectedEffortCacheAllowed(scope)&&clipKey(line,scope)===key&&Date.now()-started<3000;
      if(!owned()||request&&request!==finishedRoutineSay)return;
      const controller=request=new AbortController();
      const stillOwned=()=>request===controller&&!controller.signal.aborted&&owned();
      const watchdog=setInterval(()=>{if(!stillOwned())controller.abort();},100);
      try{
        let clip=cachedSelectedEffort(line,scope);
        if(!clip&&preloadAllowed()&&stillOwned()&&!preloadInFlight.has(key)&&
           !foregroundVoice.has(key)&&!(missedPreloads.get(key)>Date.now())){
          foregroundVoice.set(key,1);
          try{
            clip=await fetchVoice(line,scope,AbortSignal.any([controller.signal,AbortSignal.timeout(900)]),true);
            if(stillOwned()&&clip)rememberClip(key,clip);
            else if(stillOwned()){
              missedPreloads.set(key,Date.now()+PRELOAD_MISS_MS);
              if(missedPreloads.size>CLIP_LIMIT)missedPreloads.delete(missedPreloads.keys().next().value);
            }
          }finally{foregroundVoice.delete(key);}
        }
        // Wait on the actual cue instead of posting an unacknowledged
        // native play request that the next overall question could cancel.
        if(clip&&stillOwned())await (playRestWorkoutClip||playWorkoutPrompt)(clip,controller.signal,stillOwned);
      }catch{/* The verified text remains visible. */}
      finally{clearInterval(watchdog);if(request===controller)request=null;}
    }
    function announceExactGuidedFeedback(text,line,installedLine,target){
      // A private rating already saved to its exact row. Prefer the same
      // cached Coach voice and never spend a new request on the receipt.
      status(text,true);
      if(target?.selectedVoiceAsked)return playSelectedFeedbackReceipt(target,line,text);
      if(cachedSelectedEffort(line,session))return say(text,false,false,false,line,true,true);
      if(automaticEffortPhoneAllowed()&&(state().S.voiceEngine==="device"||restPhoneReadbackEnabled()))
        return say(text,false,false,true,installedLine);
    }
    function announceSetReceipt(text,{feedbackSaved=false,pain=false}={}){
      const line=feedbackSaved?"Feedback saved.":"Set logged.";
      // A conversation sheet that cannot play this cached clip must not
      // synthesize the detailed display status or switch to the phone.
      if(session.localTurn)session.localTurn.quiet=true;
      return announceRoutineReceipt(text,line,pain?"Feedback saved. Stop that movement if it hurts.":line);
    }
    function validPromptTarget(target) {
      const workout = state().ACTIVE;
      return target && workout === target.workout &&
        (!target.exercise || (workout.exercises.includes(target.exercise) && !target.exercise.skipped)) &&
        (!target.set || target.exercise.sets.includes(target.set)) && target.valid();
    }
    function currentPrompt(target = prompted) {
      return available() && prompted === target && validPromptTarget(target);
    }
    function clearPrompt() {
      if (!prompted) return;
      prompted.controller.abort();
      prompted = null;
      if(session?.promptedSetReceipt){
        delete session.promptedSetReceipt;
        document.getElementById("guidedPromptedSetReceipt")?.remove();
      }
      if (session?.listening?.prompt) {
        clearTimeout(listenTimer);
        session.listening = null;
        native({type:"guidedStop"});
      }
    }
    function reconcileAfterSetUndo(workout,exercise,set,loggedAt) {
      if(!enabled()||state().ACTIVE!==workout||!workout.exercises.includes(exercise)||
         !exercise.sets.includes(set)||set.done||!Number.isFinite(loggedAt))return false;
      const stale=target=>target?.workout===workout&&target.exercise===exercise&&
        (target.set===set && (target.type==="effort"||target.type==="heartRate") ||
         !target.set && target.type==="effort")&&!validPromptTarget(target);
      const removedPrompt=stale(prompted);
      if(removedPrompt)clearPrompt(); // Aborts decoding/playback or closes the exact feedback mic.
      const deferred=session.deferredPrompt;
      const removedDeferred=stale(deferred);
      if(removedDeferred){
        deferred.controller?.abort();
        delete session.deferredPrompt;
        if(session.conversation){
          session.conversation.feedbackUndoNotice=true;
          session.conversation.refreshFeedback?.();
        }
      }
      if(removedPrompt&&!session.conversation&&!session.listening&&!session.pending)
        status("Set was undone. Feedback check-in closed.");
      return !!(removedPrompt||removedDeferred);
    }
    function endPrompt(target, runFollowUp = true) {
      if (prompted !== target) return;
      clearPrompt();
      if (runFollowUp) target.followUp?.();
    }
    // Intensity and frequency come from Coach settings (RW-13.02); defaults keep prior behavior.
    function coachPrefs() {
      const st = state().S?.settings || {};
      return {intensity:RWGuided.personalities.intensityKey(st.coachIntensity), frequency:RWGuided.personalities.frequencyKey(st.coachFrequency), adult:st.coachAdultLanguage === true};
    }
    function cardioGap() { return RWGuided.personalities.cadence(coachPrefs().frequency).cardioMs; }
    const stableReviewVoice=target=>target.type==="effort"||target.standardSetVoice===true;
    // RW-VOICE.15/16: questions use the chosen AI voice first so Coach keeps one identity.
    // The phone voice is used only when the AI voice is unavailable, is announced once per
    // workout, and can be turned off in Coach settings.
    async function speakPrompt(text, scope, signal, stillValid = () => true, stableEffort = false, automaticEffort = false, selectedPlayed) {
      const cloudAtStart=audioReady()&&(!stableEffort||selectedEffortVoice(scope));
      const owned=()=>!signal.aborted&&stillValid()&&(!stableEffort||!document.hidden&&session===scope&&!scope.quiet&&!micMuted());
      if(stableEffort&&!owned())return false;
      const cached=stableEffort?cachedSelectedEffort(text,scope):null;
      if (cached || cloudAtStart) {
        try {
          const key=clipKey(text,scope);
          const ownsClip=()=>owned()&&(!stableEffort||selectedEffortCacheAllowed(scope)&&clipKey(text,scope)===key);
          scope.promptAudio ||= new Map();
          let blob = cached || scope.promptAudio.get(key);
          if (!blob) {
            blob = await voiceBlob(text, scope, AbortSignal.any([signal, AbortSignal.timeout(4000)]));
            if(stableEffort&&(!owned()||!selectedEffortCacheAllowed(scope)||clipKey(text,scope)!==key))return false;
            scope.promptAudio.set(key, blob);
          }
          if(!ownsClip())return false;
          // Decode/resume can finish after a new voice or workout review took ownership.
          if (await playWorkoutPrompt(blob, signal, ownsClip)){
            const stillSelected=ownsClip();
            if(stillSelected)selectedPlayed?.();
            return stillSelected;
          }
        } catch { /* fall through to the disclosed fallback */ }
      }
      const settings=state().S.settings;
      if (!owned() || settings.deviceVoiceFallback === false) return false;
      if(stableEffort){
        // An automatic effort question must not unexpectedly change Coach’s
        // voice. A proactive question stays written on cloud failure;
        // explicit readback surfaces retain their own existing preference.
        return (automaticEffort?automaticEffortPhoneAllowed():effortPhoneReadbackAllowed()) && speakOnDevice(text,signal,scope.style,true);
      }
      if (!automaticEffortPhoneAllowed() && settings.deviceVoiceFallback!==true) return false;
      if (audioReady() && !scope.fallbackNoted) { scope.fallbackNoted = true; toast("AI voice unavailable. Using your phone’s voice for check-ins."); }
      return speakOnDevice(text, signal, scope.style);
    }
    function speakOnDevice(text, signal, style, localOnly = false) {
      // One guard for local reviews, check-ins, confirmations and timer speech.
      const {S}=state();
      if(S.settings.deviceVoiceFallback===false)return false;
      if(S.voiceEngine!=="device"&&(hasChosenCoachVoice()||
          (S.settings.aiConsent===true&&S.settings.aiConsentProvider==="openai"))&&
          !(localOnly?S.settings.deviceRoutineReadback===true:S.settings.deviceVoiceFallback===true))return false;
      const synthesis = window.speechSynthesis;
      if (!synthesis || !window.SpeechSynthesisUtterance || signal.aborted) return false;
      const voice = localOnly ? RWGuided.personalities.pickDeviceVoice(
        (synthesis.getVoices?.() || []).filter(v => v.localService === true), typeof navigator==="undefined" ? undefined : navigator.language
      ) : null;
      if (localOnly && !voice) return false;
      return new Promise(resolve => {
        const cue = RWGuided.personalities.deviceCue(text, style, coachPrefs().intensity, window);
        if (voice) { cue.voice = voice; cue.lang = voice.lang; }
        const timeout = setTimeout(abort, localOnly ? 16000 : 7500);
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
    async function speakChainedEffort(target,scope,signal,stillValid=()=>currentPrompt(target),selectedPlayed){
      const owned=()=>session===scope&&stillValid()&&!signal.aborted&&!document.hidden&&!scope.quiet&&!micMuted();
      if(!owned())return false;
      const key=clipKey(target.question,scope);
      const ownsClip=()=>owned()&&selectedEffortCacheAllowed(scope)&&clipKey(target.question,scope)===key;
      const clip=cachedSelectedEffort(target.question,scope);
      if(clip){
        try{
          if(await playWorkoutPrompt(clip,signal,ownsClip)){
            const stillSelected=ownsClip();
            if(stillSelected)selectedPlayed?.();
            return stillSelected;
          }
        }catch{}
      }
      // Chaining adds no synthesis call. With a selected cloud voice, a
      // cold prompt stays written; explicit device mode stays on device.
      if(!owned()||!automaticEffortPhoneAllowed())return false;
      return await speakOnDevice(target.question,signal,scope.style,true) && owned() && automaticEffortPhoneAllowed();
    }
    async function speakHeartRate(target,scope,signal,stillValid=()=>currentPrompt(target)){
      const owned=()=>session===scope&&stillValid()&&!signal.aborted&&!document.hidden&&!scope.quiet&&!micMuted();
      if(target.question!==heartQuestion||!owned())return false;
      const key=clipKey(heartQuestion,scope);
      const selected=()=>owned()&&selectedEffortCacheAllowed(scope)&&clipKey(heartQuestion,scope)===key;
      let clip=cachedSelectedEffort(heartQuestion,scope);
      // Preserve the existing budget-gated foreground request. Do not send a
      // second cache lookup, issue a background request, or retry a denial.
      if(!clip&&selected()&&audioReady()&&globalThis.navigator?.onLine!==false&&
         !foregroundVoice.has(key)&&!(missedPreloads.get(key)>Date.now())){
        foregroundVoice.set(key,1);
        try{
          clip=await fetchVoice(heartQuestion,scope,AbortSignal.any([signal,AbortSignal.timeout(2500)]));
          if(selected()&&clip)rememberClip(key,clip);
        }catch{}
        finally{
          foregroundVoice.delete(key);
          if(!clip&&selected()){
            missedPreloads.set(key,Date.now()+PRELOAD_MISS_MS);
            while(missedPreloads.size>CLIP_LIMIT)missedPreloads.delete(missedPreloads.keys().next().value);
          }
        }
      }
      if(clip&&selected()&&await playWorkoutPrompt(clip,signal,selected))return selected();
      return owned()&&effortPhoneReadbackAllowed() &&
        await speakOnDevice(heartQuestion,signal,scope.style,true) && owned() && effortPhoneReadbackAllowed();
    }
    async function askPrompt(options) {
      if (!enabled() || session.quiet || document.hidden || !options.valid() || options.exercise?.skipped) return false;
      if (session.conversation) {
        session.deferredPrompt = {...options, workout:state().ACTIVE};
        session.conversation.refreshFeedback?.();
        return false;
      }
      revokeTypedPortionLease();
      clearPrompt();
      const scope = session;
      const target = prompted = {...options, workout:state().ACTIVE, controller:new AbortController()};
      const signal = target.controller.signal;
      const retryDraft=target.type==="effort" && unsavedSetFeedback(target.exercise,target.set);
      if (retryDraft) {
        target.retryText=retryDraft;
        status("Your set feedback wasn’t saved. Open Type check-in or How the set felt to review it.");
        return true;
      }
      status(target.question);
      if (options.textOnly || !scope.spoken || !canListen() || scope.listening || micMuted()) return true;
      silence();
      const chained=!!(target.finalSetFollowUp||target.finalSetOverall);
      let spoken;
      target.awaitingAudio=true;
      const selectedPlayed=target.set&&target.type==="effort"?()=>{
        target.selectedVoiceAsked=true;target.feedbackReceiptAt=target.set.at;
      }:undefined;
      try{
        let usedReceiptTurn=false;
        if(typeof target.receiptProof==="function"){
          const line="Set logged.", clip=cachedSelectedEffort(line,scope), question=cachedSelectedEffort(target.question,scope);
          const key=clipKey(line,scope), questionKey=clipKey(target.question,scope);
          const valid=()=>session===scope&&currentPrompt(target)&&!signal.aborted&&!document.hidden&&!scope.quiet&&!micMuted();
          const selected=()=>valid()&&selectedEffortCacheAllowed(scope)&&clipKey(line,scope)===key&&
            clipKey(target.question,scope)===questionKey;
          const route=clip&&question&&selected()?api.captureCachedSetReceiptAudio?.():null;
          const verified=route?await target.receiptProof():null;
          if(verified&&selected()&&route()&&verified()){
            const stillOwned=()=>selected()&&route()&&verified();
            await playWorkoutPrompt(clip,signal,stillOwned);
            if(!stillOwned())return false;
            usedReceiptTurn=true;
            spoken=await playWorkoutPrompt(question,signal,stillOwned)&&stillOwned();
            if(spoken)selectedPlayed?.();
          }
          if(!valid())return false;
        }
        if(!usedReceiptTurn) spoken = chained ? await speakChainedEffort(target,scope,signal,undefined,selectedPlayed) : target.type==="heartRate"
          ? await speakHeartRate(target,scope,signal) : target.privateRead
          ? (!target.standardSetVoice||effortPhoneReadbackAllowed())&&await speakOnDevice(target.spokenQuestion||target.question,signal,scope.style,true)
          : await speakPrompt(target.question, scope, signal, () => currentPrompt(target),stableReviewVoice(target),target.type==="effort",selectedPlayed);
      }finally{target.awaitingAudio=false;}
      if (currentPrompt(target) && !signal.aborted) {
        if(target.shortcutOnly){
          target.shortcutArmed=spoken===true;
          if(!spoken){if(!target.scopedWorkoutReview?.repeatVoice)scope.pending=null;endPrompt(target,false);return status(exerciseRecoveryWrite(target.scopedWorkoutReview?.command?.type)?
            exerciseRecoveryNoWrite:earlierBpm(target.scopedWorkoutReview?.command?.type)?earlierBpmNoWrite:exactStrengthVoice(target.scopedWorkoutReview?.command?.type)?strengthNoWrite(target.scopedWorkoutReview?.command?.type):target.scopedWorkoutReview?.repeatVoice?"Use the written same-load review. Nothing was logged.":cardioNoWrite(target.scopedWorkoutReview?.command?.type));}
        }
        else if (spoken) listen(target.explicitFeedback === true, target.type === "effort" && !target.explicitFeedback,
          target.scopedWorkoutReview ? scopedReviewPlaybackProof : null,false,null,null,target.preserveWakeMusic===true);
        else if(scopedCardioWrite(target.scopedWorkoutReview?.command?.type)){
          endPrompt(target,false);
          scope.pending=null;
          render();
          status(cardioNoWrite(target.scopedWorkoutReview.command.type));
        } else if (chained) {
          target.quietHandoff=true;
          status("Tap Type check-in to answer or skip "+(target.set?"this final set.":"the overall exercise."));
        } else if (target.standardSetVoice) {
          target.quietHandoff=true;
          status("Coach voice unavailable. Nothing was saved yet. Use a fresh Workout Coach Check-in or confirm on screen.");
        } else if (stableReviewVoice(target)) {
          target.quietHandoff=true;
          status("Coach couldn’t play that check-in. Nothing was saved yet. Tap Voice check-in or type how this set or exercise felt.");
        } else if (target.type==="heartRate") {
          target.quietHandoff=true;
          status(target.question+" Tap Heart rate or Voice check-in and say your BPM, or skip.");
        } else if (target.followUp) endPrompt(target);
        else status(target.type === "confirmation" ? target.question : "Tap Voice check-in or log how it felt on the exercise card.");
      }
      return true;
    }
    function captureIntervalBpmResume(workout,clock,exercise,set){
      const scope=session, original=prompted, visit=routeEpoch, epoch=privateReviewEpoch;
      if(!original||original.type!=="heartRate"||original.workout!==workout||original.exercise!==exercise||original.set!==set||
         !currentPrompt(original)||scope?.listening?.prompt!==original||set.hr||set.hrSource||!heartRateOn()||
         hasCurrentIntervalHeartDraft(workout,clock,exercise,set))return null;
      return async stillReviewed=>{
        const synth=window.speechSynthesis, peer=remainingPeerEpoch, recognition=listenId;
        const initial=Date.now();
        const owned=()=>scope===session&&state().ACTIVE===workout&&workout.interval===clock&&
          routeEpoch===visit&&privateReviewEpoch===epoch&&remainingPeerEpoch===peer&&listenId===recognition&&
          window.location?.hash==="#train"&&!document.hidden&&heartRateOn()&&!scope.quiet&&!micMuted()&&
          scope.spoken&&state().S.settings.guideSpoken===true&&restPhoneReadbackEnabled()&&
          !scope.localTurn&&!scope.pending&&!scope.listening&&!scope.conversation&&!scope.applying&&!currentPrompt()&&
          !document.querySelector('#sheet,dialog[open],[role="dialog"][aria-modal="true"]')&&
          optionalWorkoutCueAudioReady?.()===true&&clock.end-Date.now()>=12000&&stillReviewed();
        if(!synth||synth.speaking||synth.pending||request||!owned())return;
        const expected=workoutTarget(workout);
        let timeout, snapshots;
        try{
          snapshots=await Promise.race([
            Promise.all([window.RWDB?.get("kv","active"),window.RWDB?.get("kv","state")]),
            new Promise(resolve=>{timeout=setTimeout(()=>resolve(null),650);})
          ]);
        }catch{}finally{clearTimeout(timeout);}
        const policy=snapshots?.[1]?.settings;
        if(!owned()||synth.speaking||synth.pending||request||Date.now()-initial>1200||
           workoutTarget(snapshots?.[0])!==expected||!policy||policy.guideHeartRate!==true||
           policy.guideSpoken!==true||policy.deviceRoutineReadback!==true||policy.deviceVoiceFallback===false||
           policy.coachMicMuted||policy.guideQuiet)return;
        const controller=request=new AbortController();
        const watchdog=setInterval(()=>{if(!owned()||Date.now()-initial>8500)controller.abort();},120);
        try{
          await speakOnDevice("To log your heart rate, use Workout Coach Check-in and say your BPM and interval number.",
            controller.signal,scope.style,true);
        }finally{clearInterval(watchdog);if(request===controller)request=null;}
      };
    }
    function askHeartRate(exercise, set, valid = () => set.done, followUp, steadyHandoff) {
      if (!heartRateOn() || set.hr) return false;
      return askPrompt({type:"heartRate", question:heartQuestion, exercise, set, valid:() => !set.hr && valid(), followUp, steadyHandoff});
    }
    function exerciseDone(exercise, manual = false, chain = null, cardioHandoff = null, steadyHandoff) {
      if (!enabled() || (!session.askEffort && !manual) || exercise.skipped || ((exercise.feedback?.effort || exercise.feedback?.note) && !manual)) return;
      // An overall check-in belongs to a particular run of this exercise.
      // Reopened sets, a substitution or a newer note invalidate an old answer,
      // even if the athlete is still looking at the original Coach panel.
      const completion = () => JSON.stringify([exercise.exId,exercise.sets.map(set=>[set.id,!!set.done,set.at??null])]);
      const snapshot = () => JSON.stringify([completion(),exercise.feedback??null]);
      const expected=snapshot(), signature=completion();
      const completedOnly=!session.askEachSet&&!manual;
      if(completedOnly){
        if(session.quiet||document.hidden||unsavedExerciseFeedback(exercise)||
           !exercise.sets.length||!exercise.sets.every(set=>set.done===true))return;
        const questions=session.completedExerciseQuestions;
        if(questions.get(exercise)===signature)return;
        questions.set(exercise,signature);
      }
      return askPrompt({type:"effort", exercise, explicitFeedback:manual, textOnly:chain?.textOnly, finalSetOverall:!!chain, completedOnly, cardioHandoff, steadyHandoff,
        valid:() => snapshot()===expected&&(!chain||chain.valid())&&(!steadyHandoff||steadyHandoff()),
        question:"How did that exercise feel overall? Tell me what went well or why you stopped, or say skip."});
    }
    function intervalDone(exercise,set,steadyHandoff,intervalVoiceOnly=false,intervalAudioReady=null){
      const scope=session, workout=state().ACTIVE, at=set?.at;
      const message=()=>{
        if(!enabled()||session!==scope||state().ACTIVE!==workout||scope.quiet||document.hidden||
           (steadyHandoff&&!steadyHandoff())||workout.interval||workout.outdoorRun||workout.phaseTimer||resting()||scope.pending||
           !workout.exercises.includes(exercise)||exercise.skipped||!exercise.sets.includes(set)||
           set.done!==true||set.at!==at||exercise.feedback?.effort==="pain")return "";
        const next=currentSet(), phase=phaseCue(next);
        if(phase)return phase.message;
        return next?describe(next):"";
      };
      if(!enabled()||scope.quiet||document.hidden||!exercise||!set||!Number.isFinite(at))return;
      if(intervalVoiceOnly){
        if(scope.askEffort&&!(exercise.feedback?.effort||exercise.feedback?.note))return;
        return speakSteadyHandoff({steadyHandoff:()=>steadyHandoff?.()===true&&(!request||request.signal.aborted),
          cardioHandoff:message,intervalAudioReady});
      }
      // Keep an opted-in feedback question first. Its written save/skip
      // receipt can include the next step without starting any other timer.
      if(scope.askEffort&&!(exercise.feedback?.effort||exercise.feedback?.note))return exerciseDone(exercise,false,null,message,steadyHandoff);
      if(currentPrompt()||scope.listening||scope.applying)return;
      const hint=message();
      if(!hint)return;
      if(scope.conversation){scope.cardioHandoff={message};scope.conversation.refreshFeedback?.();}
      else status(hint); // The interval chime has already handled sound.
    }
    async function speakSteadyHandoff(target){
      const scope=session, next=currentSet(), phase=phaseCue(next), row=next?.e?.sets[next.si];
      const cue=phase?.phase==="cooldown"?"Your optional cool-down is ready.":
        !phase&&row?"Your next exercise is ready.":null;
      const synth=window.speechSynthesis;
      const current=()=>{
        const live=currentSet(), livePhase=phaseCue(live);
        return !!cue&&scope===session&&target.steadyHandoff?.()===true&&!!target.cardioHandoff?.()&&
          !scope.listening&&!scope.conversation&&!scope.localTurn&&!scope.applying&&!currentPrompt()&&
          !document.hidden&&scope.spoken&&state().S.settings.guideSpoken===true&&restPhoneReadbackEnabled()&&
          !micMuted()&&!document.querySelector('#sheet,dialog[open],[role="dialog"][aria-modal="true"]')&&
          (!audio||audio.paused)&&(target.intervalAudioReady??steadyHandoffAudioReady)?.()===true&&
          live?.e===next?.e&&live?.e?.sets[live.si]===row&&livePhase?.message===phase?.message;
      };
      if(steadyHandoffAudio||!synth||synth.speaking||synth.pending||!current())return;
      const controller=steadyHandoffAudio=new AbortController();
      const watchdog=setInterval(()=>{if(!current())controller.abort();},120);
      try { await speakOnDevice(cue,controller.signal,scope.style,true); }
      finally{clearInterval(watchdog);if(steadyHandoffAudio===controller)steadyHandoffAudio=null;}
    }
    async function warmupSetReceipt(result,valid){
      const scope=session, next=currentSet(), row=next?.e?.sets[next.si], synth=window.speechSynthesis;
      const sameLift=next?.e===result.exercise&&row?.id&&row.done===false&&!row.side&&!row.excludeFromWorkout&&
        result.exercise.sets[next.si-1]===result.logged&&result.exercise.sets.filter(set=>set.id===row.id).length===1;
      let following="";
      if(sameLift&&row.t==="w")following="Your next warm-up set is ready.";
      if(sameLift&&row.t==="n"&&result.exercise.sets.slice(0,next.si).every(set=>set.t==="w"&&set.done===true))
        following="Your first working set is ready.";
      const localMusic=api.captureDeviceVoiceOverLocalMusic?.();
      const audioReady=localMusic??optionalWorkoutCueAudioReady;
      const current=()=>valid()&&scope===session&&workoutTarget(state().ACTIVE)===result.appliedTarget&&
        !scope.pending&&!scope.applying&&!resting()&&
        !document.querySelector('#sheet,dialog[open],[role="dialog"][aria-modal="true"]')&&
        (!audio||audio.paused)&&audioReady?.()===true;
      if(!valid()||workoutTarget(state().ACTIVE)!==result.appliedTarget)return;
      const message=result.message+(following?" "+following:"");
      status(message);
      if(!synth||synth.speaking||synth.pending||!current())return;
      // Don't request or take ownership of playback. This one installed cue
      // combines the receipt and the verified transition without reopening mic.
      const controller=new AbortController();
      const watchdog=setInterval(()=>{if(!current())controller.abort();},120);
      try{await speakOnDevice(message,controller.signal,scope.style,true);}
      finally{clearInterval(watchdog);}
    }
    function captureSteadyVisit(fencePeer=false){
      const scope=session, visit=routeEpoch, peer=remainingPeerEpoch, recognition=listenId, review=privateReviewEpoch;
      const current=()=>enabled()&&scope===session&&visit===routeEpoch&&
        window.location?.hash==="#train"&&!document.hidden&&!scope.quiet&&
        (!fencePeer||peer===remainingPeerEpoch&&recognition===listenId&&review===privateReviewEpoch);
      return current()?current:null;
    }
    function steadyDone(exercise,set,ownsCompletion){
      const scope=session, workout=state().ACTIVE, visit=routeEpoch, at=set?.at, minutes=set?.min;
      const owns=()=>enabled()&&session===scope&&state().ACTIVE===workout&&routeEpoch===visit&&
        window.location?.hash==="#train"&&!document.hidden&&!scope.quiet&&!workout.phaseTimer&&!resting()&&
        !scope.pending&&set.done===true&&set.at===at&&set.min===minutes&&ownsCompletion()===true;
      if(!owns()||currentPrompt()||scope.listening||scope.applying)return;
      const advance=()=>{if(owns())void intervalDone(exercise,set,owns);};
      // Only this exact naturally completed, durably verified row owns this
      // continuation. Keep the existing BPM then optional effort order.
      if(heartRateOn()&&!set.hr)return askHeartRate(exercise,set,owns,advance,owns);
      advance();
    }
    function setEffortPrompt(exercise, set, textOnly = false) {
      const loggedAt = set.at;
      return {type:"effort", exercise, set, textOnly,
        valid:() => set.done && set.at === loggedAt && !set.feedback && lastLoggedSet(state().ACTIVE)?.set === set,
        question:"How did that set feel? Too easy, about right, too hard, or say skip."};
    }
    function askSetEffort(exercise, set, receiptProof) {
      const rest = state().restEnd;
      if (!session.askEffort || !rest || rest - Date.now() < 10000 || set.feedback) return;
      return askPrompt({...setEffortPrompt(exercise,set),receiptProof});
    }
    function askFinalSetBeforeOverall(exercise,set){
      // Assistance changes how the load is interpreted, not the meaning of
      // feedback for one exact set. Keep malformed or sidelabeled rows out.
      const unsupportedAssisted=exercise?.assisted&&
        (exercise.assisted!==true||exercise.sets?.some(row=>row?.side!=null));
      if(exercise?.kind!=="strength"||exercise.timed||unsupportedAssisted||exercise.sides||exercise.group||
         set?.t!=="n"||!set.done||set.feedback||!set.id||!Number.isFinite(set.at)||session.quiet||document.hidden)return false;
      const scope=session, workout=state().ACTIVE, at=set.at, source=workout?.restSource, rest=state().restEnd;
      if(!source||source.exercise!==exercise.uid||source.set!==set.id||source.at!==at||
         workout.restEnd!==rest||!(rest-Date.now()>=10000)||lastLoggedSet(workout)?.set!==set)return false;
      const valid=()=>session===scope&&state().ACTIVE===workout&&exercise.sets.includes(set)&&set.done&&
        set.at===at&&lastLoggedSet(workout)?.set===set&&exercise.sets.every(row=>row.done);
      const advance=({textOnly=true}={})=>{
        if(!valid()||prompted||scope.deferredPrompt||scope.pending||scope.applying||
           (set.feedback?.effort==="pain"))return;
        const stillResting=state().restEnd===rest&&rest-Date.now()>=10000;
        return exerciseDone(exercise,false,{valid,textOnly:textOnly||!stillResting});
      };
      void askPrompt({...setEffortPrompt(exercise,set),finalSetFollowUp:advance,followUp:()=>advance()});
      return true;
    }
    function canRetrySetFeedback(exercise,set) {
      const last = lastLoggedSet?.(state().ACTIVE);
      return available() && !session.quiet && !session.listening && !session.applying && !document.hidden && canListen()
        && !micMuted() && last?.exercise === exercise && last?.set === set && !set?.feedback && !exercise?.skipped;
    }
    async function retrySetFeedback(exercise,set) {
      if (!canRetrySetFeedback(exercise,set)) return false;
      // An exact final-set retry must keep ownership of the separate
      // overall handoff. Opening a generic prompt loses that relationship.
      if (currentPrompt() && prompted.set === set &&
          (prompted.retryText || prompted.finalSetFollowUp && prompted.exercise === exercise)) {
        listen(true);
        return true;
      }
      // The athlete explicitly tapped to speak. Don't generate a paid prompt before listening.
      const opened = await askPrompt(setEffortPrompt(exercise,set,true));
      if (!opened || !currentPrompt() || prompted.set !== set || !canRetrySetFeedback(exercise,set)) return false;
      listen(true);
      return true;
    }
    const skipFeedbackReply = text => /^(?:skip|cancel|never mind)[.!?]?$/i.test(text.trim());
    async function answerPrompt(text, target = prompted, explicit = false, spokenSkip = false, nativeAnswer = false, nativeReview = false) {
      if (!currentPrompt(target)) return status("That check-in expired. Your answer wasn’t saved.");
      if(doneWithCardioRequest(text))return status("This check-in is for a different question. No cardio was stopped and no answer was saved.");
      if(state().ACTIVE?.interval&&plainMileageReport.test(text.trim()))return status(activeMileageNoWrite,true);
      if(RWGuided.parse(text).separateActions)return rejectSeparateSetRest(session);
      if(target.type!=="effort"&&RWGuided.isUnscopedPresentPain?.(text))return showUnscopedPain();
      if(target.type==="heartRate"&&RWGuided.parseCompletedCardioDistance?.(text)?.recovery)
        return status("Distance wasn’t saved. Give or skip the heart-rate reading first.",true);
      // A short everyday answer to the effort question ("two more in the tank") is the answer, not a separate RIR command.
      const everydayAnswer=target.type==="effort"&&RWGuided.everydayEffort?.(text);
      if(!everydayAnswer&&(privateSetStatusRequested?.(text)||actualRirIntent?.(text)))
        return explicit?submit(text,target,true):status("Use Voice check-in or type the set question. Nothing was saved.");
      if (target.type === "heartRate") return logHeartRate(text,target,nativeAnswer);
      if(target.type==="effort"&&(target.finalSetFollowUp||target.finalSetOverall||target.completedOnly)){
        const classify=window.RWCoachActions?.explicitEffortOwner;
        // A mixed cached build cannot weaken this exact two-prompt fence.
        if(typeof classify!=="function")return status("This check-in needs an app update. Nothing was saved. Use the matching feedback editor in Plan.");
        const owner=classify(text);
        const subject=effortScope(target);
        if(owner&&owner.subject!==(subject==="cardio-exercise"?"exercise":subject))
          return status(target.set?"This check-in is for the last set. Give set feedback or say skip. Nothing was saved.":
            "This check-in is for the overall exercise. Give exercise feedback or say skip. Nothing was saved.");
      }
      const pending=session.pending;
      if(target.type==="confirmation"&&target.standardSetVoice&&pending?.kind==="set"&&
         (RWGuided.parse(text).type==="cancel"||skipFeedbackReply(text))){
        // This is a write review, not a feedback prompt. End the review
        // itself so a later "confirm" cannot approve a canceled set.
        session.pending=null;
        if(session.interruptedSetReview?.pending===pending)delete session.interruptedSetReview;
        endPrompt(target,false);
        render();
        return status("Set review canceled. Nothing was saved.",true);
      }
      if(target.type==="confirmation"&&pending&&RWGuided.parse(text).type==="cancel"){
        const timer=target.timerConfirmation===pending&&timerEdit(pending.command?.type);
        const finish=target.finishConfirmation===pending;
        if(timer||finish){
          const message=finish?"Workout finish canceled. Nothing was saved.":
            pending.timerReviewVisible?.()===true?"Timer change canceled. The timer is unchanged.":
              "That timer review expired. No timer was changed.";
          session.pending=null;
          endPrompt(target,false);
          status(message);
          render();
          return;
        }
      }
      if (skipFeedbackReply(text)) {
        if(!target.set&&unsavedExerciseFeedback(target.exercise))
          return status("Open the exercise feedback editor in Plan to review or explicitly discard your unsaved answer.");
        discardSetFeedback(target.exercise,target.set);
        const handoff=target.cardioHandoff?.();
        status("Feedback skipped."+(handoff?" "+handoff:""));
        // Say and show that the skip was heard, like a saved answer (owner report 2026-12-22: skips had no confirmation).
        feedbackConfirmed("Feedback skipped.");
        if(!handoff)void announceRoutineReceipt("Feedback skipped.","Feedback skipped.","Feedback skipped.",{phoneVoice:true});
        const advance=spokenSkip&&target.finalSetFollowUp;
        endPrompt(target,!advance);
        if(handoff&&target.steadyHandoff)void speakSteadyHandoff(target);
        if(advance)void advance({textOnly:false});
        return;
      }
      if (target.type === "confirmation") {
        const decision = RWGuided.parse(text);
        endPrompt(target);
        if (decision.type === "confirm"){
          if(needsExactInterruptedApproval(decision))return status(interruptedApprovalHint,true);
          return confirm(false,null,nativeReview&&/^confirm[.!]?$/i.test(text.trim()));
        }
        if (decision.type === "cancel") { session.pending = null; render(); return say("Canceled.",true); }
        return status("I didn’t hear confirm or cancel. Use the buttons or check in again.");
      }
      const cardioEarlyNote = effortScope(target) === "cardio-exercise" &&
        window.RWCoachActions?.automaticCardioEarlyReply?.(text) === true;
      const bundle=RWGuided.parseEffortBundle(text), hasSides=bundle.previous||bundle.audio;
      const parsed=RWGuided.parseFeedback(hasSides?bundle.effort:text);
      if(hasSides)return answerEffortBundle(bundle,parsed,target,explicit);
      const scopedReply=target.type==="effort"&&window.RWCoachActions?.automaticEffortReply?.(text,effortScope(target));
      if (!parsed.note || (!explicit && !scopedReply && !parsed.effort && !parsed.stoppedEarly && !parsed.actualMinutes && !/^(?:i |(?:it|that|the set|the exercise|this set) felt |my )/i.test(parsed.note))) {
        // Heard but not understood: say so out loud (it used to be screen text only, so it sounded like nothing happened).
        const unclear="Nothing was saved. Say how it felt, tell me why you stopped, or say skip.";
        status(unclear);
        native({type:"haptic",style:"warning"});
        return announceRoutineReceipt(unclear,"I didn’t catch how it felt. Nothing was saved.","I didn’t catch how it felt. Nothing was saved.",{phoneVoice:true});
      }
      if (await persistPromptAnswer(target,parsed.note,cardioEarlyNote ? {cardioEarlyNote:true} : undefined)) {
        if (prompted !== target) return;
        feedbackConfirmed("Feedback saved.");
        endPrompt(target,!target.finalSetFollowUp);
        render();
        const location = target.set ? target.exercise.name + ", set " + setNumber(target.exercise,target.exercise.sets.indexOf(target.set)) : target.exercise.name;
        const receipt = cardioEarlyNote ? `Saved your early-stop note for ${location}. Logged time stayed the same.`
          : (target.set ? "Saved feedback for " : "I saved how that felt for ") + location + ".";
        // Keep safety guidance visible without sending the athlete's health
        // or exercise details to speech synthesis. The only cloud-voice
        // receipt is an already downloaded, non-personal clip.
        const line = "Feedback saved.";
        const pain = parsed.effort === "pain";
        const caution = "Stop the movement if it hurts.";
        if (session.localTurn && !pain) session.localTurn.spokenReceipt = line;
        const handoff=!pain&&target.cardioHandoff?.();
        if(handoff&&target.steadyHandoff){
          status(receipt+" "+handoff);
          return speakSteadyHandoff(target);
        }
        const fullReceipt=pain ? receipt+" "+caution : receipt+(handoff?" "+handoff:"");
        const installedReceipt=pain ? line+" "+caution : line;
        const announce=target.set&&!session.localTurn
          ? announceExactGuidedFeedback(fullReceipt,line,installedReceipt,target)
          : announceRoutineReceipt(fullReceipt,line,installedReceipt,{phoneVoice:true});
        if(!target.finalSetFollowUp||pain)return announce;
        await announce;
        void target.finalSetFollowUp({textOnly:!!session?.localTurn});
        return;
      }
    }
    async function answerEffortBundle(bundle,parsed,target,explicit){
      const scope=session,workout=state().ACTIVE;
      const hasEffort=!!parsed.note&&(explicit||!!parsed.effort||parsed.stoppedEarly||parsed.actualMinutes);
      let failure;
      const saved=hasEffort?await persistPromptAnswer(target,parsed.note,undefined,undefined,reason=>{failure=reason;}):false;
      if(session!==scope||state().ACTIVE!==workout)return;
      const advance=saved&&prompted===target&&target.finalSetFollowUp;
      if(saved&&prompted===target){endPrompt(target,!advance);render();}
      const lines=[saved?(target.set?`Saved feedback for set ${setNumber(target.exercise,target.exercise.sets.indexOf(target.set))}.`:"Saved exercise feedback."):
        failure==="unverified"?(target.set?"I couldn’t verify whether that set feedback saved. Check the set in Plan before trying again.":
          "I couldn’t verify whether that exercise feedback saved. Check the exercise in Plan before trying again."):
        failure==="busy"?"Feedback is still saving. Check Plan before trying again.":
        hasEffort?(target.set?"Your set feedback wasn’t saved. Check Plan before trying again.":
          "Your exercise feedback wasn’t saved. Check Plan before trying again."):"The set check-in is still waiting for how it felt."];
      if(parsed.effort==="pain")lines.push("Stop that movement if it hurts.");
      else if(saved&&parsed.effort==="easy"){
        const next=currentSet(), prior=target.set, exercise=target.exercise;
        const reps=Number(String(exercise.target?.reps||"").match(/^\d+/)?.[0]);
        const supported=next?.e===exercise&&prior&&reps>0&&Number(prior.r)>=reps&&
          supportsIncrease?.(exercise,prior,workout)&&!parsed.stoppedEarly;
        const proposal=supported&&RWGuided.loadProposal(prior,true,null,api.stepFor?.(exercise.exId,prior.u));
        if(proposal&&!RWGuided.exceedsEquipmentLoadLimit(exercise,proposal.weight,proposal.unit))
          lines.push(`A small increase to ${proposal.weight} ${proposal.unit} could fit the remaining sets. I haven’t changed the weight.`);
        else lines.push("I’d keep the remaining weight for now. There isn’t enough comparable evidence to raise it safely.");
      }
      if(bundle.previous){
        const prior=target.set,si=target.exercise.sets.indexOf(prior),unit=prior?.u||state().S.settings.units;
        const value=previousLoad?.(target.exercise,Math.max(si,0),unit);
        lines.push(Number(value)>0?`The Previous column in Plan shows your comparable load: ${value} ${unit}.`:
          "Plan already has a Previous column. I don’t see a comparable weight for this set yet.");
      }
      if(bundle.audio){
        const key=JSON.stringify([workout?.id,target.exercise?.uid,target.set?.id||null]);
        const reported=scope.reportedAudioCheckIns||=new Set();
        const recorded=reported.has(key)||await noteReportedCoachCutoff?.();
        if(recorded)reported.add(key);
        if(session!==scope||state().ACTIVE!==workout)return;
        lines.push(recorded?"I noted the voice cutoff on this device.":"I couldn’t save a local audio note. Your workout is still open.");
      }
      const handoff=saved&&parsed.effort!=="pain"&&target.cardioHandoff?.();
      if(handoff)lines.push(handoff);
      // Avoid sending an athlete's private measurement, diagnosis, or note to
      // speech synthesis. The written receipt reports each outcome separately.
      status(lines.join(" "),failure==="unverified");
      if(handoff&&target.steadyHandoff)void speakSteadyHandoff(target);
      if(scope.localTurn){scope.localTurn.quiet=true;scope.localTurn.spokenReceipt=null;}
      if(parsed.effort!=="pain"&&advance)void advance({textOnly:true});
    }
    async function persistPromptAnswer(target,value,options,retainFailedAnswer,onFailure) {
      const set = target.type === "effort" ? target.set : null, loggedAt=set?.at;
      const exercise=target.type==="effort"&&!set?target.exercise:null;
      const overallKey=exercise&&validPromptTarget(target)?exerciseFeedbackDraftKey(exercise):null;
      if(overallKey&&(exerciseFeedbackDrafts.has(overallKey)||pendingExerciseWrites.has(overallKey))){
        onFailure?.("unverified");
        status("Review or discard your unsaved exercise answer in the Plan feedback editor.");
        return false;
      }
      const overallDraft=overallKey?{note:value.slice(0,400)}:null;
      if(overallDraft){
        pendingExerciseWrites.set(overallKey,overallDraft);
        syncExerciseFeedbackDrafts();
      }
      const key = set && validPromptTarget(target) ? setFeedbackDraftKey(target.exercise,set) : null;
      if(key&&pendingFeedbackWrites.has(key)){
        onFailure?.("busy");
        status("That exact set feedback is still saving. Check Plan before trying again.");
        return false;
      }
      const staged = key ? {note:value.slice(0,400)} : null;
      if (staged) {
        pendingFeedbackWrites.set(key,staged);
        syncSetFeedbackDrafts();
      }
      let result;
      try {
        result = await savePromptAnswer(target,value,set?{...options,verifyReviewedSet:true}:
          target.completedOnly?{...options,preserveRecordedCardioTime:true}:options);
      }
      catch { result = {ok:false,reason:(set||options?.spokenHeartRate===true)?"unverified":"storage"}; }
      if(!result.ok)onFailure?.(result.reason);
      if(overallDraft&&pendingExerciseWrites.get(overallKey)===overallDraft){
        pendingExerciseWrites.delete(overallKey);
        if(!result.ok&&["storage","busy","unverified"].includes(result.reason)&&validPromptTarget(target)&&
           exerciseFeedbackDraftKey(exercise)===overallKey)exerciseFeedbackDrafts.set(overallKey,overallDraft.note);
        syncExerciseFeedbackDrafts();
        refreshSetFeedbackDrafts?.();
      }
      if (staged && pendingFeedbackWrites.get(key)===staged) pendingFeedbackWrites.delete(key);
      if (result.ok) {
        if (key) {
          setFeedbackDrafts.delete(key);
          setFeedbackDrafts.delete(setFeedbackDraftKey(target.exercise,set,true));
        }
        if (staged) syncSetFeedbackDrafts();
        if (set) {
          if (prompted?.set === set) delete prompted.retryText;
          refreshSetFeedbackDrafts?.();
        }
        return true;
      }
      // Only a still-valid exact set gets a retry. A stale write cannot be
      // promoted into a draft; an interruption is filtered against disk on reload.
      if (staged && ["storage","busy"].includes(result.reason) && set.at===loggedAt && validPromptTarget(target)) {
        setFeedbackDrafts.set(key,staged.note);
        refreshSetFeedbackDrafts?.();
      }
      if (staged) syncSetFeedbackDrafts();
      if(target.type==="heartRate"&&options?.spokenHeartRate===true&&result.reason==="unverified"){
        const heartKey=heartRowKey(target.workout,target.exercise,target.set), origin=options.spokenHeartRateDraft;
        const ownsDraft=!!origin&&pendingHeartRateDrafts.get(heartKey)===origin;
        if(ownsDraft)dropHeartDraft(heartKey);
        if((!origin||ownsDraft)&&prompted===target){
          clearPrompt();
          status("I couldn’t verify whether your heart rate saved. Check the round in Plan before logging it again.",true);
          render();
        }
        return false;
      }
      if (retainFailedAnswer?.(result.reason)) return false;
      if (prompted !== target) return false;
      if(overallKey&&exerciseFeedbackDrafts.has(overallKey)){
        status(result.reason==="unverified"?
          "I couldn’t confirm your exercise feedback was saved. Open the exercise feedback editor in Plan to check it.":
          "Couldn’t save your exercise feedback. Open the exercise feedback editor in Plan to review or discard it.");
        return false;
      }
      if(set&&result.reason==="unverified"){
        clearPrompt();
        const message="I couldn’t verify whether that set feedback saved. Check the set in Plan before trying again.";
        status(message,true);
        if(target.selectedVoiceAsked&&!session.localTurn)void playSelectedFeedbackReceipt(target,RWGuided.feedbackCheckCue,message);
        return false;
      }
      if (result.reason === "changed") {
        clearPrompt();
        status("The workout changed. Your answer wasn’t saved. Reload before trying again.");
      } else {
        const retry = result.reason === "busy" ? "Coach is saving another update." : "Couldn’t save your feedback.";
        if (!session.localTurn && target.type === "effort" && currentPrompt(target)) {
          target.retryText = value.slice(0,400);
          const message=retry+" Open Type check-in to review or retry your answer.";
          status(message,true);
          if(set&&target.selectedVoiceAsked)void playSelectedFeedbackReceipt(target,RWGuided.feedbackCheckCue,message);
        } else status(retry + " Try again.");
      }
      return false;
    }
    // Same-tab draft only; persist no transcript, timer object, or workout data.
    const heartRateDrafts=new Map(), pendingHeartRateDrafts=new Map(), heartRateDraftMaxAge=2*60*60*1000, heartRateDraftLimit=16;
    const heartRateDraftStorage="beyondrep.interval-heart-rate-retry.v1";
    let loadedHeartDrafts=false;
    const validIntervalClockId=value=>typeof value==="string"&&/^[A-Za-z0-9_-]{8,80}$/.test(value);
    const heartDraftEffort=exercise=>/\bbrisk\b/i.test(exercise?.target?.reps)?"brisk":"";
    function saveHeartDrafts(){
      try{
        const entries=[...new Map([...heartRateDrafts,...pendingHeartRateDrafts]).values()]
          .sort((a,b)=>a.captured-b.captured).slice(-heartRateDraftLimit);
        if(!entries.length)window.sessionStorage.removeItem(heartRateDraftStorage);
        else window.sessionStorage.setItem(heartRateDraftStorage,JSON.stringify(entries.map(({clock,key,...fields})=>fields)));
      }catch{}
    }
    function loadHeartDrafts(){
      if(loadedHeartDrafts||!state().ACTIVE)return;
      loadedHeartDrafts=true;
      try {
        const raw=window.sessionStorage.getItem(heartRateDraftStorage);
        if(!raw||raw.length>20000)return;
        const entries=JSON.parse(raw);
        if(!Array.isArray(entries))return;
        const identifier=id=>typeof id==="string"&&id.length>0&&id.length<=160;
        for(const entry of entries.slice(-heartRateDraftLimit)){
          if(!entry||!["workoutId","exerciseId","exId","setId"].every(k=>identifier(entry[k]))||
             !["bpm","captured","started","row","round","deadline","work","recovery"].every(k=>Number.isSafeInteger(entry[k]))||
             entry.bpm<1||entry.bpm>300||entry.started<=0||entry.captured<entry.started||entry.deadline<=entry.captured||
             entry.row<0||entry.round<0||entry.work<=0||entry.recovery<=0||!["","brisk"].includes(entry.effort)||
             (Object.hasOwn(entry,"clockId")&&!validIntervalClockId(entry.clockId)))continue;
          const {bpm,captured,started,row,round,deadline,work,recovery,effort,workoutId,exerciseId,exId,setId,clockId}=entry;
          const key=JSON.stringify([workoutId,started,exerciseId,exId,setId]);
          heartRateDrafts.set(key,{key,bpm,captured,started,row,round,deadline,work,recovery,effort,workoutId,exerciseId,exId,setId,
            ...(clockId?{clockId}:{})});
        }
      }catch{}
    }
    function dropHeartDraft(key){
      const retired=pendingHeartRateDrafts.delete(key);
      if(heartRateDrafts.delete(key)||retired)saveHeartDrafts();
    }
    const heartRowKey=(workout,exercise,set)=>manualGuidanceKey(workout)&&exercise?.uid&&exercise?.exId&&set?.id
      ? JSON.stringify([workout.id,workout.start,exercise.uid,exercise.exId,set.id]):null;
    function exactHeartDraftRow(draft,workout){
      if(workout?.id!==draft.workoutId||workout.start!==draft.started)return null;
      const matches=workout.exercises?.filter(e=>e.uid===draft.exerciseId);
      const exercise=matches?.length===1?matches[0]:null;
      if(exercise?.exId!==draft.exId||exercise.kind!=="cardio"||exercise.skipped)return null;
      const set=exercise.sets?.[draft.row];
      if(set?.id!==draft.setId||set.hr||exercise.sets.filter(z=>z.id===draft.setId).length!==1)return null;
      return {exercise,set};
    }
    function sameHeartDraftRecovery(draft,workout,interval,exercise){
      if(!interval||workout.interval!==interval||interval.phase!=="recovery"||
         interval.exercise!==draft.exerciseId||interval.exId!==draft.exId||interval.index!==draft.round||
         interval.sets?.[draft.round]!==draft.setId||interval.work!==draft.work||interval.recovery!==draft.recovery||
         heartDraftEffort(exercise)!==draft.effort)return false;
      if(!draft.clockId)return !Object.hasOwn(interval,"clockId")&&(!draft.clock||interval===draft.clock)&&
        interval.end===draft.deadline&&!Object.hasOwn(interval,"pausedMs");
      if(interval.clockId!==draft.clockId)return false;
      // A lawful pause freezes the current recovery; resume can only move its
      // deadline forward. Neither permits a replacement timer or changed round.
      return interval.end===0
        ? Number.isInteger(interval.pausedMs)&&interval.pausedMs>0&&interval.pausedMs<=draft.recovery*1000
        : Number.isSafeInteger(interval.end)&&interval.end>=draft.deadline&&!Object.hasOwn(interval,"pausedMs");
    }
    const completedHeartDraft=(draft,set)=>set.done===true&&set.interval?.work===draft.work&&
      set.interval.recovery===draft.recovery&&(set.interval.effort??"")===draft.effort&&
      (draft.clockId
        ? set.intervalClockId===draft.clockId&&set.intervalClockRound===draft.round&&
          Number.isSafeInteger(set.at)&&set.at>=draft.captured
        : !Object.hasOwn(set,"intervalClockId")&&!Object.hasOwn(set,"intervalClockRound")&&set.at===draft.deadline);
    function pruneHeartRateDrafts(){
      loadHeartDrafts();
      if(!heartRateDrafts.size&&!pendingHeartRateDrafts.size)return;
      const workout=state().ACTIVE, now=Date.now();
      let changed=false;
      for(const entries of [heartRateDrafts,pendingHeartRateDrafts]){
        for(const [key,draft] of entries){
          const row=exactHeartDraftRow(draft,workout);
          if(!row||now<draft.captured||now-draft.captured>=heartRateDraftMaxAge||
             !(completedHeartDraft(draft,row.set)||!row.set.done&&sameHeartDraftRecovery(draft,workout,workout.interval,row.exercise)))
            changed=entries.delete(key)||changed;
        }
      }
      if(changed)saveHeartDrafts();
    }
    function exactCompletedHeartDraft(workout,exercise,set){
      pruneHeartRateDrafts();
      if(state().ACTIVE!==workout)return null;
      const draft=heartRateDrafts.get(heartRowKey(workout,exercise,set));
      const row=draft&&exactHeartDraftRow(draft,workout);
      return row&&row.exercise===exercise&&row.set===set&&completedHeartDraft(draft,set)?draft:null;
    }
    const unsavedIntervalHeartRate=(workout,exercise,set)=>exactCompletedHeartDraft(workout,exercise,set)?.bpm??null;
    function hasCurrentIntervalHeartDraft(workout,timer,exercise,set){
      if(workout!==state().ACTIVE)return false;
      loadHeartDrafts();
      const key=heartRowKey(workout,exercise,set), now=Date.now();
      return [pendingHeartRateDrafts.get(key),heartRateDrafts.get(key)].some(draft=>draft&&
        now>=draft.captured&&now-draft.captured<heartRateDraftMaxAge&&exactHeartDraftRow(draft,workout)?.set===set&&
        sameHeartDraftRecovery(draft,workout,timer,exercise));
    }
    function captureHeartDraft(target,bpm){
      const {workout,exercise,set}=target, clock=workout?.interval;
      const key=heartRowKey(workout,exercise,set), captured=Date.now();
      if(!key||!clock||set.done||!Number.isInteger(clock.index)||!Number.isSafeInteger(clock.end)||clock.end<=captured||
         !Number.isInteger(clock.work)||clock.work<=0||!Number.isInteger(clock.recovery)||clock.recovery<=0||
         (Object.hasOwn(clock,"clockId")&&!validIntervalClockId(clock.clockId)))return null;
      const draft={key,bpm,captured,clock,workoutId:workout.id,started:workout.start,exerciseId:exercise.uid,
        exId:exercise.exId,setId:set.id,row:exercise.sets.indexOf(set),round:clock.index,deadline:clock.end,
        work:clock.work,recovery:clock.recovery,effort:heartDraftEffort(exercise),...(clock.clockId?{clockId:clock.clockId}:{})};
      return exactHeartDraftRow(draft,workout)?.set===set&&sameHeartDraftRecovery(draft,workout,clock,exercise)?draft:null;
    }
    // An interruption revokes the old microphone. Keep only an in-memory
    // exact target for a new deliberate Guided check-in in this recovery.
    function captureInterruptedRecoveryBpm(){
      const scope=session, target=prompted, visit=routeEpoch, epoch=privateReviewEpoch, peer=remainingPeerEpoch;
      const listening=scope?.listening, {ACTIVE:workout}=state(), clock=workout?.interval;
      if(api.interruptedRecoveryBpmWriter!==true||!currentPrompt(target)||target.type!=="heartRate"||
         listening?.prompt!==target||target.mixedBpmCapture!==listening.id||target.set?.hrSource||!clock||
         window.location?.hash!=="#train"||!heartRateOn()||micMuted())return null;
      const proof=captureHeartDraft(target);
      if(!proof||hasCurrentIntervalHeartDraft(workout,clock,target.exercise,target.set))return null;
      const until=Math.min(proof.deadline,Date.now()+25000);
      const valid=()=>scope===session&&state().ACTIVE===workout&&workout.interval===clock&&
        routeEpoch===visit&&privateReviewEpoch===epoch&&remainingPeerEpoch===peer&&
        window.location?.hash==="#train"&&!document.hidden&&available()&&heartRateOn()&&!micMuted()&&
        state().S.settings.guideHeartRate===true&&state().S.settings.guideSpoken===true&&
        !scope.pending&&!scope.localTurn&&!scope.conversation&&!scope.applying&&
        !document.querySelector('#sheet,dialog[open],[role="dialog"][aria-modal="true"]')&&
        target.valid()&&!target.set.hrSource&&clock.end===proof.deadline&&Date.now()<until&&
        exactHeartDraftRow(proof,workout)?.set===target.set&&sameHeartDraftRecovery(proof,workout,clock,target.exercise);
      return {target,valid};
    }
    function retainHeartDraft(draft,reason,target){
      if(!["storage","busy","unverified"].includes(reason))return false;
      pruneHeartRateDrafts();
      const workout=state().ACTIVE, row=exactHeartDraftRow(draft,workout);
      if(!row||Date.now()<draft.captured||Date.now()-draft.captured>=heartRateDraftMaxAge||
         !(completedHeartDraft(draft,row.set)||!row.set.done&&sameHeartDraftRecovery(draft,workout,workout.interval,row.exercise)))return false;
      heartRateDrafts.delete(draft.key);
      heartRateDrafts.set(draft.key,draft);
      while(heartRateDrafts.size>heartRateDraftLimit)heartRateDrafts.delete(heartRateDrafts.keys().next().value);
      if(currentPrompt(target))status("Your heart rate wasn’t saved. After this round, open its heart-rate editor to review the unsaved reading.");
      return true;
    }
    function captureMixedRecoveryBpmReceipt(target) {
      const scope=session, workout=target.workout, clock=workout?.interval, set=target.set, exercise=target.exercise;
      const heard=listenId, visit=routeEpoch, review=privateReviewEpoch, peer=remainingPeerEpoch;
      if(target.mixedBpmCapture!==heard||clock?.phase!=="recovery"||clock.sets?.[clock.index]!==set?.id||
         !Number.isFinite(clock.end)||clock.end-Date.now()<9000)return null;
      const deadline=clock.end, index=clock.index;
      return async (value,receipt)=>{
        const synth=window.speechSynthesis, until=Date.now()+3500;
        let controller;
        const current=()=>session===scope&&state().ACTIVE===workout&&workout.interval===clock&&
          clock.phase==="recovery"&&clock.index===index&&clock.end===deadline&&deadline-Date.now()>=6000&&
          Date.now()<until&&clock.sets?.[index]===set.id&&workout.exercises.includes(exercise)&&
          exercise.sets.includes(set)&&!exercise.skipped&&set.hr===value&&scope.status===receipt&&
          listenId===heard&&routeEpoch===visit&&privateReviewEpoch===review&&remainingPeerEpoch===peer&&
          window.location?.hash==="#train"&&!document.hidden&&!micMuted()&&!scope.quiet&&
          scope.spoken&&state().S.settings.guideSpoken===true&&restPhoneReadbackEnabled()&&automaticEffortPhoneAllowed()&&
          !scope.listening&&!scope.pending&&!scope.applying&&!scope.localTurn&&!scope.conversation&&!currentPrompt()&&
          (!request||request===controller)&&(!audio||audio.paused)&&api.restHandoffAudioReady?.()===true&&
          !document.querySelector('#sheet,dialog[open],[role="dialog"][aria-modal="true"]');
        if(!synth||synth.pending||synth.speaking||!current())return;
        // Never read the measured rate out loud or start another capture.
        controller=request=new AbortController();
        const watch=setInterval(()=>{if(!current())controller.abort();},100);
        try{await speakOnDevice("Heart rate saved.",controller.signal,scope.style,true);}
        finally{clearInterval(watch);if(request===controller)request=null;}
      };
    }
    async function logHeartRate(text, target, nativeAnswer = false) {
      if (!currentPrompt(target) || target.type !== "heartRate") return;
      pruneHeartRateDrafts();
      const key=heartRowKey(target.workout,target.exercise,target.set);
      if (/^\s*(?:skip|no reading|don['’]t know)[.!?]?\s*$/i.test(text)) {
        dropHeartDraft(key);
        status("Heart rate skipped.");
        endPrompt(target);
        return;
      }
      const bpm = RWGuided.parseHeartRate(text);
      if (!bpm) return status("Heart rate wasn’t saved. Say your heart rate as a number, or say skip.");
      const value = String(bpm), draft=nativeAnswer?captureHeartDraft(target,bpm):null;
      const mixedReceipt=nativeAnswer?captureMixedRecoveryBpmReceipt(target):null;
      if(draft){
        pendingHeartRateDrafts.delete(key);
        pendingHeartRateDrafts.set(key,draft);
        while(pendingHeartRateDrafts.size>heartRateDraftLimit)pendingHeartRateDrafts.delete(pendingHeartRateDrafts.keys().next().value);
        // A same-tab reload can interrupt the outstanding write before the
        // result arrives. This private proof is not a workout receipt.
        saveHeartDrafts();
      }
      const saved=await persistPromptAnswer(target,value,nativeAnswer?{spokenHeartRate:true,spokenHeartRateDraft:draft}:undefined,draft?reason=>
        pendingHeartRateDrafts.get(key)===draft&&retainHeartDraft(draft,reason,target):undefined);
      if(!saved){
        if(draft&&pendingHeartRateDrafts.get(key)===draft){
          pendingHeartRateDrafts.delete(key);
          saveHeartDrafts();
        }
        return;
      }
      dropHeartDraft(key);
      if (prompted === target) {
        const receipt=`Saved ${bpm} bpm.`;
        status(receipt);
        endPrompt(target);
        // Keep the number on screen. Play a generic receipt only after the
        // exact row was saved, without interrupting another timer or cue.
        const synth=window.speechSynthesis;
        if(nativeAnswer&&session&&!session.pending&&!session.listening&&!request&&
           state().S.settings.guideSpoken===true&&!micMuted()&&!synth?.speaking&&!synth?.pending&&
           (!audio||audio.paused)&&optionalWorkoutCueAudioReady?.()===true){
          if(cachedSelectedEffort("Feedback saved.",session))
            void say(receipt,false,false,false,"Feedback saved.",true,true);
          else if(restPhoneReadbackEnabled())
            void say(receipt,false,false,true,"Heart rate saved.");
        }else if(mixedReceipt&&optionalWorkoutCueAudioReady?.()===false){
          void mixedReceipt(value,receipt);
        }
      }
      if (state().ACTIVE === target.workout) {
        const ei = target.workout.exercises.indexOf(target.exercise), si = target.exercise.sets.indexOf(target.set);
        const input = document.querySelector(`input[data-in="hr"][data-ei="${ei}"][data-si="${si}"]`);
        if (input && target.set.hr === value) input.value = value;
      }
      render();
      return true;
    }
    function describe(n) {
      if (!n) return guidedSetIssue?.()||"All planned sets are logged.";
      const {e, si} = n, z = e.sets[si];
      if (e.kind === "cardio") return `Next up, ${e.name}.${e.target?.reps ? " Target: " + e.target.reps + "." : ""}`;
      const cap=RWGuided.equipmentLoadLimit(e), overCap=cap&&RWGuided.exceedsEquipmentLoadLimit(e,z.w,z.u);
      const isWarmup=z.t==="w";
      const label=isWarmup?`warm-up set ${e.sets.slice(0,si+1).filter(row=>row.t==="w").length}`:`set ${setNumber(e,si)}`;
      if(overCap)return `Next up, ${e.name}, ${label}. The entered target exceeds today’s equipment limit of ${cap.weight} ${cap.unit}. Review it first.`;
      if(e.kind==="strength"&&e.timed===true||builtInTimedHold?.(e,z)===true)
        return `Next up, ${e.name}, ${label}. ${RWGuided.describeTimedStrengthTarget(e.target)}`;
      if(isWarmup){
        const reps=z.r!=null&&/^[1-9]\d*$/.test(String(z.r))?" Aim for "+z.r+" reps.":"";
        const weight=z.w!=null&&/^\d+(?:\.\d+)?$/.test(String(z.w))&&["kg","lb"].includes(z.u)
          ?" Load "+z.w+" "+(z.u==="kg"?"kilograms":"pounds")+".":"";
        return `Next up, ${e.name}, ${label}.${reps}${weight}`;
      }
      return `Next up, ${e.name}, set ${setNumber(e, si)}.${z.r || e.target?.reps ? " Aim for " + (z.r || e.target.reps) + " reps." : ""}${z.w != null && z.w !== "" ? (e.assisted ? " Assistance: " : " Load ") + z.w + " " + (z.u === "kg" ? "kilograms" : "pounds") + "." : ""}`;
    }
    const phaseCue = next => {
      const {ACTIVE,S}=state();
      return window.RWWorkoutPhases?.nextGuidedCue(ACTIVE,next,Date.now(),{offerGeneral:S.settings.guidedWarmupOffer!==false,
        canUseActivity:id=>phaseActivityFits?.(ACTIVE,id) ?? false});
    };
    function canOfferExerciseRamp() {
      const {ACTIVE}=state();
      if(!enabled()||ACTIVE.guidanceOff||ACTIVE.start!==session.workoutStart||document.hidden||
         !Number.isFinite(ACTIVE.start)||ACTIVE.start<=0||resting()||ACTIVE.restPausedMs>0||ACTIVE.restEnd>Date.now()||
         ACTIVE.phaseTimer||ACTIVE.interval||ACTIVE.outdoorRun||session.pending||session.stationChoice||session.applying||
         session.listening||session.conversation||currentPrompt()||typedPortionLease||
         typeof window.RWWorkoutPhases?.nextGuidedCue!=="function")return false;
      const next=currentSet(), e=next?.e, row=e?.sets?.[next?.si];
      return !!(e&&ACTIVE.exercises.includes(e)&&!e.skipped&&e.kind==="strength"&&!e.group&&!e.assisted&&
        !e.timed&&!e.sides&&row?.t==="n"&&!row.done&&!row.side&&!phaseCue(next));
    }
    const describeStep = next => phaseCue(next)?.message || describe(next);
    const restNoticeKind = phase => phase?.phase || (phase ? "warning" : "set");
    function capturePhaseTimerHandoff(stillOwned,deadline){
      const scope=session,workout=state().ACTIVE,timer=workout?.phaseTimer,visit=routeEpoch;
      const next=currentSet(),row=next?.e.sets[next.si],cooldown=timer?.phase==="cooldown";
      // A deferred clock tick can discover expiry after Train is reopened.
      // The timer review remains, but only this foreground visit may speak.
      if(!enabled()||scope.quiet||document.hidden||window.location?.hash!=="#train"||
         !Number.isFinite(deadline)||deadline<phaseCueVisitStarted||
         (cooldown ? !!next : timer?.phase!=="warmup"||!next||!row))return null;
      const agrees=()=>{
        const live=currentSet(),t=Date.now();
        return enabled()&&session===scope&&state().ACTIVE===workout&&workout.phaseTimer===timer&&
          !workout.interval&&!workout.outdoorRun&&!resting()&&routeEpoch===visit&&deadline>=phaseCueVisitStarted&&
          window.location?.hash==="#train"&&!document.hidden&&t>=deadline&&t-deadline<7000&&
          stillOwned()&&!scope.quiet&&(cooldown ? !live : live?.e===next.e&&live?.e?.sets[live.si]===row);
      };
      const prefix="Warm-up timer’s up. ";
      const libraryName=next&&(api.cueExerciseName?.(next.e)||"your next exercise");
      const local=cooldown?"Cool-down timer’s up. Review your time when you’re ready to finish.":prefix+"Next, "+libraryName+".";
      const exact=cooldown?local:prefix+describe(next);
      const selectedKey=clipKey(local,scope);
      const mixLease=api.captureDeviceVoiceOverLocalMusic?.();
      const musicAtExpiry=api.workoutMusicObservedPlaying?.()===true;
      let consumed=false;
      return ({musicProtected=false}={})=>{
        if(consumed)return;
        consumed=true;
        if(!agrees()||scope.conversation||scope.pending||currentPrompt()||scope.listening)return;
        status(exact,true);
        const synth=window.speechSynthesis;
        const audioAllowed=()=>agrees()&&scope.spoken&&state().S.settings.guideSpoken===true&&
          Date.now()>=nativeRoutineCueUntil&&(!request||request===finishedRoutineSay)&&!scope.conversation&&!scope.pending&&!scope.applying&&!scope.listening&&!scope.localTurn&&!currentPrompt()&&
          !document.querySelector('#sheet,dialog[open],[role="dialog"][aria-modal="true"]')&&
          api.warmupHandoffAudioReady?.()===true&&(!audio||audio.paused);
        if(!audioAllowed()||naturalRestHandoffAudio||steadyHandoffAudio||synth?.speaking||synth?.pending)return;
        const selectedAllowed=()=>selectedEffortCacheAllowed(scope)&&clipKey(local,scope)===selectedKey;
        // The cool-down cue doesn't add automatic provider requests.
        const lookupAllowed=()=>!musicProtected&&!cooldown&&selectedAllowed()&&preloadAllowed();
        const selected=!musicProtected&&selectedAllowed()&&clipCache.get(selectedKey);
        // No extra synthesis call just because a timer expired. The coach's
        // selected audio is used only if already cached; installed speech
        // requires an explicit routine-readback setting.
        const localAllowed=()=>{
          const {voiceEngine,settings}=state().S;
          const optedIn=restPhoneReadbackEnabled()||voiceEngine==="device"&&settings.deviceVoiceFallback!==false;
          // A successful Web Audio chime says nothing about whether an
          // installed voice may take the output route. Only a still-playing
          // same-file lease and explicitly selected Device voice can mix.
          const music=musicProtected||musicAtExpiry||api.workoutMusicObservedPlaying?.()===true;
          return optedIn&&(!music||voiceEngine==="device"&&typeof mixLease==="function"&&mixLease());
        };
        // A written cue still advances when we suppress the chime. Audible
        // mixing here requires the explicit Device voice and the same track.
        const stillMixing=()=>!musicProtected||typeof mixLease==="function"&&mixLease();
        if(!stillMixing()||!selected&&!lookupAllowed()&&!localAllowed())return;
        const controller=naturalRestHandoffAudio=new AbortController();
        const ready=()=>audioAllowed()&&stillMixing()&&!controller.signal.aborted;
        const selectedReady=()=>ready()&&selectedAllowed();
        let usingLocal=false;
        const watchdog=setInterval(()=>{if(!ready()||usingLocal&&!localAllowed())controller.abort();},100);
        void (async()=>{
          try{
            if(!ready())return;
            if(selected&&selectedReady()){
              await (playRestWorkoutClip||playWorkoutPrompt)(selected,controller.signal,selectedReady);
              return;
            }
            // Don't delay an approved installed cue on a cache round trip.
            if(localAllowed()){usingLocal=true;await speakOnDevice(local,controller.signal,scope.style,true);return;}
            if(!lookupAllowed())return;
            const blob=await fetchVoice(local,scope,AbortSignal.any([controller.signal,AbortSignal.timeout(1000)]),true);
            if(blob&&selectedReady()){
              rememberClip(selectedKey,blob);
              await (playRestWorkoutClip||playWorkoutPrompt)(blob,controller.signal,selectedReady);
            }
          }catch{/* Written cue remains available. */}
          finally{clearInterval(watchdog);if(naturalRestHandoffAudio===controller)naturalRestHandoffAudio=null;}
        })();
      };
    }
    function captureNaturalRestHandoff(stillOwned){
      const scope=session, visit=routeEpoch, epoch=privateReviewEpoch, workout=state().ACTIVE;
      const n=currentSet(), row=n?.e.sets[n.si], synth=window.speechSynthesis;
      const phase=phaseCue(n), phaseMessage=phase?.message;
      const strengthCue=!phase&&row&&n.e.kind==="strength"?"Rest is over. Time to get back to work.":null;
      const nextLine=phaseMessage||describe(n);
      // Standard lifting rests use one reusable audio clip, never a new
      // synthesis per exercise name or set. The exact target stays in Train.
      const line=strengthCue||(nextLine?"Rest is over. "+nextLine:null), key=clipKey(line||"",scope);
      // Same exact selected cue allowed before this change, now issued only
      // after the owned chime. Reuse exact bytes if present; at most one
      // previously permitted generation, and never fail over to the phone.
      const canGenerate=()=>optionalWorkoutCueAudioReady?.()===true&&audioReady();
      const eligibleSelected=()=>selectedEffortCacheAllowed(scope)&&clipKey(line||"",scope)===key;
      const canLookup=()=>!!strengthCue&&eligibleSelected()&&preloadAllowed();
      const selected=eligibleSelected()&&(canGenerate()||clipCache.has(key)||canLookup());
      const phoneCue=phase?.phase==="cooldown"?"Rest is over. Your optional cool-down is ready.":
        !phase&&row?(n.e.kind==="cardio"?"Rest is over. Your next exercise is ready.":"Rest is over. Time to get back to work."):null;
      const voiceAllowed=()=>selected
        ? eligibleSelected()
        // Routine command readback isn't permission to substitute the phone
        // voice for an automatic countdown transition if a Coach voice was chosen.
        : !hasChosenCoachVoice()&&!!phoneCue&&!!synth&&(restPhoneReadbackEnabled()||
          state().S.voiceEngine==="device"&&state().S.settings.deviceVoiceFallback!==false);
      const noCompetingPhaseClock=()=>{
        if(!workout?.phaseTimer)return true;
        // A naturally elapsed warm-up can still be retained for review.
        // It isn't timing anything once the athlete is resting between working sets.
        const warmup=window.RWWorkoutPhases?.timerView(workout);
        return !!strengthCue&&warmup?.phase==="warmup"&&warmup.status==="running"&&warmup.left===0;
      };
      const current=()=>{
        const live=currentSet();
        return !!line&&enabled()&&scope===session&&workout===state().ACTIVE&&stillOwned()&&
          visit===routeEpoch&&epoch===privateReviewEpoch&&window.location?.hash==="#train"&&!document.hidden&&
          !state().restEnd&&!state().restPaused&&noCompetingPhaseClock()&&!workout?.interval&&!workout?.outdoorRun&&
          !scope.quiet&&scope.spoken&&state().S.settings.guideSpoken===true&&voiceAllowed()&&!micMuted()&&
          !scope.pending&&!scope.applying&&!scope.listening&&!scope.conversation&&!scope.localTurn&&!currentPrompt()&&
          !document.querySelector('#sheet,dialog[open],[role="dialog"][aria-modal="true"]')&&
          (!audio||audio.paused)&&(api.restHandoffAudioReady?.()??optionalWorkoutCueAudioReady?.())===true&&
          live?.e===n?.e&&live?.e?.sets[live.si]===row&&phaseCue(live)?.message===phaseMessage;
      };
      if(synth?.speaking||synth?.pending||!current())return null;
      // When the alternate chime would interrupt music, reuse only the
      // explicit Device voice and a verified, unchanged in-app audio track.
      // Never open another player, ask for synthesis, or assume Apple Music
      // or other external playback will mix with the voice.
      const mixLease=!selected&&strengthCue&&api.captureDeviceVoiceOverLocalMusic?.();
      let used=false;
      return ({musicProtected=false}={})=>{
        if(used)return;
        used=true;
        const ready=()=>current()&&(!musicProtected||typeof mixLease==="function"&&mixLease());
        if(naturalRestHandoffAudio||steadyHandoffAudio||synth?.speaking||synth?.pending||!ready())return;
        const controller=naturalRestHandoffAudio=new AbortController();
        const watchdog=setInterval(()=>{if(!ready())controller.abort();},120);
        void (async()=>{
          try {
            if(!selected)await speakOnDevice(phoneCue,controller.signal,scope.style,true);
            else {
              const cached=clipCache.get(key);
              let clip=cached;
              if(!clip&&canGenerate())
                clip=await voiceBlob(line,scope,AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]));
              else if(!clip&&canLookup()){
                clip=await fetchVoice(line,scope,AbortSignal.any([controller.signal,AbortSignal.timeout(1000)]),true);
                if(clip&&current()&&!controller.signal.aborted)rememberClip(key,clip);
              }
              if(clip&&current()&&!controller.signal.aborted)
                await (playRestWorkoutClip||playWorkoutPrompt)(clip,controller.signal,current);
            }
          } catch { /* Keep the existing written target on a failed audio cue. */ }
          finally {clearInterval(watchdog);if(naturalRestHandoffAudio===controller)naturalRestHandoffAudio=null;}
        })();
      };
    }
    function nextCue(rest = false, textOnly = false) {
      if (!enabled() || session.quiet) return;
      if(state().restPaused){status("The rest timer is paused. Resume or skip it when you’re ready.");return;}
      if (session.conversation) {
        if (rest) {
          session.restCueDue = textOnly?"written":true;
          // RW-05.03: the next-set cue shows in the open Coach panel instead of waiting for it to close.
          const n = currentSet(), phase = phaseCue(n);
          session.restNotice = n || phase ? {set:targetKey(n), kind:restNoticeKind(phase), phaseMessage:phase?.message} : null;
        }
        session.conversation.refreshFeedback?.();
        return;
      }
      if (rest && prompted?.type === "effort") {
        if (!currentPrompt()) clearPrompt();
        else {
          // The countdown is independent of the answer. Do not cut off speech recognition.
          if (!session.listening) status("Rest is over. You can still answer the check-in or log the next set.");
          return;
        }
      }
      if (currentPrompt()) return;
      const n = currentSet();
      const phase = phaseCue(n);
      if (phase) return textOnly ? status(phase.message) : say(phase.message, false, true);
      if (n?.e.kind === "cardio") session.cardioAt = Date.now() + cardioGap();
      // A ramp row is shown in Train; do not make a new speech request for
      // each generated set and private load just to advance the guide.
      if (textOnly || n?.e?.sets?.[n.si]?.t==="w") return status(describe(n));
      const opening = rest && n && RWGuided.personalities.encourageAtRest(coachPrefs().frequency, session.rests++) ? RWGuided.exerciseEncouragement(session.style,session.line++,n.e,coachPrefs().adult) + " " : "";
      return say(opening + describe(n));
    }
    function afterSet(set,exercise,{skipAutomaticSetQuestion=false,suppressFallbackCue=false,receiptProof}={}) {
      if (!enabled()) return;
      delete session.deferredPrompt;
      delete session.stationChoice;
      delete session.completeSetReceipt;
      session.conversation?.refreshFeedback?.();
      const finished = exercise && exercise.sets.every(z => z.done);
      if (exercise?.kind === "cardio" && heartRateOn() && !set.hr) {
        void askHeartRate(exercise, set, () => set.done, finished ? () => exerciseDone(exercise) : undefined);
        return;
      }
      if(finished&&!session.askEachSet&&exercise&&
         (prompted?.completedOnly&&prompted.exercise===exercise||session.deferredPrompt?.completedOnly&&session.deferredPrompt.exercise===exercise))return;
      clearPrompt();
      if (finished && session.askEffort) {
        if (exercise.kind === "strength" && !session.askEachSet && (exercise.feedback?.effort || exercise.feedback?.note)) {
          // An already answered check-in must not leave the completed lift
          // as the current cue. Keep the existing rest and pain safeguards.
          if (!exercise.skipped && exercise.feedback.effort !== "pain" && !state().restEnd &&
              !session.applying && !suppressFallbackCue) void nextCue();
          return;
        }
        if(!session.askEachSet||!askFinalSetBeforeOverall(exercise,set))void exerciseDone(exercise);
        return;
      }
      if(skipAutomaticSetQuestion)return;
      if (session.askEachSet && exercise?.kind === "strength" && askSetEffort(exercise,set,receiptProof)) return;
      if(suppressFallbackCue)return;
      const filmed = cameraSet();
      if (session.askEachSet && filmed?.z === set) {
        render();
        void say(`How did that ${filmed.e.name} set feel? Too hard, about right, or too easy?`);
      } else if (!state().restEnd && !session.applying) void nextCue();
    }
    function cardioTick(now, exercise = currentSet()?.e) {
      if (!enabled() || !session.cardio || session.listening || currentPrompt() || state().restEnd || document.hidden) return;
      if (exercise?.kind !== "cardio") { session.cardioAt = null; return; }
      if (!session.cardioAt) session.cardioAt = now + cardioGap();
      if (now < session.cardioAt) return;
      session.cardioAt = now + cardioGap();
      void say(RWGuided.exerciseEncouragement(session.style, session.line++, exercise, coachPrefs().adult));
    }
    function cardioStarted(exercise, duration) {
      if (!enabled() || !session.cardio) return;
      session.cardioAt = Date.now() + cardioGap();
      const target = duration.steady ? `You have ${Number((duration.work / 60).toFixed(2))} minutes.` : `Go ${/\bbrisk\b/i.test(exercise.target?.reps) ? "at a brisk pace" : "hard"} for ${duration.work} seconds, then recover for ${duration.recovery}.`;
      return say(`${exercise.name}. ${target}`);
    }
    function beginGuidance(workout, options, silentResume = false, preload = true) {
      revokeTypedPortionLease();
      const {S} = state();
      session = {workout:workout.id, workoutStart:workout.start, style:S.voiceStyle || "motivational", voice:RWGuided.preferredVoice(S),
        ...options, completedExerciseQuestions:new WeakMap(), quiet:!!S.settings.guideQuiet, line:Math.floor(Math.random() * 6), rests:0,
        status:micMuted() ? "Coach’s microphone is muted." : "Guided Coach is ready.", history:[]};
      if(silentResume){
        if(session.quiet)status("Guided Coach resumed in quiet mode.");
        else if(workout.interval||workout.outdoorRun)status("Guided Coach resumed. Check Plan for your cardio timer.");
        else if(state().restPaused)status("Guided Coach resumed. Your rest timer is paused.");
        else if(state().restEnd>Date.now())status("Guided Coach resumed. Your rest timer is running.");
        else status(describeStep(currentSet()));
      } else if (!state().restEnd && !workout.interval) void nextCue();
      const scope = session;
      // A restored window has an empty in-memory clip cache, even though its
      // selected voice is saved. Rehydrate only the existing generic cached
      // cues after the silent resume; never play or listen here.
      if (preload && scope.spoken && !scope.quiet && (silentResume || preloadAllowed()) && typeof setTimeout === "function")
        setTimeout(() => { if (preloadScopeAllowed(scope)) void preloadRecurring(scope); }, 4000);
    }
    function autoStartEnabled() {
      const {settings} = state().S;
      // Only an explicit auto-start choice can start guidance for a new workout.
      return settings.guideAutoStart === true;
    }
    function savedGuidanceOptions(settings) {
      return {spoken:!!settings.guideSpoken, cardio:settings.guideCardio !== false,
        askEffort:settings.midWorkoutFeedback === true && settings.guideEffort === true, askEachSet:settings.midWorkoutFeedback === true && settings.guideEachSetFeedback === true, askHeartRate:!!settings.guideHeartRate,
        followUp:canListen() && !!settings.guideConfirmationMic};
    }
    function autoStart({restored=false} = {}) {
      const {ACTIVE,S} = state();
      // Restore only this manually guided workout when no auto-start choice exists.
      const manual = matchesManualGuidance(ACTIVE);
      const resumeHere = restored && manual && typeof S.settings.guideAutoStart !== "boolean";
      if (!ACTIVE || ACTIVE.guidanceOff || enabled() || (!resumeHere && !autoStartEnabled())) return;
      // Reload restores written guidance without taking audio focus or warming
      // cloud voice. A deliberate workout start still uses its normal cues.
      beginGuidance(ACTIVE, savedGuidanceOptions(S.settings), restored, !restored);
    }
    function startRequested(workout,{silent=false}={}) {
      const {ACTIVE,S} = state();
      // The caller has just verified this exact saved workout. Override the
      // automatic-start preference for this request, not the user's settings.
      if (!workout || ACTIVE!==workout || typeof workout.id!=="string" || !workout.id ||
          !Number.isFinite(workout.start) || workout.start<=0 || workout.guidanceOff || document.hidden || enabled()) return false;
      rememberManualGuidance(workout);
      if(silent)beginGuidance(workout,savedGuidanceOptions(S.settings),true,false);
      else beginGuidance(workout,savedGuidanceOptions(S.settings));
      return true;
    }
    function resume(workout,{preload=true}={}){
      const {ACTIVE,S}=state();
      if(ACTIVE!==workout||document.hidden||!offersManualResume(workout))return false;
      beginGuidance(workout,savedGuidanceOptions(S.settings),true,preload);
      render();
      return true;
    }
    function open() {
      if (!state().ACTIVE) return toast("Start a workout to use Guided Coach.");
      const {S} = state();
      const settings = sheet(`<h3>Guided Coach</h3><p>Hear the next set and rest cues. Check in from the workout or ask Siri to run a shortcut named “Workout Coach Check-in” that opens <code>repwright://coach/check-in</code>. BeyondRep opens its mic briefly for each check-in.</p>
        <p class="small mute">For a noisy gym, use headphones with a microphone close to your mouth. Check-ins use on-device dictation on the updated iPhone app. Cloud speech sends the cue text to OpenAI.</p>
        <label class="switch"><input type="checkbox" id="guideSpoken" ${(S.settings.guideSpoken ?? audioReady()) ? "checked" : ""}> Speak workout cues</label>
        ${canListen() ? '<p class="small mute">In the Coach panel, spoken feedback questions open a brief on-device listening window after the question finishes.</p>' : ""}
        <label class="switch"><input type="checkbox" id="guideCardio" ${S.settings.guideCardio !== false ? "checked" : ""}> Encourage me during cardio</label>
        <label class="switch"><input type="checkbox" id="guideEffort" ${S.settings.midWorkoutFeedback === true && S.settings.guideEffort === true ? "checked" : ""}> Ask how each completed exercise felt</label>
        <label class="switch"><input type="checkbox" id="guideEachSetFeedback" ${S.settings.midWorkoutFeedback === true && S.settings.guideEachSetFeedback === true ? "checked" : ""}> Also ask how individual lifting sets felt</label>
        <p class="small mute">Coach asks how the workout felt at the end. Turn on extra questions above only if you want them during training.</p>
        ${canListen() ? `<label class="switch"><input type="checkbox" id="guideConfirmationMic" ${S.settings.guideConfirmationMic ? "checked" : ""}> Listen briefly after Coach asks for confirmation</label>
          <p class="small mute">Opens an on-device listening window after a spoken confirmation prompt. Only confirm or cancel is accepted in that window.</p>` : ""}
        ${window.RW_NATIVE?.platform==="ios"&&window.RW_NATIVE?.coachWake===true ? `<label class="switch"><input type="checkbox" id="guideWakeSetCheckIn" ${S.settings.guideWakeSetCheckIn===true ? "checked" : ""}> Use Hey Coach for lifting set check-ins</label>
          <p class="small mute">While a lifting set is open, Hey Coach stays in your workout for logging. Tap Talk to Coach for a general conversation. This does not turn on Hey Coach or change your microphone settings.</p>` : ""}
        <label class="switch"><input type="checkbox" id="guideHeartRate" ${S.settings.guideHeartRate ? "checked" : ""}> Ask for my heart rate during cardio</label>
        <p class="small mute">${canListen() ? "After a hard interval or a completed cardio set, enter BPM or use the brief on-device listening window when voice is enabled." : "Enter BPM when Coach prompts you. Voice entry needs the iPhone app with on-device dictation."}</p>
        <p class="small mute">${audioReady() ? "Music can keep playing during spoken cues in the updated iPhone app." : "Text cues work offline. Warm-up and cool-down cues can use an installed device voice if enabled."}</p>
        <div class="row"><button class="btn pri" id="guideStart">Start guided workout</button><button class="btn" data-act="close">Cancel</button></div>`);
      const startButton = settings.querySelector("#guideStart");
      startButton.onclick = async () => {
        const A = state().ACTIVE;
        if (!A) { closeSheet(); return; }
        const options = {spoken:settings.querySelector("#guideSpoken").checked, cardio:settings.querySelector("#guideCardio").checked,
          askEffort:settings.querySelector("#guideEffort")?.checked ?? false,
          askEachSet:settings.querySelector("#guideEffort")?.checked === true && settings.querySelector("#guideEachSetFeedback")?.checked === true,
          askHeartRate:settings.querySelector("#guideHeartRate").checked,
          followUp:canListen() && !!settings.querySelector("#guideConfirmationMic")?.checked};
        startButton.disabled = true;
        if (Object.hasOwn(A,"guidanceOff") && !await enableGuidanceForWorkout(A)) {
          startButton.disabled = false;
          if (settings.isConnected) toast("Couldn’t resume guidance. Reopen the workout and try again.");
          return;
        }
        if (settings.isConnected === false || state().ACTIVE !== A) return;
        S.settings.guideHeartRate = options.askHeartRate;
        if (canListen()) S.settings.guideConfirmationMic = options.followUp;
        S.settings.midWorkoutFeedback = options.askEffort;
        S.settings.guideEffort = options.askEffort;
        S.settings.guideEachSetFeedback = options.askEachSet;
        const wakeSetCheckIn=settings.querySelector("#guideWakeSetCheckIn");
        // Leave an untouched default absent.
        if(wakeSetCheckIn&&(wakeSetCheckIn.checked||Object.hasOwn(S.settings,"guideWakeSetCheckIn")))
          S.settings.guideWakeSetCheckIn=wakeSetCheckIn.checked;
        S.settings.guideSpoken = options.spoken;
        S.settings.guideCardio = options.cardio;
        void saveState();
        closeSheet();
        rememberManualGuidance(A);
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
    function reviewStationAfterSet(workout,completedExercise) {
      if(!enabled()||document.hidden||location.hash!=="#train"||state().ACTIVE!==workout)return false;
      const candidate=previewOccupiedNextStation?.(workout,completedExercise);
      if(!candidate)return false;
      session.stationChoice={...candidate,workout,route:location.hash,expires:Date.now()+90000};
      render();return true;
    }
    function currentStationChoice() {
      const choice=session?.stationChoice;
      if(!choice||!enabled()||document.hidden||location.hash!==choice.route||Date.now()>=choice.expires||
         state().ACTIVE!==choice.workout||workoutTarget?.(choice.workout)!==choice.target)return null;
      return choice;
    }
    function stationConfirmationHint(text){
      if(session?.pending||!currentStationChoice())return null;
      const words=String(text||"").trim().toLowerCase().replaceAll("’","'");
      const intent=RWGuided.parse(words).type;
      const unscoped=/^(?:yes|yeah|yep|sure|ok|okay|do it|go ahead|apply it|save it|sounds good|no|nope|never ?mind|don't|leave it)\b/.test(words);
      if(intent!=="confirm"&&intent!=="cancel"&&!unscoped)return null;
      return "Use the occupied-station review buttons, or say ‘move the next exercise to the end’ or ‘keep the workout order.’ Nothing else changed.";
    }
    function stationChoiceMarkup() {
      const choice=currentStationChoice();
      return choice?`<section class="stack" aria-label="Review occupied station">
        <p class="small" style="margin:0">Set and feedback saved. Move ${esc(choice.name)} to the end of today’s workout? Your rest stays the same.</p>
        <div class="row"><button type="button" class="btn sm pri" data-act="guideStationMove">Move this exercise</button>
        <button type="button" class="btn sm ghost" data-act="guideStationKeep">Keep workout order</button></div>
        <p class="small mute" style="margin:0">Or tell Coach “move the next exercise to the end.”</p></section>`:"";
    }
    async function stationDecision(move) {
      const scope=session,choice=currentStationChoice();
      if(!scope||!scope.stationChoice)return false;
      if(scope.applying)return true;
      delete scope.stationChoice;
      if(!choice){
        render();toast("The workout changed. No exercise was moved.");return true;
      }
      if(!move){
        render();toast("Workout order kept.");return true;
      }
      scope.applying=true;
      let result;
      try{result=await dispatchAction({type:"defer_exercise",target:choice.target,exercise:choice.exercise});}
      catch{result={ok:false};}
      finally{scope.applying=false;}
      if(scope!==session||!enabled())return true;
      render();
      if (!result.ok) return (toast("I couldn’t move that exercise. Your logged set is unchanged."),true);
      toast(`Moved ${result.exercise} to the end of this workout.`);
      return true;
    }
    function stationPhrase(text){
      const words=String(text||"").trim().toLowerCase().replace(/[.!]+$/,"");
      if(words==="move the next exercise to the end")return "move";
      if(words==="keep the workout order")return "keep";
      return null;
    }
    function exactCompleteSetReceipt(){
      const workout=state().ACTIVE, receipt=session?.completeSetReceipt;
      if(!receipt)return null;
      const {exercise,set,exerciseUid,exerciseId,exerciseName,setId,at,load,reps,unit,effort,rir,basis}=receipt;
      if(window.location?.hash==="#train"&&enabled()&&receipt.workout===workout&&
         workout.exercises.includes(exercise)&&!exercise.skipped&&exercise.sets.includes(set)&&
         exercise.uid===exerciseUid&&exercise.exId===exerciseId&&exercise.name===exerciseName&&exercise.loadBasis===basis&&set.id===setId&&
         lastLoggedSet(workout)?.set===set&&set.done===true&&set.at===at&&set.w===load&&set.r===reps&&
         set.u===unit&&set.feedback?.effort===effort&&set.rir===rir)return receipt;
      delete session.completeSetReceipt;
      return null;
    }
    function recordCompleteSetReceipt(workout,next,review,result){
      const exercise=next.e,set=exercise.sets[next.si];
      const question=currentPrompt()?prompted:session.deferredPrompt;
      const feedback=RWGuided.setEffortFeedback(review.setEffort);
      if(!Object.hasOwn(review,"setRir")||review.setRir!==result.rirSaved||!result.feedbackSaved||
         !feedback||feedback.effort==="pain"||question?.type!=="effort"||question.set||question.exercise!==exercise||
         !validPromptTarget(question)||document.hidden||window.location?.hash!=="#train"||state().ACTIVE!==workout||
         set?.id!==review.set||set.done!==true||!Number.isFinite(set.at)||set.w!==review.values.w||
         set.r!==review.values.r||set.u!==review.values.u||set.feedback?.effort!==feedback.effort||set.rir!==result.rirSaved)return false;
      session.completeSetReceipt={workout,exercise,set,exerciseUid:exercise.uid,exerciseId:exercise.exId,exerciseName:exercise.name,setId:set.id,
        setLabel:setNumber(exercise,next.si),at:set.at,load:set.w,reps:set.r,unit:set.u,basis:exercise.loadBasis,
        effort:feedback.effort,rir:result.rirSaved};
      if(!exactCompleteSetReceipt())return false;
      render();
      return true;
    }
    function completeSetReceiptMarkup(){
      const receipt=exactCompleteSetReceipt();
      if(!receipt)return "";
      const {exerciseName,setLabel,reps,load,unit,basis,effort,rir}=receipt;
      const weight=load===""?"bodyweight":`${load} ${unit}${basis==="each"?" each":basis==="total"?" total":""}`;
      const band={easy:"Easy",right:"About right",hard:"Hard"}[effort];
      const message=`Logged ${exerciseName}, set ${setLabel}: ${reps} reps at ${weight}. Effort: ${band}. Reps in reserve: ${rir}.`;
      return `<p id="guidedCompletedSetReceipt" role="status" aria-label="Saved set receipt" class="small" style="margin:0">${esc(message)}</p>`;
    }
    function promptedSetReceiptMarkup(){
      const receipt=session?.promptedSetReceipt;
      if(!receipt)return "";
      const {workout,exercise,set,at,load,reps,unit,label,name,basis}=receipt;
      if(!currentPrompt()||prompted.type!=="effort"||prompted.set!==set||prompted.exercise!==exercise||
         state().ACTIVE!==workout||window.location?.hash!=="#train"||
         set.done!==true||set.at!==at||set.w!==load||set.r!==reps||set.u!==unit||
         exercise.name!==name||exercise.loadBasis!==basis||
         lastLoggedSet(workout)?.set!==set){
        delete session.promptedSetReceipt;
        return "";
      }
      const weight=load===""?"bodyweight":`${load} ${unit}${basis==="each"?" each":basis==="total"?" total":""}`;
      return `<p id="guidedPromptedSetReceipt" class="small" style="margin:0">${esc(`Set saved: ${name}, set ${label}, ${reps} reps at ${weight}.`)}</p>`;
    }
    async function showSavedSetAlongsidePrompt(workout,next,values){
      const scope=session, question=prompted, {e:exercise,ei,si}=next, set=exercise.sets[si];
      const visible=()=>scope===session&&window.location?.hash==="#train"&&!document.hidden&&
        currentPrompt(question)&&question.type==="effort"&&question.exercise===exercise&&question.set===set&&
        state().ACTIVE===workout&&lastLoggedSet(workout)?.set===set;
      if(!visible()||exercise.kind!=="strength"||exercise.assisted||exercise.timed||exercise.sides||exercise.group||
         set.t!=="n"||!Number.isFinite(set.at))return;
      const at=set.at;
      let saved;
      try{saved=await window.RWDB?.get("kv","active");}catch{return;}
      if(!visible()||set.at!==at||saved?.id!==workout.id||saved?.start!==workout.start)return;
      const lift=saved.exercises?.[ei],row=lift?.sets?.[si];
      if(lift?.uid!==exercise.uid||lift.name!==exercise.name||lift.loadBasis!==exercise.loadBasis||
         row?.id!==set.id||row.done!==true||row.at!==at||
         row.r!==values.r||row.w!==values.w||row.u!==values.u||
         set.r!==row.r||set.w!==row.w||set.u!==row.u)return;
      scope.promptedSetReceipt={workout,exercise,set,at,load:row.w,reps:row.r,unit:row.u,
        label:setNumber(exercise,si),name:exercise.name,basis:exercise.loadBasis};
      render();
    }
    function controls() {
      if (!enabled()) return offersManualResume(state().ACTIVE)
        ? '<div class="row wrap"><button class="btn sm pri" data-act="guideResume">Resume Guided Coach</button><button class="btn sm" data-act="guideStart">Guided Coach options</button></div>'
        : '<button class="btn sm" data-act="guideStart">Guided Coach options</button>';
      return `<div class="card stack"><b>Guided Coach</b><p id="guidedStatus" role="status" style="margin:0">${esc(session.status)}</p>${ownsPlanReview(session.voicePlanReview?.id)?renderInlinePlanReview?.(session.voicePlanReview.id)||"":""}${completeSetReceiptMarkup()}${promptedSetReceiptMarkup()}${window.RW_NATIVE?.coachWake&&state().S.settings.coachWakeEnabled===true&&!micMuted()&&!session.quiet?
        '<p class="small mute" style="margin:0">Say your wake phrase for another check-in while BeyondRep is open. You don’t need to stop your music.</p>':""}
        <div class="row">${canListen() && !micMuted() ? '<button class="btn sm pri" data-act="guideListen">Voice check-in</button>' : ''}
        <button class="btn sm" data-act="guideType">Type check-in</button>
        ${canListen() ? `<button class="btn sm ghost" data-act="guideMicToggle">${micMuted() ? "Unmute microphone" : "Mute microphone"}</button>` : ""}
        ${!session.pending && cameraSet() ? '<button class="btn sm" data-act="guideHard">Too hard</button><button class="btn sm" data-act="guideRight">About right</button><button class="btn sm" data-act="guideEasy">Too easy</button>' : ''}
        ${session.pending ? `${scopedCardioWrite(session.pending.command?.type)||completedDistanceWrite(session.pending.command?.type)||exerciseRecoveryWrite(session.pending.command?.type)||earlierBpm(session.pending.command?.type)||exactStrengthVoice(session.pending.command?.type)||privateSetVoiceReview(session.pending)||isSpokenSupersetRound(session.pending)?"":`<button class="btn sm" data-act="guideConfirm">${session.pending.retryOnly?"Retry saving set":"Confirm"}</button>`}<button class="btn sm" data-act="guideCancel">Cancel</button>` : ''}
        <button class="btn sm ghost" data-act="guideStop">End guidance</button></div>${stationChoiceMarkup()}</div>`;
    }
    function type(commandOnly = false, manualPortion = null) {
      if (!enabled()) return;
      revokeTypedPortionLease();
      const scope=session, workout=state().ACTIVE, path=window.location?.hash;
      const target = !commandOnly && currentPrompt() && ["effort","heartRate"].includes(prompted.type) &&
        (micMuted() || prompted.quietHandoff || (prompted.type === "effort" && prompted.retryText)) ? prompted : null;
      const draft = target?.retryText;
      const label = target?.type === "heartRate" ? "Heart rate (BPM)" : target ? "Workout feedback" : "Command or question";
      const targetLabel = target?.exercise ? [
        target.exercise.name, target.set ? "Set " + setNumber(target.exercise,target.exercise.sets.indexOf(target.set)) : "Overall exercise"
      ].join(" · ") : "";
      const next = !target ? currentSet() : null, lift = next?.e, set = lift?.sets[next.si];
      const measuredHold=lift?.kind==="strength"&&lift?.timed===true||builtInTimedHold?.(lift,set)===true;
      const regular = (lift?.kind==="strength"||measuredHold) && !lift.assisted && !lift.sides && !lift.group && set?.t==="n"&&!set.side;
      const number = regular ? String(setNumber(lift,next.si)) : "";
      const liftExample = /^[1-9]\d?$/.test(number)
        ? measuredHold
          ? `For this timed set, enter your actual time. Example: “Set ${number} done: 45 seconds.” Review the entry and choose Confirm to log it. `
          : `For a finished lift, enter the reps and weight you actually used. Example: “Set ${number} done: eight reps at ${state().S.settings.units==="kg"?"60 kilograms":"135 pounds"}${lift.loadBasis==="each"?" each":""}.” Review the entry and choose Confirm to log it. `
        : "";
      const assistedNumber=lift?.assisted===true&&set?.t==="n"?String(setNumber(lift,next.si)):"";
      const assistedExample=/^[1-9]\d?$/.test(assistedNumber)
        ? `For a finished assisted set, enter actual reps and assistance. Example: “Set ${assistedNumber} done: 8 reps with ${state().S.settings.units==="kg"?"20 kilograms":"40 pounds"} of assistance.” Tap Confirm to log it. ` : "";
      const help = draft ? "Your answer isn’t saved yet. Edit it here, then try saving again."
        : target ? target.question
        : assistedExample + liftExample + "You can also enter “start warm-up for five minutes” or “guide me through cool-down”.";
      const view = sheet(`<h3>Coach check-in</h3>${targetLabel ? `<p class="small">${esc(targetLabel)}</p>` : ""}<p class="small mute">${esc(help)}</p>
        <form id="guideForm" class="stack"><label class="f">${draft ? "Unsaved workout feedback" : label}<input id="guideInput" maxlength="${target?.type === "effort" ? 400 : 160}" autocomplete="off"></label><button class="btn pri">${draft ? "Retry save" : target ? "Save check-in" : "Send"}</button></form>
        ${target ? '<button type="button" id="guideTypeCommand" class="btn sm ghost">Enter a command instead</button>' :
          typeof savedPortionTurn==="function"?'<p class="small mute" data-guide-portion-status role="status" hidden></p>':""}`);
      view.querySelector("#guideTypeCommand")?.addEventListener("click",()=>type(true));
      const input = view.querySelector("#guideInput");
      if (draft) input.value = draft;
      // The written review stays in this sheet. Its two entry points are the
      // typed command form and a verified, one-use on-screen mic result below.
      // Neither can confirm through ordinary submit, auto feedback, or Live.
      let portionLease=null,portionTopic=false;
      const ownsView=()=>view.isConnected&&window.location?.hash===path&&!document.hidden&&session===scope&&state().ACTIVE===workout;
      const mayReview=()=>ownsView()&&available()&&!currentPrompt()&&!scope.pending&&!scope.applying&&
        !scope.conversation&&!scope.listening&&!scope.localTurn;
      const showPortionStatus=text=>{
        const output=view.querySelector("[data-guide-portion-status]");
        if(!output||!view.isConnected)return;
        output.textContent=text;
        output.hidden=!text;
      };
      view.querySelector("#guideForm").onsubmit = async event => {
        event.preventDefault();
        const text = input.value.trim();
        if (!text) return;
        const occupied=stationPhrase(text);
        if(occupied&&scope.stationChoice&&ownsView()){
          closeSheet();await stationDecision(occupied==="move");return;
        }
        const actions=window.RWCoachActions;
        if(!target&&!manualPortion&&typeof savedPortionTurn==="function"){
          const combined=actions?.parseGuidedPortionSnapshot?.(text);
          if(combined){
            if(portionLease){
              showPortionStatus("Finish or cancel the open food review. Your workout and diary haven’t changed.");
            }else if(combined.unsupported){
              portionTopic=true;
              showPortionStatus("Nothing changed. To include a workout snapshot, separate one exact saved portion and ‘What’s left in my workout?’ with a semicolon.");
            }else{
              const handled=await reviewPortion(text,combined.request,true);
              if(!handled&&ownsView())showPortionStatus("I couldn’t open this combined review. Nothing was logged.");
            }
            return;
          }
        }
        const metricKind=RWGuided.parse(text).type;
        if(privateSetStatusRequested?.(text)||actualRirIntent?.(text)||workingSetSkipIntent?.(text)||namedSetCorrectionIntent?.(text)){
          closeSheet();void submit(text,target||undefined,true);return;
        }
        if(setWithRestIntent(metricKind)||setWithRestWrite(session.pending?.command?.type)&&["confirm","cancel"].includes(metricKind)){
          closeSheet();void submit(text,target||undefined,true);return;
        }
        if(timedSetIntent(metricKind)||timedSetWrite(session.pending?.command?.type)&&["confirm","cancel"].includes(metricKind)){
          closeSheet();void submit(text);return;
        }
        if(RWGuided.machineDistanceQuestion(text)||repeatSameLoadIntent?.(metricKind)||
           session.pending?.repeatSameLoad===true&&["confirm","cancel"].includes(metricKind)||cardioMetricPairIntent?.(metricKind)||privateMetric(session.pending?.command?.type)&&["confirm","cancel"].includes(metricKind)||
           localRestCommand(metricKind)||RWGuided.restFollowingRead?.(text)){
          closeSheet();void submit(text);return;
        }
        if(target){closeSheet();void answerPrompt(text,target,true);return;}
        const words=typeof savedPortionTurn==="function"?actions?.normalize?.(text):null;
        const parsed=portionTopic?RWGuided.parse(text):null;
        if(portionTopic&&(/^(?:yes|yeah|yep|sure|ok|okay|confirm|do it|go ahead|apply it|save it|sounds good|no|nope|nah|no thanks)$/.test(words||"")||
           parsed?.casual&&["confirm","cancel"].includes(parsed.type))){
          showPortionStatus("No food was logged by that reply. Use the food review buttons to confirm or cancel, or enter a new saved portion.");
          return;
        }
        if(portionLease){
          const command=parsed||RWGuided.parse(text);
          const stopping=/^(?:stop|cancel)(?: (?:my |the )?(?:workout|rest|timer|check-in|change|guidance|listening))?$/.test(words||"")||
            command.type==="finish_workout"||command.type==="cancel"&&!command.casual;
          if(!stopping){showPortionStatus("Use the food review buttons. Typing a reply doesn’t log it.");return;}
          revokeTypedPortionLease();
          closeSheet();
          void submit(text);
          return;
        }
        const request=typeof savedPortionTurn==="function"?actions?.parseSavedPortionIntake?.(text):null;
        if(request&&await reviewPortion(text,request))return;
        closeSheet();
        void submit(text);
      };
      async function reviewPortion(text,request,workoutSnapshot=false,restScope=null) {
        portionTopic=true;
        if(request.unsupported){
          showPortionStatus("Nothing was logged. Enter one exact saved portion, or use Manual entry in Nutrition.");
          return true;
        }
        if(!mayReview()||restScope&&restScope.valid()!==true){
          showPortionStatus("Finish the current workout check-in before reviewing food. Nothing was logged.");
          return true;
        }
        let taken=false;
        const lease={revoked:false};
        portionLease=typedPortionLease=lease;
        const valid=()=>{
          if(portionLease!==lease||lease.revoked)return false;
          if(!mayReview()||restScope&&restScope.valid()!==true){
            if(typedPortionLease===lease)revokeTypedPortionLease();
            return false;
          }
          return true;
        };
        const take=()=>{
          if(taken||!valid())return false;
          taken=true;
          return true;
        };
        const release=()=>{
          if(typedPortionLease===lease)revokeTypedPortionLease();
          if(portionLease===lease)portionLease=null;
        };
        showPortionStatus("");
        let handled;
        try{handled=await savedPortionTurn(text,{request,workout,view,valid,take,release,workoutSnapshot,restScope});}
        catch{
          if(ownsView())showPortionStatus("I couldn’t review the food. Nothing was logged.");
          release();
          return true;
        }
        if(handled!=null&&handled!==false){
          if(typeof handled==="string"){
            if(ownsView())showPortionStatus(handled);
            release();
          }
          return true;
        }
        const fallThrough=!taken&&valid();
        release();
        return !fallThrough;
      }
      if(manualPortion)void reviewPortion(manualPortion.text,manualPortion.request,false,manualPortion.restScope).then(handled=>{
        if(!handled&&ownsView())showPortionStatus("Use written Type check-in to review the portion. Nothing was logged.");
      });
    }
    const canListenForPhaseGuide=()=>enabled()&&available()&&!session.conversation&&!session.listening&&!session.applying&&!currentPrompt()&&!document.hidden&&canListen()&&!micMuted();
    function listenForPhaseGuide(){
      if(!canListenForPhaseGuide())return;
      const run=captureAuthoredPhaseStep?.(true), owner=session, visit=routeEpoch, epoch=privateReviewEpoch;
      const path=window.location?.hash;
      if(run)listen(false,false,null,false,{run,focused:true,authorized:()=>session===owner&&
        visit===routeEpoch&&epoch===privateReviewEpoch&&enabled()&&available()&&window.location?.hash===path&&
        !document.hidden&&!micMuted()&&!owner.conversation});
    }
    function automaticRirLease(prompt){
      const scope=session, workout=state().ACTIVE, visit=routeEpoch;
      const exact=workoutTarget?.(workout), rest=state().restEnd, e=prompt?.exercise, z=prompt?.set;
      if(!exact||workout.interval||workout.outdoorRun||workout.phaseTimer||window.location?.hash!=="#train"||
         !e?.uid||!z?.id||!Number.isFinite(z.at)||
         e.kind!=="strength"||e.skipped||e.assisted||e.timed||e.sides||e.group||
         z.t!=="n"||z.side||z.rir!=null||e.sets.filter(row=>row.id===z.id).length!==1||
         workout.exercises.filter(row=>row.uid===e.uid).length!==1)return null;
      const ownsRest=()=>{
        const source=workout.restSource;
        return state().restEnd===rest&&workout.restEnd===rest&&!state().restPaused&&rest>Date.now()&&
          source?.exercise===e.uid&&source?.set===z.id&&source?.at===z.at;
      };
      const visible=()=>session===scope&&routeEpoch===visit&&window.location?.hash==="#train"&&
        !document.hidden&&!scope.quiet&&!micMuted()&&!document.querySelector("#sheet")&&
        state().S.settings.guideSpoken===true&&state().S.settings.guideEffort===true;
      return ownsRest()&&visible()?{visible, valid:()=>visible()&&!scope.listening&&!scope.pending&&!scope.applying&&currentPrompt(prompt)&&
        workoutTarget(workout)===exact&&ownsRest()}:null;
    }
    async function saveAutomaticRir(prompt,text,pair,lease){
      if(!lease.valid())return status("The set or rest timer changed. Nothing was saved.");
      let result;
      try{result=await savePromptAnswer(prompt,text,{automaticSetRir:true,lease:lease.valid});}
      catch{result={ok:false,reason:"storage"};}
      if(!lease.visible()||prompted!==prompt)return;
      if(!result?.ok)return status(result?.reason==="unverified"?
        "I couldn’t verify the set feedback and reps in reserve. Check Plan before trying again.":
        "Set feedback and reps in reserve weren’t saved. Check Plan before trying again.");
      const receipt=`Saved set feedback and ${pair.rir} ${pair.rir===1?"rep":"reps"} in reserve.`;
      const advance=prompt.finalSetFollowUp;
      endPrompt(prompt,!advance);
      render();
      if(advance)void advance({textOnly:true});
      status(receipt+(prompted?.finalSetOverall?" "+prompted.question:""));
      // An optional, brief receipt is read only by the installed device
      // voice, after both fields were verified. Never compete with the
      // overall check-in or the end of the current rest.
      if(!advance&&!currentPrompt()&&lease.visible()&&restPhoneReadbackEnabled()&&state().restEnd-Date.now()>=10000)
        void say(receipt,false,false,true,"Feedback saved.");
    }
    function effortRetryHint(){
      const bridge=window.RW_NATIVE;
      return bridge?.platform==="ios"&&bridge.coachWake&&state().S.settings.coachWakeEnabled===true&&
        !micMuted()&&!session?.quiet&&window.location?.hash==="#train"&&
        typeof window.ReactNativeWebView?.postMessage==="function"
        ? "Say your wake phrase again or tap Voice check-in."
        : "Tap Voice check-in or type it.";
    }
    function rememberFinalFeedbackWake(prompt){
      const scope=session, visit=routeEpoch, review=privateReviewEpoch, peer=remainingPeerEpoch;
      const {ACTIVE:workout,restEnd:deadline}=state(), source=workout?.restSource, set=prompt?.set;
      if(!window.RW_NATIVE?.coachWake||state().S.settings.coachWakeEnabled!==true||
         !prompt?.finalSetFollowUp||!currentPrompt(prompt)||!set?.done||set.t!=="n"||
         !source||source.exercise!==prompt.exercise?.uid||source.set!==set.id||source.at!==set.at)return;
      const until=Math.min(deadline,Date.now()+25000);
      prompt.finalWakeRecovery=()=>scope===session&&state().ACTIVE===workout&&workout.restSource===source&&
        window.location?.hash==="#train"&&!document.hidden&&currentPrompt(prompt)&&
        routeEpoch===visit&&privateReviewEpoch===review&&remainingPeerEpoch===peer&&
        state().restEnd===deadline&&!state().restPaused&&Date.now()<until&&scope.askEffort&&!micMuted()&&
        !scope.pending&&!scope.listening&&!scope.localTurn&&!scope.conversation&&!scope.applying;
    }
    function keepFinalFeedbackAfterMiss(prompt, notice, voicedRetryCapture = null) {
      if(!prompt?.finalSetFollowUp||!currentPrompt(prompt))return false;
      // Silence or echo is not a skip. Only an answer or explicit skip
      // may pass ownership from this set to the overall exercise question.
      const written=(notice||"I didn’t hear how that final set felt.")+" Nothing was saved. "+effortRetryHint();
      status(written);
      if(voicedRetryCapture!==null){
        rememberFinalFeedbackWake(prompt);
        void speakMissedSetFeedback(prompt,voicedRetryCapture,written);
      }
      return true;
    }
    async function speakMissedSetFeedback(prompt, id, written) {
      const scope=session, visit=routeEpoch, epoch=privateReviewEpoch, peer=remainingPeerEpoch;
      const {ACTIVE:workout,restEnd:deadline}=state(), source=workout?.restSource, set=prompt?.set;
      const synth=window.speechSynthesis;
      if(!set?.done||set.t!=="n"||!source||source.set!==set.id||source.at!==set.at||
         source.exercise!==prompt.exercise?.uid||!synth)return;
      let controller;
      const until=Date.now()+4500;
      const owns=()=>session===scope&&listenId===id&&routeEpoch===visit&&privateReviewEpoch===epoch&&remainingPeerEpoch===peer&&
        !document.hidden&&currentPrompt(prompt)&&window.location?.hash==="#train"&&scope.status===written&&
        !scope.quiet&&!scope.listening&&!scope.localTurn&&!scope.conversation&&!scope.applying&&!scope.pending&&
        state().ACTIVE===workout&&workout.restSource===source&&lastLoggedSet(workout)?.set===set&&!set.feedback&&
        !state().restPaused&&state().restEnd===deadline&&deadline-Date.now()>=9000&&Date.now()<until&&
        scope.spoken&&state().S.settings.guideSpoken===true&&automaticEffortPhoneAllowed()&&
        restPhoneReadbackEnabled()&&effortRetryHint().startsWith("Say your wake phrase")&&
        (!request||request===controller||request===finishedRoutineSay)&&(!audio||audio.paused)&&
        Date.now()>=nativeRoutineCueUntil&&api.restHandoffAudioReady?.()===true&&
        !document.querySelector('#sheet,dialog[open],[role="dialog"][aria-modal="true"]');
      // This is an opted-in local cue, not another microphone turn or a
      // fallback for a selected Coach voice. Leave the main rest cue priority.
      if(!owns()||synth.speaking||synth.pending)return;
      controller=request=new AbortController();
      const watchdog=setInterval(()=>{if(!owns())controller.abort();},100);
      try{
        await speakOnDevice("I didn’t hear your feedback. Say your wake phrase to try again.",controller.signal,scope.style,true);
      }finally{clearInterval(watchdog);if(request===controller)request=null;}
    }
    function listen(explicitFeedback = false, automaticEffort = false, source = null, deliberateScopedReview = false, authoredPhaseStep = null, browserGpsAction = null, preserveWakeMusic = false, wakeRetry = false) {
      if (!available() || session.conversation || session.listening || session.applying || document.hidden || !canListen() || micMuted()) return;
      if(prompted?.shortcutOnly&&!currentPrompt()){
        if(session.pending===prompted.scopedWorkoutReview)session.pending=null;
        clearPrompt();
      }
      const prompt = currentPrompt() ? prompted : null;
      if(prompted?.scopedWorkoutReview&&source!==scopedReviewPlaybackProof&&
         !(prompt===prompted&&prompt.shortcutOnly&&prompt.shortcutArmed&&deliberateScopedReview&&source===null))return;
      revokeTypedPortionLease();
      const finalWakeRecovery=prompt?.finalWakeRecovery;
      if(prompt)delete prompt.finalWakeRecovery;
      prompt?.controller.abort();
      silence();
      const id = ++listenId, nativeId = `guided:${captureDocument}:${id}`;
      const path=window.location?.hash;
      // The installed bridge already has a non-voice-processing A2DP
      // capture path. A short prompted effort answer must not switch the
      // headset into its call/microphone route just to score one set.
      const mixEffort=path==="#train"&&prompt?.type==="effort"&&window.RW_NATIVE?.platform==="ios";
      // Automatically prompted BPM also uses the existing music-compatible
      // iPhone mic route. Explicit Voice check-in keeps its normal input.
      const mixHeartRate=path==="#train"&&prompt?.type==="heartRate"&&
        !explicitFeedback&&source===null&&window.RW_NATIVE?.platform==="ios";
      const interruptedBpm=session.interruptedRecoveryBpm;
      delete session.interruptedRecoveryBpm;
      const recoveryBpmRetry=!prompt&&deliberateScopedReview&&source===null&&interruptedBpm?.valid()?interruptedBpm:null;
      if(mixHeartRate)prompt.mixedBpmCapture=id;
      session.listening = {id, nativeId, path, target:targetKey(currentSet()), prompt, explicitFeedback:explicitFeedback === true, automaticEffort, manualCheckIn:source===manualPortionTap,mixEffort,recoveryBpmRetry};
      if(preserveWakeMusic){
        session.listening.preserveWakeMusic=true;
        if(!prompt&&!wakeRetry&&!session.pending)session.listening.wakeFirstAt=Date.now();
      }
      if(authoredPhaseStep)session.listening.authoredPhaseStep=authoredPhaseStep;
      if(browserGpsAction)session.listening.browserGpsAction=browserGpsAction;
      if(deliberateScopedReview)session.listening.deliberateNativeReview=true;
      const interrupted=session.interruptedSetReview;
      if(interrupted&&interrupted.pending!==session.pending)delete session.interruptedSetReview;
      if(deliberateScopedReview&&source===null&&!prompt&&interrupted?.pending===session.pending)
        session.listening.interruptedSetReview=interrupted;
      if(automaticEffort&&prompt?.type==="effort")session.listening.automaticRir=automaticRirLease(prompt);
      if(deliberateScopedReview&&!prompt&&(!session.pending||source===null&&(session.pending.kind==="cooldown-routine-voice"||session.pending.kind==="active-removal"&&session.pending.spokenReady===true||isSpokenSupersetRound(session.pending)&&session.pending.spokenReady===true||completedDistanceWrite(session.pending.command?.type)))&&path==="#train"&&!document.querySelector("#sheet"))
        session.listening.scopedReviewOrigin={scope:session,workout:state().ACTIVE,visit:routeEpoch,
          workoutKey:workoutTarget?.(state().ACTIVE),reviewEpoch:privateReviewEpoch,started:Date.now(),shortcut:source===null};
      const origin=session.listening.scopedReviewOrigin;
      if(origin?.shortcut&&state().S.settings.guideConfirmationMic===true&&restPhoneReadbackEnabled()){
        const deadline=state().restEnd, {workout}=origin, last=lastLoggedSet(workout), z=last?.set, e=last?.exercise;
        if(deadline>Date.now()&&workout?.restEnd===deadline&&!state().restPaused&&
           !workout.interval&&!workout.outdoorRun&&!workout.phaseTimer&&e?.kind==="strength"&&!e.skipped&&
           z?.done===true&&typeof e.uid==="string"&&typeof z.id==="string"&&Number.isFinite(z.at)&&
           workout.restSource?.exercise===e.uid&&workout.restSource?.set===z.id&&workout.restSource?.at===z.at&&
           workout.exercises.filter(item=>item.uid===e.uid).length===1&&
           workout.exercises.flatMap(item=>item.sets).filter(item=>item.id===z.id).length===1){
          const valid=()=>session===origin.scope&&state().ACTIVE===workout&&routeEpoch===origin.visit&&
            privateReviewEpoch===origin.reviewEpoch&&listenId===id&&window.location?.hash==="#train"&&!document.hidden&&
            !micMuted()&&state().S.settings.guideSpoken===true&&state().S.settings.guideConfirmationMic===true&&
            restPhoneReadbackEnabled()&&state().restEnd===deadline&&!state().restPaused&&Date.now()<deadline&&
            workoutTarget(workout)===origin.workoutKey;
          origin.foodRest={expected:origin.workoutKey,deadline,valid};
        }
      }
      if(source===manualPortionTap&&typeof savedPortionTurn==="function"&&!prompt&&!session.pending&&!session.localTurn&&
         path==="#train"&&!document.querySelector("#sheet"))
        session.listening.foodTap={scope:session,workout:state().ACTIVE,path,started:Date.now()};
      status(prompt?.type === "heartRate" ? "Listening for your BPM…" : prompt?.type === "confirmation" ? "Listening for confirm or cancel…"
        : prompt ? "Listening for your feedback…" : "Listening for one command…");
      // The installed iPhone bridge accepts string request IDs. Keep
      // the numeric local epoch for existing review/lease comparisons.
      // Known playback uses the existing stereo-compatible capture route.
      // This does not confer wake authority, extend a mic, or retry it.
      const workoutMusicMix=path==="#train"&&window.RW_NATIVE?.platform==="ios"&&
        (api.workoutMusicOwnsPlayback?.()===true||api.workoutAppleMusicConfirmed?.()===true);
      // A light tap as the mic opens, so it's clear Coach is listening (owner report 2026-12-22). Sent just before the
      // capture request so the capture stays the latest bridge message.
      if(window.ReactNativeWebView)native({type:"haptic",style:"light"});
      if(native({type:"guidedListen",id:nativeId,...(preserveWakeMusic||mixEffort||mixHeartRate||recoveryBpmRetry||workoutMusicMix?{source:"wake"}:{})})===false){
        // The bridge never accepted this capture. Do not keep an invisible
        // mic lease, stop someone else's mic, or switch to a paid voice turn.
        if(session.listening?.nativeId===nativeId)session.listening=null;
        if(finalWakeRecovery&&currentPrompt(prompt))prompt.finalWakeRecovery=finalWakeRecovery;
        if(interruptedBpm?.valid())session.interruptedRecoveryBpm=interruptedBpm;
        status("Couldn’t reach the iPhone microphone. Try your wake phrase or Voice check-in again. Nothing was saved.");
        return;
      }
      listenTimer = setTimeout(() => {
        if (!enabled() || session.listening?.id !== id) return;
        session.listening = null;
        native({type:"guidedStop"});
        if(keepFinalFeedbackAfterMiss(prompt,undefined,mixEffort&&automaticEffort?id:null))return;
        if(rememberInterruptedSetReview(prompt)){
          endPrompt(prompt,false);
          return status(timedOutSetReviewHint);
        }
        const written=mixEffort?"Mic off. I didn’t hear your feedback. Nothing was saved. "+effortRetryHint():
          preserveWakeMusic?"I didn’t hear a command. Say your wake phrase again or tap Voice check-in.":"Mic off. Check in again or type it.";
        status(written);
        if(mixEffort&&automaticEffort&&!prompt?.followUp)void speakMissedSetFeedback(prompt,id,written);
        if(prompt?.shortcutOnly&&session.pending===prompt.scopedWorkoutReview)session.pending=null;
        if (prompt?.followUp || prompt?.type === "confirmation") endPrompt(prompt);
      }, mixEffort?12000:18000);
    }
    async function listenForHeartRate(exercise,set,valid,roundCheckIn) {
      if ((!currentPrompt() || prompted.type !== "heartRate" || (set && prompted.set !== set)) &&
          heartRateOn() && exercise && set && !set.hr && valid()){
        await askPrompt({type:"heartRate",exercise,set,valid:()=>!set.hr&&valid(),question:heartQuestion,textOnly:true});
      }
      const target=prompted;
      if (!currentPrompt(target) || target.type !== "heartRate" || (set && target.set !== set)) return;
      return heartRateEditor(target,roundCheckIn && {
        valid:roundCheckIn.completed,
        label:`Round ${roundCheckIn.round} · ${exercise.name}`,
        receipt:bpm=>`Saved ${bpm} bpm for round ${roundCheckIn.round}.`,
      },true);
    }
    function openMissedIntervalHeartRate(target,label) {
      if (!target.valid()) return;
      return heartRateEditor(target,{
        draft:exactCompletedHeartDraft(target.workout,target.exercise,target.set),
        valid:target.valid,
        label:`Interval set ${label} · ${target.exercise.name}`,
        receipt:bpm=>`Saved ${bpm} bpm for interval set ${label}.`,
      },false);
    }
    function heartRateEditor(target,followUp,allowVoice) {
      const canDictate=allowVoice&&canListen()&&!micMuted();
      const roundName=followUp?.label || "", draft=followUp?.draft;
      const dialog=sheet(`<h3>Log heart rate</h3>${roundName ? `<p class="small mute">${esc(roundName)}</p>` : ""}<form class="stack">
        <label class="f">Average heart rate (bpm)<input name="bpm" inputmode="numeric" maxlength="3" autocomplete="off" value="${draft?.bpm??""}"></label>
        <p class="small" role="status">${draft?"Unsaved reading from this round. Review it before saving.":""}</p><div class="row"><button class="btn pri">Save heart rate</button>
        ${draft?'<button class="btn" id="discardHeartRateDraft" type="button">Discard unsaved reading</button>':""}
        ${canDictate?'<button class="btn" id="voiceHeartRate" type="button">Answer by voice</button>':""}
        <button class="btn" type="button" data-act="close">Cancel</button></div></form>`);
      const form=dialog.querySelector("form"), voice=form.querySelector("#voiceHeartRate");
      const discard=draft&&form.querySelector("#discardHeartRateDraft");
      if(discard)discard.onclick=()=>{
        if(!dialog.isConnected||form.querySelector("button").disabled||heartRateDrafts.get(draft.key)!==draft)return;
        dropHeartDraft(draft.key);
        form.elements.bpm.value="";
        form.querySelector('[role="status"]').textContent="Unsaved reading discarded. Nothing was logged.";
        discard.remove();
        render();
      };
      if(voice)voice.onclick=()=>{
        if(!currentPrompt(target))return;
        closeSheet();listen();
      };
      form.onsubmit=async event=>{
        event.preventDefault();
        const value=String(new FormData(form).get("bpm")||"").trim();
        const notice=form.querySelector('[role="status"]'), button=form.querySelector("button");
        if(button.disabled)return;
        const bpm = /^\d{1,3}$/.test(value) && RWGuided.parseHeartRate(value);
        if (!bpm) {notice.textContent="Enter your recorded heart rate in BPM.";return;}
        if (!currentPrompt(target) && !followUp?.valid()) {
          notice.textContent="This round isn’t ready for this reading or has changed. Check the workout log.";
          return;
        }
        button.disabled=true;
        try {
          if (currentPrompt(target)) {
            if (await logHeartRate(value,target) && dialog.isConnected) closeSheet();
            else if (dialog.isConnected) notice.textContent="Heart rate wasn’t saved. Check the round and retry.";
            return;
          }
          // A typed value belongs to the round named on this sheet, not whichever
          // prompt is active now. This never extends a microphone session.
          const result = await savePromptAnswer({...target,valid:followUp.valid},String(bpm));
          if(result.ok&&draft)dropHeartDraft(draft.key);
          if (!dialog.isConnected) return;
          if (!result.ok) {
            notice.textContent = result.reason === "changed"
              ? "This round changed. Check the workout log." : "Heart rate wasn’t saved. Try again.";
            return;
          }
          closeSheet();
          render();
          toast(followUp.receipt(bpm));
        } finally {button.disabled=false;}
      };
    }
    const targetKey = n => n?.e.sets[n.si]?.id;
    function endNavigatedListen(){
      const listening=session?.listening;
      if(!listening)return;
      clearTimeout(listenTimer);
      session.listening=null;
      const prompt=listening.prompt;
      if(prompt&&currentPrompt(prompt)){
        if(prompt.type==="confirmation")endPrompt(prompt,false);
        else {prompt.controller.abort();prompt.quietHandoff=true;}
      }
      silence();
      native({type:"guidedStop"});
      if(enabled())status("Mic off. Check in again when ready.");
    }
    const repeatInterruptedSetWords=text=>/^repeat the current review[.!?]?$/i.test(text);
    function interruptedSetReview(scope, pending){
      const {ACTIVE}=state(), next=currentSet(), e=next?.e, row=e?.sets[next.si], values=pending?.values;
      if(!ACTIVE||pending?.kind!=="set"||pending.privateRead||pending.repeatSameLoad||pending.setEffort||
         pending.nextStationBusy||Object.hasOwn(pending,"setRir")||!pending.target||!pending.workoutTarget||
         !Number.isSafeInteger(pending.expiry)||pending.expiry<=Date.now()||
         e?.kind!=="strength"||e.assisted||e.timed||e.sides||e.skipped||row?.t!=="n"||row.side||row.done!==false||
         !row.id||!/^\d+$/.test(values?.r)||+values.r<1||+values.r>200||!["lb","kg"].includes(values.u)||
         !(values.w===""||/^\d+(?:\.\d+)?$/.test(values.w)&&+values.w<=2000)||
         scope.pending!==pending||resting()||ACTIVE.phaseTimer||ACTIVE.interval||ACTIVE.outdoorRun||
         workoutTarget(ACTIVE)!==pending.workoutTarget||actionTarget(ACTIVE,next)!==pending.target)return null;
      const basis=e.loadBasis==="each"?" each":e.loadBasis==="total"?" total":"";
      const load=values.w===""?" at bodyweight":` at ${values.w} ${values.u==="kg"?"kilograms":"pounds"}${basis}`;
      return `Reviewed: ${values.r} reps${load}.`;
    }
    const timedOutSetReviewHint="Mic off. Nothing was saved. Start a fresh check-in and say “repeat the current review,” or use the review buttons.";
    const interruptedApprovalHint="Say confirm or use the review buttons. Nothing was saved.";
    // A casual yes is fine in a normal exchange, but not as the first
    // approval after a dropped confirmation. Only this exact interrupted
    // review is fenced: a fresh review follows the usual conversation rules.
    const needsExactInterruptedApproval=decision=>decision.casual===true&&!!session?.pending&&
      session.interruptedSetReview?.pending===session.pending;
    function rememberInterruptedSetReview(prompt){
      const scope=session,pending=scope?.pending;
      if(!scope||prompt?.type!=="confirmation"||!currentPrompt(prompt)||!interruptedSetReview(scope,pending))return false;
      scope.interruptedSetReview={scope,pending,workout:state().ACTIVE,visit:routeEpoch,epoch:privateReviewEpoch};
      return true;
    }
    async function repeatInterruptedSetReview(owner, recognized){
      const noChange="There’s no current interrupted set review I can repeat. Nothing was logged.";
      if(!owner)return status(noChange,true);
      const {scope,pending,workout,visit,epoch}=owner, peer=remainingPeerEpoch;
      const owned=()=>session===scope&&enabled()&&state().ACTIVE===workout&&routeEpoch===visit&&
        privateReviewEpoch===epoch&&remainingPeerEpoch===peer&&listenId===recognized&&window.location?.hash==="#train"&&!document.hidden&&
        !micMuted()&&!scope.quiet&&!scope.conversation&&!scope.localTurn&&!scope.listening&&!scope.applying&&
        !currentPrompt()&&!document.querySelector('#sheet,dialog[open],[role="dialog"][aria-modal="true"]')&&
        !!interruptedSetReview(scope,pending);
      if(!owned())return status(noChange,true);
      let timeout, verified;
      try{
        verified=await Promise.race([
          Promise.all([window.RWDB?.get("kv","active"),window.RWDB?.get("kv","state")]),
          new Promise(resolve=>{timeout=setTimeout(()=>resolve(null),650);})
        ]);
      }catch{}finally{clearTimeout(timeout);}
      if(!owned())return;
      const [saved, app]=verified??[], prefs=app?.settings;
      if(workoutTarget(saved)!==pending.workoutTarget||!prefs||prefs.coachMicMuted===true||prefs.guideQuiet===true)
        return status(noChange,true);
      const line=interruptedSetReview(scope,pending);
      const guidance="Say confirm in a fresh check-in, or use the review buttons.";
      const phoneApproved=()=>restPhoneReadbackEnabled()&&prefs.deviceRoutineReadback===true&&prefs.deviceVoiceFallback!==false;
      status((phoneApproved()?line:"The exact review is still on screen.")+" "+guidance,true);
      const synth=window.speechSynthesis;
      let controller;
      const canSpeak=()=>owned()&&scope.spoken&&state().S.settings.guideSpoken===true&&phoneApproved()&&
        prefs.guideSpoken===true&&
        optionalWorkoutCueAudioReady?.()===true&&(!request||request===controller)&&(!audio||audio.paused);
      if(!canSpeak()||!synth||synth.speaking||synth.pending)return;
      controller=request=new AbortController();
      const until=Date.now()+6000;
      const watch=setInterval(()=>{if(!canSpeak()||Date.now()>=until)controller.abort();},100);
      try{await speakOnDevice(line,controller.signal,scope.style,true);}
      finally{clearInterval(watch);if(request===controller)request=null;}
    }
    function retryBriefInitialWakeSilence(opened,id,origin,notice){
      const age=Date.now()-opened;
      if(!Number.isFinite(opened)||age<0||age>=2800||
         notice!=="I didn’t hear a clear command. Check in again or type it."||!origin?.workout)return false;
      const {scope,workout,visit,reviewEpoch,workoutKey}=origin, peer=remainingPeerEpoch;
      const waiting="Trying the microphone once more…";
      const current=()=>session===scope&&available()&&state().ACTIVE===workout&&
        workoutTarget(workout)===workoutKey&&
        routeEpoch===visit&&privateReviewEpoch===reviewEpoch&&remainingPeerEpoch===peer&&listenId===id&&
        window.location?.hash==="#train"&&!document.hidden&&!micMuted()&&!scope.quiet&&
        !scope.pending&&!scope.listening&&!scope.localTurn&&!scope.conversation&&!scope.applying&&!currentPrompt()&&
        state().S.settings.coachWakeEnabled===true&&api.restHandoffAudioReady?.()!==false&&
        (!request||request===finishedRoutineSay)&&(!audio||audio.paused)&&
        !window.speechSynthesis?.speaking&&!window.speechSynthesis?.pending&&
        !document.querySelector('#sheet,dialog[open],[role="dialog"][aria-modal="true"]');
      if(!current())return false;
      status(waiting);
      setTimeout(()=>{
        // Expire only our waiting label. A new workout, route, result or
        // command owns its own status, and a rejected bridge keeps its cause.
        const ownsLabel=()=>session===scope&&enabled()&&state().ACTIVE===workout&&
          routeEpoch===visit&&listenId===id&&window.location?.hash==="#train"&&scope.status===waiting;
        if(!ownsLabel())return;
        if(!current()||!listenFromNativeWake(true)){
          if(session===scope&&scope.status===waiting)
            status("Mic off. Say your wake phrase again or tap Voice check-in.");
        }
      },700);
      return true;
    }
    // The existing iPhone shell reports fixed, user-facing causes for a
    // failed wake command. Preserve those only for the current capture;
    // routine silence and unknown notices keep the generic retry hint.
    const nativeWakeFailureNotices = new Set([
      "Allow microphone and speech recognition access, or type your check-in.",
      "On-device dictation is unavailable. Type your check-in.",
      "On-device dictation could not start. Type your check-in.",
      "The microphone is busy. Try again when ready.",
      "I couldn’t separate that command from the background. Try again or type it.",
      "Voice check-in was interrupted. Try again or type it.",
    ]);
    const exactMicOptOut=text=>/^(?:mute (?:coach|(?:(?:my|the) )?mic(?:rophone)?)|stop listening)[.!?]*$/i.test(text);
    window.addEventListener("rw-guided-result", event => {
      if (!enabled() || !session.listening || session.listening.nativeId !== event.detail?.id) return;
      if(document.hidden||session.listening.path!==window.location?.hash){endNavigatedListen();return;}
      clearTimeout(listenTimer);
      const {id:recognizedCapture, target, prompt, explicitFeedback, automaticEffort, automaticRir, foodTap, manualCheckIn, scopedReviewOrigin, authoredPhaseStep, browserGpsAction, deliberateNativeReview, preserveWakeMusic, wakeFirstAt, mixEffort, recoveryBpmRetry, interruptedSetReview: repeatOwner} = session.listening;
      session.listening = null;
      // Release only this matched one-shot capture, before any slow save
      // or following question. Stale native IDs cannot stop newer audio.
      if(mixEffort||recoveryBpmRetry)native({type:"guidedStop"});
      const text = typeof event.detail.text === "string" ? event.detail.text.trim() : "";
      const notice = typeof event.detail.notice === "string" ? event.detail.notice : "";
      if(notice&&isSpokenSupersetRound(session.pending)){
        session.pending=null;render();
        return status("The superset review was interrupted. No sets were added.");
      }
      if(notice&&session.pending?.kind==="active-removal"&&session.pending.spokenReady){
        session.pending=null;render();
        return status("The removal confirmation was interrupted. Nothing was removed.");
      }

      if(recoveryBpmRetry&&!notice&&RWGuided.parseHeartRate(text)){
        const exact=()=>recoveryBpmRetry.valid()&&listenId===recognizedCapture;
        if(!exact()||currentPrompt())return status("That interval changed. No heart rate was saved.");
        const previous=recoveryBpmRetry.target;
        const opened=askPrompt({...previous,textOnly:true,valid:exact,interruptedRecoveryBpmLease:exact,mixedBpmCapture:recognizedCapture});
        const owned=prompted;
        void opened.then(ok=>{
          if(ok&&exact()&&currentPrompt(owned))return logHeartRate(text,owned,true);
        });
        return;
      }
      if(!recoveryBpmRetry&&!text&&preserveWakeMusic&&!prompt&&retryBriefInitialWakeSilence(wakeFirstAt,recognizedCapture,scopedReviewOrigin,notice))return;
      if(notice&&prompt?.type==="confirmation"&&prompt.standardSetVoice&&
         (text||nativeWakeFailureNotices.has(notice))){
        // An interrupted capture is never an approval, even if a bridge
        // supplies partial words. Keep only an exact current review.
        const repeatable=rememberInterruptedSetReview(prompt);
        endPrompt(prompt,false);
        const cause=nativeWakeFailureNotices.has(notice)?notice:"Voice check-in was interrupted.";
        return status(cause+" Nothing was saved. "+(repeatable
          ? "Start a fresh check-in and say “repeat the current review,” or use the review buttons."
          : "Review the set in Plan before confirming."),true);
      }
      if(!text&&notice==="Voice check-in was interrupted. Try again or type it.")rememberInterruptedSetReview(prompt);
      if(!text&&["Mic off. Check in again when you’re ready.","I didn’t hear a clear command. Check in again or type it."].includes(notice)&&
         rememberInterruptedSetReview(prompt)){
        endPrompt(prompt,false);
        return status(timedOutSetReviewHint);
      }
      if(!notice&&!prompt&&repeatInterruptedSetWords(text)){
        void repeatInterruptedSetReview(repeatOwner,recognizedCapture);
        return;
      }
      if(browserGpsAction){
        if(!notice&&browserGpsAction.authorized()){
          if(exactMicOptOut(text)){setMicMuted(true);return;}
          const scope=session;
          scope.applying=true;
          void browserGpsAction.run(text,browserGpsAction.authorized).catch(()=>{}).finally(()=>{scope.applying=false;});
        }
        return;
      }
      if(authoredPhaseStep){
        if(!notice&&authoredPhaseStep.authorized()){
          if(exactMicOptOut(text)){setMicMuted(true);return;}
          const scope=session;
          scope.applying=true;
          void authoredPhaseStep.run(text,authoredPhaseStep.authorized).catch(()=>null).then(line=>{
            scope.applying=false;
            if(line&&authoredPhaseStep.authorized()){
              if(authoredPhaseStep.focused&&state().S.settings.deviceRoutineReadback!==true)status(line);
              else void say(line,true,false,true);
            }
          });
        }
        return;
      }
      if(prompt?.scopedWorkoutReview){
        const pending=prompt.scopedWorkoutReview, scope=session;
        const valid=currentPrompt(prompt);
        const spokenApproval=text.toLowerCase().replace(/[.!]$/,"");
        const approval=pending.repeatVoice?spokenApproval.replace(/\bsame-load\b/,"same load"):spokenApproval;
        const subject=scopedReviewSubject(pending);
        const unchanged=subject==="this interval stop"?"No interval block was stopped.":
          subject==="this cardio stop"?"No cardio was stopped.":subject==="these intervals"?"No interval timer started.":
          subject==="this steady cardio start"?"No steady cardio timer started.":steadyClockWrite(pending.command?.type)?steadyClockNoWrite:
          subject==="this set and rest"?"Nothing was logged or started.":"Nothing was logged.";
        endPrompt(prompt,false);
        if(!valid||notice){
          if(prompt.shortcutOnly&&scope.pending===pending)scope.pending=null;
          return status("Voice review closed. "+unchanged);
        }
        if(exactMicOptOut(text)){
          setMicMuted(true);
          return;
        }
        if(approval==="cancel "+subject){
          scope.pending=null;render();
          return status("Canceled. "+unchanged);
        }
        const recovery=exerciseRecoveryWrite(pending.command?.type);
        if(approval!==(recovery?"save ":"confirm ")+subject){
          if(recovery){
            scope.pending=null;render();
            return status(exerciseRecoveryNoWrite);
          }
          if(earlierBpm(pending.command?.type)||exactStrengthVoice(pending.command?.type)){
            scope.pending=null;render();return status(exactStrengthVoice(pending.command?.type)?strengthNoWrite(pending.command?.type):earlierBpmNoWrite);
          }
          if(scopedCardioWrite(pending.command?.type)){
            scope.pending=null;render();
            return status(cardioNoWrite(pending.command.type));
          }
          return status("Tap Confirm on the written review. "+unchanged+" "+pending.description);
        }
        return void confirm(false,{pending,visible:()=>scope===session&&canSpeakWorkoutReview(pending.spokenOrigin)&&
          Date.now()<pending.expiry&&(!plannedCardioWrite(pending.command?.type)||!phaseCue(currentSet()))});
      }
      // A prompt-opened microphone is for a direct effort answer, not a general
      // command channel. Reject other speech before parsers, storage, or AI.
      const rirPair=automaticRir&&!notice&&/^this set (?:felt|was) /i.test(text)
        ? RWGuided.parseSetEffortRir?.(text):null;
      const validRirPair=rirPair&&!rirPair.invalid;
      if(automaticEffort && prompt?.type === "effort"){
        // A fully matched mic opt-out is handled directly, never sent to the
        // general command parser. The original feedback question stays open.
        if(exactMicOptOut(text)){
          setMicMuted(true);
          return;
        }
        if(!text || !validRirPair&&!skipFeedbackReply(text) && !window.RWCoachActions?.automaticEffortReply?.(text,effortScope(prompt))){
          // Heard something that isn't feedback: a warning tap (before the mic closes) and the reason said out loud below.
          if(text&&currentPrompt(prompt))native({type:"haptic",style:"warning"});
          if(!mixEffort)native({type:"guidedStop"});
          if(currentPrompt(prompt)){
            const written=(!text&&notice ? "Mic off. "+notice
              : "Mic off. I didn’t hear set or exercise feedback.")+" Nothing was saved. "+effortRetryHint();
            status(written);
            // Heard something that isn't feedback: say so (screen text alone sounded like it was ignored).
            if(text)void announceRoutineReceipt(written,"I didn’t catch how it felt. Nothing was saved.","I didn’t catch how it felt. Nothing was saved.",{phoneVoice:true});
            if(mixEffort&&!text&&(!prompt.followUp||prompt.finalSetFollowUp)&&(
               notice==="I didn’t hear a clear command. Check in again or type it."||
               notice==="Mic off. Check in again when you’re ready.")){
              rememberFinalFeedbackWake(prompt);
              void speakMissedSetFeedback(prompt,recognizedCapture,written);
            }
          }
          return;
        }
      }
      // Explicit skip from this exact final-set listening window can ask
      // the distinct overall question without reopening a timed-out mic.
      if(automaticEffort&&prompt?.finalSetFollowUp&&skipFeedbackReply(text)){
        void answerPrompt(text,prompt,false,true);
        return;
      }
      // A new listening window can intentionally repeat a previously unsaved
      // reply to this same prompt. Matching the one-use id still rejects replays.
      const exactEffortReply=prompt?.type==="effort"&&currentPrompt(prompt)&&!notice&&
        (validRirPair||window.RWCoachActions?.automaticEffortReply?.(text,effortScope(prompt))===true);
      const retryingUnsavedEffort = prompt?.type === "effort" && prompt.retryText && currentPrompt(prompt);
      const silentMeasuredSet=manualCheckIn&&!session.spoken&&!prompt&&!notice&&!session.pending&&isSilentMeasuredSet(text,target);
      const selfEcho=text&&heardOwnVoice(text,silentMeasuredSet);
      const repeated=text&&!selfEcho&&repeatedResult(text);
      if (selfEcho || repeated&&!exactEffortReply&&!retryingUnsavedEffort) {
        if(keepFinalFeedbackAfterMiss(prompt,"That sounded like my own voice."))return;
        status("That sounded like my own voice. Say it again or type it.");
        if (prompt?.followUp || prompt?.type === "confirmation") endPrompt(prompt);
        return;
      }
      if(validRirPair){void saveAutomaticRir(prompt,text,rirPair,automaticRir);return;}
      if(exactEffortReply&&!session.pending){
        // Only the fixed reply grammar for this live, one-use prompt can
        // bypass the generic command parser (which reads a bare "okay" as
        // approval). A late event or unmatched scope can never reach this.
        void answerPrompt(text,prompt,explicitFeedback,false,true);
        return;
      }
      const foodRest=scopedReviewOrigin?.foodRest;
      if(foodRest&&deliberateNativeReview&&!prompt&&!notice&&!session.pending&&!session.localTurn&&!session.applying&&
         !document.querySelector("#sheet")&&text&&text.length<=160&&target===targetKey(currentSet())&&
         Date.now()>=scopedReviewOrigin.started&&Date.now()-scopedReviewOrigin.started<18000&&foodRest.valid()){
        const request=window.RWCoachActions?.parseSavedPortionIntake?.(text);
        if(request&&!request.unsupported&&request.day==="today"){
          type(true,{text,request,restScope:foodRest});
          return;
        }
      }
      if(foodTap&&!prompt&&!notice&&text&&text.length<=160&&target===targetKey(currentSet())&&
         foodTap.scope===session&&foodTap.workout===state().ACTIVE&&foodTap.path===window.location?.hash&&
         available()&&!session.localTurn&&!session.pending&&!session.applying&&!currentPrompt()&&!document.hidden&&!micMuted()&&
         !document.querySelector("#sheet")&&Date.now()>=foodTap.started&&Date.now()-foodTap.started<18000){
        const request=window.RWCoachActions?.parseSavedPortionIntake?.(text);
        if(request&&!request.unsupported){
          type(true,{text,request});
          return;
        }
      }
      if (prompt && text) {
        const kind=RWGuided.parse(text).type;
        const deliberateLocalCheckIn=explicitFeedback&&(workingSetSkipIntent?.(text)||namedSetCorrectionIntent?.(text)||timedSetIntent(kind)||setWithRestIntent(kind)||RWGuided.machineDistanceQuestion(text)||privateSetStatusRequested?.(text)||!!actualRirIntent?.(text)||repeatSameLoadIntent?.(kind)||
          session.pending?.repeatSameLoad===true&&["confirm","cancel"].includes(kind)||cardioMetricPairIntent?.(kind)||
          privateMetric(session.pending?.command?.type)&&["confirm","cancel"].includes(kind)||RWGuided.restFollowingRead?.(text));
        if (prompt.type === "effort" || deliberateLocalCheckIn || localRestCommand(kind)||["pause_coach","resume_coach","mute_coach_mic"].includes(kind)) void submit(text, prompt, explicitFeedback);
        else void answerPrompt(text, prompt, false, false, true,!notice);
      }
      else if (!prompt && text && target === targetKey(currentSet())) void submit(text,undefined,false,notice?null:scopedReviewOrigin,!notice&&deliberateNativeReview===true,!notice&&preserveWakeMusic===true);
      else {
        // RW-09.03: silence (no words) is not a set change; say so plainly and send nothing anywhere.
        if(!text&&keepFinalFeedbackAfterMiss(prompt,notice))return;
        status(preserveWakeMusic&&!text?
          (nativeWakeFailureNotices.has(notice) ? notice : "That command ended. Say your wake phrase again or tap Voice check-in."):
          notice || (!text ? "I didn’t hear anything. Mic off — check in again or type it."
          : "The next set changed. Check in again."));
        if (prompt?.followUp || prompt?.type === "confirmation") endPrompt(prompt);
      }
    });
    const shortcutLaunchPath=window.location?.hash;
    let checkingShortcutResume=false;
    async function resumeFromShortcut(){
      if(checkingShortcutResume)return;
      const workout=state().ACTIVE, started=Date.now();
      const eligible=()=>!session&&shortcutLaunchPath==="#train"&&routeEpoch===0&&
        state().ACTIVE===workout&&offersManualResume(workout)&&!document.hidden&&
        !state().S.settings.guideQuiet&&!micMuted()&&canListen()&&
        typeof window.ReactNativeWebView?.postMessage==="function"&&!document.querySelector("#sheet");
      if(!eligible()){toast("Turn on Guided Coach inside a workout first.");return;}
      const exact=workoutTarget?.(workout);
      if(!exact)return;
      checkingShortcutResume=true;
      try{
        const saved=await window.RWDB?.get("kv","active");
        if(!eligible()||Date.now()-started>=18000||workoutTarget(workout)!==exact||workoutTarget(saved)!==exact)return;
        // Restore only the session this tab explicitly enabled. The resume
        // itself neither speaks nor listens; this one Shortcut owns the mic.
        if(resume(workout)&&!document.querySelector("#sheet"))listen(true,false,null,true);
      }catch{/* No verified active workout; no mic. */}
      finally{checkingShortcutResume=false;}
    }
    async function resumeFromNativeWake(stillValid){
      const workout=state().ACTIVE;
      if(session||!offersManualResume(workout))return false;
      // A fresh Hey Coach in reopened Train is an intentional check-in
      // for this previously enabled workout, not a general voice call.
      // Once claimed, a stale/muted/failed attempt must not fall through.
      const eligible=()=>stillValid()&&!session&&state().ACTIVE===workout&&
        offersManualResume(workout)&&!document.hidden&&!state().S.settings.guideQuiet&&
        !micMuted()&&canListen()&&!document.querySelector('#sheet,dialog[open],[role="dialog"][aria-modal="true"]');
      if(!eligible())return true;
      const expected=workoutTarget?.(workout);
      let timer,saved;
      try{
        const deadline=new Promise(resolve=>{timer=setTimeout(()=>resolve(null),2500);});
        saved=await Promise.race([window.RWDB?.get("kv","active"),deadline]);
      }catch{/* A failed read does not open the microphone. */}
      finally{clearTimeout(timer);}
      if(!eligible())return true;
      if(!expected||workoutTarget(workout)!==expected||workoutTarget(saved)!==expected){
        toast("Couldn’t verify the active workout for Guided Coach.");
        return true;
      }
      if(resume(workout,{preload:false})&&stillValid())listenFromNativeWake();
      return true;
    }
    function listenFromNativeWake(wakeRetry=false){
      if(!available()||window.location?.hash!=="#train"||document.hidden||state().ACTIVE.guidanceOff||
         state().S.settings.coachWakeEnabled!==true||!window.RW_NATIVE?.coachWake||window.RW_NATIVE?.platform!=="ios"||
         micMuted()||session.quiet||!canListen()||session.localTurn||session.conversation||session.listening||session.applying||
         prompted?.awaitingAudio||document.querySelector('#sheet,dialog[open],[role="dialog"][aria-modal="true"]'))return false;
      listen(true,false,null,true,null,null,true,wakeRetry===true);
      return session.listening?.preserveWakeMusic===true;
    }
    function listenFromNativeOpenLift(){
      const {ACTIVE:workout,S}=state(), next=currentSet(), lift=next?.e, row=lift?.sets?.[next?.si];
      if(!enabled()||!canListen()||session.quiet||
         ((session.spoken||S.settings.guideSpoken!==false)&&S.settings.guideWakeSetCheckIn!==true)||
         resting()||workout?.phaseTimer||workout?.interval||workout?.outdoorRun||
         workout?.guidanceOff||lift?.kind!=="strength"||lift.skipped||lift.timed||lift.assisted||
         lift.sides||lift.group||!lift.uid||row?.t!=="n"||!row.id||row.side||row.done!==false||
         !targetKey(next)||workout.exercises.filter(e=>e.uid===lift.uid).length!==1||
         workout.exercises.flatMap(e=>e.sets).filter(set=>set.id===row.id).length!==1)return false;
      // Written guidance keeps the existing one-shot route. With spoken
      // guidance, use it only when the user chose Guided set check-ins.
      // Keep busy/review-owned captures out of a second conversation.
      listenFromNativeWake();
      return true;
    }
    function listenFromNativeWorkoutRecovery(){
      const finalSet=currentPrompt()&&prompted.finalWakeRecovery?.()===true?prompted:null;
      const recoveryBpm=!currentPrompt()&&session?.interruptedRecoveryBpm?.valid()===true;
      if(!(finalSet||recoveryBpm))return false;
      // An exact local recovery owns this wake even if the bridge rejects it.
      if(!listenFromNativeWake())return true;
      // A deliberate retry should preserve the original exact effort/RIR
      // answer format, without narrowing other explicit feedback replies.
      if(finalSet&&session.listening?.prompt===finalSet)
        session.listening.automaticRir=automaticRirLease(finalSet);
      return true;
    }
    window.addEventListener("rw-guided-wake", () => {
      if(!enabled()){if(!startCompletedRecapVoice?.())void resumeFromShortcut();return;}
      // An enabled Guide survives navigation. The one-shot native link does
      // not authorize listening from another screen or over another owner.
      if(window.location?.hash!=="#train"||document.hidden||state().ACTIVE.guidanceOff||
         micMuted()||!canListen()||typeof window.ReactNativeWebView?.postMessage!=="function"||
         session.localTurn||session.conversation||session.listening||session.applying||prompted?.awaitingAudio)return;
      if(document.querySelector('#sheet, dialog[open], [role="dialog"][aria-modal="true"]')){
        const gps=!prompted&&!session.pending?captureBrowserGpsShortcut?.():null;
        if(gps){
          const scope=session, visit=routeEpoch, epoch=privateReviewEpoch;
          listen(true,false,null,false,null,{...gps,authorized:()=>gps.valid()&&scope===session&&
            visit===routeEpoch&&epoch===privateReviewEpoch&&enabled()&&!document.hidden&&
            window.location?.hash==="#train"&&!micMuted()&&canListen()&&!scope.conversation});
          return;
        }
        if(!canListenForPhaseGuide()||session.pending||!session.spoken||session.quiet||
           state().S.settings.guideSpoken!==true||!restPhoneReadbackEnabled())return;
        const run=captureAuthoredPhaseStep?.(), scope=session, visit=routeEpoch, epoch=privateReviewEpoch;
        if(run)listen(true,false,null,false,{run,authorized:()=>scope===session&&visit===routeEpoch&&epoch===privateReviewEpoch&&
          enabled()&&!document.hidden&&window.location?.hash==="#train"&&!micMuted()&&!scope.quiet&&
          !scope.conversation&&state().S.settings.guideSpoken===true&&restPhoneReadbackEnabled()});
        return;
      }
      const removal=session.pending;
      if(removal?.kind==="active-removal"&&removal.spokenReady&&
         (resting()||!api.activeRemovalVoiceLabel?.(state().ACTIVE,removal.command,removal.voice?.file))){
        session.pending=null;render();
        return status("The workout or audio changed. Nothing was removed.");
      }
      listen(true,false,null,true);
    });
    function clearPhysicalReadback(){
      if(!session?.physicalReadback)return;
      if(session.status===session.physicalReadback)status("Private profile readback closed.");
      delete session.physicalReadback;
    }
    window.addEventListener("rw-private-physical-readback-revoke",clearPhysicalReadback);
    window.addEventListener("rw-private-physical-readback-revoke",()=>{
      remainingPeerEpoch++;
      remainingVoice?.abort();
    });
    function cancelDepartedQuestion() {
      const scope = session, pending = scope?.question;
      if (!pending) return;
      delete scope.question;
      pending.abort();
      if (scope.status === "Thinking…") status("That question was interrupted. Ask again when you’re ready.");
    }
    function cancelDepartedLoad(){
      if(session?.pending?.kind!=="load")return;
      session.pending=null;
      status("Weight review closed. Nothing was saved.");
    }
    window.addEventListener("hashchange",event=>{
      cancelDepartedLoad();
      cancelDepartedQuestion();
      clearPhysicalReadback();
      phaseCueVisitStarted=Date.now();
      routeEpoch++;
      revokeTypedPortionLease();
      if(session){
        if(session.pending?.timerReviewVisible||scopedWrite(session.pending?.command?.type)||session.pending?.kind==="assisted"||session.pending?.repeatVoice||earlierBpm(session.pending?.command?.type)||exactStrengthVoice(session.pending?.command?.type)||privateSetVoiceReview(session.pending)||isSpokenSupersetRound(session.pending))session.pending=null;
        delete session.stationChoice;
        delete session.completeSetReceipt;
        delete session.privateSetUndo;
        const departed=event?.oldURL ? new URL(event.oldURL).hash : undefined;
        if(session.listening&&(departed===session.listening.path||session.listening.path!==window.location?.hash))
          endNavigatedListen();
      }
    });
    window.addEventListener("pagehide",()=>{
      cancelDepartedLoad();
      cancelDepartedQuestion();
      clearPhysicalReadback();
      routeEpoch++;
      if(session?.pending?.timerReviewVisible||scopedWrite(session?.pending?.command?.type)||session?.pending?.kind==="assisted"||session?.pending?.repeatVoice||earlierBpm(session?.pending?.command?.type)||exactStrengthVoice(session?.pending?.command?.type)||privateSetVoiceReview(session?.pending)||isSpokenSupersetRound(session?.pending))session.pending=null;
      revokeTypedPortionLease();
      endNavigatedListen();
    });
    document.addEventListener("visibilitychange", () => {
      phaseCueVisitStarted=Date.now();
      if(document.hidden){
        cancelDepartedLoad();
        cancelDepartedQuestion();
        clearPhysicalReadback();
      }
      if (!document.hidden) {
        if(session?.interruptedRecoveryBpm?.valid()&&!currentPrompt())
          status("Heart rate wasn’t saved. Check in again and say your BPM for this interval.");
        else if(currentPrompt()&&prompted.finalWakeRecovery?.())
          status("That final-set reply wasn’t saved. "+effortRetryHint());
        return;
      }
      routeEpoch++;
      if(session?.pending?.timerReviewVisible||scopedWrite(session?.pending?.command?.type)||session?.pending?.kind==="assisted"||session?.pending?.repeatVoice||earlierBpm(session?.pending?.command?.type)||exactStrengthVoice(session?.pending?.command?.type)||privateSetVoiceReview(session?.pending)||isSpokenSupersetRound(session?.pending))session.pending=null;
      revokeTypedPortionLease();
      if(!session)return;
      delete session.stationChoice;
      delete session.privateSetUndo;
      session.interruptedRecoveryBpm=captureInterruptedRecoveryBpm();
      // An automatic final-set question interrupted by the app moving away
      // can still be retried by a fresh deliberate wake in the same rest.
      const interruptedSet=session.listening;
      if(interruptedSet?.automaticEffort&&interruptedSet.mixEffort)
        rememberFinalFeedbackWake(interruptedSet.prompt);
      if (prompted?.type === "effort" && validPromptTarget(prompted)) prompted.controller.abort();
      else clearPrompt();
      clearTimeout(listenTimer);
      session.listening = null;
      silence();
      native({type:"guidedStop"});
      status("Mic off. Check in again when ready.");
    });
    const assistanceHelp="For an assisted set, state the set number, actual reps and positive assistance with units, like “Set 1 done: 8 reps with 40 pounds of assistance.” Nothing was logged.";
    const assistanceTap="Tap Confirm on the assistance review. Nothing was logged.";
    function exactAssistedRow(workout,n,ordinal){
      const e=n?.e,z=e?.sets[n.si];
      if(!workout||workout.interval||workout.outdoorRun||workout.phaseTimer||resting()||
         e?.kind!=="strength"||e.assisted!==true||e.skipped||e.timed||e.sides||e.group||
         z?.done!==false||z.t!=="n"||z.side!=null||typeof e.uid!=="string"||!e.uid||
         workout.exercises.filter(row=>row.uid===e.uid).length!==1||typeof z.id!=="string"||!z.id||
         e.sets.filter(row=>row.id===z.id).length!==1||String(setNumber(e,n.si))!==String(ordinal)||
         e.sets.filter((row,i)=>String(setNumber(e,i))===String(ordinal)).length!==1)return null;
      return z;
    }
    async function applyAssistedReview(old,writeLease){
      const scope=session,{ACTIVE,S}=state(),n=currentSet();
      const visible=()=>scope===session&&available()&&routeEpoch===old.visit&&!document.hidden&&window.location?.hash==="#train";
      const changed="The set or workout changed. Nothing was logged.";
      const row=exactAssistedRow(ACTIVE,n,old.ordinal);
      if(!visible()||!row||Date.now()>=old.expiry||old.set!==targetKey(n)||old.values.u!==S.settings.units||
         old.workoutTarget!==workoutTarget(ACTIVE)||old.target!==actionTarget(ACTIVE,n)){
        render();
        return status(changed);
      }
      const id=row.id,liftId=n.e.uid;
      scope.applying=true;
      let committed;
      try{
        const result=await dispatchAction({type:"log_set",fromGuided:true,target:old.target,
          workoutTarget:old.workoutTarget,values:old.values,
          ...(writeLease?{guidedAssistanceLease:()=>visible()&&Date.now()<old.expiry&&
            state().S.settings.units===old.values.u&&writeLease()}:{})});
        if(!result?.ok){if(visible())status(result.message||changed);return;}
        committed=await window.RWDB?.get("kv","active");
      }catch{
        if(visible())status("I couldn’t verify the assisted set. Check Plan before trying again.");
        return;
      }finally{
        scope.applying=false;
        if(visible())render();
      }
      if(!visible())return;
      const lift=committed?.exercises?.find(e=>e.uid===liftId),saved=lift?.sets?.[n.si];
      if(committed?.id!==ACTIVE.id||committed?.start!==ACTIVE.start||lift?.assisted!==true||
         saved?.id!==id||saved.done!==true||!Number.isFinite(saved.at)||saved.at!==row.at||saved.r!==old.values.r||
         saved.w!==old.values.w||saved.u!==old.values.u)
        return status("I couldn’t verify the assisted set. Check Plan before trying again.");
      return status(`Logged ${n.e.name}, set ${old.ordinal}: ${old.amount}.`);
    }
    function canSpeakWorkoutReview(origin) {
      const scope=session,{ACTIVE,S}=state();
      return !!origin&&origin.scope===scope&&origin.workout===ACTIVE&&origin.visit===routeEpoch&&origin.reviewEpoch===privateReviewEpoch&&
        window.location?.hash==="#train"&&!document.hidden&&available()&&!scope.conversation&&!scope.quiet&&
        scope.spoken&&scope.followUp&&S.settings.guideSpoken===true&&S.settings.guideConfirmationMic===true&&
        canListen()&&!micMuted()&&restPhoneReadbackEnabled()&&!document.querySelector("#sheet");
    }
    const scopedReviewSubject=change=>namedAmrapVoice(change.command?.type)?"this amrap set":namedSideVoice(change.command?.type)?`this ${change.command.side} set`:earlierBpm(change.command?.type)?"this interval heart rate":change.repeatVoice?"this same load set":exerciseRecoveryWrite(change.command?.type)?"this exercise feedback":
      change.kind==="assisted"?"this assisted set":
      timedSetWrite(change.command?.type)?"this timed set":
        plannedIntervalWrite(change.command?.type)?"these intervals":plannedSteadyWrite(change.command?.type)?"this steady cardio start":
          steadyClockWrite(change.command?.type)?(change.command.type==="apply_pause_steady_cardio"?"this steady cardio pause":"this steady cardio resume"):
          steadyStopWrite(change.command?.type)?"this cardio stop":
            intervalStopWrite(change.command?.type)?"this interval stop":"this set and rest";
    function canSpeakPrivateGuidedReadback(origin){
      const {ACTIVE,S}=state(), scope=session;
      return !!origin&&origin.scope===scope&&origin.workout===ACTIVE&&origin.visit===routeEpoch&&
        origin.reviewEpoch===privateReviewEpoch&&window.location?.hash==="#train"&&!document.hidden&&
        available()&&!scope.conversation&&!scope.quiet&&!scope.localTurn&&!scope.listening&&
        scope.spoken&&S.settings.guideSpoken===true&&restPhoneReadbackEnabled()&&!micMuted()&&
        !currentPrompt()&&!document.querySelector("#sheet");
    }
    function activeRemovalVoiceLease(origin,command,recognition,peer,file){
      const workout=state().ACTIVE;
      return !!origin?.shortcut&&canSpeakPrivateGuidedReadback(origin)&&
        state().S.settings.guideConfirmationMic===true&&window.RW_NATIVE?.platform==="ios"&&
        origin.workoutKey===command.target&&workoutTarget(workout)===command.target&&
        listenId===recognition&&remainingPeerEpoch===peer&&!resting()&&
        api.activeRemovalVoiceLabel?.(workout,command,file)===true;
    }
    const supersetsManual="Use Add round in Plan to add one set to both exercises. No sets were added.";
    function supersetVoiceReady(origin,review,recognition,peer,minimum=6000){
      const {ACTIVE,S,restEnd}=state(), scope=session;
      return origin?.shortcut===true&&origin.workoutKey===review.expected&&workoutTarget(ACTIVE)===review.expected&&
        ACTIVE===review.workout&&listenId===recognition&&remainingPeerEpoch===peer&&
        Date.now()>=origin.started&&Date.now()-origin.started<18000&&canSpeakPrivateGuidedReadback(origin)&&
        window.RW_NATIVE?.platform==="ios"&&S.voiceEngine==="device"&&S.settings.guideConfirmationMic===true&&
        !scope.stationChoice&&optionalWorkoutCueAudioReady?.()===true&&api.workoutMusicObservedPlaying?.()!==true&&
        (review.clock===null?!(restEnd>0):restEnd===review.clock&&review.clock-Date.now()>minimum);
    }
    async function spokenSupersetRound(text,expectedPrompt,nativeReview,origin){
      const request=supersetRoundRequest.test(text.trim());
      const response=supersetRoundResponse.exec(text.trim());
      const scope=session, pending=scope.pending, recognition=listenId, peer=remainingPeerEpoch;
      if(!request&&!response&&!isSpokenSupersetRound(pending))return false;
      if(response&&isSpokenSupersetRound(pending)){
        scope.pending=null;render();
        const voice=pending.voice, review=pending.review, visit=routeEpoch;
        const visible=()=>!!voice&&scope===session&&!scope.pending&&routeEpoch===visit&&
          scope.voice===voice.voice&&canSpeakPrivateGuidedReadback(voice.origin)&&
          supersetVoiceReady(origin,review,recognition,voice.peer)&&recognition>voice.recognition&&
          origin.started>=voice.completed&&Date.now()<pending.expiry;
        if(response[1].toLowerCase()==="cancel"){status("Superset review canceled. No sets were added.");return true;}
        if(!nativeReview||expectedPrompt||!pending.spokenReady||!visible()){status(supersetsManual);return true;}
        scope.applying=true;
        let result;
        try{result=await api.commitSpokenSupersetRound?.(review,visible);}catch{}
        finally{scope.applying=false;}
        if(scope!==session||routeEpoch!==visit||document.hidden||window.location?.hash!=="#train")return true;
        render();
        const message=result?.message||"I couldn’t verify the save. Check Plan before adding another round.";
        status(message);
        if(result?.ok===true){
          const exact=workoutTarget(state().ACTIVE);
          const owns=()=>scope===session&&routeEpoch===visit&&listenId===recognition&&remainingPeerEpoch===voice.peer&&
             scope.status===message&&scope.voice===voice.voice&&state().S.voiceEngine==="device"&&
             state().S.settings.guideConfirmationMic===true&&state().ACTIVE===review.workout&&workoutTarget(state().ACTIVE)===exact&&
             canSpeakPrivateGuidedReadback(origin)&&optionalWorkoutCueAudioReady?.()===true&&api.workoutMusicObservedPlaying?.()!==true&&
             (review.clock===null?!(state().restEnd>0):state().restEnd===review.clock&&review.clock-Date.now()>5500);
          if(owns())await speakOwnedWorkoutReview(message,owns);
        }
        return true;
      }
      if(isSpokenSupersetRound(pending)){
        scope.pending=null;render();
        if(!request){status(supersetsManual);return true;}
      }
      if(!request||expectedPrompt||pending&&!isSpokenSupersetRound(pending)||!nativeReview||origin?.shortcut!==true||
         pendingSetFeedbackDrafts().length||pendingExerciseFeedbackDrafts().length){status(supersetsManual);return true;}
      const review=api.prepareSpokenSupersetRound?.();
      if(!review||!supersetVoiceReady(origin,review,recognition,peer,20000)){status(supersetsManual);return true;}
      const textLine=`Add one blank set to ${review.names[0]} and ${review.names[1]}? No sets have been added.`;
      const expiry=Date.now()+30000, choice=scope.pending={kind:"superset-round-voice",description:textLine,review,expiry};
      const voice=scope.voice;
      const owned=()=>scope.pending===choice&&scope.voice===voice&&Date.now()<expiry&&supersetVoiceReady(origin,review,recognition,peer);
      status(textLine);render();
      scope.applying=true;
      try{
        const spoken=await speakOwnedWorkoutReview(`Add one blank set to ${review.names[0]} and ${review.names[1]}. Run Workout Coach Check-in again. Say confirm, followed by the words this superset round. To cancel, say cancel followed by those same words.`,owned);
        if(spoken===true&&owned()){
          choice.voice={origin,recognition,peer,voice,completed:Date.now()};
          choice.spokenReady=true;
          // These exact words are written, not spoken; keep the actual
          // spoken prompt in the echo guard without treating this UI as audio.
          status(textLine+" Use another Workout Coach Check-in and say “confirm this superset round” or “cancel this superset round”.",true);
        }else if(scope===session&&scope.pending===choice){
          scope.pending=null;render();status(supersetsManual);
        }
      }finally{scope.applying=false;}
      return true;
    }
    async function speakOwnedWorkoutReview(line,owned){
      const synth=window.speechSynthesis, scope=session;
      if(!owned()||!synth||synth.speaking||synth.pending||audio&&!audio.paused||
         request&&request!==finishedRoutineSay||Date.now()<nativeRoutineCueUntil)return false;
      const controller=request=new AbortController(), deadline=Date.now()+13500;
      const watch=setInterval(()=>{
        if(!owned()||request!==controller||scope!==session||Date.now()>=deadline)controller.abort();
      },100);
      rememberLine(line);
      try{return await speakOnDevice(line,controller.signal,scope.style,true)&&owned();}
      finally{clearInterval(watch);if(request===controller)request=null;}
    }
    function exactExerciseRecovery(workout){
      if(!workout||workout.interval||workout.outdoorRun||workout.phaseTimer)return null;
      const outstanding=pendingExerciseFeedbackDrafts();
      if(outstanding.length!==1)return null;
      const exercise=outstanding[0].exercise, key=exerciseFeedbackDraftKey(exercise);
      if(!key||pendingExerciseWrites.has(key)||!exercise.sets.every(row=>row.done===true&&Number.isFinite(row.at)))return null;
      const note=exerciseFeedbackDrafts.get(key);
      const noExtras=typeof note==="string"&&/^(?:(?:this|that|the) exercise felt )?(?:(?:too |very )?(?:hard|easy)|about right|just right)[.!]?$/i.test(note.trim());
      const effort=noExtras&&RWGuided.parseFeedback(note).effort;
      if(!["hard","easy","right"].includes(effort))return null;
      return {exercise,key,note,effort};
    }
    async function reviewExerciseRecovery(origin){
      const scope=session, {ACTIVE:workout}=state();
      if(!origin||!canSpeakWorkoutReview(origin)||currentPrompt()||scope.pending||
         Date.now()<origin.started||Date.now()-origin.started>=18000)return status(exerciseRecoveryNoWrite);
      const exact=workoutTarget(workout), prior=exactExerciseRecovery(workout), recognition=listenId;
      if(!exact||origin.workoutKey!==exact||!prior)return status(exerciseRecoveryNoWrite);
      const owns=()=>{
        const live=exactExerciseRecovery(workout);
        return scope===session&&canSpeakWorkoutReview(origin)&&workoutTarget(workout)===exact&&
          live?.exercise===prior.exercise&&live.key===prior.key&&live.note===prior.note;
      };
      let stored;
      try{stored=await window.RWDB?.get("kv","active");}catch{}
      if(!owns()||recognition!==listenId||scope.listening||workoutTarget(stored)!==exact||scope.pending||currentPrompt())
        return status(exerciseRecoveryNoWrite);
      const pending=scope.pending={kind:"action",command:{type:"recover_exercise_feedback",workoutTarget:exact},
        spokenOrigin:origin,exerciseRecovery:{...prior,owns},expiry:Date.now()+30000};
      const label=({hard:"Hard",easy:"Easy",right:"About right"})[prior.effort];
      const question=pending.description=`Review the unsaved exercise rating for ${prior.exercise.name}: ${label}. Run Workout Coach Check-in again and say “save this exercise feedback” or “cancel this exercise feedback”.`;
      render();
      return askPrompt({type:"confirmation",privateRead:true,question,scopedWorkoutReview:pending,shortcutOnly:true,
        spokenQuestion:"One unsaved exercise rating is ready. Run Workout Coach Check-in again, then say save, followed by the words this exercise feedback.",
        valid:()=>scope.pending===pending&&Date.now()<pending.expiry&&owns()});
    }
    async function saveExerciseRecovery(old,approved,visible){
      const scope=session,workout=state().ACTIVE,recovery=old.exerciseRecovery;
      if(!approved||!recovery?.owns()||!visible()||Date.now()>=old.expiry)return status(exerciseRecoveryNoWrite);
      scope.applying=true;
      const valid=()=>visible()&&Date.now()<old.expiry&&recovery.owns();
      let result;
      try{result=await savePromptAnswer({type:"effort",workout,exercise:recovery.exercise,valid,exerciseRecoveryLease:valid},
        recovery.note,{preserveRecordedCardioTime:true});}
      catch{result={ok:false,reason:"storage"};}
      finally{scope.applying=false;}
      if(result?.ok){
        if(exerciseFeedbackDrafts.get(recovery.key)===recovery.note)exerciseFeedbackDrafts.delete(recovery.key);
        syncExerciseFeedbackDrafts();refreshSetFeedbackDrafts?.();
      }
      if(scope!==session||!visible())return;
      render();
      if(!result?.ok)return status(result?.reason==="changed"?exerciseRecoveryNoWrite:
        "I couldn’t verify that save. Check Plan; I won’t retry it automatically.");
      status("Exercise feedback saved.",true);
      // The exact exercise rating has already been read back from storage.
      // Speak only a generic receipt with the explicitly selected local voice.
      const exact=workoutTarget(workout), localMusic=api.captureDeviceVoiceOverLocalMusic?.(),
        synth=window.speechSynthesis, now=Date.now();
      const owns=()=>scope===session&&visible()&&canSpeakPrivateGuidedReadback(old.spokenOrigin)&&
        workoutTarget(workout)===exact&&state().S.voiceEngine==="device"&&
        !scope.pending&&!scope.applying&&!currentPrompt()&&!state().restPaused&&(!resting()||state().restEnd-Date.now()>=10000)&&
        (!audio||audio.paused)&&!document.querySelector('#sheet,dialog[open],[role="dialog"][aria-modal="true"]')&&
        (localMusic?localMusic():optionalWorkoutCueAudioReady?.()===true);
      if(!owns()||synth?.speaking||synth?.pending||request&&request!==finishedRoutineSay)return;
      let persisted,timeout;
      try{persisted=await Promise.race([window.RWDB?.get("kv","state"),
        new Promise(resolve=>{timeout=setTimeout(()=>resolve(null),600);})]);}
      catch{}finally{clearTimeout(timeout);}
      const settings=persisted?.settings;
      if(!owns()||Date.now()-now>=600||synth?.speaking||synth?.pending||request&&request!==finishedRoutineSay||
         persisted?.voiceEngine!=="device"||settings?.deviceRoutineReadback!==true||settings.deviceVoiceFallback===false||
         settings.guideSpoken!==true||settings.coachMicMuted||settings.guideQuiet)return;
      const controller=request=new AbortController(), end=Date.now()+2500;
      const watch=setInterval(()=>{if(!owns()||request!==controller||Date.now()>=end)controller.abort();},100);
      try{await speakOnDevice("Feedback saved.",controller.signal,scope.style,true);}
      finally{clearInterval(watch);if(request===controller)request=null;}
    }
    const canSpeakSameLoadReview=origin=>canSpeakWorkoutReview(origin)&&
      !document.querySelector('dialog[open],[role="dialog"][aria-modal="true"]')&&optionalWorkoutCueAudioReady?.()===true;
    async function applySpokenSameLoad(old,approved,n,recognized) {
      const scope=session, workout=state().ACTIVE, row=n?.e.sets[n.si];
      const changed="The same-load set or workout changed. Nothing was logged.";
      const visible=()=>scope===session&&approved()&&canSpeakSameLoadReview(old.spokenOrigin)&&
        listenId===recognized&&!scope.listening;
      if(!row||!visible()||old.set!==targetKey(n)||workoutTarget(workout)!==old.workoutTarget||
         actionTarget(workout,n)!==old.target||resting())return status(changed);
      let result, stored;
      scope.applying=true;
      try {
        result=await dispatchAction({type:"log_set",fromGuided:true,target:old.target,workoutTarget:old.workoutTarget,
          values:old.values,repeatSameLoad:true,guidedSameLoadLease:visible});
        if(result?.ok)stored=await window.RWDB?.get("kv","active");
      }catch{}
      finally{scope.applying=false;}
      if(!visible())return;
      if(!result?.ok)return status(result?.message||"I couldn’t save or verify that set. Check Plan.");
      const saved=stored?.exercises?.[n.ei]?.sets?.[n.si];
      if(stored?.id!==workout.id||stored?.start!==workout.start||stored.exercises?.[n.ei]?.uid!==n.e.uid||
        saved?.id!==row.id||saved.done!==true||!Number.isFinite(saved.at)||saved.at!==row.at||
        saved.w!==old.values.w||saved.u!==old.values.u||saved.r!==old.values.r||
        stored.restEnd!==workout.restEnd)
        return status("I couldn’t verify that set. Check Plan before trying again.");
      const rest=state().restEnd, seconds=Math.max(0,Math.ceil((rest-Date.now())/1000));
      const receipt=`Logged ${n.e.name}, set ${old.number}: ${old.values.r} reps at ${old.amount}.`+
        (seconds?" Rest for "+seconds+" seconds.":"");
      if(currentPrompt())return toast(receipt);
      status(receipt);
      if((rest&&seconds<10)||!canSpeakPrivateGuidedReadback(old.spokenOrigin)||
         optionalWorkoutCueAudioReady?.()!==true)return;
      const line="Set logged.", key=clipKey(line,scope), cached=cachedSelectedEffort(line,scope);
      const current=()=>visible()&&canSpeakPrivateGuidedReadback(old.spokenOrigin)&&!currentPrompt()&&
        row.done===true&&row.at===saved.at&&row.r===saved.r&&row.w===saved.w&&row.u===saved.u&&
        optionalWorkoutCueAudioReady?.()===true&&(!rest||rest===state().restEnd&&rest-Date.now()>=9500);
      if(!current())return;
      if(!cached)return say(receipt,true,false,true,line);
      const controller=request=new AbortController();
      const clipOwned=()=>current()&&!controller.signal.aborted&&request===controller&&
        selectedEffortCacheAllowed(scope)&&clipKey(line,scope)===key;
      const watchdog=setInterval(()=>{if(!clipOwned())controller.abort();},120);
      try { await (playRestWorkoutClip||playWorkoutPrompt)(cached,controller.signal,clipOwned); }
      finally{clearInterval(watchdog);if(request===controller)request=null;}
    }
    function propose(change, text) {
      revokeTypedPortionLease();
      const createdAt=Date.now();
      const pending = session.pending = {...change, description:text, createdAt, expiry:createdAt + (change.repeatVoice||earlierBpm(change.command?.type)||exactStrengthVoice(change.command?.type)||freshSteadyReview(change.command?.type)?30000:90000)};
      status(text);
      render();
      if(exactStrengthVoice(change.command?.type)&&canSpeakSameLoadReview(change.spokenOrigin)){
        return askPrompt({type:"confirmation",privateRead:true,question:text,
          spokenQuestion:(change.amrapDraft||change.sideDraft).spoken+` Run Workout Coach Check-in again. Say confirm, followed by the words ${scopedReviewSubject(change)}.`,
          scopedWorkoutReview:pending,shortcutOnly:true,
          valid:()=>session?.pending===pending&&Date.now()<pending.expiry&&canSpeakSameLoadReview(change.spokenOrigin)&&
            workoutTarget(state().ACTIVE)===pending.command.workoutTarget});
      }
      if(earlierBpm(change.command?.type)&&canSpeakSameLoadReview(change.spokenOrigin)){
        return askPrompt({type:"confirmation",privateRead:true,question:text,
          spokenQuestion:`Interval ${change.command.round}${change.intervalLabel?" of "+change.intervalLabel:""}: ${change.command.bpm} beats per minute. Run Workout Coach Check-in again. Say confirm, followed by the words this interval heart rate.`,
          scopedWorkoutReview:pending,shortcutOnly:true,
          valid:()=>session?.pending===pending&&Date.now()<pending.expiry&&canSpeakSameLoadReview(change.spokenOrigin)&&
            workoutTarget(state().ACTIVE)===pending.command.workoutTarget});
      }
      if(change.repeatVoice&&canSpeakSameLoadReview(change.spokenOrigin)){
        const subject=scopedReviewSubject(change);
        const amount=change.amount.replace(/\blb\b/,"pounds").replace(/\bkg\b/,"kilograms");
        return askPrompt({type:"confirmation",privateRead:true,
          question:text+' Run Workout Coach Check-in again and say “confirm '+subject+'” or “cancel '+subject+'.”',
          spokenQuestion:`Set ${change.number}: ${change.values.r} reps at the same weight, ${amount}. Run Workout Coach Check-in again. To approve, say confirm, followed by the words this same load set.`,
          scopedWorkoutReview:pending,shortcutOnly:true,
          valid:()=>session?.pending===pending&&Date.now()<pending.expiry&&canSpeakSameLoadReview(change.spokenOrigin)&&
            workoutTarget(state().ACTIVE)===pending.workoutTarget&&actionTarget(state().ACTIVE,currentSet())===pending.target});
      }
      if((change.kind==="assisted"||scopedWrite(change.command?.type))&&canSpeakWorkoutReview(change.spokenOrigin)){
        const subject=scopedReviewSubject(change);
        const interval=plannedCardioWrite(change.command?.type), steady=plannedSteadyWrite(change.command?.type), clock=steadyClockWrite(change.command?.type), voiceOnly=scopedCardioWrite(change.command?.type);
        const question=text+(steady||clock?" Run Workout Coach Check-in again.":"")+
          " Say “confirm "+subject+"” or “cancel "+subject+"”"+(voiceOnly?".":", or use the buttons.");
        const spoken=steady?`The planned steady cardio is ${change.steadySeconds} seconds. To approve, run Workout Coach Check-in again, then say confirm, followed by the words this steady cardio start.`:
          clock?`To ${change.command.type==="apply_pause_steady_cardio"?"pause":"resume"} steady cardio, run Workout Coach Check-in again, then say confirm, followed by the words ${subject}.`:
          text.replace(/(?:Tap )?Confirm or [Cc]ancel\./,"")+
          " To approve, say confirm, followed by the words "+subject+"."+(voiceOnly?"":" Or use the buttons.");
        return askPrompt({type:"confirmation",privateRead:true,question,spokenQuestion:spoken,scopedWorkoutReview:pending,shortcutOnly:steady||clock,
          valid:()=>session?.pending===pending&&Date.now()<pending.expiry&&canSpeakWorkoutReview(change.spokenOrigin)&&
            workoutTarget(state().ACTIVE)===(pending.command?.workoutTarget??pending.workoutTarget)&&
            (!interval||!phaseCue(currentSet()))});
      }
      if(change.command?.type==="record_cardio_metric_pair"&&canSpeakPrivateGuidedReadback(change.cardioMetricVoiceOrigin))
        return say(text,true,false,true,"Both cardio readings are ready for review. Use your Guided Shortcut and say confirm or cancel.");
      if(change.kind==="assisted"||change.repeatSameLoad||privateMetric(change.command?.type)||scopedWrite(change.command?.type))return status(text);
      // Private set details cannot use cloud speech. If the athlete has
      // neither phone-voice permission, keep the exact review on screen.
      if(change.kind==="set"&&change.privateRead===true&&!effortPhoneReadbackAllowed())return status(text);
      if(timerEdit(change.command?.type)&&!restPhoneReadbackEnabled())return sayPrivateRest(text);
      if (!session.conversation && session.followUp && session.spoken && canListen() && !micMuted() && !session.quiet) {
        const scope = session;
        return askPrompt({type:"confirmation", question:text, privateRead:change.privateRead===true,standardSetVoice:change.kind==="set"&&Object.hasOwn(change.values??{},"r"),
          // Keep the previously selected music-compatible route for the
          // exact confirmation, even if transient playback evidence ages.
          preserveWakeMusic:(change.kind==="set"||change.command?.type==="finish_workout"||timerEdit(change.command?.type))&&
            change.preserveWakeMusic===true&&window.location?.hash==="#train"&&window.RW_NATIVE?.platform==="ios",
          ...(timerEdit(change.command?.type)?{timerConfirmation:pending}:{}),
          ...(change.command?.type==="finish_workout"?{finishConfirmation:pending}:{}),
          valid:() => session === scope && session.pending === pending && Date.now() < pending.expiry&&
            (!pending.timerMicCurrent||pending.timerMicCurrent())&&
            (change.command?.type!=="finish_workout"||workoutTarget(state().ACTIVE)===pending.command.target)});
      }
      if(timerEdit(change.command?.type))return sayPrivateRest(text);
      return say(text,true,false,change.privateRead===true);
    }
    async function announcePairedNext(scope,workout,n,text,proof){
      const fallback=()=>announceSetReceipt(text);
      if(cachedSelectedEffort("Set logged.",scope))return fallback();
      const next=currentSet(), first=n.e, row=first?.sets[n.si], following=next?.e, second=following?.sets[next.si];
      const ordinary=e=>e?.kind==="strength"&&!e.skipped&&!e.timed&&!e.assisted&&!e.sides;
      if(!first?.group||!ordinary(first)||!ordinary(following)||!row?.id||row.t!=="n"||row.side||
         row.done!==true||!Number.isFinite(row.at)||!second?.id||second.t!=="n"||second.side||second.done!==false||
         next.si!==n.si||first===following||first.group!==following.group||
         workout.exercises.filter(e=>e.group===first.group).length!==2)return fallback();
      const exact=workoutTarget(workout), synth=window.speechSynthesis;
      const owned=(limit=2500)=>session===scope&&enabled()&&state().ACTIVE===workout&&workoutTarget(workout)===exact&&
        routeEpoch===proof.visit&&privateReviewEpoch===proof.epoch&&remainingPeerEpoch===proof.peer&&listenId===proof.listen&&
        window.location?.hash==="#train"&&!document.hidden&&!micMuted()&&!scope.quiet&&!scope.localTurn&&!scope.pending&&
        !scope.applying&&!scope.conversation&&!scope.listening&&!currentPrompt()&&!scope.stationChoice&&
        !document.querySelector('#sheet,dialog[open],[role="dialog"][aria-modal="true"]')&&
        !state().restEnd&&!state().restPaused&&!workout.phaseTimer&&!workout.interval&&!workout.outdoorRun&&
        scope.spoken&&state().S.settings.guideSpoken===true&&restPhoneReadbackEnabled()&&
        currentSet()?.e===following&&following.sets[next.si]===second&&Date.now()>=proof.at&&Date.now()-proof.at<limit;
      const audioAvailable=()=>optionalWorkoutCueAudioReady?.()===true&&!!synth&&!synth.speaking&&!synth.pending&&!request;
      if(!owned()||!audioAvailable())return status(text);
      status(text);
      let timeout, verified;
      try{
        verified=await Promise.race([
          Promise.all([readNextSetIdentity?.(),window.RWDB?.get("kv","state")]),
          new Promise(resolve=>{timeout=setTimeout(()=>resolve(null),650);})
        ]);
      }catch{}finally{clearTimeout(timeout);}
      if(!owned()||!audioAvailable())return;
      const [answer,saved]=verified??[];
      const policy=saved?.settings;
      if(!policy||policy.deviceRoutineReadback!==true||policy.deviceVoiceFallback===false||
         policy.guideSpoken!==true||policy.coachMicMuted||policy.guideQuiet)return;
      // The shared reader speaks only a built-in name and the verified next
      // row's ordinal. It never exposes a custom label or a planned load.
      if(!answer?.speech)return fallback();
      const controller=request=new AbortController();
      const watchdog=setInterval(()=>{
        if(!owned(7000)||optionalWorkoutCueAudioReady?.()!==true)controller.abort();
      },120);
      try{await speakOnDevice("Set logged. "+answer.speech,controller.signal,scope.style,true);}
      finally{clearInterval(watchdog);if(request===controller)request=null;}
    }
    async function confirm(fromButton=false,spokenApproval=null,nativeReview=false) {
      const old = session.pending, recognized=listenId, confirmationAt=Date.now();
      const pairedProof={visit:routeEpoch,epoch:privateReviewEpoch,peer:remainingPeerEpoch,listen:recognized,at:confirmationAt};
      if(old?.kind==="warmup-set-voice")return status("Use a fresh Guided Shortcut for the exact warm-up set. Nothing was logged.");
      if(old?.kind==="occupied-substitute-voice")return status("Use a fresh Guided Shortcut to confirm the occupied substitute. Nothing changed.");
      if(old?.kind==="cooldown-routine-voice")return status("Use a fresh Guided Shortcut for the exact cool-down change. Nothing changed.");
      if(privateSetVoiceReview(old))return status(old.kind==="planned-set-skip-voice"?
        "Use a fresh Guided Shortcut for the exact set skip. Nothing was skipped.":
        "Use a fresh Guided Shortcut for the exact set correction. Nothing changed.");
      if(completedDistanceWrite(old?.command?.type)){session.pending=null;render();return status(completedDistanceNoWrite,true);}
      if(old?.kind==="active-removal"){
        if(!fromButton)return status("Tap Confirm on that exact removal review. Nothing was removed.");
        session.pending=null;
        const scope=session, visit=routeEpoch;
        const visible=()=>session===scope&&routeEpoch===visit&&window.location?.hash==="#train"&&
          !document.hidden&&state().ACTIVE===old.workout&&Date.now()<old.expiry;
        if(!visible()){render();return status("That removal review expired. Nothing was removed.");}
        scope.applying=true;
        let result;
        try{result=await dispatchAction({...old.command,guidedReviewVisible:visible});}
        catch{}
        finally{scope.applying=false;}
        if(session!==scope||routeEpoch!==visit)return;
        render();
        return status(result?.message||"I couldn’t verify the removal. Check Plan before trying again.");
      }
      const approved=!!old&&spokenApproval?.pending===old&&spokenApproval.visible();
      if(exactStrengthVoice(old?.command?.type)){
        if(!approved)return status(strengthNoWrite(old.command.type));
        const scope=session, valid=()=>scope===session&&spokenApproval.visible()&&listenId===recognized&&
          canSpeakSameLoadReview(old.spokenOrigin)&&Date.now()<old.expiry;
        session.pending=null;
        scope.applying=true;
        let result;
        try{result=await (old.amrapDraft||old.sideDraft).commit(valid);}
        catch{}
        finally{scope.applying=false;}
        if(!valid())return;
        if(result?.ok!==true)return status(result?.text||strengthNoWrite(old.command.type));
        if(currentPrompt())return toast(result.text);
        const left=state().restEnd-Date.now();
        if(state().restEnd&&left<10000)return status(result.text);
        return say(result.text,true,false,true,"Set logged.");
      }
      if(earlierBpm(old?.command?.type)){
        if(!approved)return status(earlierBpmNoWrite);
        const scope=session, valid=()=>scope===session&&spokenApproval.visible()&&listenId===recognized&&
          canSpeakSameLoadReview(old.spokenOrigin)&&Date.now()<old.expiry;
        session.pending=null;
        scope.applying=true;
        let result;
        try{result=await dispatchAction({...old.command,guidedReviewVisible:valid});}
        catch{}
        finally{scope.applying=false;}
        if(!valid())return;
        if(result?.ok!==true||result.round!==old.command.round||result.bpm!==old.command.bpm)
          return status(result?.message||earlierBpmNoWrite);
        if(currentPrompt())return toast(result.message);
        return say(result.message,true,false,true);
      }
      if(old?.repeatVoice&&!fromButton&&!approved)
        return status("Use a fresh Guided Shortcut or Confirm on the written same-load review. Nothing was logged.");
      if(old?.repeatVoice&&prompted?.scopedWorkoutReview===old)clearPrompt();
      if(exerciseRecoveryWrite(old?.command?.type)){
        if(!approved)return status(exerciseRecoveryNoWrite);
        session.pending=null;
        return saveExerciseRecovery(old,approved,spokenApproval.visible);
      }
      if(old?.kind==="assisted"){
        if(!fromButton&&!approved)return status(assistanceTap+" "+old.description);
        if(prompted?.scopedWorkoutReview===old)clearPrompt();
        session.pending=null;
        return applyAssistedReview(old,approved?spokenApproval.visible:undefined);
      }
      if(scopedCardioWrite(old?.command?.type)&&!approved)
        return status(cardioNoWrite(old.command.type));
      if(setWithRestWrite(old?.command?.type)&&!fromButton&&!approved)
        return status("Tap Confirm on the set and rest review. Nothing was logged or started. "+old.description);
      if(timedSetWrite(old?.command?.type)&&old.spokenOrigin&&!fromButton&&!approved)
        return status("Use Confirm on the timed set review. Nothing was logged.");
      if(scopedWrite(old?.command?.type)&&prompted?.scopedWorkoutReview===old)clearPrompt();
      session.pending = null;
      if (!old || old.expiry < Date.now()) {
        render();
        if(setWithRestWrite(old?.command?.type))return status("That set and rest review expired. Nothing was logged or started.");
        return timedSetWrite(old?.command?.type)?status("That timed set review expired. Nothing was logged."):
          say("There’s nothing current to confirm. Check in again.");
      }
      const {ACTIVE,S} = state();
      if (old.kind === "action") {
        const scope = session;
        scope.applying = true;
        let result;
        try {
          const timerVisible=old.timerReviewVisible;
          if(timerVisible&&!timerVisible())return status("That timer review expired. No timer was changed.");
          const action=approved?{...old.command,guidedReviewVisible:spokenApproval.visible}:
            timerVisible?{...old.command,guidedReviewVisible:timerVisible}:old.command;
          result=await dispatchAction(old.command.type==="finish_workout"&&old.spokenFinishRequest&&nativeReview
            ?{...action,spokenRecap:true}:action);
        }
        catch(error){if(!scopedWrite(old.command.type))throw error;result={ok:false,reason:"storage"};}
        finally { scope.applying = false; }
        if (session !== scope || !available() || old.timerReviewVisible&&!old.timerReviewVisible()) return;
        render();
        const failure = result?.reason === "storage" ? "I couldn’t save that. Try the command again."
          : "The workout or timer changed, or that action is unavailable.";
        if(steadyStopWrite(old.command.type)||intervalStopWrite(old.command.type)){
          const message=result?.message||cardioNoWrite(old.command.type);
          if(result?.ok===true&&approved&&spokenApproval.visible()&&recognized===listenId&&
             state().ACTIVE===ACTIVE&&!ACTIVE.interval&&!scope.listening)
            return say(message,true,false,true,intervalStopWrite(old.command.type)?"Interval block stopped.":"Cardio stopped and logged.");
          return status(message);
        }
        if(plannedCardioWrite(old.command.type)||steadyClockWrite(old.command.type))return status(result?.message||cardioNoWrite(old.command.type));
        if(setWithRestWrite(old.command.type)){
          if(!result?.ok)return status(result?.message||"I couldn’t verify the set and rest timer. Check Plan before trying again.");
          if(result.ordinal!==old.command.ordinal||result.restSeconds!==old.command.restSeconds||
             !exactSetRestFeedback(old.command,result)||typeof result.message!=="string")
            return status("I couldn’t verify the set and rest timer. Check Plan before trying again.");
          if(currentPrompt())return toast(result.message);
          // Don’t compete with the chime on very short reviewed rests.
          if(approved&&spokenApproval.visible()&&state().restEnd-Date.now()>=10000)
            return say(result.message,true,false,true,"Set saved. Your rest timer is running.");
          return status(result.message);
        }
        if(timedSetWrite(old.command.type)){
          if(!result?.ok)return status(result?.message||"The timed set changed or couldn’t save. Check Plan before trying again.");
          if(result.ordinal!==old.command.ordinal||result.seconds!==old.command.seconds||typeof result.message!=="string")
            return status("I couldn’t verify the timed set. Check Plan before trying again.");
          return status(result.message);
        }
        if(privateMetric(old.command.type)){
          const cardio=old.command.type==="record_cardio_metric_pair";
          if(result.ok&&prompted?.type===(cardio?"heartRate":"effort")&&prompted.exercise?.uid===old.command.exercise&&prompted.set?.id===old.command.set)
            endPrompt(prompted);
          const message=result.message||(cardio?"The cardio round changed or couldn’t save. Check Plan before trying again.":
            "The set changed or couldn’t save. Check Plan before trying again.");
          if(cardio&&result.ok===true&&nativeReview&&recognized===listenId&&
             Date.now()>=confirmationAt&&Date.now()-confirmationAt<18000&&canSpeakPrivateGuidedReadback(old.cardioMetricVoiceOrigin))
            return say(message,true,false,true,"Both cardio readings were saved.");
          return status(message);
        }
        if(timerEdit(old.command.type))return sayPrivateRest(result.message||failure);
        if (!result.ok) return say(result.message || failure,true,false,old.privateRead===true);
        if (old.command.type === "workout_phase") {
          const advanced = old.command.phase === "warmup" && ["performed","skipped"].includes(old.command.mode) && !session.quiet;
          return say(advanced ? result.message + " " + describeStep(currentSet()) : result.message,true);
        }
        if (old.command.type === "workout_equipment") return say(result.message,true);
        if (["workout_load_limit","under_limit_targets"].includes(old.command.type)) return say(result.message,true,false,true);
        if (old.command.type === "apply_exercise_substitution") return say(`Swapped to ${result.exercise} for today.`,true);
        if (old.command.type === "defer_exercise") return say(`Moved ${result.exercise} to the end.${result.next ? ` Next up: ${result.next}.` : ""}`,true);
        if (old.command.type === "apply_open_load_step") return say(result.message,true);
        if (old.command.type === "undo_last_set") return say(`Unmarked your last set of ${result.exercise}.`,true);
        if(old.command.type==="update_set_pair")return say("Both the reps and weight were corrected. Rest and feedback stayed unchanged.",true,false,true);
        if (old.command.type === "update_set" || old.command.type === "update_set_load" || old.command.type.startsWith("record_")) {
          return say(old.command.type === "record_effort" && old.command.value === "pain"
            ? "I saved that. Stop the movement if it hurts." : `Updated the last set of ${result.exercise}.`,true);
        }
        if (result.seconds != null) return say(`Rest timer set. ${result.seconds} seconds remaining.`,true);
        return say(old.command.type === "skip_exercise" ? `Skipped ${result.exercise}. ${describeStep(currentSet())}`
          : `Added a set to ${result.exercise}.`,true);
      }
      if (old.kind === "memory") {
        const result = RWMemory.add(S.coachMemory, {text:old.text, kind:old.memoryKind, source:"coach"});
        if (!result.ok) return say(result.reason === "duplicate" ? "Coach already has that saved." : "I couldn’t save that note.",true);
        S.coachMemory = result.list;
        try { await saveState(true); } catch { S.coachMemory = RWMemory.remove(S.coachMemory, result.entry.id); return say("I couldn’t save that note. Try again.",true); }
        render();
        return say("Saved. You can edit it in What Coach knows about me.",true);
      }
      if (old.kind === "pref") {
        const previous = S.settings[old.key];
        S.settings[old.key] = old.value;
        try { await saveState(true); } catch { S.settings[old.key] = previous; return say("I couldn’t change that setting.",true); }
        render();
        return say(old.value === "minimal" ? "Okay, I’ll talk less." : "Okay, more encouragement.",true);
      }
      if (old.kind === "load") {
        const owner=session;
        const current=()=>session===owner&&state().ACTIVE===ACTIVE&&!document.hidden&&
          old.visit===routeEpoch&&old.path===window.location?.hash;
        if(!current()){
          render();
          return status("Weight review closed. Nothing was saved.");
        }
        const target = ACTIVE.exercises.find(e => e.uid === old.exercise && !e.skipped);
        if (!target || (old.target != null && old.target !== workoutTarget(ACTIVE)) || !target.sets.some(z => z.id === old.set && z.done)) {
          render(); return say("That completed set has changed. No load was saved.");
        }
        if(RWGuided.exceedsEquipmentLoadLimit(target,old.weight,old.unit))
          return say("That suggested weight is above today’s equipment limit. Nothing changed.");
        const scope = ACTIVE.programId || "__custom__";
        S.guidedLoads ||= {};
        S.guidedLoads[scope] ||= {};
        const saved = S.guidedLoads[scope], previous = saved[target.exId];
        const change = saved[target.exId] = {weight:old.weight, unit:old.unit};
        try { await saveState(true); }
        catch {
          if (saved[target.exId] === change) {
            if (previous) saved[target.exId] = previous;
            else delete saved[target.exId];
          }
          if(!current())return;
          render();
          return say("I couldn’t save that weight. Check in again to retry.",true);
        }
        if(!current())return;
        render();
        return say(`Saved ${old.weight} ${old.unit === "kg" ? "kilograms" : "pounds"} for the next time you do ${target.name} ${ACTIVE.programId ? "in this program" : "in a custom workout"}.`);
      }
      const n = currentSet();
      if(old.repeatVoice&&approved)return applySpokenSameLoad(old,spokenApproval.visible,n,recognized);
      if (!n || old.set !== targetKey(n) || resting()) { render(); return say("The next set or rest timer changed. Check in again."); }
      const scope = session;
      const origin=old.pairedOrigin;
      const pairedSpeech=nativeReview&&origin?.shortcut===true&&origin.scope===scope&&origin.workout===ACTIVE&&
        origin.workoutKey===old.workoutTarget&&origin.visit===pairedProof.visit&&origin.reviewEpoch===pairedProof.epoch&&
        confirmationAt>=origin.started&&confirmationAt-origin.started<18000;
      scope.applying = true;
      let result;
      try { result = await dispatchAction({type:"log_set",fromGuided:true,target:old.target,workoutTarget:old.workoutTarget,values:old.values,
        ...(nativeReview&&!fromButton&&!old.repeatSameLoad&&!old.setEffort&&!Object.hasOwn(old,"setRir")?{
          ordinarySpokenReceiptLease:()=>session===scope&&state().ACTIVE===ACTIVE&&routeEpoch===pairedProof.visit&&
            recognized===listenId&&window.location?.hash==="#train"&&!document.hidden&&!scope.quiet&&!micMuted()
        }:{}),
        ...(old.repeatSameLoad?{repeatSameLoad:true}:{}),...(old.setEffort?{setEffort:old.setEffort}:{}),
        ...(Object.hasOwn(old,"setRir")?{setRir:old.setRir}:{})}); }
      finally { scope.applying = false; }
      if (session !== scope || !enabled()) return;
      if (!result.ok) {
        if(result.retryVerified&&Object.hasOwn(old,"setRir")&&!scope.pending&&
           !document.hidden&&window.location?.hash==="#train"&&Date.now()<old.expiry&&
           state().ACTIVE===ACTIVE&&workoutTarget(ACTIVE)===old.workoutTarget&&
           actionTarget(ACTIVE,currentSet())===old.target){
          const retry=scope.pending={...old,retryOnly:true};
          if(scope.localTurn)scope.localTurn.quiet=true;
          render();
          const message="The set wasn’t saved. Your review is still here. Tap Retry saving set. "+old.description;
          const origin=old.retryVoiceOrigin, now=Date.now();
          if(nativeReview&&origin&&origin.scope===scope&&origin.workout===ACTIVE&&origin.visit===routeEpoch&&
             origin.reviewEpoch===privateReviewEpoch&&retry===scope.pending&&recognized===listenId&&
             now>=confirmationAt&&now-confirmationAt<18000&&scope.spoken&&!scope.quiet&&!scope.localTurn&&
             !scope.conversation&&!scope.listening&&available()&&!micMuted()&&!document.querySelector("#sheet")&&
             S.settings.guideSpoken===true&&restPhoneReadbackEnabled()){
            return say(message,true,false,true,"The set wasn’t saved. Use your Guided Shortcut and say confirm to retry.");
          }
          return status(message);
        }
        render();
        const message=result.message||(result.reason === "storage" ? "That set couldn’t be saved. Check in again to retry."
          : "That set changed or its values are invalid. Check in again.");
        return ["unverified","not_saved"].includes(result.reason)?status(message,true):say(message,true,false,old.privateRead===true);
      }
      if (!enabled()) return;
      if(Object.hasOwn(old,"setRir")&&recordCompleteSetReceipt(ACTIVE,n,old,result))return;
      if(old.repeatSameLoad){
        if(scope.localTurn)scope.localTurn.quiet=true;
        const rest=state().restEnd;
        const cue=rest?(" Rest for "+Math.max(1,Math.ceil((rest-Date.now())/1000))+" seconds."):"";
        const receipt=`Logged ${n.e.name}, set ${old.number}: ${old.values.r} reps at ${old.amount}.${cue}`;
        if(currentPrompt())return toast(receipt);
        return status(receipt);
      }
      if(result.pain)return announceSetReceipt("Set and feedback saved. Stop that movement if it hurts.",{feedbackSaved:true,pain:true});
      if(result.feedbackSaved&&old.nextStationBusy){
        if(reviewStationAfterSet(ACTIVE,n.e.uid)){
          if(!currentPrompt())return announceSetReceipt("Set and feedback saved. Review the occupied next station on screen.",{feedbackSaved:true});
          return; // A live effort or heart-rate prompt keeps its own status.
        }
        if(!currentPrompt())return announceSetReceipt("Set and feedback saved. I couldn’t identify a next station I can move. Check Plan; the order hasn’t changed.",{feedbackSaved:true});
      }
      if(currentPrompt())return showSavedSetAlongsidePrompt(ACTIVE,n,old.values);
      const rest = state().restEnd;
      const receipt=Object.hasOwn(result,"rirSaved")?`Set, effort and ${result.rirSaved} reps in reserve saved. `:result.feedbackSaved?"Set and feedback saved. ":"Set saved. ";
      const text = rest ? `${receipt}Take ${Math.max(1, Math.round((rest - Date.now()) / 1000))} seconds to catch your breath.` : receipt + describeStep(currentSet());
      if (!rest && currentSet()?.e.kind === "cardio") session.cardioAt = Date.now() + cardioGap();
      if(pairedSpeech&&!rest&&!result.feedbackSaved&&n.e.group&&restPhoneReadbackEnabled())
        return announcePairedNext(scope,ACTIVE,n,text,pairedProof);
      return announceSetReceipt(text,{feedbackSaved:result.feedbackSaved});
    }
    function markRestReadOnlyTopic(){
      // An explicit rest topic replaces an older local review; it never
      // leaves a generic follow-up able to save a set under the wrong topic.
      const hadPending=!!session.pending;
      session.pending=null;
      if(currentPrompt()&&prompted.type==="confirmation")clearPrompt();
      session.restSkipRefusedAt=Date.now();
      if(hadPending)render();
    }
    function invalidateUnscopedPainReview(scope){
      const changed=!!(scope.pending||scope.stationChoice);
      scope.pending=null;
      delete scope.stationChoice;
      if(currentPrompt()&&prompted.type==="confirmation")clearPrompt();
      scope.movementReadAt=Date.now();
      if(scope.localTurn)scope.localTurn.quiet=true;
      if(changed)render();
    }
    function showUnscopedPain(){
      invalidateUnscopedPainReview(session);
      return status(presentPainReadOnly);
    }
    function rejectSeparateSetRest(scope){
      invalidateUnscopedPainReview(scope);
      scope.separateSetRestAt=Date.now();
      return status(separateSetRestCopy);
    }
    async function showRestAndFollowingMovement(question,origin){
      const scope=session,visit=routeEpoch, recognition=listenId;
      const {ACTIVE:workout,restEnd:deadline,restPaused:paused}=state();
      const exact=workoutTarget(workout);
      const lease=scope.restFollowingLease={};
      const visible=()=>scope===session&&scope.restFollowingLease===lease&&available()&&visit===routeEpoch&&window.location?.hash==="#train"&&
        !document.hidden&&!scope.localTurn?.signal.aborted;
      if(!visible())return;
      const hadPending=!!scope.pending;
      scope.pending=null;
      if(currentPrompt()&&prompted.type==="confirmation")clearPrompt();
      if(hadPending)render();
      if(scope.localTurn)scope.localTurn.quiet=true;
      scope.movementReadAt=Date.now();
      const answer=await restFollowingTurn?.(question,visible);
      if(!answer||!visible())return;
      status(answer);
      const current=()=>{
        const now=Date.now(), latest=state();
        return visible()&&!!origin&&origin.scope===scope&&origin.workout===workout&&origin.visit===visit&&
          origin.reviewEpoch===privateReviewEpoch&&origin.workoutKey===exact&&now>=origin.started&&now-origin.started<18000&&
          recognition===listenId&&latest.ACTIVE===workout&&workoutTarget(workout)===exact&&latest.restEnd===deadline&&
          latest.restPaused===paused&&(paused||deadline>now)&&!scope.listening&&canSpeakPrivateGuidedReadback(origin);
      };
      if(!current()||!paused&&deadline-Date.now()<5000)return;
      const facts=/^Rest timer( paused)?: ([1-9]\d{0,3}) seconds? remaining\. After .+?, the next saved (?:movement|cardio block) is (.+)\.$/.exec(answer);
      if(!facts||!!facts[1]!==paused)return;
      // An exercise name from a user note or imported label is never sent to speech.
      const label=window.RW?.EX_RAW?.find(([name])=>facts[3]===name)?.[0];
      if(!label||label.length>75)return;
      const seconds=paused?Number(facts[2]):Math.ceil((deadline-Date.now())/1000);
      if(seconds<=0||seconds>900||!current())return;
      silence();
      const controller=request=new AbortController();
      const invalidate=setInterval(()=>{if(!current())controller.abort();},150);
      try {
        await speakOnDevice(`Rest timer${paused?" paused":""}: ${seconds} second${seconds===1?"":"s"} remaining. Following exercise: ${label}.`,
          controller.signal,scope.style,true);
      }finally{clearInterval(invalidate);}
    }
    const restFeedbackRecoveryLead=/^review feedback for (?:my|the) current rest set\b/i;
    const restFeedbackRecoveryExact=/^review feedback for (?:my|the) current rest set[.!]?$/i;
    const restFeedbackRecoveryRefusal="No matching set feedback review is available. Nothing was saved. Open How the set felt in Plan.";
    async function reopenRestSetFeedback(text,expectedPrompt,origin,nativeReview){
      const scope=session,{S,ACTIVE:workout}=state(), last=workout&&lastLoggedSet(workout);
      const exercise=last?.exercise,set=last?.set, source=workout?.restSource;
      const exact=workout&&workoutTarget(workout), deadline=workout?.restEnd;
      const eligible=()=>scope===session&&origin?.shortcut===true&&nativeReview&&canSpeakSameLoadReview(origin)&&
        window.RW_NATIVE?.platform==="ios"&&typeof window.ReactNativeWebView?.postMessage==="function"&&
        // This existing capture lease already proves the exact saved set owns the running rest.
        origin.foodRest?.valid()===true&&origin.workoutKey===exact&&workoutTarget(workout)===exact&&
        !scope.pending&&!expectedPrompt&&!currentPrompt()&&!scope.localTurn&&!scope.listening&&
        scope.askEffort&&S.settings.guideEffort===true&&deadline-Date.now()>=10000;
      if(!restFeedbackRecoveryExact.test(text)||!eligible()||!set||!exercise||
         set.done!==true||set.t!=="n"||set.side||set.excludeFromWorkout||set.feedback||set.rir!=null||
         !Number.isFinite(set.at)||set.at<workout.start||set.at>Date.now()||
         exercise.kind!=="strength"||exercise.assisted||exercise.sides||exercise.timed||exercise.skipped||
         exercise.group||builtInTimedHold(exercise,set)||source?.exercise!==exercise.uid||source?.set!==set.id||
         source?.at!==set.at||unsavedSetFeedback(exercise,set))return status(restFeedbackRecoveryRefusal);
      const requested=Date.now(), limit=2500;
      scope.applying=true;
      let saved,stored,timeout;
      try{
        [saved,stored]=await Promise.race([Promise.all([window.RWDB.get("kv","active"),window.RWDB.get("kv","state")]),
          new Promise(resolve=>{timeout=setTimeout(()=>resolve([]),limit);})]);
      }catch{}
      finally{clearTimeout(timeout);scope.applying=false;}
      if(scope!==session||document.hidden||window.location?.hash!=="#train")return;
      const settings=stored?.settings;
      if(!eligible()||settings?.guideEffort!==true||settings?.guideSpoken!==true||settings?.guideConfirmationMic!==true||
         settings?.deviceRoutineReadback!==true||settings.deviceVoiceFallback===false||settings.coachMicMuted||settings.guideQuiet||
         Date.now()<requested||Date.now()-requested>=limit||workoutTarget(saved)!==exact||
         !openRecoveredRestFeedback?.({workout,exercise,set,exact,deadline}))
        status(restFeedbackRecoveryRefusal);
    }
    async function completedDistanceReceipt(result, visible){
      if(!visible())return;
      status(result.message,true);
      const scope=session, line="Feedback saved.", key=clipKey(line,scope), blob=cachedSelectedEffort(line,scope),
        localMusic=api.captureDeviceVoiceOverLocalMusic?.();
      const beforeAudio=()=>visible()&&scope.spoken&&state().S.settings.guideSpoken===true&&
        workoutTarget(state().ACTIVE)===result.appliedTarget&&
        (localMusic?localMusic()&&restPhoneReadbackEnabled():
          clipKey(line,scope)===key&&selectedEffortCacheAllowed(scope)&&optionalWorkoutCueAudioReady?.()===true)&&
        !scope.pending&&!currentPrompt()&&!resting()&&(!result.recoveryEnd||result.recoveryEnd-Date.now()>10000)&&
        !window.speechSynthesis?.speaking&&!window.speechSynthesis?.pending&&(!audio||audio.paused);
      if((!blob&&!localMusic)||request||!beforeAudio())return;
      let saved, timeout;
      try{
        saved=await Promise.race([window.RWDB?.get("kv","state"),
          new Promise(resolve=>{timeout=setTimeout(()=>resolve(null),600);})]);
      }catch{}finally{clearTimeout(timeout);}
      const settings=saved?.settings;
      if(!beforeAudio()||request||settings?.coachMicMuted||settings?.guideQuiet||settings?.guideSpoken!==true)return;
      if(localMusic){
        if(saved.voiceEngine!=="device"||settings.deviceRoutineReadback!==true||settings.deviceVoiceFallback===false)return;
      }else if(settings.aiConsent!==true||settings.aiConsentProvider!=="openai"||
         saved.voiceEngine==="device"||RWGuided.preferredVoice(saved)!==scope.voice||(saved.voiceStyle||"motivational")!==scope.style||
         RWGuided.personalities.intensityKey(settings.coachIntensity)!==coachPrefs().intensity||
         (settings.coachAdultLanguage===true)!==coachPrefs().adult)return;
      const controller=request=new AbortController(), end=Date.now()+3000;
      const exact=()=>beforeAudio()&&request===controller&&Date.now()<end;
      const watchdog=setInterval(()=>{if(!exact())controller.abort();},100);
      try{
        if(localMusic)await speakOnDevice("Distance saved.",controller.signal,scope.style,true);
        else await playWorkoutPrompt(blob,controller.signal,exact);
      }finally{clearInterval(watchdog);if(request===controller)request=null;}
    }
    async function completedDistanceTurn(text, expectedPrompt, origin, nativeReview){
      const approval=/^(confirm|cancel) this (cardio|interval) distance[.!]?$/i.exec(text.trim());
      const command=nativeReview?RWGuided.parseCompletedCardioDistance?.(text):null;
      const scope=session, pending=scope.pending, prior=completedDistanceWrite(pending?.command?.type);
      if(!approval&&!command&&!(prior&&separateSetRestReply(text)))return false;
      if(RWGuided.isUnscopedPresentPain?.(text)){showUnscopedPain();return true;}
      if(scope.localTurn)scope.localTurn.quiet=true;
      const peer=remainingPeerEpoch, recognized=listenId;
      const sameScreen=()=>scope===session&&origin?.scope===scope&&origin.shortcut===true&&
        state().ACTIVE===origin.workout&&routeEpoch===origin.visit&&privateReviewEpoch===origin.reviewEpoch&&
        remainingPeerEpoch===peer&&listenId===recognized&&window.location?.hash==="#train"&&
        !document.hidden&&!micMuted()&&!scope.quiet&&!scope.conversation&&!scope.localTurn&&!scope.listening&&
        !document.querySelector('#sheet,dialog[open],[role="dialog"][aria-modal="true"]')&&
        !expectedPrompt&&!currentPrompt()&&available();
      const foreground=()=>sameScreen()&&Date.now()>=origin.started&&Date.now()-origin.started<18000;
      if(prior){
        if(command){
          scope.pending=null;render();
          status("The earlier distance review closed. Nothing was saved. Start a fresh review for the new reading.",true);
          return true;
        }
        // Any attempted approval consumes this exact one-use review. A
        // different or stale capture can never acquire its authorization.
        if(approval||separateSetRestReply(text)){
          scope.pending=null;render();
          if(!approval||approval[1].toLowerCase()!=="confirm"||
             approval[2].toLowerCase()!==(pending.command.recovery?"interval":"cardio")||!nativeReview||!foreground()||
             !Number.isSafeInteger(pending.expiry)||Date.now()>=pending.expiry||origin.workoutKey!==pending.command.workoutTarget){
            status(completedDistanceNoWrite,true);return true;
          }
          const valid=()=>foreground()&&Date.now()<pending.expiry&&!scope.pending;
          scope.applying=true;
          let saved;
          try{saved=await dispatchAction({...pending.command,guidedReviewVisible:valid});}
          catch{}finally{scope.applying=false;}
          if(!sameScreen())return true;
          if(!saved?.ok||!saved.appliedTarget){status(saved?.message||completedDistanceNoWrite,true);return true;}
          await completedDistanceReceipt(saved,sameScreen);
          return true;
        }
      }
      if(!command||command.invalid||!foreground()||pending||!origin.workoutKey||
         workoutTarget(state().ACTIVE)!==origin.workoutKey){
        status(completedDistanceNoWrite,true);return true;
      }
      const valid=()=>foreground()&&!scope.pending&&workoutTarget(state().ACTIVE)===origin.workoutKey;
      scope.applying=true;
      let review;
      try{review=await dispatchAction({type:"review_completed_cardio_distance",...command,workoutTarget:origin.workoutKey,guidedReviewVisible:valid});}
      catch{}finally{scope.applying=false;}
      if(!valid())return true;
      if(!review?.ok){status(review?.message||completedDistanceNoWrite,true);return true;}
      const subject=command.recovery?"interval distance":"cardio distance";
      const description=`Review ${review.label}. Nothing was saved yet. Run Workout Coach Check-in again and say “confirm this ${subject}” or “cancel this ${subject}”.`;
      scope.pending={kind:"action",description,command:{type:"save_completed_cardio_distance",...command,
        workoutTarget:origin.workoutKey,exercise:review.exercise,set:review.set,recoveryScope:review.recoveryScope},expiry:Date.now()+30000};
      render();
      status(description,true);
      return true;
    }
    async function speakGroundedSwapWithMusic(result,scope,visible,id){
      const {ACTIVE:workout,restEnd:rest}=state(), expected=workoutTarget(workout), peer=remainingPeerEpoch;
      const epoch=privateReviewEpoch, synth=window.speechSynthesis, until=Date.now()+12000;
      if(!result.mixingCue||!synth||synth.speaking||synth.pending||rest&&rest-Date.now()<15000)return;
      let controller;
      const owned=()=>visible()&&state().ACTIVE===workout&&workoutTarget(workout)===expected&&
        scope.status===result.text&&listenId===id&&privateReviewEpoch===epoch&&remainingPeerEpoch===peer&&
        !micMuted()&&!scope.quiet&&!scope.listening&&!scope.conversation&&!scope.localTurn&&!scope.applying&&!scope.pending&&
        !currentPrompt()&&(!workout.interval||result.intervalScoped&&api.intervalSwapAudioReady?.(workout)===true)&&
        !workout.outdoorRun&&!workout.phaseTimer&&scope.spoken&&state().S.settings.guideSpoken===true&&restPhoneReadbackEnabled()&&automaticEffortPhoneAllowed()&&
        state().restEnd===rest&&(!rest||rest-Date.now()>5000)&&Date.now()<until&&
        (!request||request===controller)&&(!audio||audio.paused)&&
        api.restHandoffAudioReady?.()===true&&
        !document.querySelector('#sheet,dialog[open],[role="dialog"][aria-modal="true"]');
      if(!owned())return;
      controller=request=new AbortController();
      const watch=setInterval(()=>{if(!owned())controller.abort();},100);
      try{await speakOnDevice(result.mixingCue,controller.signal,scope.style,true);}
      finally{clearInterval(watch);if(request===controller)request=null;}
    }
    async function submit(text, expectedPrompt, explicitFeedback = false, scopedReviewOrigin=null, nativeReview=false, preserveWakeMusic=false) {
      if (!available() || !text || session.applying || session.localTurn?.signal.aborted) return;
      if(supersetRoundRequest.test(text.trim())||supersetRoundResponse.test(text.trim()))
        return spokenSupersetRound(text,expectedPrompt,nativeReview,scopedReviewOrigin);
      if(isSpokenSupersetRound(session.pending)){
        session.pending=null;render();
        if(RWGuided.parse(text).type==="confirm"||/^(?:yes|yeah|yep|sure|okay|ok|go ahead|do it|save it)[.!]?$/i.test(text.trim()))
          return status(supersetsManual);
      }
      if(state().ACTIVE?.interval&&plainMileageReport.test(text.trim())){
        if(session.localTurn)session.localTurn.quiet=true;
        if(nativeReview&&!expectedPrompt&&!currentPrompt()&&window.location?.hash==="#train"&&!document.hidden&&!micMuted())
          invalidateUnscopedPainReview(session);
        return status(activeMileageNoWrite,true);
      }
      if(completedDistanceWrite(session.pending?.command?.type)||/^(?:confirm|cancel) this (?:cardio|interval) distance[.!]?$/i.test(text.trim())||
         nativeReview&&/^(?:record|log) (?:round|cumulative) distance\b/i.test(text.trim())){
        if(await completedDistanceTurn(text,expectedPrompt,scopedReviewOrigin,nativeReview))return;
      }
      if(restFeedbackRecoveryLead.test(text.trim()))
        return reopenRestSetFeedback(text.trim(),expectedPrompt,scopedReviewOrigin,nativeReview);
      if(/^(?:confirm|cancel) this amrap set[.!]?$/i.test(text.trim()))return status(amrapNoWrite);
      const amrap=RWGuided.parseSpokenAmrap?.(text);
      if(amrap){
        const scope=session, origin=scopedReviewOrigin, exact=workoutTarget(state().ACTIVE);
        const visible=()=>scope===session&&canSpeakSameLoadReview(origin);
        if(amrap.invalid||origin?.shortcut!==true||!nativeReview||!visible()||scope.pending||expectedPrompt||currentPrompt()||
           origin.workoutKey!==exact||Date.now()-origin.started>=18000)return status(amrapNoWrite);
        const draft=prepareSpokenAmrap?.(amrap,visible);
        if(!draft?.commit)return status(draft?.text||amrapNoWrite);
        return propose({kind:"action",privateRead:true,spokenOrigin:origin,amrapDraft:draft,
          command:{type:"save_spoken_amrap",workoutTarget:exact}},
          `Review ${draft.summary} Run Workout Coach Check-in again and say “confirm this AMRAP set” or “cancel this AMRAP set.”`);
      }
      if(/^(?:confirm|cancel) this (?:left|right) set[.!]?$/i.test(text.trim()))return status(sideVoiceNoWrite);
      const sideRequest=RWGuided.parseSpokenNumberedSide?.(text);
      if(sideRequest&&scopedReviewOrigin?.shortcut===true&&nativeReview){
        const scope=session,origin=scopedReviewOrigin, exact=workoutTarget(state().ACTIVE);
        const visible=()=>scope===session&&canSpeakSameLoadReview(origin);
        if(sideRequest.invalid||!visible()||scope.pending||expectedPrompt||currentPrompt()||
           origin.workoutKey!==exact||Date.now()-origin.started>=18000)return status(sideVoiceNoWrite);
        const draft=prepareSpokenNumberedSide?.(sideRequest.canonical,visible);
        if(!draft?.commit)return status(draft?.text||sideVoiceNoWrite);
        const subject=`this ${sideRequest.side} set`;
        return propose({kind:"action",privateRead:true,spokenOrigin:origin,sideDraft:draft,
          command:{type:"save_spoken_numbered_side",side:sideRequest.side,workoutTarget:exact}},
          `Review ${draft.summary} Run Workout Coach Check-in again and say “confirm ${subject}” or “cancel ${subject}.”`);
      }
      if(/^(?:confirm|cancel) this interval heart rate[.!]?$/i.test(text.trim()))return status(earlierBpmNoWrite);
      const previousBpm=RWGuided.parseEarlierIntervalBpm?.(text);
      if(previousBpm){
        const scope=session,origin=scopedReviewOrigin, exact=workoutTarget(state().ACTIVE);
        const eligible=()=>scope===session&&origin?.shortcut===true&&nativeReview&&canSpeakSameLoadReview(origin)&&
          !scope.pending&&!expectedPrompt&&!currentPrompt()&&origin.workoutKey===exact&&workoutTarget(state().ACTIVE)===exact&&
          Date.now()>=origin.started&&Date.now()-origin.started<18000;
        if(!eligible()||!previousBpm.round||!previousBpm.bpm)return status(earlierBpmNoWrite);
        scope.applying=true;
        let review;
        try{review=await dispatchAction({type:"review_prior_interval_bpm",...previousBpm,workoutTarget:exact,guidedReviewVisible:eligible});}
        catch{}
        finally{scope.applying=false;}
        if(!eligible())return;
        if(!review?.ok)return status(review?.message||earlierBpmNoWrite);
        return propose({kind:"action",privateRead:true,spokenOrigin:origin,intervalLabel:review.label,
          command:{type:"save_prior_interval_bpm",...previousBpm,workoutTarget:exact,
            ...(typeof review.recoveryScope==="string"?{recoveryScope:review.recoveryScope}:{})}},
          `Review interval ${previousBpm.round}${review.label?" of "+review.label:""}: ${previousBpm.bpm} BPM. Run Workout Coach Check-in again and say “confirm this interval heart rate” or “cancel this interval heart rate.”`);
      }
      delete session.restFollowingLease;
      const lastAdjustment=session.privateSetUndo;
      delete session.privateSetUndo;
      const undoWords=/^undo this set (correction|skip)[.!]?$/i.exec(text.trim());
      if(undoWords){
        const undoKind=undoWords[1].toLowerCase(), label=undoKind==="skip"?"set skip":"correction";
        const scope=session, origin=scopedReviewOrigin, recognized=listenId, now=Date.now();
        if(scope.localTurn)scope.localTurn.quiet=true;
        const noChange=`Nothing was undone. Use Undo on the exact ${label} receipt if it is still visible.`;
        const visible=()=>canSpeakPrivateGuidedReadback(origin)&&listenId===recognized&&!scope.pending&&!expectedPrompt&&
          Date.now()<now+5000;
        if(!nativeReview||lastAdjustment?.kind!==undoKind||!origin||now<origin.started||now-origin.started>=18000||!visible())
          return status(noChange);
        scope.applying=true;
        let result;
        try{result=await lastAdjustment.receipt.undoByVoice(visible);}
        catch{result={ok:false,reason:"unverified"};}
        finally{scope.applying=false;}
        if(result?.ok!==true){
          if(visible())return status(result?.reason==="unverified"?
            `I couldn’t verify whether the ${label} was undone. Check Plan.`:noChange);
          return;
        }
        const restored=state().ACTIVE;
        if(!restored||workoutTarget(restored)!==result.undoTarget||restored.id!==origin.workout.id||
           restored.start!==origin.workout.start||!canSpeakPrivateGuidedReadback({...origin,workout:restored})||
           listenId!==recognized||Date.now()>=now+5000)return;
        const message=`The exact set ${undoKind} was undone.`;
        return say(message,true,false,true,message);
      }
      const cooldownWords=text.trim().replaceAll("’","'");
      const cooldownApproval=/^(confirm|cancel) this (workout's|sunday|monday|tuesday|wednesday|thursday|friday|saturday) cool[- ]down change[.!]?$/i.exec(cooldownWords);
      const cooldownLead=/^(?:confirm|cancel) .{1,110}cool[- ]down change\b/i.test(cooldownWords);
      const cooldownRequest=scopedReviewOrigin?.shortcut===true&&(
        window.RWCoachActions?.parseFuturePhaseRoutine?.(text)||window.RWCoachActions?.parseActivePhaseRoutine?.(text));
      const cooldownPending=session.pending?.kind==="cooldown-routine-voice"?session.pending:null;
      const cooldownNoWrite="Ask for a fresh exact Guided Shortcut cool-down review. Nothing changed.";
      if(cooldownApproval||cooldownLead||cooldownPending){
        const scope=session, pending=cooldownPending, recognition=listenId;
        if(pending){scope.pending=null;render();}
        if(!pending||cooldownApproval?.[2].toLowerCase()!==pending.subject||
           cooldownApproval?.[1].toLowerCase()!=="confirm")return status(cooldownNoWrite);
        const fresh=()=>scopedReviewOrigin?.shortcut===true&&
          scopedReviewOrigin.workoutKey===pending.origin.workoutKey&&
          Date.now()>=scopedReviewOrigin.started&&Date.now()-scopedReviewOrigin.started<18000;
        const foreground=()=>canSpeakPrivateGuidedReadback(pending.origin)&&listenId===recognition&&
          state().S.settings.guideConfirmationMic===true&&!scope.stationChoice&&!resting()&&Date.now()<pending.review.expiry;
        if(!nativeReview||expectedPrompt||!fresh()||!pending.ready||!foreground())return status(cooldownNoWrite);
        scope.applying=true;
        let saved;
        try{saved=await pending.review.apply(foreground);}
        catch{saved={reason:"unverified",message:"I couldn’t verify that change. Check Plan or Plan before trying again."};}
        finally{scope.applying=false;}
        if(!foreground())return;
        if(!saved?.ok)return status(saved?.reason==="unverified"?saved.message:cooldownNoWrite);
        const exact=workoutTarget(state().ACTIVE);
        if(exact!==(pending.future?pending.origin.workoutKey:saved.undo?.after))return;
        render();
        const message=pending.future?"The exact cool-down change was saved on your selected future weekday. This workout stayed unchanged.":
          "The exact cool-down change was saved for this workout only.";
        return say(message,true,false,true,message);
      }
      if(session.cooldownFence&&separateSetRestReply(text)&&Date.now()<session.cooldownFence)return status(cooldownNoWrite);
      if(cooldownRequest?.phase==="cooldown"){
        const scope=session, origin=scopedReviewOrigin, recognized=listenId, now=Date.now(), workout=state().ACTIVE;
        scope.cooldownFence=now+30000;
        const visible=()=>canSpeakPrivateGuidedReadback(origin)&&listenId===recognized&&
          state().S.settings.guideConfirmationMic===true&&!scope.stationChoice&&!resting()&&optionalWorkoutCueAudioReady?.()===true;
        if(!nativeReview||expectedPrompt||scope.pending||origin.workoutKey!==workoutTarget(workout)||
           now<origin.started||now-origin.started>=18000||!visible())return status(cooldownNoWrite);
        const future=Number.isInteger(cooldownRequest.weekday);
        const subject=future?["sunday","monday","tuesday","wednesday","thursday","friday","saturday"][cooldownRequest.weekday]:"workout's";
        scope.applying=true;
        try{
          const review=await prepareGuidedCooldownRoutine?.({...cooldownRequest,
            calendarToday:!future&&/\btoday(?:'s)?\b/i.test(cooldownWords)},workout,visible);
          if(!visible())return;
          if(!review||review.error)return status(review?.error||cooldownNoWrite);
          const pending=scope.pending={kind:"cooldown-routine-voice",origin,review,future,subject,ready:false};
          render();
          const spoken=await say(review.detail,true,false,true,review.detail+
            " Use a fresh Guided Shortcut and say confirm this "+subject+" cool-down change.");
          if(visible()&&scope.pending===pending&&spoken&&Date.now()<review.expiry){pending.ready=true;return;}
          if(scope.pending===pending){
            scope.pending=null;render();
            if(visible())return status(review.detail+" To save, reopen this change in written Coach. Nothing changed.");
          }
        }finally{scope.applying=false;}
        return;
      }
      const splitReply=/^(confirm|cancel) this (future )?cardio split[.!]?$/i.exec(text.trim());
      const splitRequest=scopedReviewOrigin?window.RWCoachActions?.parseCardioSplit?.(text):null;
      const splitNoWrite="Request a fresh exact Guided Shortcut cardio split review. Nothing changed.";
      if(splitReply){
        const scope=session,pending=scope.pending,recognition=listenId;
        if(scope.localTurn)scope.localTurn.quiet=true;
        if(pending?.kind!=="cardio-split-voice"||pending.future!==!!splitReply[2])return status(splitNoWrite);
        const foreground=origin=>canSpeakPrivateGuidedReadback(origin)&&listenId===recognition&&
          !scope.stationChoice&&!phaseCue(currentSet())&&!resting()&&Date.now()<pending.review.expiry;
        scope.pending=null;
        render();
        if(!nativeReview||expectedPrompt||!pending.ready||!foreground(pending.origin)||
           splitReply[1].toLowerCase()==="cancel")return status(splitNoWrite);
        scope.applying=true;
        let result;
        try{result=await pending.review.apply(()=>foreground(pending.origin));}
        catch{result={reason:"unverified",message:"I couldn’t verify whether the cardio split was saved. Check Plan."};}
        finally{scope.applying=false;}
        const active=state().ACTIVE,old=pending.origin.workout;
        if(result?.ok&&active?.id===old.id&&active.start===old.start&&workoutTarget(active)===(pending.future?pending.origin.workoutKey:result.undo?.after)&&
           foreground({...pending.origin,workout:active})){
          const message=pending.future?"The exact future cardio split was saved to your plan. This workout was not changed.":
            "The exact cardio split was saved for this workout only.";
          return say(message,true,false,true,message);
        }
        if(foreground(pending.origin))return status(result?.reason==="unverified"?result.message:splitNoWrite);
        return;
      }
      if(session.splitApprovalFence&&separateSetRestReply(text)){
        if(session.pending?.kind==="cardio-split-voice"){session.pending=null;render();}
        return status(splitNoWrite);
      }
      if(!splitRequest)delete session.splitApprovalFence;
      if(splitRequest){
        const scope=session,origin=scopedReviewOrigin,recognized=listenId,now=Date.now(),workout=state().ACTIVE;
        scope.splitApprovalFence=true;
        if(scope.localTurn)scope.localTurn.quiet=true;
        const visible=()=>canSpeakPrivateGuidedReadback(origin)&&listenId===recognized&&!scope.stationChoice&&
          !phaseCue(currentSet())&&!resting()&&optionalWorkoutCueAudioReady?.()===true;
        if(!nativeReview||expectedPrompt||scope.pending||!origin||origin.workoutKey!==workoutTarget(workout)||
           now<origin.started||now-origin.started>=18000||!visible())return status(splitNoWrite);
        scope.applying=true;
        try{
          const future=splitRequest.splitScope==="future"&&!splitRequest.split?.error;
          const prepare=future?prepareGuidedFutureCardioSplit:prepareGuidedCardioSplit;
          const review=await prepare?.(splitRequest,workout,visible);
          if(!visible())return;
          if(!review||review.error)return status(review?.error||splitNoWrite);
          const pending=scope.pending={kind:"cardio-split-voice",origin,review,future,ready:false};
          render();
          const spoken=await say(review.detail,true,false,true,review.detail+
            (future?" Use a fresh Guided Shortcut. Say confirm, followed by the words this future cardio split.":
              " Use a fresh Guided Shortcut. Say confirm, followed by the words this cardio split."));
          if(visible()&&scope.pending===pending&&spoken){pending.ready=true;return;}
          if(scope.pending===pending){scope.pending=null;render();return status(splitNoWrite);}
        }finally{scope.applying=false;}
        return;
      }
      const occupiedReply=/^(confirm|cancel) this occupied substitute[.!]?$/i.exec(text.trim());
      const occupiedLead=/^pick a substitute for this occupied exercise[.!]?$/i.test(text.trim());
      const occupiedNoWrite="Request a fresh Guided Shortcut review for the occupied substitute. Nothing changed.";
      if(occupiedReply){
        const scope=session,pending=scope.pending,recognition=listenId;
        if(pending?.kind!=="occupied-substitute-voice")return status(occupiedNoWrite);
        const foreground=origin=>canSpeakPrivateGuidedReadback(origin)&&listenId===recognition&&
          !scope.stationChoice&&!phaseCue(currentSet())&&!resting()&&Date.now()<pending.review.expires;
        scope.pending=null;
        render();
        if(!nativeReview||expectedPrompt||!pending.ready||!foreground(pending.origin)||occupiedReply[1].toLowerCase()==="cancel")
          return status(occupiedNoWrite);
        scope.applying=true;
        let result;
        try{result=await pending.review.apply(()=>foreground(pending.origin));}
        catch{result={reason:"unverified",message:"I couldn’t verify whether the substitute was saved. Check Plan."};}
        finally{scope.applying=false;}
        const active=state().ACTIVE,old=pending.origin.workout;
        if(result?.ok&&active?.id===old.id&&active.start===old.start&&workoutTarget(active)===result.undo?.after&&
           foreground({...pending.origin,workout:active})){
          status(result.message);
          if(optionalWorkoutCueAudioReady?.()===true)
            return say(result.message,true,false,true,"The occupied substitute was saved for this workout only.");
        }else if(foreground(pending.origin)){
          return status(result?.reason==="unverified"?result.message:(result?.message||"I couldn’t save that substitute.")+" Nothing changed.");
        }
        return;
      }
      if(session.pending?.kind==="occupied-substitute-voice"){
        invalidateUnscopedPainReview(session);
        if(separateSetRestReply(text))return status(occupiedNoWrite);
      }
      if(occupiedLead){
        const scope=session,origin=scopedReviewOrigin,recognized=listenId,now=Date.now(),workout=state().ACTIVE;
        if(scope.localTurn)scope.localTurn.quiet=true;
        const visible=()=>canSpeakPrivateGuidedReadback(origin)&&listenId===recognized&&!scope.stationChoice&&
          !phaseCue(currentSet())&&!resting()&&optionalWorkoutCueAudioReady?.()===true;
        if(!nativeReview||expectedPrompt||scope.pending||!origin||origin.workoutKey!==workoutTarget(workout)||
           now<origin.started||now-origin.started>=18000||!visible())return status(occupiedNoWrite);
        scope.applying=true;
        try{
          const review=await prepareGuidedOccupiedSubstitute?.(workout,origin.workoutKey,visible);
          if(!visible())return;
          if(!review||review.error)return status((review?.error||"No exact substitute can be verified.")+" Nothing changed.");
          const pending=scope.pending={kind:"occupied-substitute-voice",origin,review,ready:false};
          render();
          const spoken=await say(review.detail,true,false,true,review.detail+
            " Use a fresh Guided Shortcut. Say confirm, followed by the words this occupied substitute.");
          if(visible()&&scope.pending===pending&&spoken){pending.ready=true;return;}
          if(scope.pending===pending){scope.pending=null;render();return status(occupiedNoWrite);}
        }finally{scope.applying=false;}
        return;
      }
      const warmupReply=/^(confirm|cancel) this warm[- ]up set[.!]?$/i.exec(text.trim());
      if(warmupReply){
        const scope=session,pending=scope.pending,recognition=listenId;
        const noChange="Request a fresh exact warm-up set review. Nothing was logged.";
        if(pending?.kind!=="warmup-set-voice")return status(noChange);
        const valid=()=>canSpeakPrivateGuidedReadback(pending.origin)&&!phaseCue(currentSet())&&
          listenId===recognition&&Date.now()<pending.review.expiry;
        scope.pending=null;
        render();
        if(!nativeReview||expectedPrompt||!pending.spokenReady||!valid()||warmupReply[1].toLowerCase()==="cancel")
          return status(noChange);
        scope.applying=true;
        let result;
        try{result=await pending.review.apply(valid);}catch{}
        finally{scope.applying=false;}
        if(valid()){
          const message=result?.message||"I couldn’t verify whether the warm-up set was saved. Check Plan.";
          if(result?.ok===true)return warmupSetReceipt(result,valid);
          return status(message);
        }
        return;
      }
      if(session.pending?.kind==="warmup-set-voice"){
        invalidateUnscopedPainReview(session);
        if(separateSetRestReply(text))return status("Request a fresh exact warm-up set review. Nothing was logged.");
      }
      const warmupWords=text.trim().replace(/^hey coach[,.:]? +/i,"");
      if(/^warm[- ]up set\b/i.test(warmupWords)){
        const scope=session,origin=scopedReviewOrigin,recognized=listenId,now=Date.now();
        invalidateUnscopedPainReview(scope);
        const match=warmupWords.length<=140&&!/[?\r\n]/.test(warmupWords)&&
          /^warm[- ]up set ([1-9]\d?|one|two|three|four|five|six|seven|eight|nine|ten) done: +(.+?) *[.!]?$/i.exec(warmupWords);
        const words=["","one","two","three","four","five","six","seven","eight","nine","ten"];
        const ordinal=match&&(Number(match[1])||words.indexOf(match[1].toLowerCase()));
        const report=match&&/ reps? at /i.test(match[2])?RWGuided.parse("I did "+match[2]):null;
        const visible=()=>canSpeakPrivateGuidedReadback(origin)&&!phaseCue(currentSet())&&listenId===recognized;
        if(!nativeReview||expectedPrompt||!origin||origin.workoutKey!==workoutTarget(state().ACTIVE)||
           now<origin.started||now-origin.started>=18000||!visible()||report?.type!=="set"||report.basis!=null||
           report.bodyweight!==false||report.setEffort||!report.unit||!Number.isFinite(report.load)||!ordinal)
          return status("Use Plan or say the exact warm-up set number, actual reps, weight and unit with a fresh Guided Shortcut. Nothing was logged.");
        scope.applying=true;
        try{
          const review=await prepareGuidedWarmupSet?.({...report,ordinal},visible);
          if(!visible())return;
          if(!review?.ok)return status(review?.message||"I couldn’t review that warm-up set. Nothing was logged.");
          const pending=scope.pending={kind:"warmup-set-voice",origin,review,spokenReady:false};
          const spoken=await say(review.detail,true,false,true,review.detail+
            " Use a fresh Guided Shortcut. Say confirm, followed by the words this warm-up set, or say cancel with the same ending.");
          if(visible()&&scope.pending===pending&&spoken){pending.spokenReady=true;return;}
          if(scope.pending===pending){scope.pending=null;return status("The spoken review wasn’t completed. Nothing was logged.");}
        }finally{scope.applying=false;}
        return;
      }
      const namedReply=/^(confirm|cancel) this set (correction|skip)[.!]?$/i.exec(text.trim());
      if(namedReply){
        const pending=session.pending, scope=session;
        if(scope.localTurn)scope.localTurn.quiet=true;
        const skip=namedReply[2].toLowerCase()==="skip";
        const noChange=skip?"No set was skipped. Request a new exact review.":"No set was corrected. Request a new exact review.";
        if(!nativeReview||expectedPrompt||pending?.kind!==(skip?"planned-set-skip-voice":"named-set-voice")||!pending.spokenReady){
          if(pending?.kind==="planned-set-skip-voice")invalidateUnscopedPainReview(scope);
          return status(noChange);
        }
        const origin=pending.origin, recognition=listenId, lease=()=>canSpeakPrivateGuidedReadback(origin)&&listenId===recognition&&!currentPrompt()&&
          Date.now()<pending.review.expiry;
        scope.pending=null;
        scope.movementReadAt=Date.now();
        render();
        if(!lease()||namedReply[1].toLowerCase()==="cancel")return status(noChange);
        scope.applying=true;
        let result;
        try{result=await pending.review.apply(lease);}catch{result=null;}
        finally{scope.applying=false;}
        if(skip){
          if(result?.ok!==true){if(lease())return status(result?.message||noChange);return;}
          const applied=state().ACTIVE;
          if(!applied||workoutTarget(applied)!==result.appliedTarget||applied.id!==origin.workout.id||
             applied.start!==origin.workout.start||listenId!==recognition||
             !canSpeakPrivateGuidedReadback({...origin,workout:applied}))return;
          const receipt=offerGuidedExactSkipUndo?.(result);
          if(receipt)scope.privateSetUndo={kind:"skip",receipt};
          return say(result.message,true,false,true,"Only the reviewed set was skipped. No set was logged.");
        }
        if(!lease())return;
        if(result?.ok!==true)return status(result?.message||noChange);
        const receipt=offerGuidedNamedCorrectionUndo?.(result);
        if(receipt)scope.privateSetUndo={kind:"correction",receipt};
        return say(result.message,true,false,true,"The exact set correction was saved.");
      }
      if(privateSetVoiceReview(session.pending)){
        const generic=separateSetRestReply(text), skip=session.pending.kind==="planned-set-skip-voice";
        // A different turn retires this one-shot review. A bare reply cannot
        // inherit it or any older workout proposal.
        invalidateUnscopedPainReview(session);
        if(generic)return status(skip?"Use a fresh Guided Shortcut to request an exact set skip. Nothing was skipped.":
          "Use a fresh Guided Shortcut to request an exact set correction. Nothing changed.");
      }
      const intervalStopApproval=/^(?:confirm|cancel) this interval stop[.!]?$/i.test(text.trim());
      if(intervalStopApproval||/^(?:confirm|cancel) this cardio stop[.!]?$/i.test(text.trim())){
        if(session.localTurn)session.localTurn.quiet=true;
        return status(intervalStopApproval?intervalStopNoWrite:steadyStopNoWrite);
      }
      // “Done with cardio” requests a review of the owned timer, never Finish.
      const doneWithCardio=doneWithCardioRequest(text);
      const cardioClock=doneWithCardio?state().ACTIVE?.interval:null;
      if(doneWithCardio&&!cardioClock){
        // A fresh deliberate check-in may have no scoped origin precisely
        // because an unrelated written review is already pending.
        if(nativeReview&&!expectedPrompt&&!currentPrompt()&&window.location?.hash==="#train"&&
           !document.hidden&&!micMuted()&&!session.conversation)
          invalidateUnscopedPainReview(session);
        return status("No cardio was stopped. There’s no running cardio timer to review.");
      }
      const intervalStop=/^stop the current interval block[.!]?$/i.test(text.trim())||
        !!cardioClock&&cardioClock.steady!==true;
      if(doneWithCardio||intervalStop||/^stop the current cardio timer[.!]?$/i.test(text.trim())){
        const scope=session, origin=scopedReviewOrigin, noChange=intervalStop?intervalStopNoWrite:steadyStopNoWrite;
        if(scope.localTurn)scope.localTurn.quiet=true;
        if(expectedPrompt||currentPrompt()||!origin||!canSpeakWorkoutReview(origin)||
           Date.now()<origin.started||Date.now()-origin.started>=18000)return status(noChange);
        invalidateUnscopedPainReview(scope);
        scope.applying=true;
        let review;
        try{review=await dispatchAction({type:intervalStop?"review_stop_interval_block":"review_stop_steady_cardio",target:origin.workoutKey,
          guidedReviewVisible:()=>canSpeakWorkoutReview(origin)});}
        catch{review=null;}
        finally{scope.applying=false;}
        if(scope!==session||!canSpeakWorkoutReview(origin))return;
        if(!review?.ok)return status(review?.message||noChange);
        return propose({kind:"action",privateRead:true,spokenOrigin:origin,
          command:{type:intervalStop?"stop_reviewed_interval_block":"stop_reviewed_steady_cardio",workoutTarget:review.workoutTarget}},review.message);
      }
      if(/^(?:confirm|cancel) these intervals[.!]?$/i.test(text.trim())){
        if(session.localTurn)session.localTurn.quiet=true;
        return status(plannedIntervalNoWrite);
      }
      if(/^review unsaved exercise feedback[.!]?$/i.test(text.trim()))
        return reviewExerciseRecovery(scopedReviewOrigin);
      if(/^(?:save|cancel) this exercise feedback[.!]?$/i.test(text.trim()))
        return status(exerciseRecoveryNoWrite);
      if(/^(?:confirm|cancel) this steady cardio (?:pause|resume)[.!]?$/i.test(text.trim()))
        return status(steadyClockNoWrite);
      const steadyClock=/^(pause|resume) the steady cardio timer[.!]?$/i.exec(text.trim())?.[1]?.toLowerCase();
      if(steadyClock){
        const scope=session, origin=scopedReviewOrigin;
        if(expectedPrompt||currentPrompt()||!canSpeakWorkoutReview(origin)||
           Date.now()<origin.started||Date.now()-origin.started>=18000)return status(steadyClockNoWrite);
        invalidateUnscopedPainReview(scope);
        scope.applying=true;
        let review;
        try{review=await dispatchAction({type:`review_${steadyClock}_steady_cardio`,target:origin.workoutKey,
          guidedReviewVisible:()=>canSpeakWorkoutReview(origin)});}
        catch{review=null;}
        finally{scope.applying=false;}
        if(scope!==session||!canSpeakWorkoutReview(origin))return;
        if(!review?.ok)return status(review?.message||steadyClockNoWrite);
        return propose({kind:"action",privateRead:true,spokenOrigin:origin,
          command:{type:`apply_${steadyClock}_steady_cardio`,workoutTarget:review.workoutTarget}},review.message);
      }
      if(/^(?:confirm|cancel) this steady cardio start[.!]?$/i.test(text.trim()))
        return status(plannedSteadyNoWrite);
      if(/^start the planned (?:intervals|steady cardio)[.!]?$/i.test(text.trim())){
        const steady=/steady cardio/i.test(text), noChange=steady?plannedSteadyNoWrite:plannedIntervalNoWrite;
        const scope=session, n=currentSet(), origin=scopedReviewOrigin;
        if(scope.localTurn)scope.localTurn.quiet=true;
        if(expectedPrompt||currentPrompt()||!n||!origin||!canSpeakWorkoutReview(origin)||
           Date.now()<origin.started||Date.now()-origin.started>=18000||phaseCue(n))
          return status(noChange);
        invalidateUnscopedPainReview(scope);
        scope.applying=true;
        let review;
        try{review=await dispatchAction({type:steady?"review_start_planned_steady":"review_start_planned_intervals",target:origin.workoutKey,
          guidedReviewVisible:()=>canSpeakWorkoutReview(origin)&&!phaseCue(currentSet())});}
        catch{review=null;}
        finally{scope.applying=false;}
        if(scope!==session||!canSpeakWorkoutReview(origin))return;
        if(!review?.ok||steady&&(!Number.isInteger(review.steadySeconds)||review.steadySeconds<5||review.steadySeconds>3600))
          return status(review?.message||noChange);
        return propose({kind:"action",privateRead:true,spokenOrigin:origin,
          steadySeconds:review.steadySeconds,command:{type:steady?"start_reviewed_planned_steady":"start_reviewed_planned_intervals",workoutTarget:review.workoutTarget}},review.message);
      }
      if(exerciseRecoveryWrite(session.pending?.command?.type)){
        if(/^cancel[.!]?$/i.test(text.trim()))invalidateUnscopedPainReview(session);
        return status(exerciseRecoveryNoWrite);
      }
      if(scopedCardioWrite(session.pending?.command?.type)){
        const noChange=cardioNoWrite(session.pending.command.type);
        if(/^cancel[.!]?$/i.test(text.trim()))invalidateUnscopedPainReview(session);
        return status(noChange);
      }
      const privateApproval=text.trim().match(/^(?:confirm|cancel) this (timed|assisted|same[ -]load) set[.!]?$/i);
      if(privateApproval){
        if(session.localTurn)session.localTurn.quiet=true;
        const subject=privateApproval[1].toLowerCase().replace("same-load","same load")+" set", pending=session.pending;
        return status(pending&&scopedReviewSubject(pending)==="this "+subject
          ?"Use the buttons on the exact "+subject+" review. Nothing was logged."
          :"There’s no current "+subject+" voice review. Nothing was logged.");
      }
      if(api.coachSetNoteRequested?.(text)){
        if(session.localTurn)session.localTurn.quiet=true;
        const hadPending=!!session.pending;
        session.pending=null;
        if(currentPrompt()&&prompted.type==="confirmation")clearPrompt();
        if(hadPending)render();
        session.movementReadAt=Date.now();
        return status(api.coachSetNotePrivateHint);
      }
      if(RWGuided.isUnscopedPresentPain?.(text)&&!(expectedPrompt?.type==="effort"&&currentPrompt(expectedPrompt)))
        return showUnscopedPain();
      const {ACTIVE,S} = state();
      const reply = message => say(message,true);
      const occupied=stationPhrase(text);
      if(occupied&&session.stationChoice&&(!expectedPrompt||currentPrompt(expectedPrompt)))
        return stationDecision(occupied==="move");
      const stationHint=stationConfirmationHint(text);
      if(stationHint){
        if(currentPrompt())toast(stationHint);else status(stationHint);
        return;
      }
      const removalReply=/^(confirm|cancel) this exercise removal[.!]?$/i.exec(text.trim());
      if(removalReply){
        const scope=session, pending=scope.pending, origin=scopedReviewOrigin, recognition=listenId, now=Date.now();
        const noWrite="No exercise was removed. Start a fresh exact review or use Plan.";
        if(pending?.kind!=="active-removal")return status(noWrite);
        scope.pending=null;
        render();
        const voice=pending.voice;
        const visible=()=>!!voice&&canSpeakPrivateGuidedReadback(voice.origin)&&
          activeRemovalVoiceLease(origin,pending.command,recognition,voice.peer,voice.file)&&
          state().S.voiceEngine===voice.engine&&scope.voice===voice.voice&&
          recognition>voice.recognition&&origin.started>=voice.completed&&
          now>=origin.started&&now-origin.started<18000&&Date.now()<pending.expiry;
        if(!pending.spokenReady||!nativeReview||expectedPrompt||!visible()||/^cancel/i.test(text.trim()))return status(noWrite);
        scope.applying=true;
        let result;
        try{result=await dispatchAction({...pending.command,guidedReviewVisible:visible,spokenActiveRemoval:true,activeRemovalFileLease:voice.file});}
        catch{}
        finally{scope.applying=false;}
        if(scope!==session||window.location?.hash!=="#train"||document.hidden)return;
        const receipt=result?.message||"I couldn’t verify the removal. Check Plan before trying again.";
        if(result?.ok===true&&voice.file){
          status(receipt);
          const savedWorkout=state().ACTIVE, key=workoutTarget(savedWorkout);
          const current=()=>scope===session&&recognition===listenId&&remainingPeerEpoch===voice.peer&&
            state().ACTIVE===savedWorkout&&workoutTarget(savedWorkout)===key&&
            canSpeakPrivateGuidedReadback(origin)&&state().S.settings.guideConfirmationMic===true&&
            scope.voice===voice.voice&&state().S.voiceEngine==="device"&&!resting()&&voice.file();
          if(current())await speakOwnedWorkoutReview("Removed the exercise from this workout only.",current);
          return;
        }
        if(result?.ok===true&&recognition===listenId&&canSpeakPrivateGuidedReadback(origin)&&
           optionalWorkoutCueAudioReady?.()===true&&!resting())
          return say(receipt,true,false,true,"Removed the exercise from this workout only.");
        return status(receipt);
      }
      const removalName=RWGuided.activeRemovalName?.(text);
      if(session.pending?.kind==="active-removal"&&session.pending.spokenReady&&
         !removalName){
        session.pending=null;
        render();
        if(separateSetRestReply(text))return status("That spoken removal review is closed. Nothing was removed.");
      }
      if(removalName||/^remove\b[^\r\n]*\bfrom this workout\b/i.test(text.trim())){
        if(session.pending?.kind==="active-removal"){session.pending=null;render();}
        if(!removalName)return status("Give one exact name: remove [exercise] from this workout. Nothing was removed.");
        if(expectedPrompt||currentPrompt()||document.hidden||window.location?.hash!=="#train"||
           session.conversation||resting()||pendingSetFeedbackDrafts().length||pendingExerciseFeedbackDrafts().length)
          return status("Finish the current check-in or timer and review unsaved feedback first. Nothing was removed.");
        const match=RWGuided.exactActiveRemoval(ACTIVE,removalName);
        if(!match)return status("I couldn’t verify one untouched exercise by that exact name. Nothing was removed.");
        const line=`Remove ${match.exercise.name} from this workout only? Logged sets and your program will stay unchanged. Tap Confirm or Cancel.`;
        const scope=session, pending=scope.pending={kind:"active-removal",description:line,workout:ACTIVE,createdAt:Date.now(),expiry:Date.now()+30000,
          command:{type:"apply_exact_active_removal",name:removalName,exercise:match.exercise.uid,target:workoutTarget(ACTIVE)}};
        status(line);
        render();
        const origin=scopedReviewOrigin, recognition=listenId, peer=remainingPeerEpoch, now=Date.now(), engine=state().S.voiceEngine, voice=scope.voice;
        const file=nativeReview&&origin?.shortcut?api.captureActiveRemovalFileMusic?.():null;
        const ready=()=>scope.pending===pending&&state().S.voiceEngine===engine&&scope.voice===voice&&Date.now()<pending.expiry&&
          activeRemovalVoiceLease(origin,pending.command,recognition,peer,file);
        if(nativeReview&&origin&&now>=origin.started&&now-origin.started<18000&&ready()){
          scope.applying=true;
          try{
            const speech=`Remove ${match.exercise.name} from this workout only. Use a fresh Guided Shortcut and say confirm, followed by the words this exercise removal. To cancel, say cancel followed by those same words.`;
            const spoken=file?await speakOwnedWorkoutReview(speech,ready):await say(line,true,false,true,speech);
            if(spoken===true&&ready()){
              pending.voice={origin,recognition,peer,engine,voice,file,completed:Date.now()};
              pending.spokenReady=true;
              status(line+" Or use a fresh Guided Shortcut and say confirm, followed by the words this exercise removal.");
            }
          }finally{scope.applying=false;}
        }
        return;
      }
      let command = RWGuided.parse(text);
      if (command.type === "ignore") return;                     // RW-08.03: no AI call, no change

      // "Pause/skip the timer" names no timer: when the lifting rest is the only timer, it means that rest.
      if(command.type==="question"){const alias=restTimerAlias?.(text);if(["pause_rest_timer","resume_rest_timer","skip_rest_timer"].includes(alias))command={type:alias};}
      const restFollowing=RWGuided.restFollowingRead?.(text);
      if(restFollowing)return showRestAndFollowingMovement(restFollowing,scopedReviewOrigin);
      if(session.pending?.kind==="assisted"&&(command.type==="confirm"||
         /^(?:yes|yeah|yep|sure|okay|ok|do it|go ahead|save it|sounds good)(?:[,.! ]+please)?[.!]*$/i.test(text.trim())))
        return status(assistanceTap+" "+session.pending.description);
      if(session.pending?.kind==="assisted"&&command.type==="cancel"){
        invalidateUnscopedPainReview(session);
        return status("Canceled. Nothing was logged.");
      }
      const assistance=RWGuided.parseAssistedSetResult?.(text), assistedNext=currentSet();
      if(assistance||assistedNext?.e.assisted===true&&
         (["set","incomplete_numbered_set"].includes(command.type)||setWithRestIntent(command.type)||repeatSameLoadIntent?.(command.type))){
        invalidateUnscopedPainReview(session);
        if(expectedPrompt||currentPrompt()||document.hidden||window.location?.hash!=="#train")
          return status("Finish or skip the current check-in first. Nothing was logged.");
        if(!assistance?.values)return status(assistanceHelp);
        if(assistance.values.u!==S.settings.units)return status(`Use the workout’s current units (${S.settings.units}) for assistance. Nothing was logged.`);
        if(!exactAssistedRow(ACTIVE,assistedNext,assistance.ordinal))
          return status("That set number doesn’t match the next unfinished assisted set, or a timer is active. Nothing was logged.");
        const amount=`${assistance.values.r} reps with ${assistance.values.w} ${assistance.values.u} of assistance`;
        delete session.movementReadAt;
        const reviewedWorkout=workoutTarget(ACTIVE);
        const origin=scopedReviewOrigin?.workoutKey===reviewedWorkout&&Date.now()>=scopedReviewOrigin.started&&
          Date.now()-scopedReviewOrigin.started<18000?scopedReviewOrigin:null;
        return propose({kind:"assisted",privateRead:true,spokenOrigin:origin,set:targetKey(assistedNext),
          target:actionTarget(ACTIVE,assistedNext),workoutTarget:reviewedWorkout,visit:routeEpoch,amount,...assistance},
          `${assistedNext.e.name}, set ${assistance.ordinal}: ${amount}. Tap Confirm or cancel.`);
      }
      if(command.separateActions)return rejectSeparateSetRest(session);
      if(session.separateSetRestAt!=null&&Date.now()-session.separateSetRestAt<90000&&separateSetRestReply(text))
        return status("Open the exact workout review before making a change.");
      delete session.separateSetRestAt;
      const skipNamed=workingSetSkipIntent?.(text), correctNamed=namedSetCorrectionIntent?.(text);
      if(skipNamed||correctNamed){
        const noWrite=skipNamed?" Nothing was skipped.":" Nothing was changed.";
        if(expectedPrompt&&!currentPrompt(expectedPrompt))return status("That check-in expired."+noWrite);
        const scope=session,visit=routeEpoch,workout=state().ACTIVE,hadPending=!!scope.pending;
        if(scope.localTurn)scope.localTurn.quiet=true;
        scope.pending=null;
        if(currentPrompt()&&prompted.type==="confirmation")clearPrompt();
        if(hadPending)render();
        scope.movementReadAt=Date.now();
        if(currentPrompt()||expectedPrompt)
          return status("Finish or skip the current check-in first."+noWrite);
        const origin=scopedReviewOrigin, now=Date.now(), initial=workoutTarget(workout);
        const visible=()=>canSpeakPrivateGuidedReadback(origin)&&scope===session&&state().ACTIVE===workout&&
          routeEpoch===visit&&workoutTarget(workout)===initial&&!currentPrompt();
        const voiceSkip=skipNamed?.scope==="current"&&(
          skipNamed.mode==="next"&&/^skip the next working set only[.!]?$/i.test(text.trim())||
          skipNamed.mode==="ordinal"&&/^skip set [1-9]\d? of .+ in this workout[.!]?$/i.test(text.trim()));
        if(((correctNamed&&!pastNamedSetCorrection?.(text,correctNamed))||voiceSkip)&&nativeReview&&origin&&origin.workoutKey===initial&&
           now>=origin.started&&now-origin.started<18000&&visible()){
          scope.applying=true;
          try{
            const review=voiceSkip?await prepareWorkingSetSkip?.(skipNamed,visible):await prepareNamedSetCorrection?.(correctNamed,visible);
            if(!visible())return;
            if(!review?.ok)return status(review?.message||"I couldn’t review that exact set. Nothing changed.");
            if(!review.spoken)return status("Use the exact set review in Coach or edit the set in Plan. Nothing changed.");
            const pending=scope.pending={kind:voiceSkip?"planned-set-skip-voice":"named-set-voice",origin,review,spokenReady:false};
            render();
            const spoken=await say(review.spoken,true,false,true,review.spoken+
              " Use a fresh Guided Shortcut. Say confirm, followed by the words "+(voiceSkip?"this set skip":"this set correction")+
              ", or say cancel with the same ending.");
            if(visible()&&scope.pending===pending&&spoken){pending.spokenReady=true;return;}
            if(scope.pending===pending){
              scope.pending=null;
              render();
              return status("The spoken review wasn’t completed. Use Coach or Plan to review the exact set. Nothing changed.");
            }
          }finally{scope.applying=false;}
          return;
        }
        let result;
        try{result=await changeTurn?.(text);}
        catch{}
        if(scope===session&&available()&&workout===state().ACTIVE&&routeEpoch===visit&&!document.hidden&&!scope.localTurn?.signal.aborted)
          return status((result?.text||"I couldn’t review that set."+noWrite)+(result?.pending?" Open Coach for the on-screen review.":""));
        return;
      }
      if(setWithRestIntent(command.type)){
        if(expectedPrompt&&!currentPrompt(expectedPrompt))return status("That check-in expired. Nothing was logged or started.");
        const scope=session,visit=routeEpoch,hadPending=!!scope.pending;
        if(scope.localTurn)scope.localTurn.quiet=true;
        scope.pending=null;
        if(currentPrompt()&&prompted.type==="confirmation")clearPrompt();
        if(hadPending)render();
        scope.movementReadAt=Date.now();
        if(command.type==="invalid_set_with_rest")return status("Give one exact set and 5 to 300 whole seconds of rest. Nothing was logged or started.");
        if(expectedPrompt||currentPrompt())return status("Finish or skip the current check-in first. Nothing was logged or started.");
        scope.applying=true;
        let reviewed;
        try {reviewed=await dispatchAction({...command,type:"preview_set_with_rest"});}
        catch{}
        finally{scope.applying=false;}
        if(scope!==session||routeEpoch!==visit||window.location?.hash!=="#train"||!available()||scope.localTurn?.signal.aborted||document.hidden)return;
        if(!reviewed?.ok)return status(reviewed?.message||"I couldn’t review that set and rest. Nothing was logged or started.");
        const n=currentSet();
        if(!n||actionTarget(ACTIVE,n)!==reviewed.target||workoutTarget(state().ACTIVE)!==reviewed.workoutTarget||
           reviewed.ordinal!==command.ordinal||reviewed.restSeconds!==command.restSeconds||
           !exactSetRestFeedback(command,reviewed)||typeof reviewed.message!=="string")
          return status("The workout changed. Nothing was logged or started.");
        delete scope.movementReadAt;
        return propose({kind:"action",privateRead:true,
          spokenOrigin:scopedReviewOrigin&&scopedReviewOrigin.workoutKey===reviewed.workoutTarget&&Date.now()>=scopedReviewOrigin.started&&
            Date.now()-scopedReviewOrigin.started<18000?scopedReviewOrigin:null,
          command:{...command,target:reviewed.target,workoutTarget:reviewed.workoutTarget,reviewedValues:reviewed.values}},reviewed.message);
      }
      if(setWithRestWrite(session.pending?.command?.type)){
        if(command.type==="confirm"||/^(?:confirm|cancel) this set and rest[.!]?$/i.test(text.trim())||
           /^(?:yes|yeah|yep|sure|okay|ok)(?:[, ]+(?:please|go ahead|do it|save it))?[.!]*$/i.test(text.trim()))
          return status("Tap Confirm on the set and rest review. Nothing was logged or started. "+session.pending.description);
        if(command.type==="cancel"){
          session.pending=null;
          render();
          return status("Canceled. Nothing was logged or started.");
        }
        session.pending=null;
        render();
      }
      if(timedSetIntent(command.type)){
        if(expectedPrompt&&!currentPrompt(expectedPrompt))return status("That check-in expired. Nothing was logged.");
        const scope=session, path=window.location?.hash, hadPending=!!scope.pending, visit=routeEpoch;
        if(scope.localTurn)scope.localTurn.quiet=true;
        scope.pending=null;
        if(currentPrompt()&&prompted.type==="confirmation")clearPrompt();
        if(hadPending)render();
        scope.movementReadAt=Date.now();
        if(command.type==="invalid_numbered_timed_set")return status("Give the set number and actual whole seconds, like “First set done: 45 seconds.” Nothing was logged.");
        if(expectedPrompt||currentPrompt())return status("Finish or skip the current check-in first. Nothing was logged.");
        scope.applying=true;
        let reviewed;
        try{reviewed=await dispatchAction({type:"preview_numbered_timed_set",ordinal:command.ordinal,seconds:command.seconds});}
        catch{reviewed=null;}
        finally{scope.applying=false;}
        if(scope!==session||path!==window.location?.hash||routeEpoch!==visit||!available()||scope.localTurn?.signal.aborted||document.hidden)return;
        if(!reviewed?.ok)return status(reviewed?.message||"I couldn’t review that timed set. Nothing was logged.");
        const n=currentSet();
        if(!n||actionTarget(ACTIVE,n)!==reviewed.target||workoutTarget(state().ACTIVE)!==reviewed.workoutTarget||
           reviewed.ordinal!==command.ordinal||reviewed.seconds!==command.seconds||typeof reviewed.message!=="string")
          return status("The workout changed. Nothing was logged.");
        delete scope.movementReadAt;
        const origin=reviewed.builtInHold===true&&scopedReviewOrigin&&scopedReviewOrigin.workoutKey===reviewed.workoutTarget&&
          Date.now()>=scopedReviewOrigin.started&&Date.now()-scopedReviewOrigin.started<18000?scopedReviewOrigin:null;
        return propose({kind:"action",privateRead:true,spokenOrigin:origin,command:{type:"log_timed_set",ordinal:reviewed.ordinal,
          seconds:reviewed.seconds,target:reviewed.target,workoutTarget:reviewed.workoutTarget}},reviewed.message);
      }
      if(timedSetWrite(session.pending?.command?.type)){
        if(command.type==="confirm"){
          if(expectedPrompt||command.casual)return status("Use Confirm on the timed set review. Nothing was logged.");
          if(session.localTurn)session.localTurn.quiet=true;
          return confirm();
        }
        if(command.type==="cancel"){
          if(prompted?.scopedWorkoutReview===session.pending)clearPrompt();
          session.pending=null;
          render();
          return status("Canceled. Nothing was logged.");
        }
        if(/^(?:yes|yeah|yep|sure|okay|ok)(?:[, ]+(?:please|go ahead|do it|save it))?[.!]*$/i.test(text.trim()))
          return status("Use Confirm on the timed set review. Nothing was logged.");
      }
      if(repeatSameLoadIntent?.(command.type)){
        if(expectedPrompt&&!currentPrompt(expectedPrompt))return status("That check-in expired. Nothing was logged.");
        const scope=session, hadPending=!!scope.pending;
        if(scope.localTurn)scope.localTurn.quiet=true;
        scope.pending=null;
        if(currentPrompt()&&prompted.type==="confirmation")clearPrompt();
        if(hadPending)render();
        scope.movementReadAt=Date.now();
        if(command.type==="invalid_repeat_same_load")return status(repeatSameLoadHelp);
        if(currentPrompt())return status("Finish or skip the current check-in first. Nothing was logged.");
        const reviewed=await dispatchAction({type:"preview_repeat_same_load",reps:command.reps});
        const n=currentSet();
        if(scope!==session||!available()||scope.localTurn?.signal.aborted||document.hidden)return;
        if(!reviewed.ok)return status(reviewed.message);
        if(!n||actionTarget(ACTIVE,n)!==reviewed.target||workoutTarget(state().ACTIVE)!==reviewed.workoutTarget)
          return status("The workout changed. Nothing was logged.");
        delete scope.movementReadAt;
        const origin=scopedReviewOrigin, repeatVoice=origin?.shortcut===true&&origin.workoutKey===reviewed.workoutTarget&&
          Date.now()>=origin.started&&Date.now()-origin.started<18000&&canSpeakSameLoadReview(origin);
        return propose({kind:"set",set:targetKey(n),target:reviewed.target,workoutTarget:reviewed.workoutTarget,
          values:reviewed.values,amount:reviewed.amount,number:reviewed.setNumber,repeatSameLoad:true,privateRead:true,
          repeatVoice,spokenOrigin:repeatVoice?origin:null},
          `${reviewed.exercise}, set ${reviewed.setNumber}: ${reviewed.values.r} reps at ${reviewed.amount}, using the previous completed set of this exercise. Confirm or cancel.`);
      }
      if(command.type==="cancel"&&session.pending?.repeatSameLoad===true){
        session.pending=null;
        render();
        return status("Canceled. Nothing was logged.");
      }
      const writtenOnly=typedReviewHint?.(text);
      if(command.type==="incomplete_numbered_set"||writtenOnly){
        const hadPending=!!session.pending;
        if(session.localTurn)session.localTurn.quiet=true;
        session.pending=null;
        if(currentPrompt()&&prompted.type==="confirmation")clearPrompt();
        session.movementReadAt=Date.now();
        if(hadPending)render();
        const message=writtenOnly||incompleteNumberedSetHelp||"Give the actual reps and weight with a unit, or say bodyweight. Nothing was logged.";
        status(message);
        const origin=scopedReviewOrigin, scope=session, n=currentSet(), target=n?.e.sets[n.si], recognition=listenId;
        const fresh=()=>{
          const {ACTIVE:active,S,restEnd,restPaused}=state(), now=Date.now();
          return !!origin&&origin.scope===scope&&scope===session&&active===origin.workout&&origin.visit===routeEpoch&&
            origin.reviewEpoch===privateReviewEpoch&&origin.workoutKey===workoutTarget(active)&&
            now>=origin.started&&now-origin.started<18000&&listenId===recognition&&
            window.location?.hash==="#train"&&!document.hidden&&available()&&!scope.pending&&!scope.conversation&&
            !scope.listening&&!scope.localTurn&&scope.spoken&&!scope.quiet&&S.settings.guideSpoken===true&&
            !restPaused&&restEnd<=now&&!active.interval&&!active.outdoorRun&&!active.phaseTimer&&!phaseCue(n)&&
            restPhoneReadbackEnabled()&&!micMuted()&&!currentPrompt()&&!document.querySelector("#sheet");
        };
        if(writtenOnly||expectedPrompt||!n||n.e.kind!=="strength"||n.e.timed||n.e.sides||n.e.assisted||n.e.group||
           !target||target.t!=="n"||target.side||target.done||
           String(setNumber(n.e,n.si))!==String(command.ordinal)||!fresh())return;
        const saved=await window.RWDB?.get("kv","active").catch(()=>null);
        if(!fresh()||workoutTarget(saved)!==origin.workoutKey)return;
        return say(message,true,false,true,
          "On your next Guided Shortcut, report the entire set again: the set number, reps, and the actual weight and unit, or say bodyweight. Nothing was logged.");
      }
      const lastSetStatus=scopedReviewOrigin?.shortcut===true&&nativeReview?guidedLastSetStatusMode?.(text):null;
      const nextSetPlates=api.nextSetPlatesRequested?.(text)===true, prescription=api.nextSetPrescription?.(text);
      const measuredRead=nextSetPlates||!!prescription;
      if(lastSetStatus||measuredRead||nextSetIdentityRequested?.(text)){
        if(expectedPrompt&&!currentPrompt(expectedPrompt))return status("That check-in expired.");
        const scope=session,workout=state().ACTIVE,visit=routeEpoch,path=window.location?.hash;
        const exact=workoutTarget(workout),origin=scopedReviewOrigin,id=listenId,peer=remainingPeerEpoch;
        const {restEnd:deadline,restPaused}=state();
        if(scope.localTurn)scope.localTurn.quiet=true;
        const pending=!!scope.pending;
        scope.pending=null;
        if(currentPrompt()&&prompted.type==="confirmation")clearPrompt();
        if(pending)render();
        scope.movementReadAt=Date.now();
        const answer=lastSetStatus?await readGuidedLastSetStatus?.(lastSetStatus):
          nextSetPlates?await api.readNextSetPlates?.():prescription?await api.readNextSetPrescription?.(prescription):await readNextSetIdentity?.();
        const message=typeof answer==="string"?answer:answer?.text;
        if(!message||scope!==session||!available()||scope.localTurn?.signal.aborted||document.hidden||
           state().ACTIVE!==workout||window.location?.hash!==path||routeEpoch!==visit)return;
        status(message);
        // Keep numerical readbacks off the voice channel near a timer
        // transition. Never keep speaking them on a different clock.
        const measuredVoiceClockSafe=lead=>!(measuredRead||answer?.stableTempoClock===true)||(state().restEnd===deadline&&
          state().restPaused===restPaused&&(!deadline||restPaused||deadline-Date.now()>=lead));
        const cueReady=()=>optionalWorkoutCueAudioReady?.()===true||
          (!measuredRead&&!lastSetStatus&&preserveWakeMusic&&automaticEffortPhoneAllowed()&&
           api.restHandoffAudioReady?.()===true&&(!deadline||restPaused||deadline-Date.now()>6500));
        const current=()=>origin?.shortcut===true&&nativeReview&&listenId===id&&origin.workoutKey===exact&&
          workoutTarget(state().ACTIVE)===exact&&remainingPeerEpoch===peer&&
          canSpeakPrivateGuidedReadback(origin)&&cueReady()&&scope.status===message&&
          (!measuredRead||answer?.valid?.()===true)&&measuredVoiceClockSafe(3500)&&!scope.applying&&!scope.pending&&
          Date.now()>=origin.started&&Date.now()-origin.started<18000;
        if(!answer?.speech||!measuredVoiceClockSafe(15000)||!current())return;
        const synth=window.speechSynthesis;
        if(!synth||synth.speaking||synth.pending)return;
        const controller=request=new AbortController();
        const watchdog=setInterval(()=>{if(!current())controller.abort();},120);
        try {await speakOnDevice(answer.speech,controller.signal,scope.style,true);}
        finally{clearInterval(watchdog);if(request===controller)request=null;}
        return;
      }
      if(privateSetStatusRequested?.(text)){
        if(expectedPrompt&&!currentPrompt(expectedPrompt))return status("That check-in expired.");
        const scope=session,hadPending=!!scope.pending,workout=state().ACTIVE,path=window.location?.hash,visit=routeEpoch;
        if(scope.localTurn)scope.localTurn.quiet=true;
        scope.pending=null;
        if(currentPrompt()&&prompted.type==="confirmation")clearPrompt();
        if(hadPending)render();
        scope.movementReadAt=Date.now();
        const message=await setFeedbackStatus(text);
        if(session===scope&&available()&&!scope.localTurn?.signal.aborted&&!document.hidden&&
           state().ACTIVE===workout&&window.location?.hash===path&&routeEpoch===visit)return status(message);
        return;
      }
      const rir=actualRirIntent?.(text);
      if(rir){
        if(expectedPrompt&&!currentPrompt(expectedPrompt))return status("That check-in expired. Nothing was saved.");
        if(expectedPrompt&&!explicitFeedback)return status("Use Voice check-in or type the reps in reserve to review them. Nothing was saved.");
        const scope=session,hadPending=!!scope.pending;
        if(scope.localTurn)scope.localTurn.quiet=true;
        scope.pending=null;
        if(currentPrompt()&&prompted.type==="confirmation")clearPrompt();
        if(hadPending)render();
        scope.movementReadAt=Date.now();
        if(rir.type==="invalid_set_rir")return status(rir.message||rirReviewHelp);
        const review=await dispatchAction({...rir,type:"preview_set_rir"});
        if(scope!==session||!available()||scope.localTurn?.signal.aborted||document.hidden)return;
        if(!review.ok)return status(review.message);
        if(workoutTarget(state().ACTIVE)!==review.target)return status("The workout changed. Nothing was saved.");
        if(currentPrompt()&&(prompted.type!=="effort"||!prompted.set||prompted.exercise?.uid!==review.exerciseId||prompted.set.id!==review.set))
          return status("Finish or skip the current check-in first. Nothing was saved.");
        delete scope.movementReadAt;
        return propose({kind:"action",privateRead:true,command:{...rir,target:review.target,exercise:review.exerciseId,set:review.set}},
          `Record ${review.after} for ${review.exercise}, set ${review.number}? Confirm or cancel.`);
      }
      if(cardioMetricPairIntent?.(command.type)){
        if(expectedPrompt&&!currentPrompt(expectedPrompt))return status("That check-in expired. Your answer wasn’t saved.");
        const scope=session, hadPending=!!scope.pending;
        scope.pending=null;
        if(currentPrompt()&&prompted.type==="confirmation")clearPrompt();
        if(hadPending)render();
        scope.movementReadAt=Date.now();
        if(command.type==="invalid_cardio_metric_pair")return status(cardioMetricPairHelp);
        const target=workoutTarget(ACTIVE);
        const review=await dispatchAction({...command,type:"preview_cardio_metric_pair"});
        if(scope!==session||target!==workoutTarget(state().ACTIVE)||!available()||scope.localTurn?.signal.aborted||document.hidden)return;
        if(!review.ok)return status(review.message);
        if(currentPrompt()&&(prompted.type!=="heartRate"||prompted.exercise?.uid!==review.exerciseId||prompted.set?.id!==review.set))
          return status("Finish or skip the current check-in first, then ask to record both cardio readings. Nothing changed.");
        delete scope.movementReadAt;
        const origin=scopedReviewOrigin, now=Date.now();
        const cardioMetricVoiceOrigin=origin&&origin.workoutKey===target&&
          now>=origin.started&&now-origin.started<18000&&canSpeakPrivateGuidedReadback(origin)?origin:null;
        return propose({kind:"action",privateRead:true,cardioMetricVoiceOrigin,command:{...command,target,exercise:review.exerciseId,set:review.set}},
          `Record ${review.after} on the last completed cardio round of ${review.exercise}? Confirm or cancel.`);
      }
      if (command.type==="cancel"&&privateMetric(session.pending?.command?.type)){
        session.pending=null;
        render();
        return status("Canceled. Nothing changed.");
      }
      const roundsRequested=typeof api.intervalRoundsRead==="function"&&
        /^how many (?:cardio |interval )?rounds (?:(?:are|do i have) )?(?:still )?(?:left|remaining)$/.test(RWCoachActions.normalize(text));
      const nextFromInterval=command.type==="next"&&!!ACTIVE.interval&&typeof intervalNextRead==="function";
      const intervalRead=roundsRequested||nextFromInterval;
      if(intervalRead||RWGuided.nextMovementQuestion?.(text)||RWGuided.machineDistanceQuestion(text)){
        const scope=session, hadPending=!!scope.pending, visit=routeEpoch, peer=remainingPeerEpoch, id=listenId;
        const timer=ACTIVE.interval, phase=timer?.phase, index=timer?.index, deadline=timer?.end;
        const exact=workoutTarget(ACTIVE),origin=scopedReviewOrigin;
        scope.pending=null;
        if(currentPrompt()&&prompted.type==="confirmation")clearPrompt();
        scope.movementReadAt=Date.now();
        if(intervalRead&&scope.localTurn)scope.localTurn.quiet=true;
        if(hadPending)render();
        const result=await (roundsRequested?api.intervalRoundsRead():nextFromInterval?intervalNextRead(text):briefTurn?.(text));
        if(session!==scope||!available()||scope.localTurn?.signal.aborted||document.hidden||
           state().ACTIVE!==ACTIVE||routeEpoch!==visit)return;
        const message=(typeof result==="string"?result:result?.text)||"Open Plan to see what follows the current movement.";
        status(message);
        const current=()=>intervalRead&&origin?.shortcut===true&&nativeReview&&listenId===id&&
          origin.workoutKey===exact&&state().ACTIVE===ACTIVE&&workoutTarget(ACTIVE)===exact&&
          ACTIVE.interval===timer&&timer?.phase===phase&&timer?.index===index&&timer?.end===deadline&&
          Number.isFinite(deadline)&&deadline-Date.now()>8000&&remainingPeerEpoch===peer&&
          (!roundsRequested||api.intervalRoundsAudioReady?.(ACTIVE)===true)&&
          canSpeakPrivateGuidedReadback(origin)&&automaticEffortPhoneAllowed()&&
          api.restHandoffAudioReady?.()===true&&scope.status===message&&!scope.applying&&!scope.pending&&
          (preserveWakeMusic||optionalWorkoutCueAudioReady?.()===true)&&Date.now()>=origin.started&&Date.now()-origin.started<18000;
        if(!result?.speech||!current())return;
        const synth=window.speechSynthesis;
        if(!synth||synth.speaking||synth.pending)return;
        const controller=request=new AbortController();
        const watchdog=setInterval(()=>{if(!current())controller.abort();},120);
        try {await speakOnDevice(result.speech,controller.signal,scope.style,true);}
        finally{clearInterval(watchdog);if(request===controller)request=null;}
        return;
      }
      const movementReadAt=session.movementReadAt;
      if(Number.isFinite(movementReadAt)&&Date.now()>=movementReadAt&&Date.now()-movementReadAt<15*60000&&
         (["confirm","cancel"].includes(command.type)||command.type==="question"&&/^(?:yes|yeah|yep|sure|ok|okay|do it|go ahead|apply it|save it|sounds good|no|nope|cancel|never ?mind|don't|leave it|stop)\b/i.test(text.trim())))
        return status("That was just a readback. Open the exact workout review before making a change.");
      delete session.movementReadAt;
      const timerRefused=session.restSkipRefusedAt;
      if(Number.isFinite(timerRefused)&&Date.now()>=timerRefused&&Date.now()-timerRefused<30000&&
        (["confirm","cancel"].includes(command.type)||command.type==="question"&&/^(?:yes|yeah|yep|sure|ok|okay|do it|go ahead|apply it|save it|sounds good|no|nope|cancel|never ?mind|don't|leave it|stop)\b/i.test(text.trim())))
        return status("No rest timer change is waiting for confirmation. Use the button on the other review to apply it.");
      delete session.restSkipRefusedAt;
      if(localRestCommand(command.type)&&expectedPrompt&&!currentPrompt(expectedPrompt))
        return status("That check-in expired. Your answer wasn’t saved.");
      if(command.type==="get_rest_timer"||command.type==="get_workout_countdown"){
        markRestReadOnlyTopic();
        const scope=session,visit=routeEpoch,result=await dispatchAction(command);
        if(session===scope&&visit===routeEpoch&&available()&&!document.hidden){
          if(command.type==="get_rest_timer"||result.voiceSafe&&result.stillCurrent?.()===true)return sayPrivateRest(result.message);
          return status(result.message);
        }
        return;
      }
      const captureTimerReviewVisibility=()=>{
        const owner=session, visit=routeEpoch, epoch=privateReviewEpoch, expires=Date.now()+90000;
        const timerReviewVisible=()=>session===owner&&state().ACTIVE===ACTIVE&&routeEpoch===visit&&
          privateReviewEpoch===epoch&&window.location?.hash==="#train"&&!document.hidden&&available()&&Date.now()<expires;
        return timerReviewVisible;
      };
      const timerVoiceReview=(review,read)=>{
        const timerReviewVisible=captureTimerReviewVisibility(), origin=scopedReviewOrigin;
        if(!preserveWakeMusic||!nativeReview||origin?.shortcut!==true||origin.scope!==session||
           origin.workout!==ACTIVE||origin.workoutKey!==workoutTarget(ACTIVE))
          return {timerReviewVisible};
        return {timerReviewVisible,preserveWakeMusic:true,timerMicCurrent:()=>{
          const settings=state().S.settings, age=Date.now()-origin.started;
          if(!timerReviewVisible()||age<0||age>=18000||micMuted()||session.quiet||
             settings.guideConfirmationMic!==true||settings.guideSpoken!==true||!restPhoneReadbackEnabled())return false;
          const exact=read?.(ACTIVE,command.type);
          return exact?.ok===true&&exact.target===review.target&&exact.deadline===review.deadline;
        }};
      };
      if(intervalEdit(command.type)){
        if(expectedPrompt&&!explicitFeedback)return sayPrivateRest("Tap Voice check-in to review a cardio timer change.");
        const review=localIntervalReview?.(ACTIVE,command.type);
        if(!review?.ok){markRestReadOnlyTopic();return sayPrivateRest(review?.message||"No cardio interval is available.");}
        return propose({kind:"action",privateRead:true,...timerVoiceReview(review,localIntervalReview),command:{...command,target:review.target}},
          review.title+"? "+review.location+". Confirm or cancel.");
      }
      if(restEdit(command.type)){
        const review=localRestReview?.(ACTIVE,command.type);
        if(!review?.ok){
          markRestReadOnlyTopic();
          return status(review?.message||"No lifting rest timer is running.");
        }
        return propose({kind:"action",privateRead:true,...timerVoiceReview(review,localRestReview),command:{...command,target:review.target,deadline:review.deadline}},
          review.title+"? Confirm or cancel. Your workout log will stay unchanged.");
      }
      const phaseOrigin=scopedReviewOrigin, phaseNow=Date.now();
      const deliberatePhaseOpen=phaseOrigin&&phaseOrigin.scope===session&&phaseOrigin.workout===ACTIVE&&
        phaseOrigin.visit===routeEpoch&&phaseOrigin.reviewEpoch===privateReviewEpoch&&
        phaseOrigin.workoutKey===workoutTarget(ACTIVE)&&phaseNow>=phaseOrigin.started&&phaseNow-phaseOrigin.started<18000&&
        window.location?.hash==="#train"&&!document.hidden&&!document.querySelector("#sheet")&&!micMuted()&&
        session.spoken&&!session.quiet&&!session.conversation&&S.settings.guideSpoken===true&&restPhoneReadbackEnabled();
      const walkthrough=phaseGuideTurn?.(text);
      if(walkthrough){
        const hint=deliberatePhaseOpen&&captureAuthoredPhaseStep?.()
          ?walkthrough+" Use your Guided Shortcut and say start, followed by the word steps.":walkthrough;
        return S.settings.deviceRoutineReadback===true?say(walkthrough,true,false,true,hint):status(walkthrough);
      }
      if(remainingWorkRequested?.(text)&&readRemainingWork){
        if(currentLiftCountRequested?.(text))markRestReadOnlyTopic();
        const scope=session,workout=state().ACTIVE,origin=scopedReviewOrigin,visit=routeEpoch,id=listenId,peer=remainingPeerEpoch;
        const path=window.location?.hash, exact=workoutTarget(workout);
        const visible=()=>scope===session&&available()&&state().ACTIVE===workout&&visit===routeEpoch&&
          window.location?.hash===path&&!document.hidden&&!scope.localTurn?.signal.aborted;
        const current=()=>visible()&&peer===remainingPeerEpoch&&nativeReview&&origin?.shortcut===true&&
          listenId===id&&origin.workoutKey===exact&&workoutTarget(state().ACTIVE)===exact&&!scope.pending&&
          !expectedPrompt&&!currentPrompt()&&canSpeakPrivateGuidedReadback(origin)&&optionalWorkoutCueAudioReady?.()===true&&
          !document.querySelector('dialog[open],[role="dialog"][aria-modal="true"]')&&remainingAudioWindow?.(workout)===true&&
          Date.now()>=origin.started&&Date.now()-origin.started<18000;
        scope.movementReadAt=Date.now();
        const result=await readRemainingWork({audible:current(),words:text});
        if(!visible())return;
        status(typeof result==="string"?result:result?.text||"Check Plan for what’s left.");
        if(!result?.speech||!current())return;
        const verified=await result.verifyVoice();
        if(verified==="changed"&&visible()&&listenId===id)
          return status("The workout changed before I could verify what’s left. Check Plan.");
        if(verified!=="allowed"||!current()||!result.locallyCurrent())return;
        const synth=window.speechSynthesis;
        if(!synth||synth.speaking||synth.pending||request&&!request.signal.aborted)return;
        const controller=remainingVoice=request=new AbortController();
        const watchdog=setInterval(()=>{if(!current()||!result.locallyCurrent())controller.abort();},120);
        try {await speakOnDevice(result.speech,controller.signal,scope.style,true);}
        finally{
          clearInterval(watchdog);
          if(request===controller)request=null;
          if(remainingVoice===controller)remainingVoice=null;
        }
        return;
      }
      const brief=briefTurn?.(text);
      if(brief){
        const scope=session,result=await brief;
        if(session===scope&&available()&&!session.localTurn?.signal.aborted&&!document.hidden)return status(result);
        return;
      }
      const music=musicTurn?.(text,session.localTurn?.signal);
      if(music){
        const result=await music;
        if(result?.text&&enabled())return status(result.text);
        return;
      }
      const temporaryGym=nativeReview&&RWGuided.temporarySpokenGymLocation?.(text);
      if(temporaryGym){
        if(!api.temporaryGymTurn||session.pending||currentPrompt())
          return status("Finish the current check-in or use Adjust today to review the equipment. Nothing changed.");
        const owner=session, workout=state().ACTIVE, visit=routeEpoch, at=Date.now();
        const visible=()=>session===owner&&state().ACTIVE===workout&&routeEpoch===visit&&
          window.location?.hash==="#train"&&!document.hidden&&available()&&!micMuted()&&
          Date.now()>=at&&Date.now()-at<90000;
        const result=await api.temporaryGymTurn(text,{...temporaryGym,visible});
        if(visible()&&result?.text)return restPhoneReadbackEnabled()?say(result.text,true,false,true):status(result.text);
        return;
      }
      // A fresh explicit native check-in can review a different exercise
      // without changing the set or rest currently underway.
      if(api.groundedSwapTurn&&nativeReview&&scopedReviewOrigin?.shortcut===true&&!session.pending&&!expectedPrompt&&!currentPrompt()){
        const owner=session,visit=routeEpoch,workout=state().ACTIVE,id=listenId,origin=scopedReviewOrigin;
        const visible=()=>session===owner&&available()&&!document.hidden&&routeEpoch===visit&&window.location?.hash==="#train";
        const current=()=>visible()&&state().ACTIVE===workout&&listenId===id&&!micMuted()&&!owner.listening&&
          !owner.pending&&!currentPrompt()&&origin.workoutKey===workoutTarget(workout)&&
          Date.now()>=origin.started&&Date.now()-origin.started<18000;
        if(current()){
          const result=await api.groundedSwapTurn(text,owner,current);
          if(result){
            if(!visible())return;
            status(result.text,true);
            if(result.intervalScoped){
              if(!result.quiet&&(preserveWakeMusic||optionalWorkoutCueAudioReady?.()===true))
                await speakGroundedSwapWithMusic(result,owner,visible,id);
              return;
            }
            if(!result.quiet&&!session.listening&&!currentPrompt()&&optionalWorkoutCueAudioReady?.()===true&&
               (!resting()||state().restEnd-Date.now()>7500))
              return say(result.text,true,false,true);
            if(preserveWakeMusic&&!result.quiet&&optionalWorkoutCueAudioReady?.()===false)
              await speakGroundedSwapWithMusic(result,owner,visible,id);
            return;
          }
        }
      }
      // Everyday wording that no exact Guided command or reader took: the shared intent layer names the workout action
      // ("give me a minute", "throw another 10 on", "got eight at one thirty five") and Guided runs that command
      // through this same path, before the shared Coach engine or any AI question.
      if(command.type==="question"&&!session.pending&&!currentPrompt()&&!session.intentDepth){
        const hit=intentClassify?.(text);
        if(hit?.action&&!hit.canonical){const said=await intentActionText?.(hit);if(said)return reply(said);}
        if(hit?.canonical){
          if(hit.action==="break")await intentActionText?.(hit);
          session.intentDepth=1;
          try{return await submit(hit.canonical,expectedPrompt,explicitFeedback,scopedReviewOrigin,nativeReview,preserveWakeMusic);}
          finally{session.intentDepth=0;}
        }
      }
      // Coach-modification directive: change requests and answers to a proposed change use the shared Coach engine,
      // which proposes, waits for a spoken or typed yes, saves through validated functions and verifies the save.
      if (changeTurn && !session.pending && !currentPrompt() && ["question","workout_scope_review","confirm","cancel"].includes(command.type)) {
        if(nativeReview&&scopedReviewOrigin?.shortcut===true&&window.location?.hash==="#train"&&!document.hidden){
          const owner=session, visit=routeEpoch, id=listenId, active=state().ACTIVE;
          const staged=await guidedPlanReview?.(text);
          if(staged?.text){
            if(session!==owner||visit!==routeEpoch||id!==listenId||document.hidden||window.location?.hash!=="#train"||state().ACTIVE!==active)return;
            if(staged.reviewId&&active?.id)owner.voicePlanReview={id:staged.reviewId,visit,workout:active.id,start:active.start};
            render();
            return status(staged.text,true);
          }
        }
        const handled = await changeTurn(text);
        if(handled?.temporaryGymReply&&handled.text)
          return restPhoneReadbackEnabled()?say(handled.text,true,false,true):status(handled.text);
        if (handled?.text) return reply(handled.text);
      }
      // A bare "yes"/"no" answers a pending change; otherwise it is a reply to the coach's own question.
      if (command.casual && !session.pending) command = {type:"question", text:text.trim()};
      if(command.type==="workout_editor"){
        if(session.localTurn || !openWorkoutEditor){
          return status("For today, open Plan. For an earlier workout, open History. For a future workout, open Plan. Nothing changed.");
        }
        status("Choose which workout you want to edit. Nothing changed.");
        return openWorkoutEditor(command.scope);
      }
      if(command.type==="workout_scope_review")return reply(RWGuided.workoutScopeNotice(command.scope));
      // "I don't have that machine" goes straight to the existing ranked substitution (RW-P49.01/02).
      if(command.type==="equipment_missing"){command.type="suggest_exercise_substitution";command.unavailable=true;}
      const n = currentSet();
      if (command.type === "mute_coach_mic") { setMicMuted(true); return; }
      if (command.type === "pause_coach" || command.type === "resume_coach") {
        clearPrompt();
        delete session.deferredPrompt;
        session.pending = null;
        session.question?.abort();
        silence();
        session.quiet = state().S.settings.guideQuiet = command.type === "pause_coach";
        session.conversation?.refreshFeedback?.();
        void saveState();
        render();
        return reply(session.quiet ? "Coach is quiet. Ask me to resume coaching when you’re ready." : "Coach is ready.",true);
      }
      if (expectedPrompt && !currentPrompt(expectedPrompt)) return status("That check-in expired. Your answer wasn’t saved.");
      const feedbackStatus = setFeedbackStatus?.(text);
      if (feedbackStatus) {
        const scope=session, answer=await feedbackStatus;
        if (session===scope && available() && !document.hidden) return say(answer,true,false,true);
        return;
      }
      if(command.type==="get_workout_load_limit")return say(RWGuided.describeEquipmentLoadLimit(n?.e),true,false,true);
      if(command.type==="invalid_set_effort_rir")return say(completeSetRirHelp,true,false,true);
      if(command.type==="invalid_set_effort")return say("Give exact reps and weight with units and one short rating, or take each step separately. Nothing was logged.",true,false,true);
      if(command.type==="invalid_under_limit_targets")return say("Give a positive weight with its unit and tell me the number of reps.",true,false,true);
      if(command.type==="under_limit_targets"){
        const exercise=n?.e, limit=RWGuided.equipmentLoadLimit(exercise);
        if(!limit||exercise.kind!=="strength"||exercise.assisted||exercise.timed||ACTIVE.interval||ACTIVE.outdoorRun)
          return say("Open the lifting exercise with a saved equipment limit first.",true,false,true);
        if(RWGuided.exceedsEquipmentLoadLimit(exercise,command.weight,command.unit))
          return say(`That is above today’s equipment limit of ${limit.weight} ${limit.unit}. No targets changed.`,true,false,true);
        const remaining=exercise.sets.filter(z=>z.t==="n"&&!z.done).length,target=workoutTarget?.(ACTIVE);
        if(!remaining||!target)return say("There are no remaining working sets to change.",true,false,true);
        return propose({kind:"action",privateRead:true,command:{...command,exercise:exercise.uid,target}},
          `Set ${exercise.name}’s ${remaining} remaining working ${remaining===1?"set":"sets"} to ${command.weight} ${command.unit} for ${command.reps} reps today? Confirm or cancel. Nothing logged will change.`);
      }
      if(command.type==="invalid_workout_load_limit")return say("Give the equipment maximum in pounds or kilograms.",true,false,true);
      if(command.type==="workout_load_limit"){
        const exercise=n?.e;
        if(!exercise||exercise.kind!=="strength"||exercise.assisted||exercise.timed||ACTIVE.interval||ACTIVE.outdoorRun)
          return say("Open the lifting exercise you mean in Plan first.",true,false,true);
        const target=workoutTarget?.(ACTIVE);
        if(!target)return;
        const basis=exercise.loadBasis==="each"?" per hand":exercise.loadBasis==="total"?" total":"";
        return propose({kind:"action",privateRead:true,command:{...command,exercise:exercise.uid,target}},
          `Set ${exercise.name}’s equipment limit to ${command.weight} ${command.unit}${basis} for today only? Confirm or cancel.`);
      }
      const confirmingPrivate=command.type==="confirm"&&session.pending?.privateRead;
      if (currentPrompt() && !confirmingPrivate && (prompted.type !== "effort" || ["effort","question","skip","cancel"].includes(command.type))) return answerPrompt(text,prompted,explicitFeedback && command.type === "question" && !text.includes("?"));
      if (command.type === "confirm"){
        if(needsExactInterruptedApproval(command))return status(interruptedApprovalHint,true);
        if(session.pending?.retryOnly&&command.casual)return status("Tap Retry saving set or say confirm. Nothing was saved.");
        return confirm(false,null,nativeReview&&/^confirm[.!]?$/i.test(text.trim()));
      }
      if (command.type === "cancel") { session.pending = null; render(); return reply("Canceled.",true); }
      if (command.type === "next") return reply(state().restPaused?"The rest timer is paused. "+describeStep(n):
        state().restEnd?"You’re still resting. "+describeStep(n):describeStep(n),true);
      if(command.type==="get_saved_physical_field"||command.type==="get_saved_training_restrictions"||command.type==="get_workout_equipment"&&command.privateRead){
        const owner=session, workout=state().ACTIVE, visit=routeEpoch, epoch=privateReviewEpoch;
        if(owner.localTurn)owner.localTurn.quiet=true;
        const result=await dispatchAction(command);
        if(available()&&session===owner&&state().ACTIVE===workout&&routeEpoch===visit&&privateReviewEpoch===epoch&&!document.hidden){
          const message=result.message||"I couldn’t verify that saved information on this device.";
          if(command.type==="get_saved_physical_field")owner.physicalReadback=message;
          status(message,command.type==="get_saved_physical_field");
        }
        return;
      }
      if(command.type==="get_workout_equipment"){
        const owner=session, workout=state().ACTIVE, path=window.location?.hash;
        const result=await dispatchAction(command);
        if(command.scope==="gym"){
          if(available()&&session===owner&&state().ACTIVE===workout&&path===window.location?.hash&&!document.hidden)
            status(result.message||"No gym preset is available for this workout.");
          return;
        }
        return reply(result.message||"No equipment list is available for this workout.");
      }
      if(command.type==="workout_equipment_location")return reply("I won’t assume what this gym has. Say, for this workout I have dumbbells and a bench, or choose the equipment in Adjust today.");
      if(command.type==="workout_equipment_unrecognized")return reply("I didn’t recognize every item. Name the available items again or choose them in Adjust today.");
      if(command.type==="workout_equipment"){
        const scope=session,target=workoutTarget(ACTIVE);
        const result=await dispatchAction({...command,type:"preview_workout_equipment",target});
        if(!available()||session!==scope||target!==workoutTarget(state().ACTIVE))return;
        if(!result.ok)return reply(result.message||"I couldn’t review this workout’s equipment.");
        return propose({kind:"action",command:{...command,target}},result.message);
      }
      if (command.type === "workout_phase_finished") {
        const phases = window.RWWorkoutPhases;
        const label = command.phase === "warmup" ? "warm-up" : "cool-down";
        if (!phases) return reply("That phase is unavailable.");
        const warning = phases.plan(command.phase,"general",ACTIVE).warning;
        if (warning) return reply(warning);
        const recorded = phases.records(ACTIVE)[command.phase];
        if (recorded || !phases.canChange(ACTIVE, command.phase)) {
          const status = await dispatchAction({type:"workout_phase_read",phase:command.phase,mode:"status"});
          return reply(status.message || "That phase is unavailable.");
        }
        const timer = phases.timer(ACTIVE);
        if (timer && timer.phase !== command.phase) return reply("Review, log, or discard the other phase timer first.");
        if (timer?.phase === command.phase && timer.status !== "review") {
          command = {...command,type:"workout_phase",mode:"review"};
        } else {
          return reply(`How many minutes did you actually complete? Say “log ${label} for three minutes,” using your actual time. Nothing has been logged yet.`);
        }
      }
      if (command.type === "invalid_workout_number")
        return reply("I couldn’t read the reps or weight. Say the numbers again, with pounds or kilograms. Nothing was added.");
      if (command.type === "workout_phase_invalid") return reply(command.mode === "start"
        ? "Choose a phase timer between one and fifteen whole minutes." : "Say how many minutes you actually completed, up to sixty.");
      if(command.type==="workout_phase_receipt"){
        const scope=session, visit=routeEpoch, exact=workoutTarget(ACTIVE);
        markRestReadOnlyTopic();
        scope.movementReadAt=Date.now();
        const result=await dispatchAction(command);
        if(scope!==session||visit!==routeEpoch||!available()||document.hidden||
           state().ACTIVE!==ACTIVE||workoutTarget(ACTIVE)!==exact)return;
        status(result.message);
        if(result.speech&&restPhoneReadbackEnabled()&&optionalWorkoutCueAudioReady?.()===true)
          return say(result.message,true,false,true,result.speech);
        return;
      }
      if (command.type === "workout_phase_read") {
        const scope = session;
        const result = await dispatchAction(command);
        if (!available() || session !== scope || state().ACTIVE !== ACTIVE) return;
        const message = result.message || "That phase is unavailable.";
        if (command.mode === "saved") {
          if (scope.localTurn) scope.localTurn.privateRead = true;
          return say(message,true,false,true);
        }
        return reply(message);
      }
      if (command.type === "workout_phase") {
        const scope=session, target=workoutTarget(ACTIVE);
        const result=await dispatchAction({...command,type:"preview_workout_phase"});
        if(!available()||session!==scope||target!==workoutTarget(state().ACTIVE))return;
        if(!result.ok)return reply(result.message||"That phase is unavailable.");
        const name=command.phase==="warmup"?"warm-up":"cool-down", m=result.minutes??command.minutes;
        const prompt=({start:`Start a ${m}-minute ${name} timer?`,pause:`Pause the ${name} timer?`,resume:`Resume the ${name} timer?`,
          review:`Review elapsed ${name} time? Nothing will be logged yet.`,discard:`Discard the ${name} timer without logging time?`,
          skipped:`Mark the ${name} skipped?`,performed:`Log ${m} minutes of ${name} as completed?`})[command.mode];
        return propose({kind:"action",command:{...command,minutes:m,target}},prompt+" Confirm or cancel.");
      }
      if (command.type === "get_current_workout" || command.type === "get_exercise_history") {
        const scope=session, target=workoutTarget?.(ACTIVE);
        const readHistory = command.type==="get_exercise_history"&&command.exercise ? sayPrivateRest : reply;
        const result = await dispatchAction(command);
        if(!available()||session!==scope)return;
        if(state().ACTIVE!==ACTIVE||workoutTarget?.(state().ACTIVE)!==target)
          return readHistory("The workout changed. Ask again for the current saved workout.");
        if (command.type === "get_current_workout" && result.ok) {
          const rest=result.restSeconds?(result.restPaused?
            ` Rest is paused with ${result.restSeconds} seconds left.`:` Rest has ${result.restSeconds} seconds left.`):"";
          return reply(`You’re doing ${result.name}. ${describeStep(currentSet())}${rest}`,true);
        }
        if (!result.ok) return readHistory(result.message||(command.type==="get_current_workout"?
          "I couldn’t verify the active workout. Check Plan before continuing.":"I couldn’t find a previous logged set for this exercise."),true);
        const amount = result.w !== "" && result.w != null && ["lb","kg"].includes(result.u)
          ? result.assisted ? `${result.w} ${result.u==="kg"?"kilograms":"pounds"} of assistance`
          : result.loadBasis==="unknown" ? "the load entry mode wasn’t saved"
          : `${result.w} ${result.u==="kg"?"kilograms":"pounds"}${result.loadBasis==="each"?" per dumbbell":result.loadBasis==="total"?" total":""}`
          : "";
        const details = [
          result.r && `${result.r} reps`, amount,
          result.min && `${result.min} minutes`, result.hr && `average heart rate ${result.hr} BPM`
        ].filter(Boolean).join(", ");
        return readHistory(`Last time you logged ${result.name}, on ${result.date}, your first recorded working set was ${details}.`);
      }
      if(command.type==="adjust_open_load"){
        const result=await dispatchAction({type:"preview_open_load_step",delta:command.delta,unit:command.unit});
        if(!available())return;
        if(!result.ok)return say(result.message,true);
        const unitWord=S.settings.units==="kg"?"kilograms":"pounds";
        return propose({kind:"action",command:{type:"apply_open_load_step",target:result.target,exercise:result.exerciseId,base:result.base,after:result.after}},
          `Change ${result.count===1?"the next set":`the next ${result.count} sets`} of ${result.exercise} from ${result.base} to ${result.after} ${unitWord}? Confirm or cancel.`);
      }
      if(command.type==="invalid_update_set_pair")return say("Give both exact values, like 8 reps at 135 pounds. Nothing changed.",true,false,true);
      if(command.type==="update_set_pair"){
        const scope=session,target=workoutTarget(ACTIVE), result=await dispatchAction({...command,type:"preview_update_set_pair"});
        if(session!==scope||!available()||target!==workoutTarget(state().ACTIVE))return;
        if(!result.ok)return say(result.message||"That set can’t be corrected here.",true,false,true);
        return propose({kind:"action",privateRead:true,command:{...command,target,exercise:result.exerciseId,set:result.set}},
          `Change your last logged set of ${result.exercise} from ${result.before} to ${result.after}? Confirm or cancel.`);
      }
      if (["undo_last_set","update_set","update_set_load","record_heart_rate","record_duration","record_distance","record_effort"].includes(command.type)) {
        if (command.type === "update_set_load" && command.unit && command.unit !== S.settings.units) return reply(`Use the workout’s current unit, ${S.settings.units === "kg" ? "kilograms" : "pounds"}.`);
        if (ACTIVE.interval || ACTIVE.outdoorRun) return reply("Stop the running tracker or use its workout fields first.");
        if (command.type !== "undo_last_set" && (!command.value || Number(command.value) < 0)) return reply("Please check the number and try again.");
        const target = workoutTarget(ACTIVE);
        const result = await dispatchAction({type:"get_last_logged_set"});
        if (!available() || workoutTarget(state().ACTIVE) !== target) return;
        if (!result.ok) return result.reason==="ambiguous"?status(result.message,true):reply("There’s no logged set to change.");
        const details = {
          undo_last_set:"Unmark", update_set:`Set the reps to ${command.value} for`,
          update_set_load:`Set the weight to ${command.value} ${S.settings.units === "kg" ? "kilograms" : "pounds"}${command.basis ? " " + command.basis : ""} for`,
          record_heart_rate:`Record ${command.value} BPM for`,
          record_distance:`Record ${command.value} ${command.unit} ${command.mode === "cumulative" ? "as the machine total for" : "for"}`,
          record_duration:`Record ${Number(Number(command.value).toFixed(2))} minutes for`,
          record_effort:`Save ${command.value === "right" ? "about right" : command.value} as effort for`
        };
        return propose({kind:"action",command:{...command,target,exercise:result.exerciseId,set:result.set}},
          `${details[command.type]} your last logged set of ${result.exercise}? Confirm or cancel.`);
      }
      if (command.type === "suggest_exercise_substitution") {
        const target = workoutTarget(ACTIVE);
        const result = await dispatchAction(command);
        if (!available() || workoutTarget(state().ACTIVE) !== target) return;
        if (!result.ok) return reply("I don’t have a suitable swap for this exercise. Use the exercise options if you want to move on.");
        return propose({kind:"action",command:{type:"apply_exercise_substitution",target,exercise:result.exerciseId,replacement:result.replacement,
          reviewId:result.reviewId,unavailable:command.unavailable===true}},
          `Swap the remaining sets of ${result.exercise} to ${result.name} for today? Confirm or cancel.`);
      }
      // RW-P50.02: explicit preferences are saved or applied only after confirmation.
      if (command.type === "remember") return propose({kind:"memory", text:command.text, memoryKind:command.kind},
        `Save “${command.text}” to what Coach knows about you? Confirm or cancel.`);
      if (command.type === "coach_frequency") return propose({kind:"pref", key:"coachFrequency", value:command.value},
        command.value === "minimal" ? "Switch to minimal encouragement? Confirm or cancel." : "Switch to frequent encouragement? Confirm or cancel.");
      if (command.type === "time_budget") {
        if (ACTIVE.interval || ACTIVE.outdoorRun) return reply("Finish the running tracker first, then ask me to fit the time.",true);
        return reply(adjustForTime?.(command.minutes) ? `Here’s a version that fits about ${command.minutes} minutes. Review it on screen; nothing changes until you accept.`
          : "I couldn’t build a shorter version right now. Use Adjust today in the workout.",true);
      }
      if (command.type === "equipment_busy" || command.type === "defer_exercise") {
        if (!n) return reply("There’s no next exercise to move.",true);
        if (n.e.sets.some(z => z.done)) return reply(`You’ve started ${n.e.name}. Finish it or say find a substitute.`,true);
        if ((n.e.deferCount || 0) >= 1) return reply(`${n.e.name} was already moved once. Say find a substitute or skip this exercise.`,true);
        return propose({kind:"action",command:{type:"defer_exercise",target:workoutTarget(ACTIVE),exercise:n.e.uid}},
          `${command.type === "equipment_busy" ? `No problem. ` : ""}Move ${n.e.name} to the end of today’s workout? Confirm or cancel. You can also say find a substitute.`);
      }
      if (command.type === "equipment_free") {
        const waiting = ACTIVE.exercises.find(e => e.deferCount && !e.skipped && e.sets.some(z => !z.done));
        return reply(waiting ? `Good. ${waiting.name} is waiting later in your workout.` : "Got it.",true);
      }
      if (command.type === "finish_workout") {
        if (pendingSetFeedbackDrafts().length) return reply("There’s unsaved set feedback in Plan. Review or discard it before finishing.",true);
        if (pendingExerciseFeedbackDrafts().length) return say("There’s unsaved exercise feedback in Plan. Review or discard it before finishing.",true,false,true);
        if (ACTIVE.interval || ACTIVE.outdoorRun) return reply("Finish or stop the running tracker before ending the workout.",true);
        return propose({kind:"action",spokenFinishRequest:nativeReview,
          preserveWakeMusic:preserveWakeMusic&&nativeReview&&scopedReviewOrigin?.shortcut===true&&
            scopedReviewOrigin.workout===ACTIVE&&scopedReviewOrigin.workoutKey===workoutTarget(ACTIVE),
          command:{...command,target:workoutTarget(ACTIVE)}},
          "Finish the workout and save your logged sets? Confirm or cancel.");
      }
      if (command.type === "invalid_rest") return reply("Choose a rest change between five seconds and five minutes.",true);
      if (["add_set","skip_exercise","start_rest_timer","extend_rest_timer"].includes(command.type)) {
        const set = n?.e.sets[n.si];
        if (ACTIVE.interval || ACTIVE.outdoorRun) return reply("Finish or stop the running tracker first.",true);
        if(["extend_rest_timer","start_rest_timer"].includes(command.type)&&state().restPaused)
          return sayPrivateRest("Resume or skip the paused rest timer first.");
        if (command.type === "extend_rest_timer" && state().restEnd <= Date.now()) return reply("No rest timer is running. Say start rest and the duration.",true);
        if (command.type === "start_rest_timer" && state().restEnd > Date.now()) return reply("Rest is already running. Say how much time to add.",true);
        if (["add_set","skip_exercise"].includes(command.type) && !set) return reply("There’s no next exercise to change.",true);
        if(command.type==="add_set"&&(n.e.group||n.e.sides||n.e.sets.some(row=>row.side))){
          const previous=session.pending;
          session.pending=null;
          if(previous&&currentPrompt()&&prompted.type==="confirmation")clearPrompt();
          if(previous)render();
          return reply(n.e.group?"Use Add round in Plan to add a set to both exercises. Nothing was added."
            :"Add the set in Plan so both sides stay matched. Nothing was added.",true);
        }
        const prompt = command.type === "add_set" ? `Add a set to ${n.e.name}?`
          : command.type === "skip_exercise" ? `Skip ${n.e.name}? Previously logged sets will be kept.`
          : command.type === "extend_rest_timer" ? `Add ${command.seconds} seconds to your rest?`
          : `Start a ${command.seconds}-second rest timer?`;
        return propose({kind:"action", command:{...command,target:workoutTarget(ACTIVE),exercise:n?.e.uid,set:set?.id}},
          prompt + " Confirm or cancel.");
      }
      if (command.type === "set" || command.type === "cardio") {
        if(!n&&guidedSetIssue?.())return status(guidedSetIssue());
        if (!n || resting())return sayPrivateRest(state().restPaused?"Resume or skip the paused rest timer before logging another set.":"Wait for the rest timer or check your remaining sets.");
        if (command.type === "cardio" && n.e.kind === "cardio") {
          return propose({kind:"set", set:targetKey(n), target:actionTarget(ACTIVE,n), workoutTarget:workoutTarget?.(ACTIVE), values:{min:String(command.minutes)}}, `${n.e.name}, ${command.minutes} minutes. Confirm or cancel.`);
        }
        if (command.type !== "set" || n.e.kind !== "strength") return reply("That check-in doesn’t match the next exercise. Use the workout fields for this set.");
        if(n.e.timed)return say("This set is timed. Enter the actual seconds in Plan. Nothing was logged.",true,false,true);
        const z = n.e.sets[n.si];
        const feedback=command.setEffort?RWGuided.setEffortFeedback(command.setEffort):null;
        const withRir=Object.hasOwn(command,"setRir");
        if(withRir&&(!feedback||!Number.isInteger(command.setRir)||command.setRir<0||command.setRir>10))
          return say(completeSetRirHelp,true,false,true);
        if(feedback&&(n.e.assisted||n.e.timed||n.e.sides||n.e.group||z.t!=="n"||z.feedback||window.RWWorkoutPhases?.timer(ACTIVE)))
          return say("Use Plan for this set’s numbers and feedback. Nothing was logged.",true,false,true);
        if(command.ordinal&&String(command.ordinal)!==String(setNumber(n.e,n.si)))
          return say("That set number doesn’t match the next unfinished set. Nothing was logged.",true,false,true);
        if(n.e.group&&!command.bodyweight&&(command.load==null||!command.unit))
          return status("For this superset, say the actual reps and weight with units, or say bodyweight. Nothing was logged.");
        const unit = command.unit || S.settings.units;
        if (unit !== S.settings.units) return reply(`Use the workout’s current unit, ${S.settings.units === "kg" ? "kilograms" : "pounds"}.`);
        const previous = previousLoad(n.e, n.si, unit);
        let load = command.bodyweight ? "" : command.load ?? (z.w !== "" ? Number(z.w) : previous);
        // "120 pounds total" on a per-hand dumbbell exercise is logged as 60 each, and the reverse.
        let converted = "";
        if (command.basis && n.e.loadBasis && command.basis !== n.e.loadBasis && Number.isFinite(load) && load > 0) {
          const said = load;
          load = n.e.loadBasis === "each" ? Math.round(said / 2 * 100) / 100 : said * 2;
          converted = ` (you said ${said} ${command.basis})`;
        }
        if (load === null || (load !== "" && !Number.isFinite(load))) return reply("What weight did you use? Say the reps and weight together, or say bodyweight.");
        if(command.load==null&&!command.bodyweight&&RWGuided.exceedsEquipmentLoadLimit(n.e,load,unit))
          return say("The saved weight is above today’s equipment limit. Tell me the weight you actually used.",true,false,true);
        const amount = load === "" ? " at bodyweight" : ` at ${load} ${unit === "kg" ? "kilograms" : "pounds"}${n.e.loadBasis === "each" ? " each" : n.e.loadBasis === "total" ? " total" : ""}`;
        const usingHistory = command.load === null && !command.bodyweight && z.w === "";
        return propose({kind:"set", set:targetKey(n), target:actionTarget(ACTIVE,n), workoutTarget:workoutTarget?.(ACTIVE),
          values:{w:String(load), r:String(command.reps), u:unit},...(feedback?{privateRead:true,setEffort:feedback.note}:{}),
          ...(preserveWakeMusic&&!n.e.group&&!n.e.sides&&!n.e.assisted&&!n.e.timed&&z.t==="n"?{preserveWakeMusic:true}:{}),
          ...(n.e.group&&nativeReview&&scopedReviewOrigin?.shortcut===true?{pairedOrigin:scopedReviewOrigin}:{}),
          ...(withRir?{setRir:command.setRir,
            retryVoiceOrigin:scopedReviewOrigin&&scopedReviewOrigin.workoutKey===workoutTarget(ACTIVE)&&
              Date.now()>=scopedReviewOrigin.started&&Date.now()-scopedReviewOrigin.started<18000?scopedReviewOrigin:null}:{}),
          ...(command.nextStationBusy===true?{nextStationBusy:true}:{})},
          `${n.e.name}, ${n.e.group?`set ${setNumber(n.e,n.si)}: `:""}${command.reps} reps${amount}${converted}${usingHistory ? ", using the last logged load" : ""}.${feedback?" Feedback for this set: "+feedback.note+".":""}${withRir?" "+command.setRir+" reps in reserve.":""}${feedback?.effort==="pain"?" Stop that movement if it hurts.":command.nextStationBusy?" Confirm only the set here; the station is a separate choice.":""} Confirm or cancel.`);
      }
      if (command.type === "effort") {
        const filmed = cameraSet();
        if (session.camera && !filmed && Date.now() - session.camera.at < 180000)
          return reply("Complete the filmed set in your workout log before checking in.");
        const camera = filmed ? session.camera.evidence : null;
        if (session.camera) { session.camera = null; render(); }
        const last = filmed || ACTIVE.exercises.flatMap(e => e.kind === "strength" && !e.skipped
          ? e.sets.filter(z => z.done && z.t === "n" && z.at).map(z => ({e,z})) : [])
          .sort((a,b) => b.z.at - a.z.at)[0];
        if (last?.z.feedback?.effort === "pain" || last?.e.feedback?.effort === "pain") {
          return reply("You recorded pain for that exercise. Stop the movement if it hurts.");
        }
        if(command.easy===null){
          if(last&&RWGuided.exceedsEquipmentLoadLimit(last.e,last.z.w,last.z.u))
            return reply("That weight is above today’s equipment limit. Review the target for this setup.");
          return reply("Keep the current weight.");
        }
        const targetReps = Number(String(last?.e.target?.reps || "").match(/^(\d+)/)?.[1]);
        const hitTarget = targetReps > 0 && Number(last?.z.r) >= targetReps;
        const result = last && (!command.easy || (hitTarget && supportsIncrease?.(last.e,last.z,ACTIVE))) &&
          RWGuided.loadProposal(last.z, command.easy, camera, api.stepFor?.(last.e.exId, last.z.u));
        if (!result) return reply("Keep the current weight for now. I don’t have enough clear evidence to suggest a change.");
        if(RWGuided.exceedsEquipmentLoadLimit(last.e,result.weight,result.unit)){
          const limit=RWGuided.equipmentLoadLimit(last.e);
          return reply(`That change would exceed today’s equipment limit of ${limit.weight} ${limit.unit}. I won’t suggest a load above that limit.`);
        }
        const units = result.unit === "kg" ? "kilograms" : "pounds";
        return propose({kind:"load", exercise:last.e.uid, set:last.z.id, target:workoutTarget?.(ACTIVE),
          visit:routeEpoch, path:window.location?.hash, ...result},
          `${last.e.name} felt ${command.easy ? "easy" : "hard"}. Consider going ${command.easy ? "up" : "down"} ${result.step} ${units}, to ${result.weight}. Confirm to save it for a future workout, or cancel.`);
      }
      if (!command.text) return;
      // Questions the device can answer from the athlete's own logs (best lift, what weight to use, next exercise)
      // are answered here, the same as typed Coach, with no AI call.
      const localAnswer=await localQuestionAnswer?.(command.text);
      if(localAnswer)return reply(localAnswer);
      if (!state().SERVER.ai || !state().SERVER.online) return reply("I can take set check-ins here. Training questions need an AI connection.");
      const scope = session;
      const controller = new AbortController();
      scope.question?.abort();
      scope.question = controller;
      status("Thinking…");
      try {
        const messages = [...scope.history, {role:"user", content:command.text}].slice(-8);
        const system = coachSystem(command.text) + "\nReply in one or two conversational sentences, without markdown. You cannot log sets or change weights. The next set in the workout log is: " + describe(n);
        const answer = await aiCall({task:"coach", system, messages}, "guided workout questions", {signal:controller.signal});
        if (session !== scope || !available() || controller.signal.aborted) return;
        scope.history = [...messages, {role:"assistant", content:answer.text}].slice(-8);
        return reply(answer.text);
      } catch {
        if (session === scope && available() && !controller.signal.aborted) status("The coach couldn’t answer that right now.");
      } finally {
        if (scope.question === controller) delete scope.question;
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
    function clearHeartRate() {
      pruneHeartRateDrafts();
      clearPrompt();
      if (session?.deferredPrompt?.type === "heartRate") delete session.deferredPrompt;
      if(session)delete session.interruptedRecoveryBpm;
      session?.conversation?.refreshFeedback?.();
    }
    // RW-10.01: a Coach mode change applies to a running session at once.
    function setQuiet(quiet) { state().S.settings.guideQuiet = !!quiet; if (session) { session.quiet = !!quiet; if (quiet) { privateReviewEpoch++; silence(); } } }
    function cancelFromButton(trusted){
      const owner=session, pending=owner?.pending;
      if(isSpokenSupersetRound(pending)){
        if(trusted!==true)return;
        owner.pending=null;render();return status("Superset review canceled. No sets were added.");
      }
      if(!timerEdit(pending?.command?.type))return submit("cancel");
      if(trusted!==true)return;
      const prompt=prompted;
      owner.pending=null;
      if(prompt?.timerConfirmation===pending&&(!owner.listening||owner.listening.prompt===prompt))clearPrompt();
      status("Timer change canceled. The timer is unchanged.");
      render();
    }
    function confirmFromButton(trusted){
      const owner=session, pending=owner?.pending, type=pending?.command?.type;
      if(timerEdit(type)){
        if(trusted!==true)return;
        const prompt=prompted;
        // This button owns only the exact visible timer review. Leave any
        // other capture alone and keep the checked confirmation path.
        if(prompt?.timerConfirmation===pending&&currentPrompt(prompt)&&pending.timerReviewVisible?.()===true&&
           (!owner.listening||owner.listening.prompt===prompt))clearPrompt();
        return submit("confirm");
      }
      if(pending?.kind==="active-removal")return trusted===true&&confirm(true);
      if(pending?.kind==="assisted")return confirm(trusted===true);
      if(pending?.repeatVoice||scopedWrite(type))return trusted===true&&confirm(true);
      return submit("confirm");
    }
    return {showPhaseNote:()=>enabled()&&!session.quiet&&!!phaseCue(currentSet())?.showNote, listenFromNativeWake, listenFromNativeOpenLift, listenFromNativeWorkoutRecovery, resumeFromNativeWake, open, resume, stop, ownsPlanReview, planReviewOutcome, stationDecision, stationConfirmationHint, reviewStationAfterSet, canListenForPhaseGuide, listenForPhaseGuide, cancelBrowserGpsListen:owner=>{if(session?.listening?.browserGpsAction?.owner===owner)endNavigatedListen();}, canOfferExerciseRamp, setMicMuted, setQuiet, holdConversation, controls, type:commandOnly=>type(commandOnly), listen:trusted=>listen(true,false,manualPortionTap,trusted===true), submit, confirmFromButton, cancelFromButton, nextCue, captureNaturalRestHandoff, capturePhaseTimerHandoff, afterSet, reconcileAfterSetUndo, cardioTick, reviewCamera, applySaved, forgetLoad, enabled, heartRateOn, askHeartRate, captureIntervalBpmResume, clearHeartRate, listenForHeartRate, openMissedIntervalHeartRate, unsavedIntervalHeartRate, hasCurrentIntervalHeartDraft, exerciseDone, intervalDone, captureSteadyVisit, steadyDone, canRetrySetFeedback, retrySetFeedback, unsavedSetFeedback, discardSetFeedback, saveReviewedSetFeedback, pendingSetFeedbackDrafts, unsavedExerciseFeedback, pendingExerciseFeedbackDrafts, discardExerciseFeedback, pruneSetFeedbackDrafts, cardioStarted, autoStart, autoStartEnabled, startRequested};
  }
  return {install};
})();
