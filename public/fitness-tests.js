/* Custom fitness tests: shared score rules, private offline records. No official score tables. */
(function(root){
  'use strict';
  const S=typeof module==='object'&&module.exports?require('./fitness-test-scoring'):root.RWFitnessScoring;
  const blank=()=>({version:1,tests:[],results:[]});
  const validDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
  const uid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
  const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
  const units={rep:'Repetitions',s:'Seconds',min:'Minutes',m:'Meters',km:'Kilometers',mi:'Miles',ft:'Feet',kg:'Kilograms',lb:'Pounds',bool:'Pass/fail'};
  const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
  const numeric=v=>{if(typeof v==='number'&&Number.isFinite(v)&&v>=0)return v;if(typeof v!=='string'||! /^\d+(?:\.\d+)?$/.test(v.trim()))throw Error('Enter a nonnegative number');const n=Number(v);if(!Number.isFinite(n))throw Error('Invalid number');return n;};
  const signedPoints=v=>{
    if(typeof v==='number'&&Number.isFinite(v))return v;
    if(typeof v!=='string'||! /^-?\d+(?:\.\d+)?$/.test(v.trim())||!Number.isFinite(Number(v)))throw Error('Enter a valid point value.');
    return Number(v);
  };
  async function snapshot(spec,digest){
    const normalized=S.normalizeCustomSpec(spec),fingerprint=await digest(JSON.stringify(normalized));
    if(!hash(fingerprint))throw Error('Could not verify test version');
    return {schema:1,official:false,fingerprint,spec:normalized};
  }
  async function verify(saved,digest){
    if(saved?.schema!==1||saved.official!==false||!hash(saved.fingerprint))throw Error('Invalid saved test version');
    const s=await snapshot(saved.spec,digest);if(s.fingerprint!==saved.fingerprint)throw Error('Saved test rules changed');return s;
  }
  async function validateState(value,digest){
    if(value===undefined||value===null)return blank();
    if(value.version!==1||!Array.isArray(value.tests)||!Array.isArray(value.results)||value.tests.length>200||value.results.length>2000)throw Error('Invalid fitness test history');
    const tests=[],keys=new Set(),results=[],ids=new Set();
    for(const t of value.tests){const n=await verify(t,digest),key=n.spec.id+'/'+n.spec.version;if(keys.has(key))throw Error('Duplicate fitness test version');keys.add(key);tests.push(n);}
    for(const r of value.results){
      if(!r||!uid(r.id)||ids.has(r.id)||!validDate(r.date)||r.protocolConfirmed!==true)throw Error('Invalid saved test result');
      const t=tests.find(t=>t.spec.id===r.testId&&t.spec.version===r.testVersion&&t.fingerprint===r.fingerprint);
      if(!t)throw Error('Missing original test version');
      const normalized=normalizeReadings(t.spec,r.readings);if(!Object.keys(normalized).length)throw Error('No recorded event');
      ids.add(r.id);results.push({id:r.id,date:r.date,testId:t.spec.id,testVersion:t.spec.version,fingerprint:t.fingerprint,protocolConfirmed:true,readings:normalized});
    }
    const goals=[];
    if(value.goals!==undefined){
      if(!Array.isArray(value.goals)||value.goals.length>200)throw Error('Invalid fitness test goals');
      const seen=new Set();
      for(const g of value.goals){
        const t=tests.find(item=>item.fingerprint===g?.fingerprint);
        if(!t||seen.has(g.fingerprint))throw Error('Missing or duplicate fitness goal rules version');
        goals.push(normalizeGoal(t,g));seen.add(g.fingerprint);
      }
    }
    return {version:1,tests,results,...(goals.length?{goals}:{})};
  }
  function normalizeReadings(spec,values){
    if(!values||typeof values!=='object'||Array.isArray(values))throw Error('Readings required');
    const eventIds=new Set(spec.events.map(e=>e.id));
    if(Object.keys(values).some(key=>!eventIds.has(key)))throw Error('A recorded event does not belong to these test rules. Review the original rules version.');
    const readings={};
    for(const e of spec.events){
      if(!own(values,e.id)||values[e.id]==null)continue;
      const r=values[e.id];if(!r||!own(units,r.unit))throw Error('Invalid reading unit');
      const value=r.unit==='bool'?r.value:numeric(r.value);
      const result=S.scoreCustomTest(spec,{[e.id]:{value,unit:r.unit}}).events.find(x=>x.id===e.id);
      if(result.status==='unknown')throw Error('Check '+e.label+' reading and units');
      Object.defineProperty(readings,e.id,{value:{value,unit:r.unit},enumerable:true,configurable:true,writable:true});
    }
    return readings;
  }
  async function addVersion(value,spec,digest){
    const state=await validateState(value,digest),n=await snapshot(spec,digest);
    const existing=state.tests.find(t=>t.spec.id===n.spec.id&&t.spec.version===n.spec.version);
    if(existing){if(existing.fingerprint!==n.fingerprint)throw Error('A saved test version cannot be replaced');return state;}
    if(state.tests.length>=200)throw Error('Test history limit reached');
    return {...state,tests:[...state.tests,n]};
  }
  function addResult(state,test,{id,date,today,confirmed,readings}){
    if(!uid(id)||state.results.some(r=>r.id===id)||!validDate(date)||!validDate(today)||date>today||confirmed!==true)throw Error('Confirm the actual test date and protocol');
    if(state.results.length>=2000)throw Error('Result history limit reached');
    const saved=state.tests.find(t=>t.spec.id===test.spec.id&&t.spec.version===test.spec.version&&t.fingerprint===test.fingerprint);
    if(!saved)throw Error('Original test version is not saved');
    const n=normalizeReadings(saved.spec,readings);if(!Object.keys(n).length)throw Error('Enter at least one actual result');
    return {...state,results:[...state.results,{id,date,testId:saved.spec.id,testVersion:saved.spec.version,fingerprint:saved.fingerprint,protocolConfirmed:true,readings:n}]};
  }
  function normalizeGoal(test,{fingerprint,goal,testDate,savedOn,showOnToday}){
    if(fingerprint!==test.fingerprint||!validDate(savedOn)||!goal||typeof goal!=='object'||Array.isArray(goal))throw Error('Invalid saved fitness goal');
    const kind=goal.kind;
    const normalized=kind==='points'?{kind,points:goal.points}:kind==='tier'?{kind,id:goal.id}:{kind};
    S.analyzeVerifiedPreparation(test,{asOf:savedOn,testDate,goal:normalized});
    if(showOnToday!==undefined&&typeof showOnToday!=='boolean')throw Error('Invalid Today reminder preference');
    if(showOnToday===true&&!validDate(testDate))throw Error('Choose a test date before showing it on Today.');
    return {fingerprint,goal:normalized,testDate:testDate??null,savedOn,...(showOnToday===true?{showOnToday:true}:{})};
  }
  function saveGoal(state,test,{goal,testDate,savedOn,showOnToday}){
    if(!state.tests.some(t=>t.fingerprint===test.fingerprint))throw Error('Test rules are not saved');
    const g=normalizeGoal(test,{fingerprint:test.fingerprint,goal,testDate,savedOn,showOnToday});
    const goals=(state.goals||[]).filter(x=>x.fingerprint!==g.fingerprint);
    if(goals.length>=200)throw Error('Fitness goal limit reached');
    return {...state,goals:[...goals,g]};
  }
  function upcomingTodayGoal(state,today){
    if(state?.version!==1||!validDate(today)||!Array.isArray(state.tests)||!Array.isArray(state.goals))return null;
    const latest=new Map(), byFingerprint=new Map();
    for(const t of state.tests){
      if(t?.official===false&&hash(t.fingerprint)&&uid(t.spec?.id)&&typeof t.spec.label==='string'){
        latest.set(t.spec.id,t.fingerprint);
        byFingerprint.set(t.fingerprint,t);
      }
    }
    const now=Date.parse(today), candidates=[];
    for(const goal of state.goals){
      if(goal?.showOnToday!==true||!validDate(goal.testDate))continue;
      const test=byFingerprint.get(goal.fingerprint);
      if(!test||latest.get(test.spec.id)!==goal.fingerprint)continue;
      const days=(Date.parse(goal.testDate)-now)/86400000;
      if(days<0||days>28)continue;
      candidates.push({fingerprint:goal.fingerprint,days,date:goal.testDate,label:test.spec.label.slice(0,100)});
    }
    return candidates.sort((a,b)=>a.days-b.days||a.fingerprint.localeCompare(b.fingerprint))[0]||null;
  }
  function removeGoal(state,fingerprint){
    const {goals,...rest}=state, kept=(goals||[]).filter(x=>x.fingerprint!==fingerprint);
    return kept.length?{...rest,goals:kept}:rest;
  }
  function mergeHistories(local,imported){
    // Called only after both histories are normalized and fingerprint checked.
    const tests=[...local.tests],results=[...local.results];let conflicts=0;
    for(const t of imported.tests){
      const old=tests.find(o=>o.spec.id===t.spec.id&&o.spec.version===t.spec.version);
      if(old){if(old.fingerprint!==t.fingerprint)conflicts++;continue;}
      tests.push(t);
    }
    for(const r of imported.results){
      if(!tests.some(t=>t.spec.id===r.testId&&t.spec.version===r.testVersion&&t.fingerprint===r.fingerprint)){conflicts++;continue;}
      const old=results.find(o=>o.id===r.id);
      if(old){if(JSON.stringify(old)!==JSON.stringify(r))conflicts++;continue;}
      results.push(r);
    }
    const goals=[...(local.goals||[])];
    for(const g of imported.goals||[]){
      if(!tests.some(t=>t.fingerprint===g.fingerprint)){conflicts++;continue;}
      const old=goals.find(x=>x.fingerprint===g.fingerprint);
      if(old){if(JSON.stringify(old)!==JSON.stringify(g))conflicts++;continue;}
      goals.push(g);
    }
    if(tests.length>200||results.length>2000||goals.length>200)throw Error('Imported history exceeds local limits');
    return {state:{version:1,tests,results,...(goals.length?{goals}:{})},conflicts};
  }
  const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const button=(action,label,primary=false)=>`<button type="button" class="btn ${primary?'pri':'sm'}" data-ft="${action}">${escape(label)}</button>`;
  const option=(value,label,selected)=>`<option value="${escape(value)}" ${selected===value?'selected':''}>${escape(label)}</option>`;
  const scoreText=s=>s.status==='incomplete'?'Incomplete results':s.status==='pass'?'Reported results meet these custom thresholds':'Reported results do not meet all custom thresholds';
  const resultValue=r=>r.value===null?'Unknown':r.unit==='bool'?(r.value===1?'Completed':'Not completed'):r.value+' '+r.unit;
  const referenceStorageKey='beyondrep-fitness-reference-status-v1';
  const referenceKinds=['retrieved-unreviewed','cached-unreviewed','stale-unreviewed','unavailable'];
  function validReferenceStatus(id,data){
    return data?.sourceId===id&&data.verified===false&&referenceKinds.includes(data.status)&&
      (data.fetchedAt===null||typeof data.fetchedAt==='string'&&data.fetchedAt.length===24&&Number.isFinite(Date.parse(data.fetchedAt)));
  }
  function readReferenceChecks(){
    const valid=Object.create(null);
    try{
      const stored=JSON.parse(root.localStorage.getItem(referenceStorageKey)||'{}');
      for(const id of Object.keys(root.RWFitnessSources?.referenceAnchors||{}))if(validReferenceStatus(id,stored?.[id]))valid[id]=publicReferenceFields(stored[id]);
    }catch{}
    return valid;
  }
  function publicReferenceFields(data){
    return {sourceId:data.sourceId,status:data.status,verified:false,fetchedAt:data.fetchedAt,contentChanged:data.contentChanged===true};
  }
  function referenceMessage(data){
    if(!data)return '';
    if(!data.fetchedAt||data.status==='unavailable')return 'Could not check this reference. Open the official site when available.';
    const when=new Date(data.fetchedAt).toLocaleString();
    if(data.status==='stale-unreviewed')return 'Could not retrieve the page again. Last retrieved '+when+'. This is not verified guidance.';
    if(data.status==='cached-unreviewed')return 'Server’s last retrieval: '+when+'. Rules and applicability are not verified.';
    return 'Page retrieved '+when+'. '+(data.contentChanged===true?'The page content changed; that does not establish a rule change. ':'')+'Rules and applicability are not verified.';
  }
  function sourceDirectory(asOf,checks){
    const directory=root.RWFitnessSources;
    if(!directory)return '';
    const link=({url,label})=>`<a href="${escape(url)}" target="_blank" rel="noopener noreferrer">${escape(label)}</a>`;
    const check=(id,title)=>`<div class="row wrap"><button type="button" class="btn sm" data-ft-reference="${escape(id)}" aria-label="Check ${escape(title)} reference">Check reference</button><span class="small mute" data-ft-reference-status aria-live="polite">${escape(referenceMessage(checks[id]))}</span></div>`;
    return `<details class="card stack" aria-label="Official fitness test references"><summary>Official agency references</summary>
      <p class="small mute">These links open agency websites. BeyondRep does not import their scoring tables, verify your eligibility, or send your results to an agency. Check your test date, role, and event protocol before copying any rules into a custom test.</p>
      <p class="small mute">Links last reviewed ${escape(directory.checkedOn)}. An optional server check retrieves only the reference page, never your scores or fitness profile.</p>
      <label class="f">Search agency references<input type="search" id="ftSourceQuery" maxlength="120" autocomplete="off" placeholder="Try USMC or police"></label>
      <p class="small mute" id="ftSourceMatches" aria-live="polite">${directory.entries.length} agency references</p>
      ${[...new Set(directory.entries.map(e=>e.group))].map(group=>`<div data-ft-source-group><h3>${escape(group)}</h3><ul>${directory.entries.filter(e=>e.group===group).map(e=>`<li data-ft-source="${escape(e.id)}">${link({url:e.url,label:e.title})} <span class="small mute">${escape(e.note)}</span>${check(e.id,e.title)}${e.update?`<div class="small">${link(e.update)}</div>${check(e.id+'-update',e.update.label)}`:''}</li>`).join('')}</ul></div>`).join('')}
      <h3>Practice drafts</h3>
      <section class="card stack" aria-label="Marine Corps PFT practice starter"><h3>Marine Corps PFT practice starter</h3><p class="small mute">Choose the first event your test administrator confirmed. This starter lists events only. Enter your applicable thresholds yourself; it does not calculate official points, class, or eligibility.</p>
      ${directory.marineDocs?.length?`<p class="small mute">Before entering thresholds, check the order and any newer notices for your role and test date.</p><ul class="small">${directory.marineDocs.map(doc=>`<li>${link(doc)}</li>`).join("")}</ul>`:""}
      ${directory.templateCurrent(asOf)?`<div class="row wrap">${button("usmc_pull","Start pull-up practice draft")}${button("usmc_push","Start push-up practice draft")}</div>`:'<p class="small mute">Review the official references or create a custom test.</p>'}</section>
      <div class="card stack"><h3>Coast Guard recruiting practice</h3><p class="small mute">Choose only the category your recruiter told you to use. These are editable custom-test drafts, not official results. Swimming and other recruiting requirements are not scored here.</p>
      ${directory.templateCurrent(asOf)?`<div class="row wrap">${button('coastguard_male','Use male-category practice template')}${button('coastguard_female','Use female-category practice template')}</div>`:'<p class="small mute">Prefilled thresholds are unavailable until the source is reviewed again. You can still create a custom test.</p>'}</div>
      <div class="card stack" aria-label="FBI Special Agent applicant practice"><h3>FBI Special Agent applicant practice</h3><p class="small mute">Use the category confirmed by your applicant coordinator. This draft uses the reviewed May 2026 self-evaluation form as a practice reference, not an official score or eligibility decision.</p>
      ${directory.templateCurrent(asOf)?`<div class="row wrap">${button('fbi_male','Use FBI male-category practice template')}${button('fbi_female','Use FBI female-category practice template')}</div>`:'<p class="small mute">Prefilled thresholds are unavailable until the source is reviewed again.</p>'}</div>
      </details>`;
  }
  async function browserDigest(value){const b=await root.crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));return [...new Uint8Array(b)].map(v=>v.toString(16).padStart(2,'0')).join('');}
  async function prepareBackupMerge(local,imported,digest=browserDigest){
    if(!imported||imported.version!==1)throw Error('Invalid fitness test backup');
    const previous=await validateState(local,digest),incoming=await validateState(imported,digest);
    const merged=mergeHistories(previous,incoming);
    return {expected:JSON.stringify(local),next:merged.state,conflicts:merged.conflicts};
  }
  function parseRows(raw,kind){
    if(typeof raw!=='string'||raw.length>100000)throw Error('Invalid scoring table');
    const lines=raw.trim()?raw.trim().split(/\r?\n/):[];
    if(lines.length>1000)throw Error('Too many scoring rows');
    return lines.map((line,i)=>{
      const cells=line.split(',').map(v=>v.trim());
      if(cells.length!==2||!cells[0]||!cells[1])throw Error('Scoring row '+(i+1)+' must contain two comma-separated values');
      if(kind==='tier'){
        if(!uid(cells[0]))throw Error('Class names must use letters, numbers, hyphens or underscores');
        return {id:cells[0],points:numeric(cells[1])};
      }
      return {threshold:numeric(cells[0]),points:signedPoints(cells[1])};
    });
  }
  function draftToSpec(draft,id,version){
    const spec={id,version,label:draft.label,origin:'custom',confirmed:true,mode:draft.mode||'pass-fail',events:draft.events.map(e=>{
      const v={id:e.id,label:e.label,protocol:e.protocol,unit:e.unit,direction:e.direction,minimum:numeric(e.minimum)};
      if(draft.mode==='points')Object.assign(v,{defaultPoints:signedPoints(e.defaultPoints),bands:parseRows(e.bandText,'band')});
      return v;
    })};
    if(spec.mode==='points')Object.assign(spec,{passPoints:numeric(draft.passPoints),tiers:parseRows(draft.tierText||'','tier')});
    return S.normalizeCustomSpec(spec);
  }
  function editDraft(spec){
    return {id:spec.id,label:spec.label,mode:spec.mode,passPoints:spec.passPoints??'',tierText:(spec.tiers||[]).map(t=>t.id+','+t.points).join('\n'),events:spec.events.map(e=>({...e,defaultPoints:e.defaultPoints??'',bandText:(e.bands||[]).map(b=>b.threshold+','+b.points).join('\n')}))};
  }
  function compareAttempt(test,result,{asOf,testDate=null,goal={kind:'pass'}}){
    const baseline=Object.create(null);
    if(result){
      if(result.testId!==test.spec.id||result.testVersion!==test.spec.version||result.fingerprint!==test.fingerprint||result.protocolConfirmed!==true||!validDate(result.date)||result.date>asOf)throw Error('Select a comparable confirmed result for this rules version');
      for(const e of test.spec.events)if(own(result.readings,e.id))baseline[e.id]={...result.readings[e.id],fingerprint:test.fingerprint,kind:'test',protocolConfirmed:true,date:result.date};
    }
    return S.analyzeVerifiedPreparation(test,{baseline,goal,testDate,asOf});
  }
  function recentAttemptChanges(test,results,today){
    if(!test?.spec||!validDate(today)||!Array.isArray(results))return null;
    const dates=new Map(), {spec,fingerprint}=test;
    for(const row of results){
      if(row?.fingerprint!==fingerprint||row.testId!==spec.id||row.testVersion!==spec.version||
        row.protocolConfirmed!==true||!validDate(row.date)||row.date>today)continue;
      const list=dates.get(row.date)||[];
      list.push(row);dates.set(row.date,list);
    }
    const [latestDate,previousDate]=[...dates.keys()].sort().reverse();
    if(!previousDate)return null;
    if(dates.get(latestDate).length!==1||dates.get(previousDate).length!==1)
      return {latestDate,previousDate,ambiguous:true};
    const old=S.scoreCustomTest(spec,dates.get(previousDate)[0].readings);
    const next=S.scoreCustomTest(spec,dates.get(latestDate)[0].readings);
    const events=spec.events.map((event,i)=>{
      const previous=old.events[i],latest=next.events[i];
      return {label:event.label,unit:event.unit,previous,latest,
        change:previous.value===null||latest.value===null||event.unit==="bool"?null:latest.value-previous.value};
    });
    return {latestDate,previousDate,events};
  }
  function mount(host,{load,commit,today,makeId,download,digest=browserDigest,openBuilder,availableGear=[],initialFingerprint=""}){
    let state=blank(),raw=null,draft=null,active=null,readings=Object.create(null),resultDate=today(),confirmed=false,confirmRules=false,notice='',error='',busy=false,ready=false,preview=null;
    let importReview=null;
    let comparison=null,compareId='',goalKind='pass',goalPoints='',goalTier='',targetDate='',showOnToday=false;
    let intakeOpen=false,intakeForm={},intakeResult=null;
    const referenceChecks=readReferenceChecks(),checkingReferences=new Set();
    const newEvent=()=>({id:makeId(),label:'',protocol:'',unit:'rep',direction:'at-least',minimum:'',defaultPoints:'',bandText:''});
    const resetComparison=()=>{comparison=null;compareId='';goalKind='pass';goalPoints='';goalTier='';targetDate='';showOnToday=false;intakeOpen=false;intakeForm={};intakeResult=null;};
    const currentGoal=()=>goalKind==='points'?{kind:'points',points:numeric(goalPoints)}:goalKind==='tier'?{kind:'tier',id:goalTier}:{kind:'pass'};
    const savedGoal=()=>state.goals?.find(g=>g.fingerprint===active?.fingerprint);
    function restoreGoal(){
      const g=savedGoal();if(!g)return;
      goalKind=g.goal.kind;goalPoints=g.goal.points??'';goalTier=g.goal.id??'';targetDate=g.testDate??'';showOnToday=g.showOnToday===true;
    }
    const attempts=()=>state.results.filter(r=>r.fingerprint===active.fingerprint&&r.date<=today()).slice().sort((a,b)=>b.date.localeCompare(a.date));
    const scoreDetail=s=>s.total===null?'':(' · '+s.total+' points'+(s.tier?' · '+s.tier:''));
    function renderAttemptChanges(){
      const summary=recentAttemptChanges(active,state.results,today());
      if(!summary)return "";
      const header='<section class="card stack" aria-label="Recent attempt changes"><h3>Recent attempt changes</h3>';
      const dates=`<p>${escape(summary.previousDate)} to ${escape(summary.latestDate)} · This rules version only</p>`;
      if(summary.ambiguous)return header+dates+'<p>More than one attempt was recorded on one of these dates. No automatic comparison is shown.</p></section>';
      const rows=summary.events.map(({label,unit,previous,latest,change})=>{
        let detail;
        if(previous.value===null||latest.value===null)detail="Not recorded in both attempts";
        else if(latest.value===previous.value)detail="No change";
        else if(unit==="bool")detail="Changed";
        else {
          const magnitude=Number(Math.abs(change).toFixed(6));
          detail=magnitude?`${change>0?"+":"−"}${magnitude} ${unit}`:`Change smaller than 0.000001 ${unit}`;
        }
        return `<div class="li"><span class="grow"><b>${escape(label)}</b><span class="small mute">${escape(resultValue(previous))} → ${escape(resultValue(latest))}</span></span><span>${escape(detail)}</span></div>`;
      }).join("");
      return header+dates+rows+'<p class="small mute">Recorded results only. This is not an official score, readiness decision, or predicted result.</p></section>';
    }
    function renderComparison(){
      const a=attempts();
      let goalFields='';
      if(active.spec.mode==='points'){
        const classOption=(active.spec.tiers||[]).length?option('tier','Classification',goalKind):'';
        goalFields=`<label class="f">Goal<select id="ftGoalKind">${option('pass','Meet minimums and passing score',goalKind)}${option('points','Target points',goalKind)}${classOption}</select></label>`;
        if(goalKind==='points')goalFields+=`<label class="f">Target points<input id="ftGoalPoints" inputmode="decimal" value="${escape(goalPoints)}"></label>`;
        if(goalKind==='tier')goalFields+=`<label class="f">Target classification<select id="ftGoalTier">${option('','Choose classification',goalTier)}${active.spec.tiers.map(t=>option(t.id,t.id+' ('+t.points+' points)',goalTier)).join('')}</select></label>`;
      }
      let details='';
      if(comparison){
        const status=comparison.goalMet===null?'Incomplete baseline':comparison.goalMet?'Measured target met':'Measured target not met';
        const deadline=comparison.daysUntilTest===null?'':`<p>${comparison.daysUntilTest} days until selected test date</p>`;
        const rows=comparison.events.map(e=>{
          const gap=e.minimumGap===null?'Unknown':e.minimumGap===0?'Minimum met':String(Number(e.minimumGap.toFixed(6)))+' '+e.unit+(e.direction==='at-least'?' more needed':' less needed');
          return `<div class="li"><span class="grow">${escape(e.label)}</span><span>${escape(gap)}</span></div>`;
        }).join('');
        const pointDetail=comparison.targetPoints===null?'':`<p>${comparison.total===null?'Incomplete score':comparison.total+' points'} / ${comparison.targetPoints} target${comparison.pointsGap===null?'':' · '+comparison.pointsGap+' points needed'}</p>`;
        details=`<div id="ftComparison" class="stack"><b>${status}</b>${deadline}${rows}${pointDetail}<p class="small mute">This comparison is not a forecast or official qualification decision.</p></div>`;
      }
      const saved=savedGoal(), past=saved?.testDate&&saved.testDate<today();
      const savedInfo=saved?`<p class="small mute">Goal saved for this rules version.${past?' Its test date has passed. Update or clear the date before comparing again.':''}</p>`:'';
      return `<div class="card stack"><h3>Preparation target</h3>${savedInfo}<p class="small mute">Compare one recorded attempt against the selected rules. No combined best scores, predicted pass or eligibility claim.</p><label class="f">Recorded baseline<select id="ftBaseline">${option('','No baseline selected',compareId)}${a.map(r=>option(r.id,r.date+' · '+scoreText(S.scoreCustomTest(active.spec,r.readings)),compareId)).join('')}</select></label><label class="f">Test date (optional)<input id="ftTargetDate" type="date" min="${escape(today())}" value="${escape(targetDate)}"></label><label class="row"><input type="checkbox" id="ftShowToday" ${showOnToday?'checked':''}> Show this test date on Today</label><p class="small mute">Optional. Shown during the 28 days before the test, inside this app only; no alerts.</p>${goalFields}<div class="row wrap">${button('compare','Compare with target',true)}${button('saveGoal','Save this goal')}${saved?button('removeGoal','Clear saved goal'):''}</div>${details}</div>`;
    }

    const intakeLabels={bw:"Bodyweight only",db:"Dumbbells",bb:"Barbell and appropriate setup",bd:"Bands",tm:"Treadmill",run:"Safe running route",pool:"Pool",gym:"Other gym access"};
    function renderPrepPreview(result){
      const p=root.RWFitnessIntake.preparationPreview(result);
      if(!p)return '';
      const labels={
        baseline:['Baseline review','Confirm event protocol and equipment. List the events that still lack comparable results.'],
        'practice-review':['Practice review','Use the confirmed event list to review your routine. Check a later comparable result before changing it.'],
        'final-review':['Final review','Check official instructions, equipment and logistics. Do not add a new training load here.'],
        'short-window':['Short time window','Review official instructions and what you have actually logged. Do not squeeze a full training plan into this window.']
      };
      const status={'below-minimum':'Below the recorded rule minimum','recorded-minimum-met':'Meets the recorded event minimum',
        'not-comparable':'No comparable result'};
      const timing=p.days===null?'No test date yet. Start with the baseline review.':p.days===0?'Test day. No new training timeline is suggested.':`${p.days} day${p.days===1?'':'s'} until the selected date.`;
      return `<section class="stack" aria-label="Preparation timeline"><h4>Preparation timeline</h4><p>${timing}</p>
        ${p.phases.map(x=>`<div><b>${labels[x.kind][0]}</b>${x.start?` <span class="small mute">${escape(x.start)} to ${escape(x.end)}</span>`:''}<p class="small">${labels[x.kind][1]}</p></div>`).join('')}
        <h4>Event priorities</h4><ul class="small">${p.events.map(e=>`<li><b>${escape(e.label)}</b>: ${status[e.status]}${e.status!=='not-comparable'?` (${escape(e.value)} ${escape(units[e.unit]||e.unit)} recorded)`:''}.</li>`).join('')}</ul>
        ${p.pointsGap>0?`<p class="small">The recorded total is ${escape(p.pointsGap)} point${p.pointsGap===1?'':'s'} below your selected score target. Meeting individual event minimums is not the same as reaching that target.</p>`:''}
        <p class="small mute">These dates organize your review. They don't prescribe sessions or predict a pass. <a href="https://odphp.health.gov/our-work/nutrition-physical-activity/physical-activity-guidelines/about-physical-activity-guidelines/questions-answers" target="_blank" rel="noopener noreferrer">HHS guidance on gradual activity progression</a></p>
      </section>`;
    }
    function renderIntake(){
      if(!root.RWFitnessIntake)return '';
      if(!intakeOpen)return button('openIntake','Review a training setup');
      const f=intakeForm, result=intakeResult;
      let review='';
      if(result?.status==='blocked'){
        const reasons={'stop-exercise-and-seek-appropriate-urgent-care':'Stop exercising and seek appropriate urgent care.',
          'youth-policy-and-qualified-review-required':'This adult-only preparation review is not suitable for someone under 18.',
          'qualified-review-of-restrictions-required':'A qualified professional should review your exercise restrictions before you plan for this test.'};
        review=`<p role="alert">${escape(reasons[result.reason]||'A qualified review is needed.')}</p>`;
      }else if(result?.status==='question'){
        review=`<p role="alert">${escape(result.prompt)}</p>`;
      }else if(result?.status==='review'){
        const {draft}=result;
        review=`<div id="ftIntakeReview" class="stack"><h4>Training setup for review</h4><p>${draft.daysPerWeek} training days per week, ${draft.minutesPerSession} minutes available per session.</p><p>${draft.analysis.missingEvents.length} test event${draft.analysis.missingEvents.length===1?'':'s'} without a comparable recorded result. Unknowns remain unknown.</p><p class="small mute">No training plan, pass prediction, medical clearance, or official result is generated here.</p>
          ${renderPrepPreview(result)}
          ${openBuilder&&draft.minutesPerSession>=15?button('handoffIntake','Take setup to program builder'):'<p class="small mute">The program builder needs at least 15 minutes per session.</p>'}</div>`;
      }
      return `<section class="card stack" aria-label="Fitness training setup"><h3>Review a training setup</h3>
        <p class="small mute">Only for preparation. These answers stay on this screen and are not saved or sent to Coach. Pick your goal and optional comparable baseline above.</p>
        <label class="f">Age<input id="ftIntakeAge" type="number" min="1" max="120" value="${escape(f.age??'')}"></label>
        <label class="f">Exercise restrictions<select id="ftIntakeSafety">${option('','Choose one',f.safety)}${option('no-reported-restrictions','None reported',f.safety)}${option('restricted','Pain, injury or exercise restrictions',f.safety)}${option('urgent','Urgent symptoms',f.safety)}</select></label>
        <label class="f">Training experience<select id="ftIntakeExperience">${option('','Choose one',f.experience)}${option('beginner','Beginner',f.experience)}${option('intermediate','Intermediate',f.experience)}${option('advanced','Advanced',f.experience)}</select></label>
        <div class="grid2"><label class="f">Days available per week<input type="number" id="ftIntakeDays" min="1" max="7" value="${escape(f.daysPerWeek??'')}"></label>
          <label class="f">Minutes available per session<input type="number" id="ftIntakeMinutes" min="5" max="180" value="${escape(f.minutesPerSession??'')}"></label></div>
        <fieldset class="fs"><legend>Equipment or facilities you can use</legend><div class="checks">${Object.entries(intakeLabels).map(([id,label])=>`<label><input type="checkbox" data-intake-equipment="${id}" ${f.equipmentIds?.includes(id)?'checked':''}> ${label}</label>`).join('')}</div></fieldset>
        <div class="row wrap">${button('reviewIntake','Review setup',true)}${button('closeIntake','Close setup')}</div>${review}</section>`;
    }
    function reviewIntake(){
      const read=id=>host.querySelector('#'+id)?.value||'';
      const picked=[...host.querySelectorAll('[data-intake-equipment]:checked')].map(x=>x.dataset.intakeEquipment);
      intakeForm={age:read('ftIntakeAge'),safety:read('ftIntakeSafety'),experience:read('ftIntakeExperience'),daysPerWeek:read('ftIntakeDays'),minutesPerSession:read('ftIntakeMinutes'),equipmentIds:picked};
      const age=Number(intakeForm.age),safety=intakeForm.safety,safetyFirst=safety==='urgent'||safety==='restricted'||age<18;
      if(!safetyFirst&&picked.includes('bw')&&picked.length>1)throw Error('Choose bodyweight only or choose the equipment you can use.');
      const selected=attempts().find(r=>r.id===compareId), observations=Object.create(null);
      for(const e of active.spec.events){
        const row=selected?.readings?.[e.id];
        observations[e.id]=row?{kind:'test',fingerprint:active.fingerprint,date:selected.date,protocolConfirmed:selected.protocolConfirmed,...row}:{kind:'unknown',fingerprint:active.fingerprint};
      }
      intakeResult=root.RWFitnessIntake.prepareIntake(active,{asOf:today(),testDate:targetDate||null,goal:safetyFirst?{kind:'pass'}:currentGoal(),
        age,safety,experience:intakeForm.experience,daysPerWeek:Number(intakeForm.daysPerWeek),
        minutesPerSession:Number(intakeForm.minutesPerSession),equipmentIds:picked.length?picked:undefined,observations});
    }
    function draw(){
      if(!host.isConnected)return;
      const status=`<p role="status" class="small">${escape(notice)}</p>${error?`<p role="alert" class="small">${escape(error)}</p>`:''}`;
      let html='';
      if(!ready)html='<p>Opening private local records…</p>';
      else if(importReview){
        const {tests,results,goals,conflicts}=importReview;
        html=`<section class="card stack" aria-label="Review fitness test import"><h2>Review fitness test import</h2>
          <p>New test versions: ${tests} · Recorded results: ${results} · Saved goals: ${goals}</p>
          <p>Conflicts kept local: ${conflicts}. Existing records won’t be replaced.</p>
          <div class="row wrap">${button('confirmImport','Import reviewed records',true)}${button('cancelImport','Cancel import')}</div></section>`;
      }else if(draft){
        html=`<h2>${draft.id?'New version':'Create a custom test'}</h2><label class="f">Test name<input id="ftName" maxlength="160" value="${escape(draft.label)}"></label><label class="f">Scoring mode<select id="ftMode">${option('pass-fail','Event minimums only',draft.mode)}${option('points','Points and event minimums',draft.mode)}</select></label>${draft.mode==='points'?`<p class="small mute">Enter the overall passing score and optional classifications. Each scoring row is one threshold,points pair, easiest to hardest.</p><label class="f">Passing points<input id="ftPassPoints" inputmode="decimal" value="${escape(draft.passPoints)}"></label><label class="f">Classifications (optional: name,points per line)<textarea id="ftTiers" rows="3" maxlength="100000">${escape(draft.tierText)}</textarea></label>`:''}${draft.events.map((e,i)=>`<fieldset class="fs"><legend>Event ${i+1}</legend><div class="stack"><label class="f">Event name<input data-ft-row="${i}" data-ft-key="label" maxlength="160" value="${escape(e.label)}"></label><label class="f">Protocol and conditions<textarea data-ft-row="${i}" data-ft-key="protocol" maxlength="500" rows="2">${escape(e.protocol)}</textarea></label><div class="grid2"><label class="f">Unit<select data-ft-row="${i}" data-ft-key="unit">${Object.entries(units).map(([v,l])=>option(v,l,e.unit)).join('')}</select></label><label class="f">Required result<select data-ft-row="${i}" data-ft-key="direction">${option('at-least','At least',e.direction)}${option('at-most','At most',e.direction)}</select></label></div><label class="f">Threshold (0 or 1 for pass/fail)<input data-ft-row="${i}" data-ft-key="minimum" inputmode="decimal" value="${escape(e.minimum)}"></label>${draft.mode==='points'?`<label class="f">Points below first scoring threshold<input data-ft-row="${i}" data-ft-key="defaultPoints" inputmode="decimal" value="${escape(e.defaultPoints)}"></label><label class="f">Scoring rows (threshold,points)<textarea data-ft-row="${i}" data-ft-key="bandText" rows="4" maxlength="100000" placeholder="30,40&#10;40,60">${escape(e.bandText)}</textarea></label>`:''}${draft.events.length>1?button('remove_'+i,'Remove event '+(i+1)):''}</div></fieldset>`).join('')}<div class="row wrap">${draft.events.length<20?button('add','Add event'):''}</div><label class="row"><input type="checkbox" id="ftConfirmRules" ${confirmRules?'checked':''}> I checked these custom rules and their units against my authorized source. This is not an official BeyondRep score table.</label><div class="row wrap">${button('saveRules','Save confirmed rules',true)}${button('cancel','Cancel')}</div>`;
      }else if(active){
        html=`<h2>${escape(active.spec.label)}</h2><p class="small mute">Version ${escape(active.spec.version)} · custom, unverified by any agency. Record prior results, not a requirement to perform a maximal test now.</p><label class="f">Result date<input type="date" id="ftDate" max="${escape(today())}" value="${escape(resultDate)}"></label>${active.spec.events.map((e,i)=>`<div class="card stack"><b>${escape(e.label)}</b><p class="small mute">${escape(e.protocol)} · ${e.direction==='at-least'?'At least':'At most'} ${escape(e.minimum)} ${escape(e.unit)}</p><label class="f">Actual result (leave blank if unknown)${e.unit==='bool'?`<select data-ft-reading="${i}">${option('','Unknown',readings[e.id]??'')}${option('1','Completed',readings[e.id]??'')}${option('0','Not completed',readings[e.id]??'')}</select>`:`<input data-ft-reading="${i}" inputmode="decimal" value="${escape(readings[e.id]??'')}">`}</label></div>`).join('')}<label class="row"><input type="checkbox" id="ftProtocol" ${confirmed?'checked':''}> These results used this version's stated protocol, not an unrelated practice effort.</label><div class="row wrap">${button('preview','Review results',true)}${button('revise','New rules version')}${button('back','Back to tests')}</div>${preview?`<div class="card stack"><h3>${escape(scoreText(preview.score)+scoreDetail(preview.score))}</h3>${preview.score.events.map((r,i)=>`<div class="li"><span class="grow">${escape(active.spec.events[i].label)}</span><span>${escape(resultValue(r))} · ${escape(r.status)}${r.points===null?'':' · '+escape(r.points)+' points'}</span></div>`).join('')}${button('saveResult','Save reviewed result',true)}</div>`:''}<h3>Recorded results for this version</h3>${state.results.filter(r=>r.fingerprint===active.fingerprint).slice().reverse().map(r=>`<div class="li"><span class="grow">${escape(r.date)} · ${escape(scoreText(S.scoreCustomTest(active.spec,r.readings))+scoreDetail(S.scoreCustomTest(active.spec,r.readings)))}</span>${button('deleteResult_'+r.id,'Delete result')}</div>`).join('')||'<p class="small mute">No saved results.</p>'}${renderAttemptChanges()}${renderComparison()}${renderIntake()}`;
      }else{
        html=`<h2>Custom tests</h2><p class="small mute">Create your own confirmed event thresholds for a military, police, fire or other fitness goal. No official standards are asserted. Supports manual event minimums, point tables and classifications.</p>${sourceDirectory(today(),referenceChecks)}${button('new','Create custom test',true)}${state.tests.slice().reverse().map((t,i)=>`<div class="li"><span class="grow"><b>${escape(t.spec.label)}</b><span class="small mute">${escape(t.spec.version)} · ${t.spec.events.length} events</span></span>${button('open_'+(state.tests.length-1-i),'Open')}</div>`).join('')}<div class="row wrap">${button('export','Export fitness tests')}<label class="btn">Import fitness tests<input type="file" id="ftImport" accept=".json,application/json" hidden></label></div><p class="small mute">Saved on this device, separate from workout history. Included in regular BeyondRep backups; you can also export just the fitness tests. No data is sent to Coach or an agency.</p><a class="btn" href="#build">Open regular program builder</a>`;
      }
      host.innerHTML=`<section class="card stack" aria-label="Fitness test preparation"><h1>Fitness test preparation</h1>${status}${html}</section>`;
    }
    function changed(event){
      const t=event.target;
      if(t.id==='ftSourceQuery'){
        const matches=new Set(root.RWFitnessSources.searchEntries(t.value).map(e=>e.id));
        for(const row of host.querySelectorAll('[data-ft-source]'))row.hidden=!matches.has(row.dataset.ftSource);
        for(const group of host.querySelectorAll('[data-ft-source-group]'))group.hidden=!group.querySelector('[data-ft-source]:not([hidden])');
        const status=host.querySelector('#ftSourceMatches');
        const message=matches.size===0?'No references match. Try an agency or branch name.':matches.size+(matches.size===1?' agency reference':' agency references');
        if(status.textContent!==message)status.textContent=message;
        return;
      }
      if(intakeOpen&&(t.id.startsWith("ftIntake")||t.dataset.intakeEquipment)){
        intakeResult=null;host.querySelector("#ftIntakeReview")?.remove();
        host.querySelector('[aria-label="Fitness training setup"] [role="alert"]')?.remove();
      }
      if(draft&&t.dataset.ftRow!==undefined){const i=Number(t.dataset.ftRow),key=t.dataset.ftKey;if(draft.events[i]&&['label','protocol','unit','direction','minimum','defaultPoints','bandText'].includes(key))draft.events[i][key]=t.value;confirmRules=false;const c=host.querySelector('#ftConfirmRules');if(c)c.checked=false;}
      else if(t.id==='ftMode'&&event.type==='change'){draft.mode=t.value;confirmRules=false;draw();}
      else if(t.id==='ftPassPoints'||t.id==='ftTiers'){draft[t.id==='ftPassPoints'?'passPoints':'tierText']=t.value;confirmRules=false;const c=host.querySelector('#ftConfirmRules');if(c)c.checked=false;}
      else if(t.id==='ftBaseline'||t.id==='ftTargetDate'||t.id==='ftGoalKind'||t.id==='ftGoalPoints'||t.id==='ftGoalTier'){if(t.id==='ftBaseline')compareId=t.value;else if(t.id==='ftTargetDate')targetDate=t.value;else if(t.id==='ftGoalKind')goalKind=t.value;else if(t.id==='ftGoalPoints')goalPoints=t.value;else goalTier=t.value;comparison=null;intakeResult=null;host.querySelector('#ftComparison')?.remove();host.querySelector('#ftIntakeReview')?.remove();if(t.id==='ftGoalKind'&&event.type==='change')draw();}
      else if(t.id==='ftShowToday'){showOnToday=t.checked;}
      else if(t.id==='ftName'){draft.label=t.value;confirmRules=false;const c=host.querySelector('#ftConfirmRules');if(c)c.checked=false;}
      else if(t.id==='ftConfirmRules')confirmRules=t.checked;
      else if(active&&t.dataset.ftReading!==undefined){const e=active.spec.events[Number(t.dataset.ftReading)];if(e)readings[e.id]=t.value;preview=null;host.querySelector('[data-ft=saveResult]')?.remove();}
      else if(t.id==='ftDate'){resultDate=t.value;preview=null;host.querySelector('[data-ft=saveResult]')?.remove();}
      else if(t.id==='ftProtocol'){confirmed=t.checked;preview=null;host.querySelector('[data-ft=saveResult]')?.remove();}
    }
    async function write(next){
      if(!await commit(JSON.stringify(raw),next))throw Error('Fitness tests changed in another tab. Reopen before saving.');
      state=next;raw=next;
    }
    function preparePreview(){
      const values=Object.create(null);
      for(const e of active.spec.events){const v=readings[e.id];if(v===''||v===undefined)continue;values[e.id]={unit:e.unit,value:e.unit==='bool'?v==='1':numeric(v)};}
      const next=addResult(state,active,{id:makeId(),date:resultDate,today:today(),confirmed,readings:values});
      return {next,score:S.scoreCustomTest(active.spec,next.results.at(-1).readings)};
    }
    async function checkReference(button){
      const id=button.dataset.ftReference;
      if(!Object.hasOwn(root.RWFitnessSources?.referenceAnchors||{},id)||checkingReferences.has(id))return;
      const node=button.parentElement.querySelector('[data-ft-reference-status]');
      const previous=referenceChecks[id];
      if(root.navigator.onLine===false){
        node.textContent='Offline. '+(previous?.fetchedAt?'Last retrieved '+new Date(previous.fetchedAt).toLocaleString()+'. Rules are not verified.':'No previous retrieval is saved on this device.');
        return;
      }
      const remember=data=>{
        referenceChecks[id]=publicReferenceFields(data);
        try{root.localStorage.setItem(referenceStorageKey,JSON.stringify(referenceChecks));}catch{}
      };
      checkingReferences.add(id);button.disabled=true;node.textContent='Checking reference page…';
      try{
        const response=await root.fetch('/api/fitness-reference/'+encodeURIComponent(id),{cache:'no-store',credentials:'omit'});
        if(!response.ok)throw Error('Reference check unavailable');
        const data=await response.json();
        if(!validReferenceStatus(id,data))throw Error('Reference check unavailable');
        // A server restart or an unavailable response must not wipe a previous good local retrieval.
        remember(!data.fetchedAt&&previous?.fetchedAt?{...previous,status:'stale-unreviewed'}:data);
        if(node.isConnected)node.textContent=referenceMessage(referenceChecks[id]);
      }catch{
        if(previous?.fetchedAt)remember({...previous,status:'stale-unreviewed'});
        if(node.isConnected)node.textContent=referenceChecks[id]?referenceMessage(referenceChecks[id]):'Could not check this reference. You can still open the official site.';
      }finally{checkingReferences.delete(id);if(button.isConnected)button.disabled=false;}
    }
    async function click(event){
      const reference=event.target.closest('[data-ft-reference]');
      if(reference){void checkReference(reference);return;}
      const target=event.target.closest('[data-ft]'),action=target?.dataset.ft;
      if(!action||!target.isConnected||busy||!ready)return;
      if(importReview&&!['confirmImport','cancelImport'].includes(action))return;
      busy=true;error='';notice='';
      try{
        if(action==='cancelImport'){importReview=null;}
        else if(action==='confirmImport'){
          if(!importReview)throw Error('Choose and review an import first');
          const pending=importReview;importReview=null;
          await write(pending.next);notice='Fitness tests imported. '+pending.conflicts+' conflicts kept local.';
        }
        else if(action==='new'){draft={label:'',mode:'pass-fail',passPoints:'',tierText:'',events:[newEvent()]};confirmRules=false;}
        else if(action==="usmc_pull"||action==="usmc_push"){
          const template=root.RWFitnessSources.marineGeneralPracticeDraft(action.slice("usmc_".length),today());
          draft={...template,events:template.events.map(e=>({...newEvent(),...e}))};
          confirmRules=false;
          notice="Practice draft only. Verify which rules apply and enter your own thresholds. No official score or class is calculated.";
        }
        else if(action==='coastguard_male'||action==='coastguard_female'){
          const template=root.RWFitnessSources.coastGuardRecruitingTemplate(action.slice('coastguard_'.length),today());
          draft={...template,events:template.events.map(e=>({...newEvent(),...e,minimum:String(e.minimum)}))};
          confirmRules=false;
          notice='Practice draft only. Check the current recruiting source and confirm each threshold before saving.';
        }
        else if(action==='fbi_male'||action==='fbi_female'){
          const template=root.RWFitnessSources.fbiApplicantPracticeTemplate(action.slice('fbi_'.length),today());
          draft={...template,events:template.events.map(e=>({...newEvent(),...e,minimum:String(e.minimum)}))};
          confirmRules=false;
          notice='Practice draft only. Verify the applicable FBI form, category, order and protocol before saving.';
        }
        else if(action==='cancel'){draft=null;confirmRules=false;}
        else if(action==='add'){draft.events.push(newEvent());confirmRules=false;}
        else if(action.startsWith('remove_')){draft.events.splice(Number(action.slice(7)),1);confirmRules=false;}
        else if(action==='saveRules'){
          if(!confirmRules)throw Error('Confirm the custom rules first');
          const spec=draftToSpec(draft,draft.id||makeId(),makeId());
          const next=await addVersion(state,spec,digest);await write(next);draft=null;active=null;notice='Confirmed custom rules saved.';
        }else if(action.startsWith('open_')){active=state.tests[Number(action.slice(5))];resetComparison();restoreGoal();readings=Object.create(null);confirmed=false;resultDate=today();preview=null;}
        else if(action==='back'){active=null;preview=null;resetComparison();}
        else if(action==='openIntake'){intakeOpen=true;intakeForm={};intakeResult=null;}
        else if(action==='closeIntake'){intakeOpen=false;intakeForm={};intakeResult=null;}
        else if(action==='reviewIntake'){intakeResult=null;reviewIntake();}
        else if(action==='handoffIntake'&&openBuilder){openBuilder(root.RWFitnessIntake.builderFields(intakeResult,active.spec.label,availableGear,today()));}
        else if(action==='revise'){draft=editDraft(active.spec);confirmRules=false;}
        else if(action==='compare'){const selected=attempts().find(r=>r.id===compareId);if(compareId&&!selected)throw Error('Select a current recorded baseline');comparison=compareAttempt(active,selected,{asOf:today(),testDate:targetDate||null,goal:currentGoal()});}
        else if(action==='saveGoal'){await write(saveGoal(state,active,{goal:currentGoal(),testDate:targetDate||null,savedOn:today(),showOnToday}));notice='Goal saved on this device.';}
        else if(action==='removeGoal'){await write(removeGoal(state,active.fingerprint));resetComparison();notice='Saved goal cleared.';}
        else if(action==='preview')preview=preparePreview();
        else if(action==='saveResult'){if(!preview)throw Error('Review the current result first');await write(preview.next);readings=Object.create(null);confirmed=false;preview=null;notice='Result saved to its original rules version.';}
        else if(action.startsWith('deleteResult_')){const id=action.slice(13);await write({...state,results:state.results.filter(r=>r.id!==id)});preview=null;resetComparison();notice='Result deleted.';}
        else if(action==='export'){download('beyondrep-fitness-tests.json',JSON.stringify(state,null,2),'application/json');notice='Fitness test export created.';}
      }catch(e){error=e.message||'Could not complete action';}
      finally{busy=false;draw();}
    }
    async function importFile(event){
      const t=event.target;if(t.id!=='ftImport'||!t.isConnected||busy||!ready||importReview||draft||active||!t.files?.[0])return;
      busy=true;error='';notice='';
      try{
        const file=t.files[0];if(file.size>2000000)throw Error('Fitness test file too large');
        const incoming=await validateState(JSON.parse(await file.text()),digest),result=mergeHistories(state,incoming);
        const tests=result.state.tests.length-state.tests.length,results=result.state.results.length-state.results.length;
        const goals=(result.state.goals?.length||0)-(state.goals?.length||0);
        if(tests+results+goals===0)notice='No new fitness test records to import. '+result.conflicts+' conflicts kept local.';
        else importReview={next:result.state,tests,results,goals,conflicts:result.conflicts};
      }
      catch(e){error=e.message||'Could not import fitness tests';}
      finally{busy=false;draw();}
    }
    host.addEventListener('input',changed);host.addEventListener('change',changed);host.addEventListener('change',importFile);host.addEventListener('click',click);draw();
    void (async()=>{try{raw=await load();state=await validateState(raw,digest);ready=true;
      if(hash(initialFingerprint)){active=state.tests.find(t=>t.fingerprint===initialFingerprint)||null;if(active)restoreGoal();}}catch(e){error=e.message||'Could not open test records';}draw();})();
  }
  const api={blank,snapshot,verify,validateState,addVersion,normalizeReadings,addResult,mergeHistories,saveGoal,removeGoal,upcomingTodayGoal,prepareBackupMerge,parseRows,draftToSpec,editDraft,compareAttempt,recentAttemptChanges,mount};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.RWFitnessTests=api;
})(typeof window==='undefined'?globalThis:window);
