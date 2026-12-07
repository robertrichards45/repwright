/* BR2-11.06/.07/.09: read-only local review of recorded food, training and comparable measurements. */
(function(root){
  'use strict';
  const B=typeof module==='object'&&module.exports?require('./body-measurements'):root.RWBody;
  const fields=['cal','protein','carbs','fat'];
  const goals={bulk:'Muscle / weight gain',cut:'Fat-loss goal',maintenance:'Maintenance',recomp:'Recomposition',performance:'Training performance',general:'General wellbeing'};
  const has=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
  const isDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
  function daysBefore(today){if(!isDate(today))throw Error('Invalid review date');return Array.from({length:7},(_,i)=>new Date(Date.parse(today)-(i+1)*86400000).toISOString().slice(0,10));}
  function number(value){return typeof value==='number'&&Number.isFinite(value)&&value>=0?value:null;}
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
    const {today,age,eligible,goal='general',food={},completeDates=[],body=[],settings={},targets={},workoutDates=[]}=input;
    const days=daysBefore(today);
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
    return {status:'review',goal,from:days.at(-1),through:days[0],days:daily,loggedDays:daily.filter(d=>d.entries>0).length,confirmedDays:confirmed.length,comparisons,workoutCount:workoutDates.filter(d=>days.includes(d)).length,
      weight:B.trend(body.filter(r=>r.date<=today),'weight',B.displayUnit('weight',settings)),bodyFat:B.trend(body.filter(r=>r.date<=today),'bodyFatPct','%'),note:notes[goal],
      limitation:'Recorded intake can be incomplete or estimated; older zero values can mean missing information. Different methods and short-term measurement variation limit comparisons. These records cannot establish fat or muscle change, nutritional adequacy, or that a food caused a measurement change.',autoChange:false};
  }
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fmt=v=>Number(v.toFixed(1)).toString();
  function renderResult(r){
    if(r.status!=='review')return `<p role="status">${esc(r.message)}</p>`;
    const trend=(name,t,unit)=>`<p><b>${name}:</b> ${t.latest?`${fmt(t.latest.value)} ${esc(t.unit)} on ${esc(t.latest.date)} (${esc(t.latest.method)})`:'No reading'}${t.change!==null?` · ${t.change>0?'+':''}${fmt(t.change)} ${unit} vs previous matching-method reading`:' · No comparable prior reading'}</p>`;
    const comparison=(key,label,unit)=>{const c=r.comparisons[key];return `<p><b>${label}:</b> ${c.average===null?'Not enough confirmed days with non-missing recorded values':`${fmt(c.average)} ${unit}/day across ${c.days} selected days${c.target!==null?` · entered target ${fmt(c.target)} ${unit}/day`:''}`}</p>`;};
    return `<div role="status" class="stack"><p class="small mute">${esc(r.from)} to ${esc(r.through)} · ${r.loggedDays}/7 days have food entries · ${r.confirmedDays} marked complete for this review · ${r.workoutCount} recorded workouts · ${r.days.reduce((n,d)=>n+d.estimated,0)} estimated food entries.</p>${trend('Weight',r.weight,r.weight.unit)}${trend('Body fat',r.bodyFat,'percentage points')}${comparison('cal','Recorded energy','kcal')}${comparison('protein','Recorded protein','g')}<p>${esc(r.note)}</p><p class="small mute">${esc(r.limitation)} No targets or plans have changed.</p></div>`;
  }
  function mount(host,input){
    const age=Number(input.age);
    if(!Number.isInteger(age)||age<18||age>120){host.innerHTML='<section class="card"><h3>Training &amp; nutrition check-in</h3><p class="small mute">Adult personalized measurement and food-target review is unavailable without an adult profile.</p><a href="#profile">Review fitness profile</a></section>';return;}
    const days=daysBefore(input.today);
    host.innerHTML=`<section class="card stack" aria-label="Training and nutrition review"><h3>Training &amp; nutrition check-in</h3><p class="small mute">Optional review of the previous seven completed days. Nothing is uploaded or changed.</p><details><summary>Review my records</summary><div class="stack"><label class="f">Current goal<select id="nrGoal">${Object.entries(goals).map(([k,v])=>`<option value="${k}">${esc(v)}</option>`).join('')}</select></label><label class="row"><input type="checkbox" id="nrEligible"> I am an adult and do not have a medical or disordered-eating concern that makes this review unsuitable.</label><fieldset><legend>Which days did you log all your food? (Optional)</legend>${days.map(d=>`<label class="row"><input type="checkbox" data-nr-date="${d}" ${input.food[d]?.length?'':'disabled'}> ${d} · ${input.food[d]?.length||0} entries</label>`).join('')}</fieldset><button type="button" class="btn pri" id="nrRun">Review recorded progress</button><div id="nrOutput"></div></div></details></section>`;
    host.querySelector('#nrRun').onclick=()=>{const out=host.querySelector('#nrOutput');try{out.innerHTML=renderResult(review({...input,age,eligible:host.querySelector('#nrEligible').checked,goal:host.querySelector('#nrGoal').value,completeDates:[...host.querySelectorAll('[data-nr-date]:checked')].map(el=>el.dataset.nrDate)}));}catch(e){out.textContent=e.message;}};
  }
  const api={daysBefore,dayFacts,review,renderResult,mount};if(typeof module==='object'&&module.exports)module.exports=api;else root.RWNutritionReview=api;
})(typeof window==='undefined'?globalThis:window);
