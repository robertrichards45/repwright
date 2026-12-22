/* BR2-10.09/.10/.12: local, review-before-save guided measurement state. */
(function(root){
  'use strict';
  const B=typeof module==='object'&&module.exports?require('./body-measurements'):root.RWBody;
  const has=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
  function create(keys,date,today,settings={}) {
    if(!Array.isArray(keys)||!keys.length||keys.length>Object.keys(B.fields).length||new Set(keys).size!==keys.length||keys.some(k=>!has(B.fields,k)))throw Error('Choose distinct measurement fields');
    // Validate the date using the same model as the final write, not a second date parser.
    B.mergeDay([],date,{waist:{value:1,unit:'in',method:'tape'}},today);
    return {date,keys:[...keys],units:Object.fromEntries(keys.map(k=>[k,B.displayUnit(k,settings)])),cursor:0,phase:'asking',pending:null,results:[],sequence:0};
  }
  const current=s=>s.keys[s.cursor]??null;
  function parseReading(key,raw,defaultUnit,method='unspecified') {
    if(typeof raw==='number')return B.normalize(key,raw,defaultUnit,method);
    if(typeof raw!=='string'||raw.length>80)throw Error('Enter one measurement value and unit');
    // Exact spoken/typed fractions only ("32 and a half inches", "32½ in", "32 1/4"); approximations stay rejected.
    const fractions={'and a half':0.5,'and a quarter':0.25,'and three quarters':0.75,'½':0.5,'¼':0.25,'¾':0.75,'1/2':0.5,'1/4':0.25,'3/4':0.75};
    const m=raw.trim().toLowerCase().replace(/\s+/g,' ').match(/^(\d+(?:[.,]\d+)?)(?:\s*(½|¼|¾)| (and a half|and a quarter|and three quarters|1\/2|1\/4|3\/4)(?= |$))?\s*(inches|inch|in|centimeters|centimetres|centimeter|centimetre|cm|kilograms|kilogram|kilos|kilo|kg|pounds|pound|lbs|lb|percent|%)?$/);
    if(!m)throw Error('Enter one number, optionally followed by its unit');
    const units={inches:'in',inch:'in',in:'in',centimeters:'cm',centimetres:'cm',centimeter:'cm',centimetre:'cm',cm:'cm',kilograms:'kg',kilogram:'kg',kilos:'kg',kilo:'kg',kg:'kg',pounds:'lb',pound:'lb',lbs:'lb',lb:'lb',percent:'%','%':'%'};
    const part=m[2]||m[3];
    if(part&&/[.,]/.test(m[1]))throw Error('Enter one number, optionally followed by its unit');
    const value=part?String(Number(m[1])+fractions[part]):m[1];
    return B.normalize(key,value,m[4]?units[m[4]]:defaultUnit,method);
  }
  function templateKeys(value) {
    return Array.isArray(value)&&value.length&&value.length<=Object.keys(B.fields).length&&new Set(value).size===value.length&&value.every(k=>has(B.fields,k)&&k!=='arm')?[...value]:null;
  }
  function recoverCheckpoint(checkpoint,today,records) {
    if(!checkpoint||checkpoint.version!==1||!checkpoint.state)return null;
    const s=checkpoint.state;
    try{
      const restored=create(s.keys,s.date,today);
      if(!Number.isInteger(s.cursor)||s.cursor<0||s.cursor>s.keys.length||!Array.isArray(s.results)||s.results.length!==s.cursor||!Number.isSafeInteger(s.sequence)||s.sequence<0||!['asking','paused','confirming','saving','finished'].includes(s.phase)||((s.phase!=='finished')&&s.cursor===s.keys.length))return null;
      const row=records.find(r=>r.date===s.date);
      for(let i=0;i<s.results.length;i++){
        const r=s.results[i],key=s.keys[i];
        if(r.key!==key||!['saved','skipped'].includes(r.status))return null;
        if(r.status==='saved'){
          const n=B.normalize(key,r.value,r.unit,r.method),m=row?.measurementMeta?.[key];
          if(!m||row[key]!==n.value||m.original!==n.original||m.unit!==n.unit||m.method!==n.method)return null;
        }
      }
      const units={};
      for(const key of s.keys){const u=s.units?.[key];if(!B.fields[key].slice(1,3).filter(Boolean).includes(u))return null;units[key]=u;}
      let pending=null;
      if(['confirming','saving'].includes(s.phase)){
        const p=s.pending,key=current(s);
        if(!p||p.key!==key||!Number.isSafeInteger(p.token)||p.token!==s.sequence)return null;
        const n=B.normalize(key,p.value,p.unit,p.method);pending={key,value:n.original,unit:n.unit,method:n.method,token:p.token};
      }
      return {...restored,units,cursor:s.cursor,phase:s.phase==='saving'?'confirming':s.phase,pending,results:s.results.map(r=>r.status==='skipped'?{key:r.key,status:r.status}:{key:r.key,status:r.status,value:r.value,unit:r.unit,method:r.method}),sequence:s.sequence};
    }catch{return null;}
  }
  function requirePhase(s,phase){if(s.phase!==phase)throw Error('Measurement session is not ready for this action');}
  function draft(s,value,unit,method='unspecified') {
    requirePhase(s,'asking');const key=current(s);if(!key)throw Error('No remaining measurement');
    const n=parseReading(key,value,unit||s.units[key],method);
    return {...s,phase:'confirming',sequence:s.sequence+1,pending:{key,value:n.original,unit:n.unit,method:n.method,token:s.sequence+1}};
  }
  function cancel(s){requirePhase(s,'confirming');return {...s,phase:'asking',pending:null};}
  function advance(s,result){const cursor=s.cursor+1;return {...s,cursor,phase:cursor===s.keys.length?'finished':'asking',pending:null,results:[...s.results,result]};}
  function skip(s){requirePhase(s,'asking');return advance(s,{key:current(s),status:'skipped'});}
  function pause(s){requirePhase(s,'asking');return {...s,phase:'paused'};}
  function resume(s){requirePhase(s,'paused');return {...s,phase:'asking'};}
  function finish(s){if(!['asking','paused','confirming'].includes(s.phase))throw Error('Cannot finish during a save');return {...s,phase:'finished',pending:null};}
  function beginSave(s){requirePhase(s,'confirming');return {...s,phase:'saving'};}
  // Call only after the shared storage transaction returns, never when speech recognition completes.
  function completeSave(s,token,saved){requirePhase(s,'saving');if(token!==s.pending.token)throw Error('Stale measurement save');if(saved!==true)return {...s,phase:'confirming'};const {key,value,unit,method}=s.pending;return advance(s,{key,value,unit,method,status:'saved'});}
  function writeRequest(s){requirePhase(s,'saving');const {key,value,unit,method,token}=s.pending;return {date:s.date,entries:{[key]:{value,unit,method}},token};}
  function addFields(s,keys,settings={}){requirePhase(s,'asking');const all=[...s.keys,...keys];if(!keys.length||all.length!==new Set(all).size||keys.some(k=>!has(B.fields,k)))throw Error('Choose new distinct fields');return {...s,keys:all,units:{...s.units,...Object.fromEntries(keys.map(k=>[k,B.displayUnit(k,settings)]))}};}
  function undoLast(s){if(!['asking','finished','paused'].includes(s.phase)||s.results.at(-1)?.status!=='saved')throw Error('No last saved measurement to undo');return {...s,cursor:s.cursor-1,phase:'asking',pending:null,results:s.results.slice(0,-1)};}
  const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const label=k=>escape(B.fields[k][0]);
  const methods=k=>k==='weight'?['unspecified','scale','clinical','estimate']:k==='bodyFatPct'?['unspecified','bia','caliper','clinical','estimate']:['unspecified','tape','clinical','estimate'];
  const methodLabels={unspecified:'Not specified',scale:'Scale',clinical:'Clinical measurement',estimate:'Personal estimate',bia:'Body composition scale (BIA)',caliper:'Calipers',tape:'Tape measure'};
  const button=(act,name,primary=false)=>`<button type="button" class="btn ${primary?'pri':'sm'}" data-ms="${act}">${name}</button>`;
  // Order arrows: the name stays for screen readers and voice control, the button shows a compact arrow.
  const arrow=(act,name,up)=>`<button type="button" class="btn sm ms-move" data-ms="${act}" aria-label="${name}" title="${name}"><span aria-hidden="true">${up?'↑':'↓'}</span></button>`;
  function createController({today,settings,records,save,undo,canEdit=()=>true,storage=null,presets=null}){
    let state=null,host=null,selected=['waist','chest','neck'],entry='',unit='',method='unspecified',extra='',error='',notice='',receipt=null,busy=false;
    let selectedDate=today(),persistError=false;
    try {const saved=templateKeys(JSON.parse(presets?.getItem('beyondrep.measurement.fields.v1')||'null'));if(saved)selected=saved;}catch{}
    try {const cp=JSON.parse(storage?.getItem('beyondrep.measurement.checkpoint.v1')||'null');if(cp){state=recoverCheckpoint(cp,today(),records());if(state){selectedDate=state.date;notice=cp.state.phase==='saving'?'A save was interrupted. Review your history and confirm the reading again if appropriate.':'Check-in restored. Saved readings remain in your history.';resetInput();if(state.phase==='confirming'){entry=String(state.pending.value);unit=state.pending.unit;method=state.pending.method;}}else{notice='Your prior check-in could not be resumed safely. Review your saved measurements before starting again.';storage?.removeItem('beyondrep.measurement.checkpoint.v1');}}}catch{}
    function checkpoint(){if(!storage)return;try{if(state&&state.phase!=='finished')storage.setItem('beyondrep.measurement.checkpoint.v1',JSON.stringify({version:1,state}));else storage.removeItem('beyondrep.measurement.checkpoint.v1');persistError=false;}catch{persistError=true;}}
    function resetInput(){entry='';unit=state&&current(state)?state.units[current(state)]:'';method='unspecified';extra='';}
    function draw(){
      checkpoint();
      if(!host?.isConnected)return;
      const key=state&&current(state),phase=state?.phase;
      const message=`<div role="status" class="small">${escape(notice)}${persistError?' Check-in recovery is unavailable on this device. Saved measurements are unaffected.':''}</div>${error?`<p role="alert" class="small">${escape(error)}</p>`:''}`;
      let content='';
      if(!state){content=`<p class="small mute">Choose your fields. No microphone or AI needed. Weight and body fat are optional.</p><label class="f">Check-in date<input type="date" id="msDate" value="${escape(selectedDate)}" max="${escape(today())}"></label><div class="grid2">${Object.keys(B.fields).filter(k=>k!=='arm').map(k=>`<label class="row"><input type="checkbox" data-ms-field="${k}" ${selected.includes(k)?'checked':''}> ${label(k)}</label>`).join('')}</div><div class="list" aria-label="Measurement order">${selected.map((k,i)=>`<div class="li"><span class="grow">${i+1}. ${label(k)}</span><span class="ms-moves">${i?arrow('up_'+k,'Move '+label(k)+' up',true):''}${i<selected.length-1?arrow('down_'+k,'Move '+label(k)+' down',false):''}</span></div>`).join('')}</div><div class="row wrap">${button('remember','Save field selection')}${button('start','Start measurements',true)}</div>`;}
      else if(phase==='finished'){content=`<p class="small">Check-in finished. Only confirmed, saved readings are in your history.</p>${button('reset','New check-in')}`;}
      else if(phase==='paused'){content=`<p class="small">Paused — take your time. Saved measurements are kept.</p><div class="row wrap">${button('resume','Resume',true)}${button('finish','Finish')}</div>`;}
      else if(phase==='confirming'||phase==='saving'){
        const p=state.pending,old=records().find(r=>r.date===state.date);
        content=`<p>${label(p.key)}: <b>${escape(p.value)} ${escape(p.unit)}</b></p>${old?.[p.key]!=null?'<p class="small mute">Confirming replaces the existing reading for this field on the selected date.</p>':''}<p class="small">${phase==='saving'?'Saving…':'Not saved yet. Confirm this reading.'}</p>${phase==='saving'?'':`<div class="row wrap">${button('save','Confirm &amp; save',true)}${button('cancel','Change reading')}${button('finish','Finish without saving')}</div>`}`;
      }else{
        const options=B.fields[key].slice(1,3).filter(Boolean),remaining=Object.keys(B.fields).filter(k=>k!=='arm'&&!state.keys.includes(k));
        content=`<p class="small mute">Measurement ${state.cursor+1} of ${state.keys.length} · ${escape(state.date)}</p><h3>What is your ${label(key).toLowerCase()} measurement?</h3><label class="f">Value<input id="msValue" inputmode="decimal" autocomplete="off" value="${escape(entry)}"></label><div class="grid2"><label class="f">Unit<select id="msUnit">${options.map(u=>`<option ${u===unit?'selected':''}>${escape(u)}</option>`).join('')}</select></label><label class="f">Method<select id="msMethod">${methods(key).map(m=>`<option value="${m}" ${m===method?'selected':''}>${methodLabels[m]}</option>`).join('')}</select></label></div><div class="row wrap">${button('review','Review reading',true)}${button('skip','Skip')}${button('pause','Pause')}${button('finish','Finish')}</div>${remaining.length?`<label class="f">Add a field for this check-in<select id="msExtra"><option value="">Choose a field</option>${remaining.map(k=>`<option value="${k}" ${k===extra?'selected':''}>${label(k)}</option>`).join('')}</select></label>${button('add','Add selected field')}`:''}`;
      }
      const history=state?.results.length?`<div class="list" aria-label="Check-in results">${state.results.map(r=>`<div class="li"><span>${label(r.key)}</span><span>${r.status==='saved'?escape(r.value)+' '+escape(r.unit)+' · saved':'Skipped'}</span></div>`).join('')}</div>`:'';
      const undoButton=receipt&&['asking','paused','finished'].includes(phase)&&state.results.at(-1)?.status==='saved'?button('undo','Undo last saved reading'):'';
      host.innerHTML=`<section class="card stack" aria-label="Guided measurements"><h2>Guided measurements</h2>${message}${content}${history}${undoButton}</section>`;
    }
    function changed(e){const t=e.target;if(t.dataset.msField){const k=t.dataset.msField;selected=t.checked?[...selected.filter(v=>v!==k),k]:selected.filter(v=>v!==k);if(e.type==='change')draw();}if(t.id==='msDate')selectedDate=t.value;if(t.id==='msValue')entry=t.value;if(t.id==='msUnit')unit=t.value;if(t.id==='msMethod')method=t.value;if(t.id==='msExtra')extra=t.value;}
    async function click(e){
      const action=e.target.closest('[data-ms]')?.dataset.ms;if(!action||busy||!canEdit())return;
      error='';notice='';
      try{
        if(action==='start'){state=create(selected,selectedDate,today(),settings());receipt=null;resetInput();}
        else if(action==='remember'){if(!templateKeys(selected))throw Error('Choose at least one measurement');if(!presets)throw Error('Saving selections is unavailable');presets.setItem('beyondrep.measurement.fields.v1',JSON.stringify(selected));notice='Field selection saved on this device.';}
        else if(action.startsWith('up_')||action.startsWith('down_')){if(state)throw Error('Order can only be changed before starting');const up=action.startsWith('up_'),k=action.slice(up?3:5),i=selected.indexOf(k),j=i+(up?-1:1);if(i>=0&&j>=0&&j<selected.length){[selected[i],selected[j]]=[selected[j],selected[i]];notice=`${B.fields[k][0]} moved to number ${j+1}.`;}}
        else if(action==='review')state=draft(state,entry,unit,method);
        else if(action==='cancel')state=cancel(state);
        else if(action==='skip'){state=skip(state);receipt=null;resetInput();}
        else if(action==='pause')state=pause(state);
        else if(action==='resume')state=resume(state);
        else if(action==='finish'){state=finish(state);resetInput();}
        else if(action==='reset'){state=null;receipt=null;resetInput();}
        else if(action==='add'){state=addFields(state,[extra],settings());extra='';}
        else if(action==='save'){
          state=beginSave(state);const req=writeRequest(state);busy=true;draw();let saved=null;
          try{saved=await save(req);}catch{saved=null;}
          state=completeSave(state,req.token,!!saved);busy=false;
          if(saved){receipt=saved;const r=state.results.at(-1);notice=`${B.fields[r.key][0]}, ${r.value} ${r.unit}, saved.`;resetInput();}
          else error='Reading not saved. Review the reading and try again.';
        }else if(action==='undo'&&receipt){
          busy=true;let undone=false;try{undone=await undo(receipt);}catch{}busy=false;
          if(undone){state=undoLast(state);receipt=null;notice='Last reading undone.';resetInput();}else error='Could not undo. Your saved reading has not changed.';
        }
      }catch(err){error=err.message||'Could not complete that action.';busy=false;}
      draw();
    }
    function mount(element){
      if(host!==element){
        if(host){host.removeEventListener('input',changed);host.removeEventListener('change',changed);host.removeEventListener('click',click);}
        host=element;host.addEventListener('input',changed);host.addEventListener('change',changed);host.addEventListener('click',click);
      }
      draw();
    }
    return {mount,getState:()=>state};
  }
  const api={create,current,parseReading,templateKeys,recoverCheckpoint,draft,cancel,skip,pause,resume,finish,beginSave,completeSave,writeRequest,addFields,undoLast,createController};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.RWMeasurementSession=api;
})(typeof window==='undefined'?globalThis:window);
