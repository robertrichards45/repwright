/* Versioned research summaries. Provider text and user content cannot add references here. */
((root) => {
  const version = "2026-12-13.1";
  const references = Object.freeze({
    acsm: Object.freeze({
      label:"ACSM resistance training position stand", type:"Position stand", year:2026,
      url:"https://pmc.ncbi.nlm.nih.gov/articles/PMC12965823/",
      population:"Healthy adults. Much of the evidence came from people newer to resistance training."
    }),
    who:Object.freeze({
      label:"WHO guidelines on physical activity and sedentary behaviour", type:"Public-health guidelines", year:2020,
      url:"https://www.who.int/publications/b/55518",
      population:"Public-health recommendations by age and population, including older adults and some specialized populations."
    }),
    concurrent:Object.freeze({
      label:"Concurrent aerobic and strength training review", type:"Systematic review and meta-analysis", year:2022,
      url:"https://pmc.ncbi.nlm.nih.gov/articles/PMC8891239/",
      population:"Healthy adults in supervised studies comparing combined training with strength training alone."
    }),
    youth:Object.freeze({
      label:"NSCA position statement on long-term athletic development", type:"Position statement", year:2016,
      url:"https://www.nsca.com/about-us/position-statements/youth-training-and-long-term-athletic-development/long-term-athletic-development-position-statement/",
      population:"Youth athletic development and its coaching context."
    }),
  });
  function classify(item,exercise){
    if(!item||["warmup","mobility","test"].includes(item.kind))return "";
    if(exercise?.p==="cardio"||item.kind==="cardio")return "aerobic";
    if(!exercise?.custom&&exercise?.p&&exercise.p!=="mobility")return "resistance";
    return "";
  }
  const dayNames = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
  function question(text){
    if(typeof text!=="string"||text.length>170)return null;
    const raw=text.trim().toLowerCase().replace(/^(?:(?:hey|okay|ok) )?coach[, ]+/, "").replace(/[?.!]+$/, "");
    if(/[,;!?.]/.test(raw))return null;
    if(/^(?:why (?:does my|does this|does the) (?:saved )?(?:plan|program) (?:schedule|use|have) (?:this training frequency|\w+(?: training)? (?:workouts|sessions|days) (?:a|per) week)|why (?:do i|am i scheduled to) train \w+ days (?:a|per) week|explain (?:my|the) (?:training|workout) frequency)$/.test(raw))return {topic:"frequency"};
    const scope=raw.match(/ on (sunday|monday|tuesday|wednesday|thursday|friday|saturday)$/);
    const dow=scope?dayNames.findIndex(day=>day.toLowerCase()===scope[1]):null;
    const body=scope?raw.slice(0,scope.index):raw;
    const specs=[
      ["rest",/^(?:why (?:do i|should i) rest (?:this long|that long|\d{1,3} seconds?|\d{1,2} minutes?) for |explain (?:the |my )?rest (?:time |interval )?for )(.+)$/],
      ["reps",/^(?:why (?:do i|should i) do (?:this many|\d{1,2}(?:[–-]\d{1,2})?) reps for |explain (?:my |the )?(?:reps|rep range) for )(.+)$/],
      ["sets",/^(?:why (?:do i|should i) do (?:this many|\d|\w+) sets for |explain (?:my |the )?sets for )(.+)$/],
      ["exercise",/^why (?:is (.+) in (?:my|this|the) (?:plan|program)|does (?:my|this|the) (?:plan|program) include (.+))$/]
    ];
    for(const [topic,pattern] of specs){
      const match=body.match(pattern);
      if(match)return {topic,dow,exercise:match[1]||match[2]};
    }
    return null;
  }
  function explain(result,request,row,isResistance,allowsAdultEvidence){
    const listed=result.findings.find(entry=>entry.source===references.acsm);
    if(!allowsAdultEvidence||!listed)
      return "No approved explanation for your profile and this prescription is available in the current evidence review.";
    let guide;
    if(request.topic==="frequency"){
      guide="Regular resistance training supported strength in the healthy adults reviewed. The review does not establish that this exact number of sessions is best for you.";
    }else if(isResistance){
      if(request.topic==="rest")
        guide="The review does not establish an exact rest interval for this exercise or person.";
      else if(request.topic==="sets")
        guide="Weekly training volume can influence muscle growth. A study summary does not verify the exact number of sets written for this lift.";
      else if(request.topic==="reps")
        guide="Loading and the exercise prescription both matter for strength. A rep range alone does not establish training intensity or why these exact reps were chosen.";
      else if(row.kind==="main")
        guide="The plan lists this as a main lift. The review found that placing priority lifts earlier can help maximal strength. The saved plan has no verified reason for choosing this exact exercise.";
      else
        guide="The review supports several ways to train for strength. The saved plan has no verified reason for choosing this exact exercise.";
    }
    if(!guide)return "No approved explanation is available for this type of exercise in the current evidence review.";
    return `${guide} Source — ${listed.source.label} (${listed.source.year}), healthy adults.`;
  }
  function review(program, week, classifyExercise, {age, specialized=false}={}){
    const blocks=Array.isArray(program?.blocks)?program.blocks:[];
    const matches=blocks.filter(block=>Array.isArray(block?.weeks)&&block.weeks.includes(week));
    const days=matches.length===1&&Array.isArray(matches[0].days)?matches[0].days:null;
    const sessions=days?.map(day=>new Set((Array.isArray(day?.items)?day.items:[]).map(classifyExercise)))||[];
    const resistance=sessions.filter(types=>types.has("resistance")).length;
    const aerobic=sessions.filter(types=>types.has("aerobic")).length;
    const findings=[];
    const add=(key,title,finding)=>findings.push({title,finding,source:references[key]});
    const youth=Number(age)>0&&Number(age)<18;
    if(resistance&&!specialized&&!youth){
      add("acsm","Resistance training",
        "Several forms of resistance training improved strength and muscle size in the healthy adults studied.");
      const goal=program?.preferences?.goal;
      if(goal==="strength"||goal==="powerlifting")
        add("acsm","Training for strength",
          "In the reviewed comparisons, heavier loading and placing priority lifts earlier in the workout helped maximal strength.");
      if(goal==="muscle"||goal==="bodybuilding")
        add("acsm","Weekly volume and muscle growth",
          "Higher weekly resistance-training volume supported muscle growth in the studies reviewed. Progression depends on the lifter’s capacity and recovery.");
      if(aerobic)
        add("concurrent","Combining resistance and aerobic work",
          "In this review, combined training supported maximal strength and muscle growth. Gains in explosive strength could be smaller, especially when both types of training were done in one session.");
    }
    if(youth)
      add("youth","Youth training",
        "This position statement covers long-term youth development and the role of age-appropriate progression and qualified coaching.");
    add("who","Physical activity across populations",
      "The WHO guidance describes how aerobic, muscle-strengthening and other activity recommendations vary with age and circumstances.");
    return {version,scheduled:days?.length??null,resistance,aerobic,findings};
  }
  root.RWProgramEvidence=Object.freeze({version,classify,review,question,explain,dayNames:Object.freeze(dayNames)});
})(window);
