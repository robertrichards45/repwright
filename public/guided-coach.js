(function(root) {
  const smallNumbers = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ");
  const readNumber = value => /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : smallNumbers.indexOf(value);
  const tensWords = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
  const workoutNumberWord = "(?:" + [...new Set([...smallNumbers,...tensWords.filter(Boolean),"a","hundred","and"])].join("|") + ")";
  const workoutNumber = "(?:\\d+(?:\\.\\d+)?|" + workoutNumberWord + "(?:[ -]" + workoutNumberWord + "){0,5})";
  function readWorkoutNumber(raw) {
    if (/^\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
    const parts = raw.replaceAll("-", " ").split(/\s+/);
    let hundreds = 0;
    const leading = parts[0] === "a" ? 1 : smallNumbers.indexOf(parts[0]);
    if (leading >= 1 && leading <= 9 && parts[1] === "hundred") {
      hundreds = leading * 100;
      parts.splice(0, 2);
      if (parts[0] === "and") {
        parts.shift();
        if (!parts.length) return NaN;
      }
    }
    if (!parts.length) return hundreds;
    if (parts.length === 1) {
      const short = smallNumbers.indexOf(parts[0]);
      if (short >= 0 && (!hundreds || short !== 0)) return hundreds + short;
      const tens = tensWords.indexOf(parts[0]);
      return tens >= 2 ? hundreds + tens * 10 : NaN;
    }
    const tens = tensWords.indexOf(parts[0]), ones = smallNumbers.indexOf(parts[1]);
    return parts.length === 2 && tens >= 2 && ones >= 1 && ones <= 9 ? hundreds + tens * 10 + ones : NaN;
  }
  const exactSpokenWeightWords = new RegExp("^("+workoutNumberWord+"(?:[ -]"+workoutNumberWord+"){0,5}) (lb|kg)$");
  function parseExactSpokenWeightWords(value) {
    const m=exactSpokenWeightWords.exec(value);
    if(!m)return null;
    const amount=readWorkoutNumber(m[1]);
    return Number.isSafeInteger(amount)&&amount>0&&amount<=2000?amount+" "+m[2]:null;
  }
  const spokenSetWithUnits = new RegExp("^(?:(?:i finish(?:ed)? (?:my|the) set[,.]?\\s*)?(?:i did |i got |did |got |log )|set complete[,.]?\\s*)(" + workoutNumber + ")(?: reps?)? (?:at|with) (" + workoutNumber + ")\\s*(pounds?|lbs?|kg|kilograms?)(?: (each|per hand|in each hand|a hand|per dumbbell|total|combined|altogether|for both))?$");
  const exactUnnumberedWakeSet=new RegExp("^(?:i (?:did|got) )?("+workoutNumber+") reps? (?:at|with) ("+
    workoutNumber+")\\s*(pounds?|lbs?|kg|kilograms?)(?: (each|per hand|per dumbbell))?[.!]?$","i");
  function parseExactUnnumberedWakeSet(raw,{allowCompletedSetLead=false}={}) {
    if(typeof raw!=="string"||raw.length>120||/[?\r\n]/.test(raw))return null;
    let text=raw.trim().toLowerCase();
    // This lead is enabled only for a wake-origin set review. The measured
    // report still has to match the entire existing grammar.
    if(allowCompletedSetLead)text=text.replace(/^i finished my set, (?=i did )/,"");
    const match=exactUnnumberedWakeSet.exec(text);
    if(!match)return null;
    const reps=readWorkoutNumber(match[1]),load=readWorkoutNumber(match[2]);
    return Number.isInteger(reps)&&reps>=1&&reps<=100&&Number.isFinite(load)&&load>0&&load<=2000?
      {type:"set",reps,load,unit:/^k/.test(match[3])?"kg":"lb",bodyweight:false,...(match[4]?{basis:"each"}:{})}:null;
  }
  const spokenLoadWithUnits = new RegExp("^(?:(?:correct|change|update) (?:my |the )?(?:last set|last weight|weight)(?: weight)? to|make (?:that|it)|that was|it was) (" + workoutNumber + ")\\s*(pounds?|lbs?|kg|kilograms?)(?: (each|per hand|in each hand|a hand|per dumbbell|total|combined|altogether|for both))?$");


  // Detect only explicit time language on a workout change, never infer a durable edit.
  function workoutChangeScope(input) {
    if(typeof input!=="string")return null;
    const text=input.toLowerCase().replaceAll("’","'").trim();
    const current=/\b(?:today|this workout|this session|for this set|right now|just this time)\b/.test(text);
    const future=/\b(?:tomorrow|next (?:week|month|workout|session)|while (?:i(?:'m| am) )?travel(?:l)?ing|(?:for|during) (?:the|my) trip|for (?:the )?next (?:\d+|one|two|three|four) (?:days?|weeks?))\b/.test(text);
    const lasting=/\b(?:from now on|permanently|every (?:workout|session)|(?:my|the) saved (?:plan|program))\b/.test(text);
    return current&&(future||lasting)||future&&lasting?"clarify":lasting?"program":future?"future":current?"current":null;
  }
  function workoutScopeNotice(scope) {
    return scope==="clarify"?"Do you mean this workout only, a later workout, or your saved program? Nothing changed.":
      scope==="program"?"That’s a saved program change. Open More → Program & routines to review it. This workout and your program are unchanged.":
      "That’s for a later workout. Review the scheduled session in Plan rather than changing today’s workout. Nothing changed.";
  }
  function parseNewPlanIntent(input) {
    if(typeof input!=="string"||input.length>500)return null;
    const text=input.toLowerCase().trim().replaceAll("’","'");
    if(!/^(?:(?:hey|ok|okay) coach[,.:]?\s+)?(?:(?:can|could|would) you )?(?:please )?(?:build|create|draft|make|design)(?: me)? (?:a |an |my )?(?:new )?(?:workout|training|fitness|exercise) (?:plan|program|routine)\b/.test(text))return null;
    const days=/\b(\d{1,2}) (?:days?|sessions?|workouts?) (?:a|per|each) week\b/.exec(text);
    const minutes=/\b(\d{1,3})[- ]minutes?\b/.exec(text);
    const goal=/\bfor (?:improving |building )?(general fitness|strength|muscle gain|hypertrophy|conditioning|endurance|weight loss)\b/.exec(text);
    const goals={"general fitness":"general",strength:"strength","muscle gain":"muscle",hypertrophy:"muscle",conditioning:"conditioning",endurance:"conditioning","weight loss":"fatloss"};
    return {days:days?Number(days[1]):null,minutes:minutes?Number(minutes[1]):null,goal:goal?goals[goal[1]]:null};
  }
  function parseSavedPlanMove(input) {
    if(typeof input!=="string"||input.length>240)return null;
    const text=input.toLowerCase().trim().replace(/[.!?]+$/,"");
    const match=/^(?:(?:hey|ok|okay) coach[,.:]?\s+)?(?:(?:can|could|would) you )?(?:please )?(?:move|reschedule) (?:my |the )?(sunday|monday|tuesday|wednesday|thursday|friday|saturday) (?:workout|session) to (sunday|monday|tuesday|wednesday|thursday|friday|saturday) (?:in (?:my|the) saved (?:plan|program)|from now on)$/.exec(text);
    if(!match)return null;
    const days=["sunday","monday","tuesday","wednesday","thursday","friday","saturday"];
    return {from:days.indexOf(match[1]),to:days.indexOf(match[2])};
  }
  function parseSavedPhaseTarget(input) {
    if(typeof input!=="string"||input.length>230)return null;
    const text=input.toLowerCase().trim().replace(/[.!?]+$/,"").replace(/[–—]/g,"-")
      .replace(/^(?:(?:(?:hey|ok|okay) )?coach[,.:]?\s+)?(?:(?:can|could|would) you )?(?:please )?/,"")
      .replace(/\s+/g," ");
    const setting=/^set (?:my |the )?(warm-?up|cool-?down)(?: target)? to (\d{1,3}(?:\.\d+)?) minutes? for (sunday|monday|tuesday|wednesday|thursday|friday|saturday) in (?:my|the) saved (?:workout )?(?:plan|program)$/.exec(text);
    const clearing=/^(?:clear|remove) (?:my |the )?(warm-?up|cool-?down) target for (sunday|monday|tuesday|wednesday|thursday|friday|saturday) in (?:my|the) saved (?:workout )?(?:plan|program)$/.exec(text);
    if(!setting&&!clearing)return null;
    const days=["sunday","monday","tuesday","wednesday","thursday","friday","saturday"];
    const phase=(setting||clearing)[1].replace("-","");
    const minutes=setting?Number(setting[2]):null;
    const invalid=minutes!==null&&(!/^\d{1,2}$/.test(setting[2])||minutes<1||minutes>15);
    return {weekday:days.indexOf(setting?setting[3]:clearing[2]),phase,minutes,invalid:!!invalid};
  }
  function parseSavedSetReduction(input) {
    if(typeof input!=="string"||input.length>260)return null;
    const text=input.toLowerCase().trim().replace(/[.!?]+$/,"")
      .replace(/^(?:(?:(?:hey|ok|okay) )?coach[,.:]?\s+)?(?:(?:can|could|would) you )?(?:please )?/,"")
      .replace(/\s+/g," ");
    const m=/^reduce (?:my |the )?(.{1,105}?) to (\d{1,3}(?:\.\d+)?) sets? on (sunday|monday|tuesday|wednesday|thursday|friday|saturday) in (?:my|the) saved (?:workout )?(?:plan|program)$/.exec(text);
    if(!m)return null;
    const weekday=["sunday","monday","tuesday","wednesday","thursday","friday","saturday"].indexOf(m[3]);
    const sets=Number(m[2]),invalid=!/^[1-6]$/.test(m[2]);
    return {exercise:m[1],weekday,sets,invalid};
  }
  function parseTodayMove(input) {
    if(typeof input!=="string"||input.length>220)return null;
    const text=input.toLowerCase().trim().replaceAll("’","'").replace(/[.!?]+$/,"");
    const match=/^(?:(?:hey|ok|okay) coach[,.:]?\s+)?(?:(?:can|could|would) you )?(?:please )?(?:move|reschedule) (?:today's (?:workout|session)|my (?:workout|session) today) to (tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday)(?: only| just once| this time)?$/.exec(text);
    if(!match)return null;
    const days=["sunday","monday","tuesday","wednesday","thursday","friday","saturday"];
    return {weekday:days.indexOf(match[1]),tomorrow:match[1]==="tomorrow"};
  }
  // Distinct from "what's next" (the current open set) and "next set".
  // This read-only question must name a movement or an explicit current block.
  function nextMovementQuestion(input){
    if(typeof input!=="string"||!input.length||input.length>120||/[\r\n]/.test(input))return false;
    const text=input.normalize("NFKC").trim().toLowerCase().replace(/[’‘]/g,"'")
      .replace(/^(?:(?:hey |ok |okay )?coach[,.:]? +)?(?:please +)?/,"")
      .replace(/[.!?]$/,"").replace(/ +/g," ");
    if(/^(?:what|which) (?:exercise|movement|cardio(?: exercise| block)?) (?:comes after|follows) (?:this(?: one| exercise| movement| cardio block)?|the current (?:exercise|movement|cardio block))$/.test(text))
      return true;
    if(/^(?:what(?:'s| is) (?:the )?next (?:exercise|movement|cardio block) after|what (?:comes after|follows)|what(?:'s| is) next after) (?:this (?:exercise|movement|cardio block)|the current (?:exercise|movement|cardio block))$/.test(text))
      return true;
    return /^what(?:'s| is) (?:the )?next (?:exercise|movement|cardio block) after this(?: one)?$/.test(text);
  }
  // Exactly two read-only clauses; unsupported action near these two
  // topics is an explicit local refusal rather than a general AI question.
  function restFollowingRead(input){
    if(typeof input!=="string")return null;
    const text=input.normalize("NFKC").trim().replace(/[’‘]/g,"'")
      .replace(/^(?:(?:hey |ok |okay )?coach[:,.:]? +)?(?:please +)?/i,"");
    const clauses=text.split(/,? +and +|; */i);
    if(clauses.length<2)return null;
    const isRest=part=>parse(part).type==="get_rest_timer";
    const isMove=part=>nextMovementQuestion(part);
    if(clauses.length===2&&text.length<=240&&!/[\r\n]/.test(input)){
      if(isRest(clauses[0])&&isMove(clauses[1]))return {movement:clauses[1]};
      if(isMove(clauses[0])&&isRest(clauses[1]))return {movement:clauses[0]};
    }
    const restTopic=clauses.some(part=>isRest(part)||
      /\b(?:rest timer|how much rest is left|(?:pause|resume|skip|cancel|stop|start|extend) (?:my |the )?(?:lifting )?rest)\b/i.test(part));
    const movementTopic=clauses.some(part=>isMove(part)||
      /\b(?:(?:what|which) (?:exercise|movement|cardio(?: block)?) (?:follows|comes after)|(?:skip|change|start) (?:the |my )?next (?:exercise|movement|cardio))\b/i.test(part));
    return restTopic&&movementTopic?{}:null;
  }
  function machineDistanceQuestion(input) {
    if(typeof input!=="string"||input.length>100||/[\r\n]/.test(input))return false;
    const q=input.trim().toLowerCase().replaceAll("’","'").replace(/ +/g," ")
      .replace(/^(?:(?:hey|ok|okay) )?coach[,.:]? +/,"").replace(/[?!.]$/,"");
    return /^(?:machine distance so far|how far (?:have i gone|did i go) on (?:the|this|my) machine(?: so far)?|what(?:'s| is) (?:my |the )?(?:cardio )?machine distance so far)$/.test(q);
  }
  const remainingTarget = new RegExp("^(?:set|change) (?:the )?remaining (?:working )?sets (?:to|at) ("+workoutNumber+")\\s*(pounds?|lbs?|kg|kilograms?) (?:for|and) ("+workoutNumber+") reps?(?: today)?$");
  function splitSetEffort(input){
    const source=String(input??"").trim();
    if(source.length>220)return null;
    const parts=/^(.+?)(?:[;,]\s*(?:and\s+)?|\s+and\s+|[.]\s+)((?:(?:it|that|the set|this set)\s+(?:felt|was)|i\s+felt)\s+.+?)[.!]?$/i.exec(source);
    if(!parts)return null;
    const note=parts[2].trim();
    const phrase=note.toLowerCase().replace(/^(?:(?:it|that|the set|this set) (?:felt|was)|i felt)\s+/,"");
    const bands={easy:/^(?:(?:way |a little |very )?too (?:light|easy)|easy|very easy)$/,
      right:/^(?:about right|just right|great|good|manageable|comfortable|fine)$/,
      hard:/^(?:(?:way |a little |very )?too (?:hard|heavy)|hard|very hard|tough)$/,
      pain:/^(?:pain|sharp pain|pain in my [a-z ]{1,24}|sharp pain in my [a-z ]{1,24})$/};
    const effort=Object.entries(bands).find(([,regex])=>regex.test(phrase))?.[0];
    return {head:parts[1].trim(),note,effort:effort||null};
  }
  function setEffortFeedback(input){
    if(typeof input!=="string"||input.length>80)return null;
    const exact=splitSetEffort("set, "+input);
    return exact?.effort&&exact.note===input?{note:input,effort:exact.effort,stoppedEarly:false}:null;
  }
  // An explicit handoff may follow a validated paired set. The station words
  // never become part of the athlete's effort note or specify a replacement.
  const terminalNextStation=/(?:[;,]\s*(?:(?:and|but)\s+)?|[.]\s+|\s+(?:and|but)\s+)(?:(?:the|my)\s+)?next\s+(?:machine|station)(?:\s+is|['’]s)\s+(?:busy|occupied|taken|in use)[.!]?$/i;
  const pairedSetLead=/^(?:i (?:did|got|logged|finish(?:ed)?)(?:\s|$)|(?:did|got|log)(?:\s|$)|set complete(?:\b|[:.,-])|(?:(?:first|second|third|fourth|fifth|sixth) set|set \d{1,2}) (?:done|complete|finished)\b)/i;
  const ordinalSetHeading=/^(?:(first|second|third|fourth|fifth|sixth) set|set (\d{1,2})) (?:done|complete|finished)(?:\s*[:.,-]\s*|\s+)(.+)$/i;
  const ordinalSetNumber=label=>label[2]?Number(label[2]):["first","second","third","fourth","fifth","sixth"].indexOf(label[1].toLowerCase())+1;
  const withoutWakeLead=text=>text.replace(/^(?:okay|ok|hey) coach[,.:]?\s+/i,"");
  // Separate opt-in result grammar for Guided's checked assistance field.
  // A recognized malformed report stays local rather than becoming a question.
  const assistedNumberLead=String.raw`(?:\d+|${smallNumbers.join("|")}|${tensWords.filter(Boolean).join("|")}|a +hundred)`;
  const assistedReportLead=new RegExp(String.raw`^(?:(?:(?:first|second|third|fourth|fifth|sixth|last|final|[0-9]+(?:st|nd|rd|th)) +set|set +${assistedNumberLead})\b|i did +${assistedNumberLead}\b|log +(?:(?:(?:a|my|the|this) +)?(?:assisted +)?set|${assistedNumberLead})\b)`,"i");
  const assistedReportBody=new RegExp(String.raw`^(${workoutNumber}) +reps? +with +(${workoutNumber}) +(lbs?|pounds?|kgs?|kilograms?) +of +assistance[.!]?$`,"i");
  function parseAssistedSetResult(input){
    if(typeof input!=="string")return null;
    const source=withoutWakeLead(input.trim());
    if(!assistedReportLead.test(source)||!/\bassist(?:ance|ed)?\b/i.test(source))return null;
    const invalid={};
    if(source.length>125||/[?;\r\n]/.test(input))return invalid;
    const heading=ordinalSetHeading.exec(source),body=heading&&assistedReportBody.exec(heading[3]);
    if(!body)return invalid;
    const ordinal=ordinalSetNumber(heading);
    const reps=readWorkoutNumber(body[1].toLowerCase()),weight=readWorkoutNumber(body[2].toLowerCase());
    if(!Number.isInteger(ordinal)||ordinal<1||ordinal>48||!Number.isInteger(reps)||reps<1||reps>200||
       /^\d+\./.test(body[1])||!(weight>0&&weight<=2000)||
       (/^\d/.test(body[2])&&!/^\d{1,4}(?:\.\d{1,2})?$/.test(body[2])))return invalid;
    return {ordinal,values:{r:String(reps),w:String(weight),u:/^k/i.test(body[3])?"kg":"lb"}};
  }
  const timedSetOrdinals=["first","second","third","fourth","fifth","sixth"];
  const timedSetHeading=new RegExp(String.raw`^(?:(${timedSetOrdinals.join("|")}) set|set (\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)) (?:done|complete|finished)(?:\s*[:.,-]\s*|\s+)(.+)$`,"i");
  const timedSetValue=new RegExp(String.raw`^(${workoutNumber})\s*(?:seconds?|secs?|s)$`,"i");
  function parseNumberedTimedSet(source){
    const m=timedSetHeading.exec(withoutWakeLead(source));
    if(!m||!/\b(?:seconds?|secs?|s|minutes?|mins?)\b/i.test(m[3]))return null;
    const invalid={type:"invalid_numbered_timed_set"};
    if(source.length>120||/[?;\r\n]/.test(source))return invalid;
    const count=timedSetValue.exec(m[3].trim().replace(/[.!]$/,""));
    const ordinal=m[2]?readNumber(m[2].toLowerCase()):timedSetOrdinals.indexOf(m[1].toLowerCase())+1;
    const seconds=count?readWorkoutNumber(count[1].toLowerCase()):NaN;
    return Number.isInteger(ordinal)&&ordinal>=1&&ordinal<=48&&Number.isInteger(seconds)&&seconds>=1&&seconds<=7200
      ? {type:"numbered_timed_set",ordinal,seconds}:invalid;
  }
  // Recognize slots, not arbitrary prose after a numbered heading. The
  // ordinary set parser is still the only authority for a complete result.
  const numberedSetSlots=new RegExp("^(?:"+workoutNumber+")(?:"+
    " reps?|(?: reps?)? (?:at|with)(?: (?:"+workoutNumber+")\\s*(?:(?:pounds?|lbs?|kg|kilograms?)(?: (?:each|per hand|in each hand|a hand|per dumbbell|total|combined|altogether|for both))?)?)?|(?: reps?)? body ?weight)$","i");
  const startsWithSetNumber=new RegExp("^(?:[0-9]|(?:"+[...smallNumbers,...tensWords.filter(Boolean),"a hundred"].join("|")+")\\b)","i");
  function spokenCardioDistanceNumber(reading) {
    let dist;
    if(/^(?:\d+(?:[.,]\d{1,6})?|[.,]\d{1,6})$/.test(reading))dist=Number(reading.replace(",","."));
    else {
      const words=/^(?:(.+?) )?point ([a-z]+(?: [a-z]+){0,5})$/.exec(reading);
      if(words){
        const whole=words[1]?readWorkoutNumber(words[1]):0;
        const digits=words[2].trim().split(/ +/).map(word=>smallNumbers.indexOf(word));
        if(Number.isInteger(whole)&&digits.every(digit=>digit>=0&&digit<=9))dist=Number(whole+"."+digits.join(""));
      }else dist=readWorkoutNumber(reading);
    }
    return dist;
  }
  function parseCompletedCardioDistance(input) {
    if(typeof input!=="string")return null;
    const text=input.trim().toLowerCase().replace(/[.!]$/,"");
    if(!/^(?:record|log) (?:round|cumulative) distance\b/.test(text))return null;
    if(input.length>140)return {invalid:true};
    const match=/^(?:record|log) (round|cumulative) distance ([a-z0-9 .,]+?) (miles?|mi|kilomet(?:er|re)s?|km|met(?:er|re)s?|m|yards?|yd)( for this interval)?$/.exec(text);
    if(!match||/[?\r\n]/.test(input))return {invalid:true};
    const magnitude=spokenCardioDistanceNumber(match[2]), unitWord=match[3];
    if(!(magnitude>0&&magnitude<=1000000))return {invalid:true};
    const unit=/^(?:mi|mile)/.test(unitWord)?"mi":/^k/.test(unitWord)?"km":/^y/.test(unitWord)?"yd":"m";
    return {mode:match[1],distance:String(magnitude),unit,...(match[4]?{recovery:true}:{})};
  }
  function parseCardioMetricPair(text,source) {
    const lead=/^(?:please )?(?:record|log) (?:my |the )?(?:average )?heart rate (?:(?:at|as) )?/.exec(text);
    if(!lead||!/[,; ](?:and )?(?:round|per[ -]round|cumulative|running total|total)? *distance\b/.test(text))return null;
    const invalid={type:"invalid_cardio_metric_pair"};
    if(source.length>160||/[?\r\n]/.test(source))return invalid;
    const pair=/^(.+?)\s*(?:,\s*)? and (?:(?:my|the) )?(round|per[ -]round|cumulative|running total|total) distance (?:as )?(.+?) (miles?|mi|kilomet(?:er|re)s?|km|met(?:er|re)s?|m|yards?|yd)$/.exec(text.slice(lead[0].length));
    if(!pair)return invalid;
    const [,heart,scope,reading,unitWord]=pair;
    // The requested pair labels both readings and does not infer a distance unit or meaning.
    const bpm=/\s+(?:b\.?p\.?m|beats per minute)\.?$/.test(heart)?parseHeartRate(heart):null;
    const dist=spokenCardioDistanceNumber(reading);
    if(!bpm||!(dist>=0&&dist<=1000000))return invalid;
    const unit=/^(?:mi|mile)/.test(unitWord)?"mi":/^k/.test(unitWord)?"km":/^y/.test(unitWord)?"yd":"m";
    return {type:"record_cardio_metric_pair",bpm:String(bpm),distance:String(dist),unit,mode:/round$/.test(scope)?"round":"cumulative"};
  }
  const sameLoadRepNumber="((?:-?\\d+(?:\\.\\d+)?|"+workoutNumber+"))";
  const sameLoadReports=[
    new RegExp("^same weight(?:[,:]\\s*| )"+sameLoadRepNumber+" reps?$"),
    new RegExp("^i did "+sameLoadRepNumber+" reps? at the same weight$"),
    new RegExp("^log (?:the )?same weight for "+sameLoadRepNumber+" reps?$"),
  ];
  const missingSameLoadReps=new RegExp("^(?:log (?:the )?same weight(?: for(?: reps?)?)?|"+
    "i did (?:reps? )?at the same weight|same weight[,:]\\s*(?:reps?|"+sameLoadRepNumber+")|"+
    "log (?:the )?same weight for "+sameLoadRepNumber+")$");
  function parseSameLoadReport(text,source){
    if(source.length>120||/[?\r\n]/.test(source))return null;
    const reported=sameLoadReports.map(pattern=>pattern.exec(text)).find(Boolean);
    if(reported){
      const reps=readWorkoutNumber(reported[1]);
      return Number.isInteger(reps)&&reps>0&&reps<=100?{type:"repeat_same_load",reps}:{type:"invalid_repeat_same_load"};
    }
    return missingSameLoadReps.test(text)?{type:"invalid_repeat_same_load"}:null;
  }
  function parseNewSetWithEffortRir(input){
    const source=withoutWakeLead(input.trim());
    if(!pairedSetLead.test(source)||
       !/\b(?:rir|reps? (?:left|in reserve)|more in the tank)\b/i.test(source)||
       !/\b(?:felt|was|too (?:easy|hard)|(?:about|just) right|easy|hard)\b/i.test(source))return null;
    // Safety reports retain the preceding set/effort behavior. This lane
    // records only a semantic effort category, never a new free-form note.
    if(/\b(?:pain(?:ful)?|hurt(?:s|ing)?|sharp|dizz\w*|injur\w*|numb\w*|tingl\w*)\b/i.test(source))return null;
    const invalid={type:"invalid_set_effort_rir"};
    if(source.length>240||/[\u0000-\u001f\u007f-\u009f?]/.test(source))return invalid;
    for(const boundary of source.matchAll(/\s*[,;]\s*(?:and\s+)?|\s+and\s+/gi)){
      const head=source.slice(0,boundary.index).trim(), tail=source.slice(boundary.index+boundary[0].length).trim();
      // A new-set report may not attach comments explicitly about a past set.
      if(/\b(?:the|my) last set\b/i.test(tail))continue;
      const feedback=parseSetEffortRir(tail);
      if(!feedback||feedback.invalid)continue;
      const label=ordinalSetHeading.exec(head);
      const setWords=label?"I did "+label[3]:head.replace(/^log\s+(?:(?:my|the|this)\s+)?set\s*[:.,-]?\s*/i,"log ");
      const logged=parse(setWords),ordinal=label?ordinalSetNumber(label):null;
      if(logged.type!=="set"||logged.setEffort||logged.setRir!==undefined||
         (!logged.bodyweight&&(logged.load==null||!logged.unit))||
         (label&&(!Number.isInteger(ordinal)||ordinal<1)))continue;
      const band={easy:"easy",right:"about right",hard:"hard"}[feedback.effort];
      return {...logged,...(ordinal?{ordinal}:{}),setEffort:"This set felt "+band,setRir:feedback.rir};
    }
    return invalid;
  }
  const explicitSetRestDuration=new RegExp(String.raw`^rest for (\d{1,3}|${workoutNumberWord}(?:[ -]${workoutNumberWord}){0,5})\s+seconds?[.!]?$`,"i");
  function parseSetWithRest(input){
    const source=withoutWakeLead(input.trim());
    if(!pairedSetLead.test(source)||!/\b(?:then\s+(?:(?:start|set|take|begin|do)\s+(?:(?:a|the|my)\s+)?)?rest\b|and\s+rest\s+for\b)/i.test(source))return null;
    const invalid={type:"invalid_set_with_rest"};
    if(source.length>200||/[\u0000-\u001f\u007f-\u009f?]/.test(source))return invalid;
    const clauses=/^(.+?)(?:[,.;]\s*|\s+)(?:(?:and\s+)?then|and)\s+((?:(?:start|set|take|begin|do)\s+(?:(?:a|the|my)\s+)?)?rest\b.+)$/i.exec(source);
    const label=clauses&&ordinalSetHeading.exec(clauses[1].trim());
    const duration=clauses&&explicitSetRestDuration.exec(clauses[2]);
    if(!label||!duration)return invalid;
    const ordinal=ordinalSetNumber(label),restSeconds=readWorkoutNumber(duration[1].toLowerCase());
    if(!Number.isInteger(ordinal)||ordinal<1||ordinal>48||!Number.isInteger(restSeconds)||restSeconds<5||restSeconds>300)return invalid;
    const bare=numberedSetSlots.test(label[3]);
    // Accept a strict existing effort/RIR report in this same numbered set.
    // A missing half, a pain note, or a second action never becomes a partial save.
    const set=bare?parse("I did "+label[3]):parseNewSetWithEffortRir(clauses[1]);
    if(set?.type!=="set"||!(set.bodyweight||set.load!=null&&set.unit))return invalid;
    if(!bare&&(set.ordinal!==ordinal||!set.setEffort||!Number.isInteger(set.setRir)||set.setRir<0||set.setRir>10))return invalid;
    return {...set,type:"log_set_with_rest",ordinal,restSeconds};
  }
  // A plain report of present pain is not automatically feedback for a set.
  // Keep this separate from the anchored workout-feedback parser.
  function temporarySpokenGymLocation(input){
    if(typeof input!=="string"||input.length>140)return null;
    const words=input.normalize("NFKC").toLowerCase().replace(/[‘’]/g,"'").trim();
    const lead=/^(?:(?:hey |ok |okay )?coach[,:]? +)?i(?:'m| am) (?:(?:training|working out) )?(?:at|in) (?:a |the |my )?((?:different|commercial|hotel|travel|home) gym)(?=$|[ .!?,;:])/i.exec(words);
    if(!lead)return null;
    const tail=words.slice(lead[0].length);
    const exact=/^ (?:today(?: only)?|for this workout(?: only)?)[.!]?$/.test(tail);
    return {label:exact&&lead[1]!=="different gym"?lead[1]:null};
  }
  function isUnscopedPresentPain(text){
    if(typeof text!=="string"||text.length>100||/[?\u0000-\u001f\u007f-\u009f]/.test(text))return false;
    const clean=text.normalize("NFKC").trim().toLowerCase()
      .replace(/^(?:(?:hey|ok|okay) )?coach(?:[,:])? +/,"").replace(/[.!]+$/,"").replace(/ +/g," ");
    return /^my (?:(?:left|right) )?(?:(?:upper|lower|middle) back|back|knee|shoulder|wrist|elbow|hip|ankle|foot|hand|neck|forearm|calf|thigh|heel) (?:hurts|is hurting|aches|is aching|is in pain)(?: (?:right now|now))?$/.test(clean);
  }
  function hasSeparateSetAndRestActions(input){
    const text=withoutWakeLead(input).trim().replace(/[.!]$/, "");
    if(text.length>260||/[?\r\n]/.test(text))return false;
    // Recognize only two complete existing commands, not fragments of a note.
    // Try explicit separators without pre-splitting spoken numbers ("one hundred and five").
    const boundaries=[...text.matchAll(/\s*[,;]\s*(?:(?:and then|then|and) +)?|\s+(?:and then|then|and)\s+/gi)];
    const rest=type=>["skip_rest_timer","pause_rest_timer","resume_rest_timer","start_rest_timer","extend_rest_timer"].includes(type);
    const fullSet=command=>command.type==="set"&&
      (command.bodyweight||command.load!=null&&command.unit);
    const set=(command,raw)=>{
      if(fullSet(command))return true;
      const heading=ordinalSetHeading.exec(raw);
      if(!heading||!numberedSetSlots.test(heading[3]))return false;
      const index=ordinalSetNumber(heading);
      return Number.isInteger(index)&&index>=1&&index<=48&&fullSet(parse("I did "+heading[3],false));
    };
    return boundaries.some(match=>{
      const left=text.slice(0,match.index).trim(),right=text.slice(match.index+match[0].length).trim();
      if(!left||!right)return false;
      const first=parse(left,false),second=parse(right,false);
      return rest(first.type)&&set(second,right)||set(first,left)&&rest(second.type);
    });
  }
  // Exact self-directed readback only; no birthday, family member, or forecast.
  function savedPhysicalQuestion(words){
    if(typeof words!=="string"||words.length>160||/[\r\n]/.test(words))return null;
    const q=words.trim().toLowerCase().replace(/[’‘]/g,"'").replace(/[?!.]+$/,"").replace(/ +/g," ")
      .replace(/^(?:(?:hey |ok |okay )?coach[:, ]+)?(?:please )?/,"");
    return [
      ["age",/^(?:how old am i|what(?:'s| is) my (?:saved )?age|(?:can you )?tell me (?:how old i am|my age)|do you know (?:how old i am|my age))$/],
      ["heightIn",/^(?:how tall am i|what(?:'s| is) my (?:saved )?height)$/],
      ["weightLb",/^(?:how much do i weigh|what(?:'s| is) my (?:saved |current |body )?weight)$/],
      ["goalWeightLb",/^what(?:'s| is) my (?:goal|target) weight$/],
      ["bodyFatPct",/^what(?:'s| is) my (?:saved )?body fat(?: percentage)?$/]
    ].find(([,pattern])=>pattern.test(q))?.[0]||null;
  }
  const activeRemovalLead=/^remove (.{1,80}?) from this workout[.!]?$/i;
  function activeRemovalName(input){
    return typeof input==="string"&&!/[?\r\n]/.test(input)?activeRemovalLead.exec(input.trim())?.[1]?.trim()??null:null;
  }
  function exactActiveRemoval(workout,name){
    if(!Array.isArray(workout?.exercises)||workout.exercises.length<2||typeof name!=="string"||
       workout.outdoorRun||workout.interval||workout.phaseTimer||workout.restEnd||workout.restPausedMs)return null;
    const label=value=>typeof value==="string"?value.normalize("NFKC").trim().replace(/\s+/g," ").toLowerCase():"";
    const named=workout.exercises.filter(e=>label(e?.name)===label(name));
    if(!label(name)||named.length!==1)return null;
    const [exercise]=named;
    if(typeof exercise.uid!=="string"||!exercise.uid||workout.exercises.filter(e=>e?.uid===exercise.uid).length!==1||
       !["strength","cardio","mobility"].includes(exercise.kind)||exercise.group||exercise.skipped||exercise.feedback||exercise.note||!Array.isArray(exercise.sets)||!exercise.sets.length||
       exercise.sets.some(s=>!s||s.done!==false||s.at!=null||s.feedback||s.note||s.rir!=null||s.r||s.w||s.rpe||s.hr||s.dist||s.min||s.sec||s.interval)||
       workout.restSource?.exercise===exercise.uid)return null;
    return {exercise,index:workout.exercises.indexOf(exercise)};
  }
  // Everyday ways of saying the same workout command, rewritten to the phrasing the parser already reads exactly
  // ("log 5 reps at 225", "I only got six", "actually that was 12, not 10", "undo my last set"). "The timer" stays
  // unmapped on purpose: it could be a rest, cardio or warm-up timer.
  const ALIASES=[
    [/^log (\d+|[a-z]+) reps? (?:at|with|@) (\d+(?:\.\d+)?)(\s*(?:pounds?|lbs?|kg|kilograms?))?$/,(m)=>`I did ${m[1]} reps at ${m[2]}${m[3]||""}`],
    [/^log (\d+(?:\.\d+)?)(\s*(?:pounds?|lbs?|kg|kilograms?))? (?:for|x|times) (\d+|[a-z]+)(?: reps?)?$/,(m)=>`I did ${m[3]} reps at ${m[1]}${m[2]||""}`],
    [/^(?:i )?(?:only )?got (\d+|[a-z]+)(?: reps?)?$/,(m)=>`I did ${m[1]}`],
    // A bare rep count right after a set: "8 reps", "twelve reps".
    [/^(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty) reps?$/,(m)=>`I did ${m[1]}`],
    [/^(?:actually,? )?(?:that was|it was|make (?:that|it)) (\d+|[a-z]+)(?: reps?)?,? not (?:\d+|[a-z]+)(?: reps?)?$/,(m)=>`that was ${m[1]} reps`],
    [/^actually,? (?:that was |it was |make (?:that|it) )?(\d+|[a-z]+) reps?$/,(m)=>`that was ${m[1]} reps`],
    [/^(?:undo|delete|remove|scratch) (?:that|my|the) last set$/,()=>"undo the last set"],
    // History of one lift in everyday words ("what did I squat last time", "what weight did I use on bench last week").
    [/^(?:what|how much)(?: weight)? did i (squat|bench|deadlift|bench press|overhead press|press|row|curl|hip thrust|leg press) (?:last (?:time|week|session|workout)|the last time)$/,(m)=>`what did i do on ${m[1]} last time`],
    [/^what (?:weight|load) did i (?:use|do|lift|have) (?:on|for) ([a-z][a-z' -]{1,60}?) (?:last (?:time|week|session|workout)|the last time)$/,(m)=>`what did i do on ${m[1]} last time`],
    [/^(?:what did i do )?last time on ([a-z][a-z' -]{1,60})$/,(m)=>`what did i do on ${m[1]} last time`],
    // Everyday timer phrasing for a rest of a stated length ("start a 2 minute timer", "set a timer for 90 seconds").
    [/^(?:start|set) (?:a |my )?(?:rest )?timer for (\d+|[a-z-]+(?: [a-z-]+)?) (seconds?|minutes?)$/,(m)=>`start rest for ${m[1]} ${m[2]}`],
    [/^(?:start|set) (?:a |an )?(\d+|[a-z-]+(?: [a-z-]+)?)[ -](second|minute) (?:rest(?: timer)?|timer)$/,(m)=>`start rest for ${m[1]} ${m[2]}s`],
    [/^rest (\d+|[a-z-]+(?: [a-z-]+)?) (seconds?|minutes?)$/,(m)=>`start rest for ${m[1]} ${m[2]}`],
  ];
  function aliasCommand(input){
    const text=String(input||"").trim().toLowerCase().replace(/^[\s]*(?:okay|ok|hey) coach[,.:]?\s+/,"").replace(/[.!?]+$/,"").replaceAll("’","'");
    if(text.length>80)return null;
    for(const [pattern,write] of ALIASES){const m=pattern.exec(text);if(m)return write(m);}
    return null;
  }
  // "Add five pounds", "put another 10 on there", "take 10 pounds off": a weight step for the current lift's
  // unfinished sets. "Each side" and anything longer stay questions.
  const LOAD_WORDS={two:2,"two and a half":2.5,five:5,ten:10,fifteen:15,twenty:20,"twenty five":25,thirty:30,forty:40,fifty:50};
  function parseLoadStep(input){
    const t=String(input||"").trim().toLowerCase().replace(/^[\s]*(?:okay|ok|hey) coach[,.:]?\s+|^coach[,:]\s+/,"").replace(/[.!?]+$/,"").replaceAll("’","'").replace(/-/g," ");
    if(t.length>70||/each side|per side/.test(t))return null;
    const num="(\\d+(?:\\.\\d+)?|two and a half|twenty five|two|five|ten|fifteen|twenty|thirty|forty|fifty)", unit="(pounds?|lbs?|kgs?|kilos?|kilograms?)";
    let m=new RegExp(`^(?:can you |could you |please )?(?:add|put|throw|slap)(?: on)?(?: another| an extra| an additional)? ${num}(?: more)? ?${unit}?(?: more)?(?: on(?: there| it| the bar)?)?(?: please)?$`).exec(t), sign=1;
    if(!m){m=new RegExp(`^(?:can you |could you |please )?(?:take|drop|pull|strip|knock)(?: off)? ${num} ?${unit}?(?: off)?(?: of (?:it|that|the bar))?(?: please)?$`).exec(t);sign=-1;}
    if(!m)return null;
    const amount=LOAD_WORDS[m[1]]??Number(m[1]);
    if(!(amount>0)||amount>200)return null;
    return {type:"adjust_open_load",delta:sign*amount,unit:!m[2]?null:/^k/.test(m[2])?"kg":"lb"};
  }
  function parse(input, checkCompound=true) {
    const loadStep=parseLoadStep(input);
    if(loadStep)return loadStep;
    const alias=aliasCommand(input);
    if(alias&&alias!==String(input).trim().toLowerCase())return parse(alias,checkCompound);
    const physicalField=savedPhysicalQuestion(input);
    if(physicalField)return {type:"get_saved_physical_field",field:physicalField};
    const text = input.trim().toLowerCase().replace(/^[\s]*(?:okay|ok|hey) coach[,.:]?\s+/, "").replace(/[.!?]+$/, "").replaceAll("’", "'");
    // RW-08.03: a stray wake word, filler or empty transcript is ignored: no paid AI call, nothing changes.
    if (/^(?:(?:hey|ok|okay) coach|coach|u+m+|u+h+|h+m+|e+rm|a+h+|huh)?$/.test(text)) return {type:"ignore"};
    const withRest=parseSetWithRest(input);
    if(withRest)return withRest;
    if(checkCompound&&hasSeparateSetAndRestActions(input))
      return {type:"invalid_set_with_rest",separateActions:true};
    const numberedTimed=parseNumberedTimedSet(input.trim());
    if(numberedTimed)return numberedTimed;
    const withRir=parseNewSetWithEffortRir(input);
    if(withRir)return withRir;
    const source=input.trim(), station=source.length<=260&&!/[\r\n]/.test(source)?terminalNextStation.exec(source):null;
    const pair=station?source.slice(0,station.index).trim():input;
    const compound=splitSetEffort(pair);
    if(compound){
      const statement=withoutWakeLead(compound.head);
      const label=ordinalSetHeading.exec(statement);
      const head=statement.replace(/^log\s+(?:(?:my|the|this)\s+)?set\s*[:.,-]?\s*/i,"log ");
      const logged=parse(label?"I did "+label[3]:head);
      if(logged.type==="set"){
        if(!compound.effort||!logged.bodyweight&&(logged.load==null||!logged.unit))return {type:"invalid_set_effort"};
        const ordinal=label?ordinalSetNumber(label):null;
        if(label&&!ordinal)return {type:"invalid_set_effort"};
        return {...logged,setEffort:compound.note,...(ordinal?{ordinal}:{}),...(station?{nextStationBusy:true}:{})};
      }
    }
    if(station&&pairedSetLead.test(pair.replace(/^(?:okay|ok|hey) coach[,.:]?\s+/i,"")))return {type:"invalid_set_effort"};
    // A plain numbered completion shares the exact set/load grammar.
    // Don't borrow an old load or interpret a question as a confirmed result.
    const numbered=source.length<=160&&!/[?\r\n]/.test(source)?ordinalSetHeading.exec(withoutWakeLead(source)):null;
    if(numbered){
      const ordinal=ordinalSetNumber(numbered),logged=parse("I did "+numbered[3]);
      if(ordinal&&logged.type==="set"&&(logged.bodyweight||logged.load!=null&&logged.unit))
        return {...logged,ordinal};
      const slots=numbered[3].replace(/[.!]+$/,"").trim();
      if(ordinal&&startsWithSetNumber.test(slots)&&numberedSetSlots.test(slots))
        return {type:"incomplete_numbered_set",ordinal};
    }
    const sameLoad=parseSameLoadReport(text,source);
    if(sameLoad)return sameLoad;
    // RW-06.01: everyday ways of saying the same commands.
    if (/^(?:ow|ouch)?[, ]*(?:(?:my|the) [a-z ]{1,24} (?:hurts|is hurting|aches|is in pain)|(?:that|it) (?:hurt|hurts)|i (?:felt|feel|have) (?:a )?(?:sharp |some )?pain(?: in my [a-z ]{1,24})?|pain in my [a-z ]{1,24})$/.test(text))
      return {type:"record_effort", value:"pain"};
    if (/^(?:undo (?:that|it)|scratch that(?: last set)?|(?:delete|remove) (?:that|the) last set)$/.test(text)) return {type:"undo_last_set"};
    if (/^(?:that was |it was )?(?:way )?too (heavy|light)$/.test(text)) return {type:"effort", easy:text.endsWith("light")};
    if (/^(?:be quiet|quiet|stop talking|sh+)$/.test(text)) return {type:"pause_coach"};
    if (/^(?:mute|mute coach)$/.test(text)) return {type:"mute_coach_mic"};
    if(/^(?:what(?:'s| is) (?:today's |the |my )?(?:equipment (?:load )?limit|(?:this|the) machine's max(?:imum)?)|(?:read|check|show) (?:today's |the |my )?equipment (?:load )?limit)$/.test(text))
      return {type:"get_workout_load_limit"};
    const remaining=remainingTarget.exec(text);
    if(remaining){
      const weight=readWorkoutNumber(remaining[1]),reps=readWorkoutNumber(remaining[3]);
      if(weight>0&&weight<=2000&&Number.isInteger(reps)&&reps>0&&reps<=200)
        return {type:"under_limit_targets",weight,unit:/^k/.test(remaining[2])?"kg":"lb",reps};
      return {type:"invalid_under_limit_targets"};
    }
    const weightLimit=/^(?:set (?:this (?:exercise|machine)'s |today's |the )?(?:equipment |machine )?(?:load )?(?:limit|max(?:imum)?) to |this machine (?:maxes out at|only goes up to)|this (?:exercise|machine)'s (?:equipment |load )?(?:limit|max(?:imum)?) is)\s*(.+)$/.exec(text);
    if(weightLimit){
      const reading=/^(.+?)\s*(pounds?|lbs?|kg|kilograms?)$/.exec(weightLimit[1].replace(/ (?:today|for this workout)$/,""));
      const amount=reading?readWorkoutNumber(reading[1].trim()):NaN;
      return Number.isFinite(amount)&&amount>0&&amount<=2000
        ? {type:"workout_load_limit",weight:amount,unit:/^k/.test(reading[2])?"kg":"lb"}
        : {type:"invalid_workout_load_limit"};
    }
    // A between-set rest command must name rest; "the rest" alone can
    // mean the remainder of the workout, so only accept it with "timer".
    const restWords=text.replace(/^coach[:,]?\s+/,"");
    const intervalHold=source.length<=100&&!/[\r\n]/.test(source)&&
      /^(?:(?:can|could|would) you )?(?:please )?(pause|resume|unpause) (?:(?:the|this|my) )?(?:current )?(?:cardio intervals?(?: timer)?|interval timer)(?: now)?(?: please)?$/.exec(restWords);
    if(intervalHold)return {type:intervalHold[1]==="pause"?"pause_cardio_interval":"resume_cardio_interval"};
    const restHold=source.length<=100&&!/[\r\n]/.test(source)&&
      /^(?:(?:can|could|would) you )?(?:please )?(pause|resume|unpause) (?:(?:the|this|my) )?(?:(?:current|lifting|between[ -]set) )?rest(?: timer| period)?(?: now)?(?: please)?$/.exec(restWords);
    if(restHold)return {type:restHold[1]==="pause"?"pause_rest_timer":"resume_rest_timer"};
    if(/^(?:(?:can|could|would) you )?(?:please )?(?:skip|end|cancel|stop) (?:(?:(?:the|this|my|current) )?(?:current )?rest timer|(?:(?:this|my|current) )?rest|(?:the |this |my )?(?:current )?rest period)(?: now| please)?$/.test(restWords))
      return {type:"skip_rest_timer"};
    const restQuestion=restWords.replace(/ please$/,"");
    if(restQuestion==="rest timer status"||/^(?:please )?(?:check|show) (?:(?:the|my|this) )?(?:current )?rest timer$/.test(restQuestion)
      || /^how much (?:rest|rest time) (?:is |do i have )?(?:still )?(?:left|remaining)$/.test(restQuestion)
      || /^how long (?:is )?(?:(?:my|this|the) )?rest (?:left|remaining)$/.test(restQuestion)
      || /^(?:how (?:much (?:time )?|long )(?:is |do i have )?(?:still )?|what(?:'s| is) )(?:left|remaining) (?:on|in) (?:(?:the|my|this) )?rest timer$/.test(restQuestion))
      return {type:"get_rest_timer"};
    const phaseTimerFinished=source.length<=100&&!/[\r\n;]/.test(source)&&
      /^(?:(?:did|has) (?:(?:the|my|this) )?(warm[ -]?up|cool[ -]?down) timer (?:finish(?:ed)?|end(?:ed)?|reach(?:ed)? zero)|is (?:(?:the|my|this) )?(warm[ -]?up|cool[ -]?down) timer (?:done|finished|over))$/.exec(restQuestion);
    if(phaseTimerFinished)return {type:"get_workout_countdown",timerScope:(phaseTimerFinished[1]||phaseTimerFinished[2]).replace(/[ -]/g,""),completionCheck:true};
    const namedCountdown=source.length<=100&&!/[\r\n;]/.test(source)&&
      /^(?:please )?(?:(?:how much time (?:is |do i have )?|how long (?:is )?)(?:left|remaining)|what(?:'s| is) (?:left|remaining)) (?:on|in) (?:(?:the|my|this) )?(warm[ -]?up|cool[ -]?down|cardio)(?: timer| countdown)$/.exec(restQuestion);
    if(namedCountdown)return {type:"get_workout_countdown",timerScope:namedCountdown[1].replace(/[ -]/g,"")};
    if(source.length<=100&&!/[\r\n;]/.test(source)&&
      /^(?:please )?(?:(?:how much time (?:is |do i have )?|how long (?:is )?)(?:left|remaining)(?: (?:on|in) (?:this|the current|my) timer)?|what(?:'s| is) (?:left|remaining) (?:on|in) (?:this|the current|my) timer)$/.test(restQuestion))
      return {type:"get_workout_countdown"};
    const more = /^(?:give me )?(\d+|[a-z]+) more (seconds?|minutes?)(?: (?:of )?rest)?$/.exec(text);
    if (more && readNumber(more[1]) > 0) {
      const seconds = readNumber(more[1]) * (more[2].startsWith("minute") ? 60 : 1);
      return seconds >= 5 && seconds <= 300 ? {type:"extend_rest_timer", seconds} : {type:"invalid_rest"};
    }
    const spoken = /^(?:i )?(?:did|got|logged) (\d+|[a-z]+)(?: reps?)? (?:at|with) (\d+(?:\.\d+)?)$/.exec(text)
      || /^(\d+) reps? (?:at|with) (\d+(?:\.\d+)?)\s*(?:pounds?|lbs?|kg|kilograms?)?$/.exec(text);
    const logFor = /^log (\d+(?:\.\d+)?)\s*(pounds?|lbs?|kg|kilograms?)? for (\d+)(?: reps?)?$/.exec(text);
    if (spoken || logFor) {
      const reps = readNumber(spoken ? spoken[1] : logFor[3]), load = Number(spoken ? spoken[2] : logFor[1]);
      const unitWord = spoken ? (/(kg|kilograms?)$/.test(text) ? "kg" : /(pounds?|lbs?)$/.test(text) ? "lb" : null) : logFor[2] ? (/^k/.test(logFor[2]) ? "kg" : "lb") : null;
      if (Number.isInteger(reps) && reps > 0 && reps <= 100 && load >= 0 && load <= 2000) return {type:"set", reps, load, unit:unitWord, bodyweight:false};
    }
    const edit=/^(?:edit|open the editor for) (?:(?:my|the) )?(?:(current|active|today's|this|past|completed|last logged|last|latest|next scheduled|next|future|saved) )?(workout|session|plan|program)$/.exec(text);
    if(edit){
      const qualifier=edit[1];
      const editScope=["future","saved"].includes(qualifier)||["plan","program"].includes(edit[2])?"plan":
        ["next","next scheduled"].includes(qualifier)?"next":
        ["last","last logged","latest"].includes(qualifier)?"last":
        ["past","completed"].includes(qualifier)?"history":qualifier?"current":"choose";
      return {type:"workout_editor",scope:editScope};
    }
    const scope=workoutChangeScope(text);
    if(scope&&scope!=="current"&&/\b(?:change|replace|swap|switch|shorten|modify|adjust|remove|add|skip|schedule|move|make|use)\b/.test(text)&&
      !/^(?:what|when|why|where|how)\b/.test(text))return {type:"workout_scope_review",scope};
    // RW-06.02: natural answers to "Confirm or cancel". With nothing pending, confirm just says so (no AI call).
    if (/^(?:confirm|confirm set|confirm weight|confirm change|save that weight|yes save it)$/.test(text)) return {type:"confirm"};
    if (/^(?:yes|yeah|yep|yup|sure|do it|go ahead|save it|correct|that's right|yes please)$/.test(text)) return {type:"confirm", casual:true};
    if (/^(?:cancel|keep the current weight|never mind)$/.test(text)) return {type:"cancel"};
    if (/^(?:nevermind|no|nope|nah|don't|do not|no thanks|leave it)$/.test(text)) return {type:"cancel", casual:true};
    if (/^(?:what(?:'s| is) my workout|what am i doing|where am i in my workout)$/.test(text)) return {type:"get_current_workout"};
    if (/^(?:what did i (?:lift|do) last time|show (?:my )?exercise history|last time)$/.test(text)) return {type:"get_exercise_history"};
    const namedHistory=/^what did i (?:lift|do) last time (?:on|for) (.{1,100})$/.exec(text)
      || /^(?:what|how much) did i (?:lift|do) (?:on|for) (.{1,100}) last time$/.exec(text);
    if(namedHistory)return {type:"get_exercise_history",exercise:namedHistory[1]};

    if (/^(?:skip (?:this|the) exercise|skip this one)$/.test(text)) return {type:"skip_exercise"};
    if (/^(?:undo|undo my last set|undo (?:the )?last set)$/.test(text)) return {type:"undo_last_set"};
    if (/^(?:i'm finished|i am finished|i'm done|finish (?:(?:my|the) )?workout)$/.test(text)) return {type:"finish_workout"};
    // Complete-workout scope only, never a partial movement or compound.
    if (/^(?:i'm|i am) done (?:for today|with my workout)$/.test(text)&&!/[?][.!?]*$/.test(input.trim()))
      return {type:"finish_workout"};
    if (/^(?:swap (?:this|the) exercise|switch exercises|find a substitute|let's switch exercises)$/.test(text)) return {type:"suggest_exercise_substitution"};
    if (/^add (?:another|one more|a) set$/.test(text)) return {type:"add_set"};
    if (/^(?:mute (?:my |the )?(?:mic|microphone)|stop listening)$/.test(text)) return {type:"mute_coach_mic"};
    if (/^(?:go quiet|quiet mode|pause coaching)$/.test(text)) return {type:"pause_coach"};
    if (/^(?:resume coaching|coach again)$/.test(text)) return {type:"resume_coach"};
    if (/^(?:(?:what|which) (?:saved )?gym (?:is (?:set|selected|applied) for (?:this|my) workout|am i set up for (?:today|this workout)))$/.test(text))
      return {type:"get_workout_equipment",scope:"gym"};
    if (/^(?:what (?:training|movement) (?:restrictions|limitations) (?:are saved|are saved in my (?:fitness )?profile|do i have saved)|show my saved (?:training|movement) (?:restrictions|limitations))$/.test(text))
      return {type:"get_saved_training_restrictions"};
    if (/^(?:what equipment do i (?:have|have available) for (?:this|my) workout|what equipment is available for (?:this|my) workout)$/.test(text))
      return {type:"get_workout_equipment",scope:"workout",privateRead:true};
    if (/^(?:what equipment (?:is confirmed|is set|have i confirmed|did i confirm) for (?:this|my) workout|what equipment did i confirm today|show (?:my |the )?confirmed workout equipment)$/.test(text))
      return {type:"get_workout_equipment",scope:"workout"};
    if (/^(?:what equipment (?:is listed |is saved )?in my (?:fitness )?profile|what equipment have i saved in my (?:fitness )?profile|show my saved profile equipment)$/.test(text))
      return {type:"get_workout_equipment",scope:"profile"};
    if (/^(?:i(?:'m| am) (?:(?:training|working out) )?(?:at|in) (?:a |the |my )?(?:different|commercial|hotel|travel|home) gym(?: today)?|different gym today)$/.test(text))
      return {type:"workout_equipment_location"};
    const equipment=/^(?:for (?:this workout|today) i (?:only )?have|today i (?:only )?have|i (?:only )?have for (?:this workout|today)) (.+)$/.exec(text);
    if(equipment&&!/\b(?:minutes?|hours?|seconds?|mins?|time)\b/.test(equipment[1])){
      const aliases={"dumbbell":"db","dumbbells":"db","bench":"bn","a bench":"bn","barbell":"bb","a barbell":"bb",
        "rack":"rk","a rack":"rk","squat rack":"rk","a squat rack":"rk","kettlebells":"kb","resistance bands":"bd","bands":"bd",
        "cable machine":"cb","a cable machine":"cb","treadmill":"tm","a treadmill":"tm","stationary bike":"bk","a stationary bike":"bk",
        "elliptical":"el","an elliptical":"el","leg press":"lp","a leg press":"lp","smith machine":"sm","a smith machine":"sm","pull-up bar":"pb","a pull-up bar":"pb"};
      if(/^(?:bodyweight only|no equipment)$/.test(equipment[1]))return {type:"workout_equipment",available:[]};
      const terms=equipment[1].split(/\s*,\s*(?:and\s+)?|\s+and\s+/).filter(Boolean);
      if(terms.length&&terms.length<=12&&terms.every(term=>Object.hasOwn(aliases,term)))
        return {type:"workout_equipment",available:[...new Set(terms.map(term=>aliases[term]))].sort()};
      if(terms.some(term=>Object.hasOwn(aliases,term))||/\b(?:equipment|machine|dumbbells?|bench|rack|station|plates)\b/.test(equipment[1]))
        return {type:"workout_equipment_unrecognized"};
    }
    if (/^(?:read(?: back)? (?:me )?(?:(?:my|the) )?(?:saved|planned) warm[ -]?up(?: note)?|what(?:'s| is) (?:my|the) (?:saved|planned) warm[ -]?up)$/.test(text))
      return {type:"workout_phase_read",phase:"warmup",mode:"saved"};
    const phaseReceipt=source.length<=110&&!/[\r\n;]/.test(source)&&
      /^(?:did (?:you|coach|the timer) (?:save|log|record) (?:my |the )?(warm[ -]?up|cool[ -]?down)|(?:is|was) (?:my |the )?(warm[ -]?up|cool[ -]?down) (?:saved|logged|recorded))$/.exec(text);
    if(phaseReceipt)return {type:"workout_phase_receipt",phase:(phaseReceipt[1]||phaseReceipt[2]).startsWith("warm")?"warmup":"cooldown"};
    const phaseFinished = /^(?:(?:i (?:just )?(?:finished|completed)|i(?:'m| am) done with) (?:(?:a|the|my) )?(warm[ -]?up|cool[ -]?down)|(?:the |my )?(warm[ -]?up|cool[ -]?down) (?:is )?(?:done|finished|complete))$/.exec(text);
    if (phaseFinished) return {type:"workout_phase_finished",phase:(phaseFinished[1]||phaseFinished[2]).startsWith("warm") ? "warmup" : "cooldown"};
    // BR3-28.01: everyday ways of saying the warm-up is done; the dispatcher still asks for actual minutes.
    if (/^(?:i (?:already |just )?warmed up(?: already| at home| on the way)?|(?:i'm |i am )?already warmed up)$/.test(text))
      return {type:"workout_phase_finished",phase:"warmup"};
    // Dictation often puts the duration before the phase name. Route only a
    // complete command to the same timed review, never a question or compound.
    const durationFirstPhase=source.length<=100&&!/[?\r\n;]/.test(source)&&
      /^(?:please )?start (?:a )?(\d+(?:\.\d+)?|[a-z]+)[- ‐‑]minutes? (warm[ -]?up|cool[ -]?down) timer(?: please)?$/.exec(text);
    if(durationFirstPhase){
      const phase=durationFirstPhase[2].startsWith("warm")?"warmup":"cooldown";
      const minutes=readNumber(durationFirstPhase[1]),mode="start";
      if(!Number.isInteger(minutes)||minutes<1||minutes>15)return {type:"workout_phase_invalid",phase,mode};
      return {type:"workout_phase",phase,mode,minutes};
    }
    const elapsedPhaseReview=source.length<=100&&!/[?\r\n;]/.test(source)&&
      /^(?:please )?review (?:the |my )?(?:elapsed )?(warm[ -]?up|cool[ -]?down) time(?: please)?$/.exec(text);
    if(elapsedPhaseReview)
      return {type:"workout_phase",phase:elapsedPhaseReview[1].startsWith("warm")?"warmup":"cooldown",mode:"review"};
    const phaseMatch = /^(how do i|guide me through|status of|start|pause|resume|review|discard|skip|log) (?:(?:a|the|my) )?(warm[ -]?up|cool[ -]?down)(?: timer)?(?: (?:for|as) (\d+(?:\.\d+)?|[a-z]+) minutes?)?$/.exec(text);
    if (phaseMatch) {
      const [,verb,phaseName,value] = phaseMatch;
      const phase = phaseName.startsWith("warm") ? "warmup" : "cooldown";
      const mode = {"how do i":"guide","guide me through":"guide","status of":"status",log:"performed",skip:"skipped"}[verb] || verb;
      if (mode === "start" || mode === "performed") {
        // No stated duration: the workout dispatcher resolves the locally saved target.
        if(mode === "start" && !value)return {type:"workout_phase",phase,mode};
        const minutes = value ? readNumber(value) : null;
        if (mode === "start" ? !Number.isInteger(minutes) || minutes < 1 || minutes > 15 : !(minutes > 0 && minutes <= 60) || Math.round(minutes*100)/100 !== minutes)
          return {type:"workout_phase_invalid",phase,mode};
        return {type:"workout_phase",phase,mode,minutes};
      }
      if (!value) return {type:mode === "guide" || mode === "status" ? "workout_phase_read" : "workout_phase",phase,mode};
    }
    const rest = /^(give me another|add|extend (?:my )?rest by|start (?:a |my )?rest(?: for)?|rest for) (\d+|[a-z -]+) (seconds?|minutes?)(?: to (?:my )?rest)?$/.exec(text);
    if (rest) {
      const value = readNumber(rest[2]) > 0 ? readNumber(rest[2]) : parseBpmNumber(rest[2]);
      const seconds = value * (rest[3].startsWith("minute") ? 60 : 1);
      const type = /^(?:start|rest for)/.test(rest[1]) ? "start_rest_timer" : "extend_rest_timer";
      if (seconds >= 5 && seconds <= 300) return {type,seconds};
      return {type:"invalid_rest"};
    }
    if (/^(?:next|what(?:'s| is) next|next set)$/.test(text)) return {type:"next"};
    if (/^(?:that (?:was|felt) |it (?:was|felt) )?(?:too )?(?:easy|hard)$/.test(text)) return {type:"effort", easy:text.endsWith("easy")};
    if (/^(?:that (?:was|felt) )?(?:about right|just right)$/.test(text)) return {type:"effort", easy:null};
    const metricPair=parseCardioMetricPair(text,source);
    if(metricPair)return metricPair;
    const bpm = /^(?:record|log) (?:my )?(?:average )?heart rate (?:at |as )?(.+)$/.exec(text);
    if (bpm) return {type:"record_heart_rate", value:String(parseHeartRate(bpm[1]) || "")};
    const length = /^(?:record|log) (?:(total|running total|cumulative|round|per[ -]round) )?distance (?:as )?(\d+(?:[.,]\d+)?|[.,]\d+) (miles?|mi|kilomet(?:er|re)s?|km|met(?:er|re)s?|m|yards?|yd)$/.exec(text);
    if (length) {
      const unit = /^(?:mi|mile)/.test(length[3]) ? "mi" : /^k/.test(length[3]) ? "km" : /^y/.test(length[3]) ? "yd" : "m";
      return {type:"record_distance", value:String(Number(length[2].replace(",","."))), unit,
        mode:length[1] ? (/round$/.test(length[1]) ? "round" : "cumulative") : ""};
    }
    const timed = /^(?:record|log) (?:cardio )?(?:duration|time) (?:as )?(\d+(?:\.\d+)?|[a-z]+) (minutes?|seconds?)$/.exec(text);
    if (timed) return {type:"record_duration", value:String(readNumber(timed[1]) / (timed[2].startsWith("second") ? 60 : 1))};
    const effort = /^(?:record|log) (?:my )?effort (?:as )?(easy|about right|hard|pain)$/.exec(text);
    if (effort) return {type:"record_effort", value:effort[1] === "about right" ? "right" : effort[1]};
    const pairedCorrection=/^(?:(?:correct|change|update) (?:my |the )?last (?:logged )?set to|make (?:my |the )?last set) (.+\breps?\b.+)$/i.exec(text);
    if(pairedCorrection){
      const read=parse("I did "+pairedCorrection[1]);
      if(read.type!=="set"||!read.unit||!(read.load>0)||!Number.isInteger(read.reps)||read.setEffort)
        return {type:"invalid_update_set_pair"};
      return {type:"update_set_pair",value:String(read.load),reps:read.reps,unit:read.unit,...(read.basis?{basis:read.basis}:{})};
    }
    const correct = /^(?:(?:correct|change) (?:my |the )?last set to|make (?:that|it)|that was|it was) (\d+|[a-z]+) reps?$/.exec(text);
    if (correct) return {type:"update_set", value:String(readNumber(correct[1]))};
    // RW-P54.03: spoken weight corrections for the last logged set ("make that 65 pounds", "that was 120 total", "that was 60 each").
    const loadFix = /^(?:(?:correct|change|update) (?:my |the )?(?:last set|last weight|weight)(?: weight)? to|make (?:that|it)|that was|it was) (\d+(?:\.\d+)?|[a-z]+)(?:\s*(pounds?|lbs?|kg|kilograms?))?(?: (each|per hand|in each hand|a hand|per dumbbell|total|combined|altogether|for both))?$/.exec(text);
    if (loadFix && (loadFix[2] || loadFix[3])) {
      const load = readNumber(loadFix[1]);
      if (Number.isFinite(load) && load >= 0 && load <= 2000) {
        const basis = loadFix[3] ? (/total|combined|altogether|both/.test(loadFix[3]) ? "total" : "each") : null;
        return {type:"update_set_load", value:String(load), unit:loadFix[2] ? (/^k/.test(loadFix[2]) ? "kg" : "lb") : null, ...(basis ? {basis} : {})};
      }
    }
    const duration = /^(?:i did |log |finished )?(\d+(?:\.\d+)?|[a-z]+) minutes?(?: of cardio)?$/.exec(text);
    if (duration && readNumber(duration[1]) > 0 && readNumber(duration[1]) <= 300) return {type:"cardio", minutes:readNumber(duration[1])};
    const set = /^(?:(?:i finish(?:ed)? (?:my|the) set[,.]?\s*)?(?:i did |i got |log )|set complete[,.]?\s*)(\d+|[a-z]+)(?: reps?)?(?: (?:at |with )?(\d+(?:\.\d+)?|[a-z]+)\s*(pounds?|lbs?|kg|kilograms?)(?: (each|per hand|in each hand|a hand|per dumbbell|total|combined|altogether|for both))?| (body ?weight))?$/.exec(text);
    if (set) {
      const reps = readNumber(set[1]), load = set[2] ? readNumber(set[2]) : null;
      if (Number.isInteger(reps) && reps > 0 && reps <= 100 && (load === null || (load >= 0 && load <= 2000))) {
        // basis: "each" or "total" only when said; otherwise the exercise's own basis applies (RW-P54.03).
        const basis = set[4] ? (/total|combined|altogether|both/.test(set[4]) ? "total" : "each") : null;
        return {type:"set", reps, load, unit:set[3] ? (/^k/.test(set[3]) ? "kg" : "lb") : null, bodyweight:!!set[5], ...(basis ? {basis} : {})};
      }
    }
    // Recognize words from on-device dictation only inside the explicit set/load
    // grammar. No inference from loose numbers or missing units.
    const wordSet = spokenSetWithUnits.exec(text);
    if (wordSet) {
      const reps = readWorkoutNumber(wordSet[1]), load = readWorkoutNumber(wordSet[2]);
      if (!Number.isInteger(reps) || reps < 1 || reps > 100 || !Number.isFinite(load) || load < 0 || load > 2000)
        return {type:"invalid_workout_number"};
      const basis = wordSet[4] ? (/total|combined|altogether|both/.test(wordSet[4]) ? "total" : "each") : null;
      return {type:"set", reps, load, unit:/^k/.test(wordSet[3]) ? "kg" : "lb", bodyweight:false, ...(basis ? {basis} : {})};
    }
    const wordCorrection = spokenLoadWithUnits.exec(text);
    if (wordCorrection) {
      const load = readWorkoutNumber(wordCorrection[1]);
      if (!Number.isFinite(load) || load < 0 || load > 2000) return {type:"invalid_workout_number"};
      const basis = wordCorrection[3] ? (/total|combined|altogether|both/.test(wordCorrection[3]) ? "total" : "each") : null;
      return {type:"update_set_load", value:String(load), unit:/^k/.test(wordCorrection[2]) ? "kg" : "lb", ...(basis ? {basis} : {})};
    }
    // Time budget and equipment requests (RW-P48.01, P49.01) share session-adjust's parser.
    const adjust = adjustApi()?.parseEquipment(text.replace(/^today\s+/, ""));
    if (adjust) return adjust;
    const memory = memoryApi()?.parse(input);
    if (memory) return memory;
    return {type:"question", text:input.trim()};
  }
  function memoryApi() {
    if (typeof module !== "undefined" && module.exports) return require("./coach-memory");
    return root.RWMemory;
  }
  function adjustApi() {
    if (typeof module !== "undefined" && module.exports) return require("./session-adjust");
    return root.RWAdjust;
  }

  function parseSpokenAmrap(words) {
    if(typeof words!=="string"||words.length>150||/[\r\n?]/.test(words))return null;
    const text=words.trim().toLowerCase().replace(/[.!]$/,"");
    if(!/^amrap set /.test(text))return null;
    const m=new RegExp(`^amrap set(?: (${workoutNumber}))? (?:done|complete)[,:]? (${workoutNumber}) reps? at (${workoutNumber}) (pounds?|lbs?|kilograms?|kgs?)(?: (each|total))?$`).exec(text);
    if(!m)return {invalid:true};
    const number=m[1]===undefined?null:readWorkoutNumber(m[1]), reps=readWorkoutNumber(m[2]), weight=readWorkoutNumber(m[3]);
    if(number!==null&&(!Number.isInteger(number)||number<1||number>99)||!Number.isInteger(reps)||reps<1||reps>200||
       !Number.isFinite(weight)||weight<.01||weight>2000||/\.\d{3,}$/.test(m[3]))return {invalid:true};
    return {number,reps,weight,unit:/^k/.test(m[4])?"kg":"lb",basis:m[5]??null};
  }

  function parseSpokenNumberedSide(words) {
    if(typeof words!=="string"||words.length>150||/[\r\n?]/.test(words))return null;
    const text=words.trim().toLowerCase().replace(/[.!]$/,"");
    if(!/^log set .+? (?:left|right)(?:[,: ]|$)/.test(text))return null;
    const m=new RegExp(`^log set (${workoutNumber}) (left|right)[,:]? (${workoutNumber}) reps? at (${workoutNumber}) (pounds?|lbs?|kilograms?|kgs?)(?: (each|total))?$`).exec(text);
    if(!m)return {invalid:true};
    const number=readWorkoutNumber(m[1]), reps=readWorkoutNumber(m[3]), weight=readWorkoutNumber(m[4]);
    if(!Number.isInteger(number)||number<1||number>99||!Number.isInteger(reps)||reps<1||reps>200||
       !Number.isFinite(weight)||weight<.01||weight>2000||/\.\d{3,}$/.test(m[4]))
      return {invalid:true};
    const unit=/^k/.test(m[5])?"kg":"lb";
    return {side:m[2],canonical:`log set ${number} ${m[2]}: ${reps} reps at ${weight} ${unit}${m[6]?" "+m[6]:""}`};
  }

  function parseEarlierIntervalBpm(input) {
    if(typeof input!=="string"||input.length>150||/[\r\n?]/.test(input))return null;
    const text=input.trim().toLowerCase().replace(/[.!]$/,"");
    const named=/^(.+) of ([a-z0-9][a-z0-9 '’–—-]{0,69})$/.exec(text);
    const head=named?named[1]:text;
    const a=/^(?:log|record) ([a-z0-9 -]+?) as (?:my |the )?(?:heart rate|pulse) for (?:interval|round) ([a-z0-9 -]+)$/.exec(head);
    const b=/^(?:log|record) (?:my |the )?(?:heart rate|pulse) (?:at |as )?([a-z0-9 -]+?) for (?:interval|round) ([a-z0-9 -]+)$/.exec(head);
    const hit=a||b;
    if(!hit)return null;
    const bpm=parseHeartRate(hit[1]), round=readWorkoutNumber(hit[2]);
    return {bpm:bpm||null,round:Number.isInteger(round)&&round>=1&&round<=48?round:null,...(named?{name:named[2].trim()}:null)};
  }

  function parseHeartRate(input) {
    if (typeof input !== "string") return null;
    const text = input.trim().toLowerCase().replace(/[.!?]+$/, "")
      .replace(/^(?:(?:my )?(?:average )?(?:heart rate|pulse)(?:(?: is| was)(?: at)?| of)?|(?:it|that) (?:is|was))[,:]?\s+/, "")
      .replace(/\s+(?:b\.?p\.?m|beats per minute)\.?$/, "");
    return parseBpmNumber(text);
  }

  function parseBpmNumber(text) {
    const valid = bpm => Number.isInteger(bpm) && bpm > 0 && bpm <= 300 ? bpm : null;
    // Do not treat a minus sign or separated measurements as a word hyphen.
    if (/^\d{1,3}$/.test(text)) return valid(Number(text));
    if (!/^[a-z]+(?:[ -][a-z]+)*$/.test(text)) return null;
    const words = text.split(/[ -]/);
    const digits = words.map(word => smallNumbers.indexOf(word));
    if (words.length === 3 && digits.every(digit => digit >= 0 && digit <= 9)) {
      return valid(Number(digits.join("")));
    }
    // Common three-digit shorthand, e.g. "one forty-eight". Require the
    // entire reading so an extra digit after a hundred is never ignored.
    if (words.length >= 2 && words.length <= 3 &&
        digits[0] >= 1 && digits[0] <= 2 && tensWords.indexOf(words[1]) >= 2) {
      return valid(digits[0] * 100 + readWorkoutNumber(words.slice(1).join(" ")));
    }
    return valid(readWorkoutNumber(text));
  }

  function parseEffortBundle(input) {
    const text=String(input||"").trim().slice(0,400);
    // Only a real pending effort prompt uses these bounded side intents.
    // Recognize a direct request or past fault, not a hypothetical mention.
    const previous=/(?:^|[.!?;,]\s*|\s+and\s+)(?:i (?:think|wish) (?:the )?app (?:should|would) |(?:can|could|would) (?:you|the app) |please )?show (?:me )?(?:my |the )?(?:previous|last) (?:weight|load)(?:\b|$)/i.exec(text);
    const audio=/(?:^|[.!?;,]\s*|\s+and\s+)(?:and\s+)?(?:your|coach’s|coach's|the coach’s|the coach's|the) (?:voice|audio) (?:just )?(?:cut (?:off|out)|dropped|stopped mid[ -]sentence|went silent)(?:\b|$)/i.exec(text);
    const indices=[previous?.index,audio?.index].filter(Number.isInteger);
    const first=indices.length?Math.min(...indices):text.length;
    const effort=text.slice(0,first).replace(/[.!?;,\s]+$/,"").trim();
    return {effort,previous:!!previous,audio:!!audio};
  }
  const reserveNumber="(10|[0-9]|"+smallNumbers.slice(0,11).join("|")+")";
  const reserveReports=new RegExp("^(?:rir(?:\\s*:\\s*| +)"+reserveNumber+"|(?:i had )?"+
    reserveNumber+" (?:reps? in reserve|more in the tank))[.!]?$","i");
  function parseRepsInReserve(input) {
    if(typeof input!=="string"||input.length>64||/[?\r\n]/.test(input))return null;
    const match=reserveReports.exec(input.trim());
    return match?readNumber((match[1]||match[2]).toLowerCase()):null;
  }
  const pairedReserve=new RegExp("^(?:rir(?: *: *| +)"+reserveNumber+"|(?:i had )?"+
    reserveNumber+" (?:reps? in reserve|reps? left|more in the tank))$","i");
  function parseSetEffortRir(input){
    if(typeof input!=="string"||!input.length||input.length>175||/[\u0000-\u001f\u007f-\u009f?]/.test(input))return null;
    const text=input.normalize("NFKC").trim().toLowerCase().replace(/[’‘]/g,"'").replace(/[.!]$/,"").replace(/ +/g," ");
    // Safety language continues through the existing pain route. Forecasts,
    // target changes and multiple/historical sets aren't reports about this set.
    if(/\?|\b(?:pain(?:ful)?|hurt(?:s|ing)?|sharp|dizzy|dizziness|sore|ach(?:e|es|ing)|injur\w*|numb\w*|tingl\w*|tomorrow|yesterday|future|next (?:set|time)|sets|first set|second set|third set|previous set|last (?:week|month|year)|goal|target|forecast|if|unless|might|should|would|will|not|didn't|don't|different sets)\b/.test(text))return null;
    const clauses=text.split(/ *[,;] *(?:and +)?| +and +/);
    if(clauses.length<2)return null;
    const effort=part=>{
      const m=/^(?:(?:this set|that set|the last set|my last set|it) (?:felt|was) )?((?:too |very )?(?:easy|hard)|(?:about|just) right)$/.exec(part);
      return m?(m[1].endsWith("easy")?"easy":m[1].endsWith("hard")?"hard":"right"):null;
    };
    const reserve=part=>{
      const match=pairedReserve.exec(part);
      return match?readNumber(match[1]??match[2]):null;
    };
    if(clauses.length===2){
      for(const [rating,reported] of [clauses,[clauses[1],clauses[0]]]){
        const band=effort(rating),rir=reserve(reported);
        if(band&&rir!==null)return {effort:band,rir};
      }
    }
    const effortCue=part=>!!effort(part)||/^(?:this set|that set|the last set|my last set) (?:felt|was)\b/.test(part);
    const reserveCue=part=>reserve(part)!==null||/^rir(?:\b| *:)|^(?:i had (?:[a-z\d .+−-]+ )?|(?:(?:about|around) )?(?:[-+−]?\d[\d.\-]*|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve) )(?:reps? (?:in reserve|left)|more in the tank)\b/.test(part);
    // Reject the whole pair, not just the malformed half, with a local hint.
    return clauses.some((part,index)=>effortCue(part)&&clauses.some((other,j)=>j!==index&&reserveCue(other)))
      ?{invalid:true}:null;
  }
  // Everyday answers to "how did that feel?" (owner report 2026-12-22: "felt great", "heavy", "two more in the tank"
  // were answered "Nothing was saved"). Short, whole-answer phrases only, so a request or a story isn't read as effort.
  const FEEL_LEAD = String.raw`^(?:(?:it|that|this|the set|that set|this set|the exercise|that one|my last set)\s+)?(?:(?:felt|was|is|feels)\s+)?(?:(?:really|pretty|very|kind of|kinda|a bit|a little|super|so|quite)\s+)?`;
  const FEEL_END = String.raw`(?:\s+(?:today|again|though|honestly|actually))?[.!]*$`;
  const feel = words => new RegExp(FEEL_LEAD + "(?:" + words + ")" + FEEL_END);
  const EVERYDAY_HARD = feel(String.raw`heavy|rough|brutal|killer|a grind|grindy|a struggle|weak|tired|draining|exhausting|nasty|savage|beat|toast|cooked|maxed out|all out|max effort|nothing left|almost failed|barely made it|barely got it|that was it`);
  const EVERYDAY_EASY = feel(String.raw`light|a breeze|easy peasy|effortless|way too easy|could do more|could have done more|warm.?up weight`);
  const EVERYDAY_RIGHT = feel(String.raw`great|perfect|solid|strong|smooth|decent|alright|all right|not bad|pretty good|really good|nice|awesome|challenging|moderate|medium|tough but doable|doable|on point|right on|spot on|just fine`);
  const SMALL = {zero:0, none:0, no:0, one:1, a:1, two:2, three:3, four:4, five:5, six:6};
  // "two more in the tank", "could have done 3 more", "one left", "0 reps in reserve" → reps in reserve.
  function repsInReserve(text) {
    const n = String.raw`(\d|zero|none|no|one|a|two|three|four|five|six)`;
    const m = new RegExp(String.raw`^(?:i\s+)?(?:had\s+|have\s+|got\s+)?` + n + String.raw`\s+(?:more\s+)?(?:reps?\s+)?(?:left|more|in the tank|in reserve)(?:\s+in the tank)?[.!]*$`).exec(text)
      || new RegExp(String.raw`^(?:i\s+)?could(?:'ve| have)?\s+(?:done|gotten|got|had)\s+` + n + String.raw`\s+more(?:\s+reps?)?[.!]*$`).exec(text);
    if (!m) return null;
    const v = /^\d$/.test(m[1]) ? Number(m[1]) : SMALL[m[1]];
    return Number.isInteger(v) ? v : null;
  }
  // True for a short everyday answer about how a set or exercise felt (the automatic check-in mic accepts these).
  function everydayEffort(input) {
    const text = String(input || "").trim().toLowerCase().replaceAll("’", "'");
    if (!text || text.length > 60) return false;
    return repsInReserve(text) != null || EVERYDAY_HARD.test(text) || EVERYDAY_EASY.test(text) || EVERYDAY_RIGHT.test(text);
  }
  function parseFeedback(input) {
    const note = String(input || "").trim().slice(0,400);
    const text = note.toLowerCase().replaceAll("’", "'");
    const stopped = /\b(?:stopp?ed|ended|cut it short|could(?:n't| not) finish|had to stop)\b/.test(text);
    const pain = /\b(?:pain(?:ful)?|hurt(?:s|ing)?|sharp|dizz(?:y|iness))\b/.test(text.replace(/\b(?:no|without) pain\b/g, ""));
    let effort = "";
    const reserve = repsInReserve(text);
    if (pain) effort = "pain";
    else if (reserve != null) effort = reserve <= 1 ? "hard" : reserve >= 4 ? "easy" : "right";
    else if (/\b(?:too hard|too long|very hard|struggled|exhausted|tough|hard|gassed)\b/.test(text)) effort = "hard";
    else if (EVERYDAY_HARD.test(text)) effort = "hard";
    else if (EVERYDAY_EASY.test(text)) effort = "easy";
    else if (/\b(?:too easy|very easy|easy|too light|lighter)\b/.test(text.replace(/\b(?:not|wasn't|isn't|weren't)\s+(?:too easy|very easy|easy|too light|lighter)\b/g,""))) effort = "easy";
    else if (/\b(?:about right|just right|felt good|manageable|comfortable|fine|good)\b|^(?:(?:it|that|this (?:set|exercise)|that set|the set|my last set) (?:felt|was) )?(?:okay|ok)[.!]?$/.test(text)) effort = "right";
    else if (EVERYDAY_RIGHT.test(text)) effort = "right";
    const minutesEarly = text.match(/\b(\d+(?:\.\d+)?|[a-z]+)\s+minutes? early\b/);
    const minutesDone = text.match(/\b(?:stopped at|stopped after|did|finished)\s+(\d+(?:\.\d+)?|[a-z]+)\s+minutes?\b(?!\s+early)/);
    return {note, effort, stoppedEarly:stopped || !!minutesEarly,
      earlyMinutes:minutesEarly ? Math.max(0,readNumber(minutesEarly[1])) : 0,
      actualMinutes:minutesDone ? Math.max(0,readNumber(minutesDone[1])) : 0};
  }

  // RW-P54.04: `customStep` is the person's own smallest jump for this exercise (same unit as the set); it may be
  // up to 20% of the load, since a machine stack's jump is often larger than a barbell's.
  function equipmentLoadLimit(exercise) {
    const limit=exercise?.workoutLoadLimit;
    return limit&&Number.isFinite(limit.weight)&&limit.weight>0&&limit.weight<=2000&&["lb","kg"].includes(limit.unit)
      ? {weight:limit.weight,unit:limit.unit}:null;
  }
  function describeEquipmentLoadLimit(exercise) {
    const limit=equipmentLoadLimit(exercise);
    if(!exercise)return "There’s no next exercise in an active workout. Open Train to check your workout.";
    const name=String(exercise.name||"the next exercise").slice(0,100);
    if(!limit)return `No equipment load limit is saved for ${name} in this workout.`;
    const basis=exercise.loadBasis==="each"?" per hand":exercise.loadBasis==="total"?" total":"";
    return `Today’s equipment limit for ${name} is ${limit.weight} ${limit.unit}${basis}. That’s the available load, not a suggested weight.`;
  }
  function exceedsEquipmentLoadLimit(exercise,weight,unit) {
    const limit=equipmentLoadLimit(exercise);
    if(!limit||!["lb","kg"].includes(unit)||!Number.isFinite(Number(weight)))return false;
    const toKg=(w,u)=>Number(w)*(u==="lb"?.45359237:1);
    return toKg(weight,unit)>toKg(limit.weight,limit.unit)+.00001;
  }

  function loadProposal(set, easy, camera, customStep) {
    const numeric = v => typeof v === "number" ? Number.isFinite(v) :
      typeof v === "string" && /^\d+(?:\.\d+)?$/.test(v.trim()) && Number.isFinite(Number(v));
    if (!numeric(set?.w) || !numeric(set?.r) || typeof easy !== "boolean") return null;
    const current = Number(set.w), reps = Number(set.r);
    if (!(current > 0) || !Number.isSafeInteger(reps) || !(reps > 0) || !["lb","kg"].includes(set.u)) return null;
    const hasEffort = set.rpe != null && set.rpe !== "";
    const effort = hasEffort && numeric(set.rpe) ? Number(set.rpe) : null;
    if (easy && ((hasEffort && (effort === null || effort < 1 || effort > 10)) || effort >= 8 || camera?.slowing === true)) return null;
    if (customStep != null && customStep !== "" && (!numeric(customStep) || Number(customStep) < 0)) return null;
    const custom = Number(customStep) > 0 ? Number(customStep) : null;
    const step = custom || (set.u === "kg" ? (current >= 100 ? 5 : 2.5) : (current >= 220 ? 10 : 5));
    const maxChange = current * (custom ? .2 : .1);
    if (step > maxChange || current - step <= 0) return null;
    const weight = Math.round((current + (easy ? step : -step)) * 100) / 100;
    const delta = easy ? weight - current : current - weight;
    if (!Number.isFinite(weight) || weight <= 0 || delta <= 0 || delta > maxChange + 1e-9 || Math.abs(delta - step) > .005000001) return null;
    return {weight, unit:set.u, step};
  }

  function cameraEvidence(summary) {
    if (!(summary?.trackedPct >= 85)) return null;
    const reps = (summary.reps || []).filter(r => !r.lowConf && Number.isFinite(r.ascent) && r.ascent > 0);
    if (reps.length < 4) return null;
    const first = (reps[0].ascent + reps[1].ascent) / 2;
    const last = (reps.at(-1).ascent + reps.at(-2).ascent) / 2;
    return {slowing:last > first * 1.35 && last - first > .2, reps:reps.length};
  }

  // Personality data lives in coach-personalities.js (RW-VOICE.09).
  const P = typeof module !== "undefined" && module.exports ? require("./coach-personalities") : root.RWPersonalities;

  function encouragement(style, index, adult = false) {
    const lines = P.promptsFor(style, adult);
    return lines[index % lines.length];
  }

  // Rotates between the exercise template and the personality's lines so cues vary across a workout (RW-VOICE.14).
  function exerciseEncouragement(style, index, exercise, adult = false) {
    if (!exercise) return encouragement(style,index,adult);
    if (index % 3 === 2) return `${exercise.name}. ${encouragement(style, Math.floor(index / 3), adult)}`;
    const focus = exercise.kind === "cardio" ? ["keep your effort steady", "find a rhythm you can maintain", "stay with your own pace", "keep your breathing even", "relax your shoulders and keep moving", "hold the effort you planned"]
      : exercise.kind === "strength" ? ["keep each rep controlled", "set up the same way for each rep", "finish each rep with the same form", "brace before every rep", "own the lowering part of each rep", "keep the same range on every rep"]
      : ["keep the movement controlled", "take your time with the setup", "find a repeatable rhythm", "move with control through the full range", "keep your position steady", "breathe and stay smooth"];
    const turn = Math.floor(index / 3) * 2 + (index % 3);
    return P.exerciseLine(style, exercise.name, focus[turn % focus.length]);
  }

  function exactTimedStrengthSeconds(target){
    const explicit=typeof target==="string"?target:target?.reps;
    const text=typeof explicit==="string"&&explicit.length<=40
      ? /^(\d{1,4})\s*(seconds?|secs?|s|minutes?|mins?|m)$/i.exec(explicit.trim()):null;
    const bound=value=>Number.isSafeInteger(value)&&value>=1&&value<=7200;
    const stated=text?Number(text[1])*(/^m/i.test(text[2])?60:1):null;
    const secondsField=target!==null&&typeof target==="object"&&Object.hasOwn(target,"seconds");
    const raw=secondsField?target.seconds:undefined;
    const dedicated=typeof raw==="number"?raw:typeof raw==="string"&&/^\d{1,4}$/.test(raw.trim())?Number(raw):null;
    // A bare number in reps (or passed directly) does not establish a unit.
    // Prefer an explicit seconds field only when no conflicting text is present.
    if(secondsField&&(!bound(dedicated)||(explicit!=null&&String(explicit).trim()!==""&&stated!==dedicated)))return null;
    const seconds=secondsField?dedicated:stated;
    return bound(seconds)?seconds:null;
  }

  function describeTimedStrengthTarget(target){
    const seconds=exactTimedStrengthSeconds(target);
    return seconds!==null?`Aim for ${seconds} second${seconds===1?"":"s"}.`:
      "This is a timed hold. Log the actual seconds you held.";
  }

  // Supersets and circuits (two to six lifts): pair rounds only when the saved row order and recorded completions
  // prove an exact A1/B1/A2/B2 prefix. This never repairs or reorders a log.
  function resolvePairedGuidedSets(exercises,index){
    if(!Array.isArray(exercises)||!Number.isInteger(index)||index<0||index>=exercises.length)return null;
    const group=exercises[index]?.group;
    if(typeof group!=="string"||!group.trim())return null;
    const pair=exercises.flatMap((e,ei)=>e?.group===group?[ei]:[]);
    if(pair.length<2||pair.length>6||pair.some((ei,i)=>ei!==pair[0]+i))return null;
    const idOK=id=>typeof id==="string"&&!!id.trim();
    const matchingId=(collection,key,value)=>collection.filter(item=>item?.[key]===value).length===1;
    const allSets=exercises.flatMap(e=>Array.isArray(e?.sets)?e.sets:[]);
    const members=pair.map(ei=>exercises[ei]);
    // Cardio stations take their turn like any other exercise in the round; a circuit needs at least one lift.
    if(!members.some(e=>e?.kind==="strength"))return null;
    if(members.some(e=>!idOK(e.uid)||!matchingId(exercises,"uid",e.uid)||(e.kind!=="strength"&&e.kind!=="cardio")||e.skipped||
      e.timed||e.assisted||e.sides||e.feedback?.effort==="pain"||!Array.isArray(e.sets)||!e.sets.length||
      e.sets.some(row=>!idOK(row?.id)||!matchingId(allSets,"id",row.id)||row.t!=="n"||row.side||
        row.excludeFromWorkout||row.interval||row.run||(row.sec!=null&&row.sec!=="")||row.feedback?.effort==="pain"||
        (row.done!==undefined&&row.done!==false&&row.done!==true))))return null;
    if(members.some(e=>e.sets.length!==members[0].sets.length))return null;
    const next=[];
    let lastAt=0;
    for(let si=0;si<members[0].sets.length;si++){
      for(let member=0;member<members.length;member++){
        const row=members[member].sets[si];
        if(row.done===true){
          if(next.length||!Number.isSafeInteger(row.at)||row.at<=lastAt)return null;
          lastAt=row.at;
        }else{
          if(row.at!=null)return null;
          if(next.length<2)next.push({ei:pair[member],si});
        }
      }
    }
    return next;
  }

  const resolvePairedGuidedSet=(exercises,index)=>resolvePairedGuidedSets(exercises,index)?.[0]??null;

  // Preview one additional round without mutating either member. The caller
  // still has to prove the reviewed workout at the durable write boundary.
  function pairedRoundAddition(exercises,index){
    const pending=resolvePairedGuidedSets(exercises,index);
    if(!pending)return null;
    const group=exercises[index].group;
    const members=exercises.flatMap((e,ei)=>e?.group===group?[{ei,uid:e.uid}]:[]);
    if(members.length!==2)return null; // "Add round" is a two-exercise control.
    const rounds=exercises[index].sets.length;
    const advertised=target=>typeof target?.sets==="number"?target.sets:
      typeof target?.sets==="string"&&/^[1-9][0-9]{0,2}$/.test(target.sets)?Number(target.sets):null;
    if(rounds>=100||members.some(({ei})=>advertised(exercises[ei].target)!==rounds))return null;
    const following=pending[0];
    return {group,members,rounds,after:rounds+1,
      next:following?{exercise:exercises[following.ei].uid,set:exercises[following.ei].sets[following.si].id}:null};
  }

  const voices = ["marin", "cedar", "coral", "verse", "sage", "ash", "alloy", "ballad", "echo", "shimmer"];
  const styleVoices = P.autoVoices;
  const styleLabels = P.labels;

  function preferredVoice(settings) {
    if (voices.includes(settings.voiceEngine)) return settings.voiceEngine;
    if (!settings.voiceEngine && voices.includes(settings.liveCoachVoice)) return settings.liveCoachVoice;
    if (settings.voiceEngine === "device") return "marin";
    return P.get(settings.voiceStyle).autoVoice;
  }

  // RW-VOICE.17: fixed lines Coach repeats every workout. They contain nothing personal, so their audio can be
  // preloaded on the phone and cached on the server per voice/style/intensity.
  const recurringCues = Object.freeze([
    "How did that set feel? Too easy, about right, too hard, or say skip.",
    "How did that exercise feel overall? Tell me what went well or why you stopped, or say skip.",
    "Feedback saved.",
    "Feedback skipped.",
    "I didn’t catch how it felt. Nothing was saved.",
    "Set logged.",
    "All planned sets are logged.",
    "Canceled.",
    "There’s nothing current to confirm. Check in again.",
    "The next set or rest timer changed. Check in again."
  ]);
  // This fixed foreground prompt may be cached, but is never preloaded.
  const heartRateCue = "What was your average heart rate? Say the number, or say skip.";
  const feedbackCheckCue = "Check Train to confirm your feedback.";
  const isRecurringCue = value => {
    const text=String(value || "").trim();
    return text===heartRateCue || text===feedbackCheckCue || recurringCues.includes(text);
  };
  const api = {everydayEffort,parseExactSpokenWeightWords,activeRemovalName, exactActiveRemoval, resolvePairedGuidedSet, resolvePairedGuidedSets, pairedRoundAddition, temporarySpokenGymLocation, isUnscopedPresentPain, exactTimedStrengthSeconds, describeTimedStrengthTarget, equipmentLoadLimit, describeEquipmentLoadLimit, exceedsEquipmentLoadLimit, heartRateCue, feedbackCheckCue, recurringCues, isRecurringCue, parse, parseExactUnnumberedWakeSet, parseAssistedSetResult, nextMovementQuestion, restFollowingRead, machineDistanceQuestion, splitSetEffort, setEffortFeedback, workoutChangeScope, workoutScopeNotice, parseNewPlanIntent, parseSavedPlanMove, parseSavedPhaseTarget, parseSavedSetReduction, parseTodayMove, parseSpokenAmrap, parseSpokenNumberedSide, parseEarlierIntervalBpm, parseCompletedCardioDistance, parseHeartRate, parseRepsInReserve, parseSetEffortRir, parseFeedback, parseEffortBundle, loadProposal, cameraEvidence, encouragement, exerciseEncouragement,
    voices, styleVoices, styleLabels, preferredVoice, personalities:P};
  if (typeof module !== "undefined") module.exports = api;
  else root.RWGuided = api;
})(typeof window !== "undefined" ? window : globalThis);
