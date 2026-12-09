/* BR2-11.06/.07/.09: read-only local review of recorded food, training and comparable measurements. */
(function(root){
  'use strict';
  const B=typeof module==='object'&&module.exports?require('./body-measurements'):root.RWBody;
  const fields=['cal','protein','carbs','fat'];
  const goals={bulk:'Muscle / weight gain',cut:'Fat-loss goal',maintenance:'Maintenance',recomp:'Recomposition',performance:'Training performance',general:'General wellbeing'};
  const has=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
  const isDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
  const reviewWindows=[7,14,28];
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
  function dayFacts(items){
    if(!Array.isArray(items))throw Error('Invalid food log');
    const totals={},unknown={};let estimated=0;
    for(const k of fields){totals[k]=0;unknown[k]=0;}
    for(const item of items){
      if(!item||typeof item!=='object')throw Error('Invalid food entry');
      if(/estimate|ai|photo/i.test(String(item.src||'')))estimated++;
      for(const k of fields){const v=number(item[k]); // Legacy saved zeros may represent omitted values.
        if(v===null||v===0)unknown[k]++;else totals[k]+=v;
      }
    }
    return {entries:items.length,estimated,totals,unknown};
  }
  function review(input){
    const {today,age,eligible,goal='general',windowDays=7,food={},completeDates=[],body=[],settings={},targets={},workoutDates=[]}=input;
    const days=daysBefore(today,windowDays);
    if(!Number.isInteger(age)||age<18||age>120||eligible!==true)return {status:'restricted',message:'Individual body-composition and food-target reviews are unavailable. You can still use ordinary logging and consult a qualified professional for your needs.'};
    if(!has(goals,goal))throw Error('Choose a valid review goal');
    if(!food||typeof food!=='object'||!Array.isArray(completeDates)||!Array.isArray(body)||!Array.isArray(workoutDates))throw Error('Invalid review records');
    const requested=new Set(completeDates);if([...requested].some(d=>!days.includes(d)))throw Error('Choose completed days within the review window');
    const daily=days.map(date=>{const facts=dayFacts(food[date]??[]);return {date,confirmed:requested.has(date)&&facts.entries>0,...facts};});
    const confirmed=daily.filter(d=>d.confirmed), comparisons={};
    for(const k of ['cal','protein']){
      const complete=confirmed.filter(d=>d.unknown[k]===0),target=number(targets[k]);
      const average=complete.length>=3?complete.reduce((n,d)=>n+d.totals[k],0)/complete.length:null;
      comparisons[k]={days:complete.length,average,target:target>0?target:null,difference:average!==null&&target>0?average-target:null};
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
    const comparison=(key,label,unit)=>{const c=r.comparisons[key];return `<p><b>${label}:</b> ${c.average===null?'Not enough confirmed days with non-missing recorded values':`${fmt(c.average)} ${unit}/day across ${c.days} selected days${c.target!==null?` · entered target ${fmt(c.target)} ${unit}/day`:''}`}</p>`;};
    return `<div role="status" class="stack"><p class="small mute">${esc(r.from)} to ${esc(r.through)} · ${r.loggedDays}/${r.windowDays} days have food entries · ${r.confirmedDays} marked complete for this review · ${r.workoutCount} recorded workouts · ${r.days.reduce((n,d)=>n+d.estimated,0)} estimated food entries.</p><p class="small mute">Latest body measurements are shown separately from this food and workout window.</p>${trend('Weight',r.weight,r.weight.unit)}${trend('Body fat',r.bodyFat,'percentage points')}${comparison('cal','Recorded energy','kcal')}${comparison('protein','Recorded protein','g')}<p>${esc(r.note)}</p><p class="small mute">${esc(r.limitation)} No targets or plans have changed.</p></div>`;
  }
  function mount(host,input){
    const age=Number(input.age);
    if(!Number.isInteger(age)||age<18||age>120){host.innerHTML='<section class="card"><h3>Training &amp; nutrition check-in</h3><p class="small mute">Adult personalized measurement and food-target review is unavailable without an adult profile.</p><a href="#profile">Review fitness profile</a></section>';return;}
    let windowDays=7;
    const dayOptions=(selected=new Set())=>daysBefore(input.today,windowDays).map(d=>{
      const count=input.food[d]?.length||0;
      return `<label class="row"><input type="checkbox" data-nr-date="${d}" ${count?'':'disabled'} ${count&&selected.has(d)?'checked':''}> ${d} · ${count} entries</label>`;
    }).join('');
    host.innerHTML=`<section class="card stack" aria-label="Training and nutrition review"><h3>Training &amp; nutrition check-in</h3><p class="small mute">Choose a period of completed days. Nothing is uploaded or changed.</p><details><summary>Review my records</summary><div class="stack"><label class="f">Current goal<select id="nrGoal">${Object.entries(goals).map(([k,v])=>`<option value="${k}">${esc(v)}</option>`).join('')}</select></label><label class="f">Review window<select id="nrWindow">${reviewWindows.map(n=>`<option value="${n}">Previous ${n} days</option>`).join('')}</select></label><label class="row"><input type="checkbox" id="nrEligible"> I am an adult and do not have a medical or disordered-eating concern that makes this review unsuitable.</label><fieldset><legend>Which days did you log all your food? (Optional)</legend><div class="stack" id="nrDays">${dayOptions()}</div></fieldset><button type="button" class="btn pri" id="nrRun">Review recorded progress</button><div id="nrOutput"></div></div></details></section>`;
    const out=host.querySelector('#nrOutput'), dates=()=>[...host.querySelectorAll('[data-nr-date]:checked')].map(el=>el.dataset.nrDate);
    host.querySelector('#nrWindow').onchange=event=>{
      const selected=new Set(dates());
      windowDays=Number(event.target.value);
      host.querySelector('#nrDays').innerHTML=dayOptions(selected);
      out.textContent='';
    };
    for(const id of ['#nrGoal','#nrEligible','#nrDays'])host.querySelector(id).addEventListener('change',()=>{out.textContent='';});
    host.querySelector('#nrRun').onclick=()=>{try{out.innerHTML=renderResult(review({...input,age,eligible:host.querySelector('#nrEligible').checked,windowDays,goal:host.querySelector('#nrGoal').value,completeDates:dates()}));}catch(e){out.textContent=e.message;}};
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
    const all=/^(?:saved meal times|my saved meal times|(?:show me |show |list )my (?:saved )?meal times|what(?:'re| are) my (?:saved )?meal times|what(?:'s| is) my saved meal schedule)$/.test(q);
    const one=/^(?:what time is|when is) (?:my )?meal (one|two|three|four|five|six|[1-6])$/.exec(q);
    if(!all&&!one)return null;
    const times=savedMealTimes(state);
    if(one){
      const n=+one[1]||["","one","two","three","four","five","six"].indexOf(one[1]);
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
  const api={foodCsvRows,daysBefore,dayFacts,review,renderResult,mount,validMealTime,savedMealTimes,mealTimeAnswer,pantryMealIdeas};if(typeof module==='object'&&module.exports)module.exports=api;else root.RWNutritionReview=api;
})(typeof window==='undefined'?globalThis:window);
