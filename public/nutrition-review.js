/* BR2-11.06/.07/.09: read-only local review of recorded food, training and comparable measurements. */
(function(root){
  'use strict';
  const B=typeof module==='object'&&module.exports?require('./body-measurements'):root.RWBody;
  const fields=['cal','protein','carbs','fat'];
  const goals={bulk:'Muscle / weight gain',cut:'Fat-loss goal',maintenance:'Maintenance',recomp:'Recomposition',performance:'Training performance',general:'General wellbeing'};
  const has=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
  const isDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
  const reviewWindows=[7,14,21,28];
  function daysBefore(today,windowDays=7){
    if(!isDate(today))throw Error('Invalid review date');
    if(!reviewWindows.includes(windowDays))throw Error('Choose a supported review window');
    return Array.from({length:windowDays},(_,i)=>new Date(Date.parse(today)-(i+1)*86400000).toISOString().slice(0,10));
  }
  function number(value){return typeof value==='number'&&Number.isFinite(value)&&value>=0?value:null;}
  const csvMeals={breakfast:'Breakfast',lunch:'Lunch',dinner:'Dinner',snack:'Snack'};
  function recordedCsvValue(value){
    if(typeof value==='number')return number(value)??'';
    if(typeof value!=='string')return '';
    const decimal=value.trim();
    // Preserve the original decimal precision; never parse labels, units, or
    // formatting artifacts as measurements. Numeric values are already stored.
    return /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(decimal)&&Number.isFinite(Number(decimal))?decimal:'';
  }
  const savedMealAmounts=Object.freeze([0.25,0.5,1,1.5,2,3]);
  function savedMealPortion(items,amount){
    if(!savedMealAmounts.includes(amount)||!Array.isArray(items)||!items.length||
       items.some(item=>!item||Array.isArray(item)||typeof item.name!=="string"||!item.name.trim()))return null;
    return items.map(item=>{
      const {id,...original}=item;
      if(amount===1)return original;
      const scaled={name:`${item.name} · ${amount} saved portion${amount===1?"":"s"}`,src:"Saved meal"};
      for(const key of fields){
        const saved=recordedCsvValue(item[key]);
        const amountValue=saved===""?null:Number(saved)*amount;
        if(amountValue!==null&&Number.isFinite(amountValue))scaled[key]=Number(amountValue.toFixed(1));
      }
      return scaled;
    });
  }
  function foodCsvRows(foodLog){
    const rows=[['Date','Food','Calories','Protein (g)','Carbs (g)','Fat (g)','Source','Meal','Saved portions']];
    for(const date of Object.keys(foodLog??{}).sort()){
      if(!isDate(date)||!Array.isArray(foodLog[date]))continue;
      for(const item of foodLog[date]){
        if(!item||typeof item!=='object'||Array.isArray(item))continue;
        const detail=item.coachIntake;
        const valid=detail?.version===1&&typeof detail.meal==='string'&&has(csvMeals,detail.meal)&&
          typeof detail.quantity==='number'&&Number.isFinite(detail.quantity)&&detail.quantity>=0.01&&detail.quantity<=20;
        rows.push([date,typeof item.name==='string'?item.name:'',...fields.map(key=>recordedCsvValue(item[key])),
          typeof item.src==='string'?item.src:'',valid?csvMeals[detail.meal]:'',valid?detail.quantity:'']);
      }
    }
    return rows;
  }
  const directReviewedSources=new Set(['ai estimate (reviewed)','photo estimate (reviewed)','open food facts (reviewed)']);
  function reviewedZero(item,key){
    // These direct review forms deliberately leave missing values absent and
    // store a numeric zero only after review. A copied Coach portion can have
    // inherited a legacy placeholder or rounded a positive amount to zero.
    return !has(item,'coachIntake')&&has(item,key)&&item[key]===0&&typeof item.src==='string'&&
      directReviewedSources.has(item.src.trim().toLowerCase());
  }
  function dayFacts(items,{includeReviewedZero=false}={}){
    if(!Array.isArray(items))throw Error('Invalid food log');
    const totals={},unknown={};let estimated=0;
    for(const k of fields){totals[k]=0;unknown[k]=0;}
    for(const item of items){
      if(!item||typeof item!=='object'||Array.isArray(item))throw Error('Invalid food entry');
      if(/\b(?:estimate(?:d|s)?|ai|photo)\b/i.test(typeof item.src==='string'?item.src:''))estimated++;
      for(const k of fields){const v=number(item[k]); // Legacy saved zeros may represent omitted values.
        if(v===null||(v===0&&!(includeReviewedZero&&reviewedZero(item,k))))unknown[k]++;else totals[k]+=v;
      }
    }
    return {entries:items.length,estimated,totals,unknown};
  }
  const foodLogAliases=new Map([
    ['calories','cal'],['calorie total','cal'],['calorie intake','cal'],['food calories','cal'],['kcal','cal'],['food energy','cal'],
    ['protein','protein'],['protein total','protein'],['grams of protein','protein'],
    ['carbs','carbs'],['carb total','carbs'],['carbohydrates','carbs'],['carbohydrate','carbs'],['grams of carbs','carbs'],['grams of carbohydrates','carbs'],
    ['fat','fat'],['fat total','fat'],['dietary fat','fat'],['grams of fat','fat'],
    ['macros','macros'],['macronutrients','macros'],['macro totals','macros'],['macro breakdown','macros'],
    ['food entries','count'],['food log entries','count'],['foods','count'],['food log count','count'],
  ]);
  function parseFoodLogReadback(question){
    if(typeof question!=='string'||question.length>140)return null;
    let q=question.toLowerCase().normalize('NFKC').trim().replaceAll('’',"'").replace(/\s+/g,' ')
      .replace(/^(?:(?:hey |ok |okay )?coach[,:]? )?(?:(?:can|could|would) you )?(?:please )?/,'')
      .replace(/^today[:,] /,'today ').replace(/[?!.]+$/,'');
    if((q.match(/\btoday\b/g)||[]).length!==1)return null;
    q=q.replace(/\b(?:(?:for|as of|so far) )?today(?:'s)?(?: so far)?\b/,' ').replace(/\s+/g,' ').trim();
    const context=/(?: in| from| on| according to) (?:my |the )?(?:food|nutrition) (?:log|diary)$/.exec(q);
    if(context)q=q.slice(0,context.index);
    const amount=/^(?:how (?:much|many)|what) (.+?) (?:did i (?:log|record)|have i (?:logged|recorded)|i've (?:logged|recorded)|do i have (?:logged|recorded)|(?:is|are) (?:logged|recorded)|(?:was|were) (?:logged|recorded))$/.exec(q);
    const byNutrient=/^(?:what (?:did i (?:log|record)|have i (?:logged|recorded)) for) (.+)$/.exec(q);
    const show=/^(?:(?:show|tell|give|list|read)(?: me)? )?(?:(?:what(?:'s| are| is) )?(?:my |the )?)?(?:total )?(?:logged|recorded|saved) (.+)$/.exec(q);
    const shownLogged=/^(?:(?:show|tell|give|list|read)(?: me)? )?(?:(?:what(?:'s| are| is) )?(?:my |the )?)?(?:total )?(.+?) (?:logged|recorded|saved)$/.exec(q);
    const count=/^(?:(?:show|tell|give|read)(?: me)? |what(?:'s| is) )?(?:my |the )?food log count$/.test(q);
    const byContext=context&&/^(?:how (?:much|many) |what(?:'s| are| is) |(?:show|tell|give|list|read)(?: me)? )?(?:my |the )?(?:total )?(.+?)(?: (?:is|are|was|were))?$/.exec(q);
    const label=(amount||byNutrient||show||shownLogged||byContext)?.[1];
    return count?'count':foodLogAliases.get(label)||null;
  }
  const foodLogMetric={
    cal:{label:'calories',single:'calorie',unit:'kcal'},
    protein:{label:'protein',single:'protein',unit:'g'},
    carbs:{label:'carbs',single:'carb',unit:'g'},
    fat:{label:'fat',single:'fat',unit:'g'},
  };
  function formatFoodLogReadback(metric,items){
    if(!has(foodLogMetric,metric)&&metric!=='count'&&metric!=='macros')return null;
    let facts;
    try{facts=dayFacts(items,{includeReviewedZero:true});}
    catch{return 'I couldn’t read the saved food log. Open Nutrition to review its entries.';}
    if(!facts.entries)return 'You haven’t logged any food today on this device.';
    const entries=facts.entries+(facts.entries===1?' food entry':' food entries');
    if(metric==='count')return `You have ${entries} logged today on this device.`;
    const estimated=facts.estimated?` ${facts.estimated} ${facts.estimated===1?'food entry is an estimate':'food entries are estimates'}.`:'';
    const numberFor=key=>{
      const value=facts.totals[key];
      if(facts.entries<=facts.unknown[key]||!Number.isFinite(value))return null;
      if(value>0&&value<0.001)return '<0.001';
      // Keep the established protein readback precision for ordinary amounts,
      // without rounding a small positive entry into an apparent known zero.
      return value.toLocaleString(undefined,{maximumFractionDigits:key==='protein'&&value>=0.05?1:3});
    };
    if(metric==='macros'){
      const summary=['protein','carbs','fat'].map(key=>{
        const {label,unit}=foodLogMetric[key], value=numberFor(key);
        return value===null?`${label} not recorded`:`${label} ${value} ${unit} from ${facts.entries-facts.unknown[key]} of ${facts.entries} saved food entries`;
      });
      return `Recorded macros today: ${summary.join('; ')}.`+estimated;
    }
    const {label,single,unit}=foodLogMetric[metric], value=numberFor(metric),missing=facts.unknown[metric];
    if(value===null)return `You have ${entries} logged today, but no reliable ${single} amount is recorded.`+
      (metric==='protein'?'':estimated);
    const calculated=metric==='cal'&&items.some(item=>item.calFromMacros===true&&number(item.cal)>0)?
      ' Some logged calories were calculated from recorded macros.':'';
    return `Recorded ${label} today: ${value} ${unit} from ${facts.entries-missing} of ${facts.entries} saved food entries.`+
      (missing?` ${missing} ${missing===1?'entry has':'entries have'} no confirmed ${single} amount.`:'')+estimated+calculated;
  }
  function review(input){
    const {today,age,eligible,goal='general',windowDays=7,food={},completeDates=[],body=[],settings={},targets={},workoutDates=[]}=input;
    const days=daysBefore(today,windowDays);
    if(!Number.isInteger(age)||age<18||age>120||eligible!==true)return {status:'restricted',message:'Individual body-composition and food-target reviews are unavailable. You can still use ordinary logging and consult a qualified professional for your needs.'};
    if(!has(goals,goal))throw Error('Choose a valid review goal');
    if(!food||typeof food!=='object'||!Array.isArray(completeDates)||!Array.isArray(body)||!Array.isArray(workoutDates))throw Error('Invalid review records');
    const requested=new Set(completeDates);if([...requested].some(d=>!days.includes(d)))throw Error('Choose completed days within the review window');
    const daily=days.map(date=>{const facts=dayFacts(food[date]??[],{includeReviewedZero:true});return {date,confirmed:requested.has(date)&&facts.entries>0,...facts};});
    const confirmed=daily.filter(d=>d.confirmed), comparisons={};
    for(const k of ['cal','protein']){
      const complete=confirmed.filter(d=>d.unknown[k]===0&&Number.isFinite(d.totals[k])),target=number(targets[k]);
      // A corrupt/overflowing day is not reliable evidence. Incremental mean
      // also avoids overflowing a sum of individually finite daily totals.
      const average=complete.length>=3?complete.reduce((mean,d,i)=>mean+(d.totals[k]-mean)/(i+1),0):null;
      comparisons[k]={days:complete.length,excludedDays:confirmed.length-complete.length,average,target:target>0?target:null,difference:average!==null&&target>0?average-target:null};
    }
    const notes={bulk:'Review your training performance, recovery and regular meals before deciding whether your existing plan needs an adjustment.',cut:'Do not change food targets from one measurement or an incomplete food log. Review recovery, performance and sustained trends first.',maintenance:'A single reading does not establish a need to change your routine.',recomp:'Review strength and recovery alongside multiple comparable measurements. Scale and tape readings cannot establish muscle gain.',performance:'Consider recorded training, how sessions felt and recovery before changing fueling.',general:'Use the review to identify any missing information, not to grade your food choices.'};
    return {status:'review',goal,from:days.at(-1),through:days[0],days:daily,loggedDays:daily.filter(d=>d.entries>0).length,confirmedDays:confirmed.length,windowDays,comparisons,workoutCount:workoutDates.filter(d=>days.includes(d)).length,
      weight:B.trend(body.filter(r=>r.date<=today),'weight',B.displayUnit('weight',settings)),bodyFat:B.trend(body.filter(r=>r.date<=today),'bodyFatPct','%'),note:notes[goal],
      limitation:'Recorded intake can be incomplete or estimated; older zero values can mean missing information. Different methods and short-term measurement variation limit comparisons. These records cannot establish fat or muscle change, nutritional adequacy, or that a food caused a measurement change.',autoChange:false};
  }
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fmt=v=>Number(v.toFixed(1)).toString();
  function renderResult(r){
    if(r.status!=='review')return `<p role="status">${esc(r.message)}</p>`;
    const trend=(name,t,unit)=>`<p><b>${name}:</b> ${t.latest?`${fmt(t.latest.value)} ${esc(t.unit)} on ${esc(t.latest.date)} (${esc(t.latest.method)})`:'No reading'}${t.change!==null?` · ${t.change>0?'+':''}${fmt(t.change)} ${unit} vs previous matching-method reading`:' · No comparable prior reading'}</p>`;
    const comparison=(key,label,unit)=>{const c=r.comparisons[key];
      const coverage=`${c.days} of ${r.confirmedDays} marked-complete days have reliable recorded values`;
      return `<p><b>${label}:</b> ${c.average===null?'Not enough confirmed days with non-missing recorded values (at least 3 required)':`${fmt(c.average)} ${unit}/day across ${c.days} selected days${c.target!==null?` · entered target ${fmt(c.target)} ${unit}/day`:''}`}<br><span class="small mute">${coverage}${c.excludedDays?` · ${c.excludedDays} excluded (missing or invalid values)`:''}.</span></p>`;};
    return `<div role="status" class="stack"><p class="small mute">${esc(r.from)} to ${esc(r.through)} · ${r.loggedDays}/${r.windowDays} days have food entries · ${r.confirmedDays} marked complete for this review · ${r.workoutCount} recorded workouts · ${r.days.reduce((n,d)=>n+d.estimated,0)} estimated food entries.</p><p class="small mute">Latest body measurements are shown separately from this food and workout window.</p>${trend('Weight',r.weight,r.weight.unit)}${trend('Body fat',r.bodyFat,'percentage points')}${comparison('cal','Recorded energy','kcal')}${comparison('protein','Recorded protein','g')}<p>${esc(r.note)}</p><p class="small mute">${esc(r.limitation)} No targets or plans have changed.</p></div>`;
  }
  function mount(host,input){
    const age=Number(input.age);
    if(!Number.isInteger(age)||age<18||age>120){const noAge=!Number.isInteger(age)||age<=0;
      host.innerHTML=noAge
        ?'<section class="card"><h3>Training &amp; nutrition check-in</h3><p class="small mute">Add your age in your fitness profile to get this weekly check-in on your measurements and food targets.</p><a href="#profile">Add it in your fitness profile</a></section>'
        :'<section class="card"><h3>Training &amp; nutrition check-in</h3><p class="small mute">This weekly check-in on measurements and food targets is for adults (18 and over).</p></section>';
      return;}
    let windowDays=7;
    const dayOptions=(selected=new Set())=>daysBefore(input.today,windowDays).map(d=>{
      const count=input.food[d]?.length||0;
      return `<label class="row"><input type="checkbox" data-nr-date="${d}" ${count?'':'disabled'} ${count&&selected.has(d)?'checked':''}> ${d} · ${count} entries</label>`;
    }).join('');
    const A=root.RWAdaptive;
    const initialGoal=({lose:"cut",gain:"bulk",maintain:"general"})[A?.goalOf(input.goals)]||"general";
    host.innerHTML=`<section class="card stack" aria-label="Training and nutrition review"><h3>Training &amp; nutrition check-in</h3><p class="small mute">Review completed days and your weight trend. ${A?"Choose 21 or 28 days for an adaptive calorie estimate.":""} Records stay on this device.</p><details><summary>Review my records</summary><div class="stack"><label class="f">Current goal<select id="nrGoal">${Object.entries(goals).map(([k,v])=>`<option value="${k}" ${k===initialGoal?"selected":""}>${esc(v)}</option>`).join('')}</select></label><label class="f">Review window<select id="nrWindow">${reviewWindows.map(n=>`<option value="${n}">Previous ${n} days</option>`).join('')}</select></label><label class="row"><input type="checkbox" id="nrEligible"> I am an adult and do not have a medical or disordered-eating concern that makes this review unsuitable.</label><fieldset><legend>Which days did you log all your food? (Optional)</legend><p class="small mute">Only mark days you logged completely.</p><div class="row"><button type="button" class="btn sm" id="nrAll">Mark all listed logged days complete</button><button type="button" class="btn sm ghost" id="nrClear">Clear choices</button></div><div class="stack" id="nrDays">${dayOptions()}</div></fieldset><button type="button" class="btn pri" id="nrRun">Review recorded progress</button><div id="nrOutput"></div></div></details></section>`;
    const out=host.querySelector('#nrOutput'), dates=()=>[...host.querySelectorAll('[data-nr-date]:checked')].map(el=>el.dataset.nrDate);
    host.querySelector('#nrWindow').onchange=event=>{
      const selected=new Set(dates());
      windowDays=Number(event.target.value);
      host.querySelector('#nrDays').innerHTML=dayOptions(selected);
      out.textContent='';
    };
    for(const id of ['#nrGoal','#nrEligible','#nrDays'])host.querySelector(id).addEventListener('change',()=>{out.textContent='';});
    for(const id of ['#nrAll','#nrClear'])host.querySelector(id).onclick=()=>{
      for(const checkbox of host.querySelectorAll('[data-nr-date]:not(:disabled)'))checkbox.checked=id==="#nrAll";
      out.textContent='';
    };
    host.querySelector('#nrRun').onclick=()=>{
      const selection={...input,age,eligible:host.querySelector('#nrEligible').checked,windowDays,goal:host.querySelector('#nrGoal').value,completeDates:dates()};
      try{
        out.innerHTML=renderResult(review(selection));
        if(!A||!selection.eligible||![21,28].includes(windowDays)||typeof input.onAdaptiveReview!=="function")return;
        const est=A.estimate(input.food,input.body,input.today,windowDays,selection.completeDates);
        const proposal=A.suggest(est,{goals:[selection.goal],current:input.targets?.cal,age,eligible:true,heightIn:input.heightIn,today:input.today,lastChangeDate:input.lastChangeDate});
        const expectedSignature=A.evidenceSignature(selection);
        const section=document.createElement("section");
        section.className="card stack adaptive-nutrition";
        section.setAttribute("aria-label","Adaptive calorie review");
        section.innerHTML=`<h3>Adaptive calorie review</h3>${est.ok?`<div class="adaptive-energy"><span>Estimated daily energy use</span><b>${esc(est.tdee.toLocaleString())} <small>kcal</small></b></div>`:""}
          <p class="small">${esc(A.describe(est,{showEstimate:!est.ok,weightUnit:input.settings?.bodyWeightUnit}))}</p><p class="small">${esc(A.proposalMessage(proposal))}</p>
          ${est.ok?`<p class="small mute">Review the evidence and decide whether to save. Applying a target always requires confirmation.</p><div class="row">${proposal.target&&!proposal.none?'<button type="button" class="btn pri" data-adaptive-action="target">Review calorie target</button>':""}<button type="button" class="btn" data-adaptive-action="remember">Save review for Coach</button></div>`:""}<p role="status" data-adaptive-status class="small"></p>`;
        out.appendChild(section);
        for(const button of section.querySelectorAll('[data-adaptive-action]'))button.onclick=async()=>{
          button.disabled=true;
          const status=section.querySelector('[data-adaptive-status]');
          try{
            const result=await input.onAdaptiveReview({today:input.today,windowDays,goal:selection.goal,completeDates:selection.completeDates,eligible:true,
              expectedSignature,expectedTarget:proposal.none?null:proposal.target},button.dataset.adaptiveAction);
            if(section.isConnected&&result?.message)status.textContent=result.message;
          }catch(error){if(section.isConnected)status.textContent=error.message||"The review couldn’t be saved.";}
          finally{if(button.isConnected)button.disabled=false;}
        };
      }catch(e){out.textContent=e.message;}
    };
  }
  const validMealTime=value=>typeof value==="string"&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
  function savedMealTimes(state,count=6){
    const outline=state?.mealOutline, timing=state?.mealOutlineTimes;
    if(!Array.isArray(outline)||!outline.length||outline.length>7||
       !outline.every(day=>Array.isArray(day)&&day.length>=2&&day.length<=6&&day.length===outline[0].length&&day.every(id=>typeof id==="string"&&id.length<=80))||
       timing?.outlineKey!==JSON.stringify(outline)||!Array.isArray(timing.slots))return Array(count).fill("");
    return Array.from({length:count},(_,i)=>i<outline[0].length&&validMealTime(timing.slots[i])?timing.slots[i]:"");
  }
  function mealTimeAnswer(question,state){
    if(typeof question!=="string"||question.length>100)return null;
    const q=question.trim().toLowerCase().replaceAll("’","'").replace(/\s+/g," ").replace(/[?!.]+$/,"");
    const ask=q.replace(/^(?:hey coach|coach)[,:]? /,"").replace(/^(?:can|could) you /,"").replace(/,? please$/,"");
    const all=/^(?:saved meal times|my saved meal times|(?:show me |show |list |tell me |read )my (?:saved )?meal (?:times|schedule)|what(?:'re| are) my (?:saved )?meal times|what(?:'s| is) my (?:saved )?meal schedule|what times? (?:are|is) my meals?(?: set for| at)?|when (?:are|do i (?:eat|have)) my meals)$/.test(ask);
    const ord="one|two|three|four|five|six|[1-6]|first|second|third|fourth|fifth|sixth|1st|2nd|3rd|4th|5th|6th";
    const lead="(?:what time(?: is|'s)|when(?: is|'s)|what time do i (?:eat|have)|when do i (?:eat|have))";
    const one=new RegExp("^"+lead+" (?:my )?meal (?:number |#)?("+ord+")$").exec(ask)||new RegExp("^"+lead+" (?:my )?("+ord+") meal$").exec(ask);
    if(!all&&!one)return null;
    const times=savedMealTimes(state);
    if(one){
      const n=parseInt(one[1],10)||Math.max(["","one","two","three","four","five","six"].indexOf(one[1]),["","first","second","third","fourth","fifth","sixth"].indexOf(one[1]));
      if(!times[n-1])return `There’s no time saved for meal ${n} on this device. Set it in Nutrition → Meal planner.`;
      return `Meal ${n} is set for ${times[n-1]} local time in your saved outline. It isn’t a reminder.`;
    }
    const entries=times.flatMap((time,i)=>time?[`meal ${i+1} at ${time}`]:[]);
    return entries.length?`Saved meal times (local time): ${entries.join("; ")}. These aren’t reminders.`
      :"There are no meal times saved on this device. Set them in Nutrition → Meal planner.";
  }
  const pantryAliases=Object.freeze({"egg":"eggs","tomatoes":"tomato","carrots":"carrot","potatoes":"potato","chicken breast":"chicken"});
  function pantryTerm(value){
    const term=String(value??"").trim().toLowerCase().replace(/\s+/g," ");
    return Object.hasOwn(pantryAliases,term)?pantryAliases[term]:term;
  }
  function pantryMealIdeas(checkedOptions,pantry,{onlyOnHand=false}={}){
    if(!Array.isArray(checkedOptions)||typeof pantry!=="string"||pantry.length>240)return [];
    const ingredients=new Set(pantry.split(",").map(pantryTerm).filter(Boolean).slice(0,24));
    if(!ingredients.size)return [];
    return checkedOptions.flatMap(row=>{
      if(!Array.isArray(row)||typeof row[1]!=="string"||typeof row[2]!=="string")return [];
      const recipe=row[2].split(",").map(entry=>entry.trim()).filter(Boolean);
      const have=recipe.filter(entry=>ingredients.has(pantryTerm(entry)));
      const missing=recipe.filter(entry=>!ingredients.has(pantryTerm(entry)));
      return have.length&&(!onlyOnHand||!missing.length)?[{name:row[1],have,missing}]:[];
    }).sort((a,b)=>a.missing.length-b.missing.length||b.have.length-a.have.length).slice(0,3);
  }
  const MEAL_COMPOSITE_EDGE=1024, MEAL_COMPOSITE_MARGIN=16;
  function mealPhotoCells(count){
    const edge=MEAL_COMPOSITE_EDGE, gap=MEAL_COMPOSITE_MARGIN;
    const side=(edge-3*gap)/2, far=edge-side-gap;
    if(count===2)return [{x:gap,y:gap,w:side,h:edge-2*gap},{x:far,y:gap,w:side,h:edge-2*gap}];
    return [{x:gap,y:gap,w:side,h:side},{x:far,y:gap,w:side,h:side},{x:(edge-side)/2,y:far,w:side,h:side}];
  }
  async function drawMealView(ctx,blob,{x,y,w,h}){
    let decoded, url;
    try{
      if(typeof root.createImageBitmap==="function"){
        decoded=await root.createImageBitmap(blob);
      }else{
        url=root.URL.createObjectURL(blob);
        decoded=await new Promise((resolve,reject)=>{
          const image=new root.Image();
          image.onload=()=>resolve(image);
          image.onerror=()=>reject(Error("Couldn’t open a meal photo for the combined preview."));
          image.src=url;
        });
      }
      const width=decoded.naturalWidth??decoded.width,height=decoded.naturalHeight??decoded.height;
      if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>1024||height>1024)
        throw Error("The combined meal preview needs normalized meal photos.");
      const scale=Math.min(w/width,h/height,1), dw=width*scale,dh=height*scale;
      ctx.drawImage(decoded,x+(w-dw)/2,y+(h-dh)/2,dw,dh);
    }finally{
      decoded?.close?.();
      if(url)root.URL.revokeObjectURL(url);
    }
  }
  // Build a single image locally. Keeping the input order and the full
  // rectangle of each view avoids both duplicated uploads and cropped dishes.
  async function composeMealPhotoViews(views){
    if(!Array.isArray(views)||(views.length!==2&&views.length!==3))
      throw Error("Choose two or three photos of the same meal.");
    const blobs=[...views];
    if(blobs.some(blob=>!(blob instanceof root.Blob)||blob.type!=="image/jpeg"||!blob.size||blob.size>4*1024*1024))
      throw Error("The combined meal preview needs normalized meal photos.");
    const canvas=root.document.createElement("canvas");
    canvas.width=MEAL_COMPOSITE_EDGE;
    canvas.height=MEAL_COMPOSITE_EDGE;
    try{
      const ctx=canvas.getContext("2d",{alpha:false});
      if(!ctx)throw Error("Couldn’t create a combined meal preview.");
      ctx.fillStyle="#fff";
      ctx.fillRect(0,0,canvas.width,canvas.height);
      const cells=mealPhotoCells(blobs.length);
      for(const [index,blob] of blobs.entries())await drawMealView(ctx,blob,cells[index]);
      const result=await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",0.82));
      if(result?.type!=="image/jpeg"||!Number.isFinite(result.size)||result.size<1||result.size>1024*1024)
        throw Error("Couldn’t create a combined meal preview.");
      return result;
    }finally{canvas.width=canvas.height=0;}
  }
  const validMealClipDuration=seconds=>Number.isFinite(seconds)&&seconds>0&&seconds<=45;
  function mealFrameState(video){
    if(!video||video.seeking||!Number.isFinite(video.readyState)||video.readyState<2)return null;
    const {duration,currentTime:time,videoWidth:width,videoHeight:height}=video;
    if(!validMealClipDuration(duration)||!Number.isFinite(time)||time<0||time>duration||
       !Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1)return null;
    return {duration,time,width,height};
  }
  // The caller owns the selected clip and its journal lease. This helper only
  // copies the browser's current decoded pixels; it never reads the media file.
  async function mealClipFrame(video){
    const failure="Couldn’t capture this frame. Try another moment or choose a meal photo.";
    if(!validMealClipDuration(video?.duration))throw Error("Choose a clip up to 45 seconds long.");
    const before=mealFrameState(video);
    if(!before)throw Error("Pause on a clear frame before choosing it.");
    const canvas=root.document?.createElement("canvas");
    if(!canvas)throw Error(failure);
    const scale=Math.min(1,1024/Math.max(before.width,before.height));
    const events=["seeking","play","loadstart","emptied","durationchange","resize"];
    let changed=false, result;
    const invalidate=()=>{changed=true;};
    try{
      for(const event of events)video.addEventListener?.(event,invalidate);
      canvas.width=Math.max(1,Math.round(before.width*scale));
      canvas.height=Math.max(1,Math.round(before.height*scale));
      const ctx=canvas.getContext("2d",{alpha:false});
      if(!ctx)throw Error(failure);
      ctx.drawImage(video,0,0,canvas.width,canvas.height);
      result=await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",0.82));
    }catch{throw Error(failure);}
    finally{
      for(const event of events)video.removeEventListener?.(event,invalidate);
      canvas.width=canvas.height=0;
    }
    const after=mealFrameState(video);
    if(changed||!after||Object.keys(before).some(key=>before[key]!==after[key]))
      throw Error("The frame changed. Pause and choose it again.");
    if(result?.type!=="image/jpeg"||!Number.isFinite(result.size)||result.size<1||result.size>1024*1024)
      throw Error(failure);
    return result;
  }
  const api={foodCsvRows,savedMealPortion,savedMealAmounts,recordedCsvValue,daysBefore,dayFacts,parseFoodLogReadback,formatFoodLogReadback,review,renderResult,mount,validMealTime,savedMealTimes,mealTimeAnswer,pantryMealIdeas,composeMealPhotoViews,validMealClipDuration,mealClipFrame};if(typeof module==='object'&&module.exports)module.exports=api;else root.RWNutritionReview=api;
})(typeof window==='undefined'?globalThis:window);
