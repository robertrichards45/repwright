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
  function requirePhase(s,phase){if(s.phase!==phase)throw Error('Measurement session is not ready for this action');}
  function draft(s,value,unit,method='unspecified') {
    requirePhase(s,'asking');const key=current(s);if(!key)throw Error('No remaining measurement');
    const n=B.normalize(key,value,unit||s.units[key],method);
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
  function createController({today,settings,records,save,undo,canEdit=()=>true}){
    let state=null,host=null,selected=['waist','chest','neck'],entry='',unit='',method='unspecified',extra='',error='',notice='',receipt=null,busy=false;
    function resetInput(){entry='';unit=state&&current(state)?state.units[current(state)]:'';method='unspecified';extra='';}
    function draw(){
      if(!host?.isConnected)return;
      const key=state&&current(state),phase=state?.phase;
      const message=`<div role="status" class="small">${escape(notice)}</div>${error?`<p role="alert" class="small">${escape(error)}</p>`:''}`;
      let content='';
      if(!state){content=`<p class="small mute">Choose today's fields. No microphone or AI needed. Weight and body fat are optional.</p><div class="grid2">${Object.keys(B.fields).filter(k=>k!=='arm').map(k=>`<label class="row"><input type="checkbox" data-ms-field="${k}" ${selected.includes(k)?'checked':''}> ${label(k)}</label>`).join('')}</div>${button('start','Start measurements',true)}`;}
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
    function changed(e){const t=e.target;if(t.dataset.msField){const k=t.dataset.msField;selected=t.checked?[...selected.filter(v=>v!==k),k]:selected.filter(v=>v!==k);}if(t.id==='msValue')entry=t.value;if(t.id==='msUnit')unit=t.value;if(t.id==='msMethod')method=t.value;if(t.id==='msExtra')extra=t.value;}
    async function click(e){
      const action=e.target.closest('[data-ms]')?.dataset.ms;if(!action||busy||!canEdit())return;
      error='';notice='';
      try{
        if(action==='start'){state=create(selected,today(),today(),settings());receipt=null;resetInput();}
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
    function mount(element){if(host!==element){host=element;host.addEventListener('input',changed);host.addEventListener('change',changed);host.addEventListener('click',click);}draw();}
    return {mount,getState:()=>state};
  }
  const api={create,current,draft,cancel,skip,pause,resume,finish,beginSave,completeSave,writeRequest,addFields,undoLast,createController};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.RWMeasurementSession=api;
})(typeof window==='undefined'?globalThis:window);
