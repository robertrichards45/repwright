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
    return {version:1,tests,results};
  }
  function normalizeReadings(spec,values){
    if(!values||typeof values!=='object'||Array.isArray(values))throw Error('Readings required');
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
    if(tests.length>200||results.length>2000)throw Error('Imported history exceeds local limits');
    return {state:{version:1,tests,results},conflicts};
  }
  const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const button=(action,label,primary=false)=>`<button type="button" class="btn ${primary?'pri':'sm'}" data-ft="${action}">${escape(label)}</button>`;
  const option=(value,label,selected)=>`<option value="${escape(value)}" ${selected===value?'selected':''}>${escape(label)}</option>`;
  const scoreText=s=>s.status==='incomplete'?'Incomplete results':s.status==='pass'?'Reported results meet these custom thresholds':'Reported results do not meet all custom thresholds';
  const resultValue=r=>r.value===null?'Unknown':r.unit==='bool'?(r.value===1?'Completed':'Not completed'):r.value+' '+r.unit;
  async function browserDigest(value){const b=await root.crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));return [...new Uint8Array(b)].map(v=>v.toString(16).padStart(2,'0')).join('');}
  async function prepareBackupMerge(local,imported,digest=browserDigest){
    if(!imported||imported.version!==1)throw Error('Invalid fitness test backup');
    const previous=await validateState(local,digest),incoming=await validateState(imported,digest);
    const merged=mergeHistories(previous,incoming);
    return {expected:JSON.stringify(local),next:merged.state,conflicts:merged.conflicts};
  }
  function mount(host,{load,commit,today,makeId,download,digest=browserDigest}){
    let state=blank(),raw=null,draft=null,active=null,readings=Object.create(null),resultDate=today(),confirmed=false,confirmRules=false,notice='',error='',busy=false,ready=false,preview=null;
    const newEvent=()=>({id:makeId(),label:'',protocol:'',unit:'rep',direction:'at-least',minimum:''});
    function draw(){
      if(!host.isConnected)return;
      const status=`<p role="status" class="small">${escape(notice)}</p>${error?`<p role="alert" class="small">${escape(error)}</p>`:''}`;
      let html='';
      if(!ready)html='<p>Opening private local records…</p>';
      else if(draft){
        html=`<h2>${draft.id?'New version':'Create a custom test'}</h2><label class="f">Test name<input id="ftName" maxlength="160" value="${escape(draft.label)}"></label>${draft.events.map((e,i)=>`<fieldset class="fs"><legend>Event ${i+1}</legend><div class="stack"><label class="f">Event name<input data-ft-row="${i}" data-ft-key="label" maxlength="160" value="${escape(e.label)}"></label><label class="f">Protocol and conditions<textarea data-ft-row="${i}" data-ft-key="protocol" maxlength="500" rows="2">${escape(e.protocol)}</textarea></label><div class="grid2"><label class="f">Unit<select data-ft-row="${i}" data-ft-key="unit">${Object.entries(units).map(([v,l])=>option(v,l,e.unit)).join('')}</select></label><label class="f">Required result<select data-ft-row="${i}" data-ft-key="direction">${option('at-least','At least',e.direction)}${option('at-most','At most',e.direction)}</select></label></div><label class="f">Threshold (0 or 1 for pass/fail)<input data-ft-row="${i}" data-ft-key="minimum" inputmode="decimal" value="${escape(e.minimum)}"></label>${draft.events.length>1?button('remove_'+i,'Remove event '+(i+1)):''}</div></fieldset>`).join('')}<div class="row wrap">${draft.events.length<20?button('add','Add event'):''}</div><label class="row"><input type="checkbox" id="ftConfirmRules" ${confirmRules?'checked':''}> I checked these custom rules and their units against my authorized source. This is not an official BeyondRep score table.</label><div class="row wrap">${button('saveRules','Save confirmed rules',true)}${button('cancel','Cancel')}</div>`;
      }else if(active){
        html=`<h2>${escape(active.spec.label)}</h2><p class="small mute">Version ${escape(active.spec.version)} · custom, unverified by any agency. Record prior results, not a requirement to perform a maximal test now.</p><label class="f">Result date<input type="date" id="ftDate" max="${escape(today())}" value="${escape(resultDate)}"></label>${active.spec.events.map((e,i)=>`<div class="card stack"><b>${escape(e.label)}</b><p class="small mute">${escape(e.protocol)} · ${e.direction==='at-least'?'At least':'At most'} ${escape(e.minimum)} ${escape(e.unit)}</p><label class="f">Actual result (leave blank if unknown)${e.unit==='bool'?`<select data-ft-reading="${i}">${option('','Unknown',readings[e.id]??'')}${option('1','Completed',readings[e.id]??'')}${option('0','Not completed',readings[e.id]??'')}</select>`:`<input data-ft-reading="${i}" inputmode="decimal" value="${escape(readings[e.id]??'')}">`}</label></div>`).join('')}<label class="row"><input type="checkbox" id="ftProtocol" ${confirmed?'checked':''}> These results used this version's stated protocol, not an unrelated practice effort.</label><div class="row wrap">${button('preview','Review results',true)}${button('revise','New rules version')}${button('back','Back to tests')}</div>${preview?`<div class="card stack"><h3>${escape(scoreText(preview.score))}</h3>${preview.score.events.map((r,i)=>`<div class="li"><span class="grow">${escape(active.spec.events[i].label)}</span><span>${escape(resultValue(r))} · ${escape(r.status)}</span></div>`).join('')}${button('saveResult','Save reviewed result',true)}</div>`:''}<h3>Recorded results for this version</h3>${state.results.filter(r=>r.fingerprint===active.fingerprint).slice().reverse().map(r=>`<div class="li"><span class="grow">${escape(r.date)} · ${escape(scoreText(S.scoreCustomTest(active.spec,r.readings)))}</span>${button('deleteResult_'+r.id,'Delete result')}</div>`).join('')||'<p class="small mute">No saved results.</p>'}`;
      }else{
        html=`<h2>Custom tests</h2><p class="small mute">Create your own confirmed event thresholds for a military, police, fire or other fitness goal. No official standards are asserted. Manual pass/fail rules only in this version.</p>${button('new','Create custom test',true)}${state.tests.slice().reverse().map((t,i)=>`<div class="li"><span class="grow"><b>${escape(t.spec.label)}</b><span class="small mute">${escape(t.spec.version)} · ${t.spec.events.length} events</span></span>${button('open_'+(state.tests.length-1-i),'Open')}</div>`).join('')}<div class="row wrap">${button('export','Export fitness tests')}<label class="btn">Import fitness tests<input type="file" id="ftImport" accept=".json,application/json" hidden></label></div><p class="small mute">Saved on this device, separate from workout history. Included in regular BeyondRep backups; you can also export just the fitness tests. No data is sent to Coach or an agency.</p><a class="btn" href="#build">Open regular program builder</a>`;
      }
      host.innerHTML=`<section class="card stack" aria-label="Fitness test preparation"><h1>Fitness test preparation</h1>${status}${html}</section>`;
    }
    function changed(event){
      const t=event.target;
      if(draft&&t.dataset.ftRow!==undefined){const i=Number(t.dataset.ftRow),key=t.dataset.ftKey;if(draft.events[i]&&['label','protocol','unit','direction','minimum'].includes(key))draft.events[i][key]=t.value;confirmRules=false;const c=host.querySelector('#ftConfirmRules');if(c)c.checked=false;}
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
    async function click(event){
      const action=event.target.closest('[data-ft]')?.dataset.ft;if(!action||busy||!ready)return;
      busy=true;error='';notice='';
      try{
        if(action==='new'){draft={label:'',events:[newEvent()]};confirmRules=false;}
        else if(action==='cancel'){draft=null;confirmRules=false;}
        else if(action==='add'){draft.events.push(newEvent());confirmRules=false;}
        else if(action.startsWith('remove_')){draft.events.splice(Number(action.slice(7)),1);confirmRules=false;}
        else if(action==='saveRules'){
          if(!confirmRules)throw Error('Confirm the custom rules first');
          const spec={id:draft.id||makeId(),version:makeId(),label:draft.label,origin:'custom',confirmed:true,mode:'pass-fail',events:draft.events.map(e=>({...e,minimum:numeric(e.minimum)}))};
          const next=await addVersion(state,spec,digest);await write(next);draft=null;active=null;notice='Confirmed custom rules saved.';
        }else if(action.startsWith('open_')){active=state.tests[Number(action.slice(5))];readings=Object.create(null);confirmed=false;resultDate=today();preview=null;}
        else if(action==='back'){active=null;preview=null;}
        else if(action==='revise'){if(active.spec.mode!=='pass-fail')throw Error('This editor supports pass/fail rules only');draft={id:active.spec.id,label:active.spec.label,events:active.spec.events.map(e=>({...e}))};confirmRules=false;}
        else if(action==='preview')preview=preparePreview();
        else if(action==='saveResult'){if(!preview)throw Error('Review the current result first');await write(preview.next);readings=Object.create(null);confirmed=false;preview=null;notice='Result saved to its original rules version.';}
        else if(action.startsWith('deleteResult_')){const id=action.slice(13);await write({...state,results:state.results.filter(r=>r.id!==id)});preview=null;notice='Result deleted.';}
        else if(action==='export'){download('beyondrep-fitness-tests.json',JSON.stringify(state,null,2),'application/json');notice='Fitness test export created.';}
      }catch(e){error=e.message||'Could not complete action';}
      finally{busy=false;draw();}
    }
    async function importFile(event){
      const t=event.target;if(t.id!=='ftImport'||busy||!ready||!t.files?.[0])return;
      busy=true;error='';notice='';
      try{const file=t.files[0];if(file.size>2000000)throw Error('Fitness test file too large');const incoming=await validateState(JSON.parse(await file.text()),digest);const result=mergeHistories(state,incoming);await write(result.state);notice='Fitness tests imported. '+result.conflicts+' conflicts kept local.';}
      catch(e){error=e.message||'Could not import fitness tests';}
      finally{busy=false;draw();}
    }
    host.addEventListener('input',changed);host.addEventListener('change',changed);host.addEventListener('change',importFile);host.addEventListener('click',click);draw();
    void (async()=>{try{raw=await load();state=await validateState(raw,digest);ready=true;}catch(e){error=e.message||'Could not open test records';}draw();})();
  }
  const api={blank,snapshot,verify,validateState,addVersion,normalizeReadings,addResult,mergeHistories,prepareBackupMerge,mount};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.RWFitnessTests=api;
})(typeof window==='undefined'?globalThis:window);
