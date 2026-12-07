'use strict';
const {createHash}=require('node:crypto');
const script=String.raw
`(() => {
  const el=id=>document.getElementById(id);
  const form=el('lookup'), result=el('result'), notice=el('notice'), secret=el('secret');
  const utc=new Date().toISOString().slice(0,10);
  el('from').value=utc;
  el('through').value=utc;
  const currency=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:6});
  const add=(parent,tag,value)=>{const item=document.createElement(tag);item.textContent=String(value);parent.append(item);return item;};
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    result.replaceChildren();notice.textContent='Loading private report…';
    const button=el('load');
    const token=secret.value;
    secret.value='';
    button.disabled=true;
    try{
      const r=await fetch('/api/owner/voice-cost',{method:'POST',cache:'no-store',credentials:'omit',
        headers:{authorization:'Bearer '+token,'content-type':'application/json'},
        body:JSON.stringify({from:el('from').value,through:el('through').value})});
      if(!r.ok){
        notice.textContent=r.status===403?'Owner credential rejected.':r.status===400?'Choose a valid UTC range of up to 31 days.':'Report unavailable.';
        return;
      }
      const p=await r.json();
      notice.textContent=p.from+' through '+p.through+' (UTC)';
      add(result,'h2','Observed voice usage');
      add(result,'p',currency.format(p.total.estimatedUsd)+' estimated on '+p.total.responses+' recorded provider responses. Unknown costs: '+p.total.unknownCosts+'.');
      add(result,'p','Not invoice-verified. Missing response costs or sessions are not counted as zero. This report does not enforce a spending cap.');
      const c=p.receiptCoverage;
      add(result,'p','Observing or interrupted sessions: '+(c.observing+c.unconfirmed+c.failed)+'. Sessions with no receipts in range: '+c.sessionsWithoutReceipts+'.');
      if(c.truncated)add(result,'p','Only part of this date range fits the report. Narrow the dates.');
      const b=p.benchmarkBudget;
      if(b){
        add(result,'h3','Isolated benchmark budget');
        if(b.unavailable)add(result,'p','Benchmark budget status is unavailable.');
        else{
          add(result,'p',b.paused?'Benchmark paused.':'Benchmark configured. This cap does not include normal app traffic.');
          const periods=Object.entries(b.limits);
          if(b.campaign){
            periods.push(['Overall benchmark',b.campaign]);
            add(result,'p',b.campaign.admissions.used+' of '+b.campaign.admissions.limit+' benchmark attempts reserved.');
          }
          for(const [period,w] of periods){
            add(result,'p',period+' cap '+currency.format(w.capMicros/1e6)+' · '+currency.format(w.heldMicros/1e6)+' held · '+currency.format(w.observedMicros/1e6)+' observed'+(w.atLimit?' · limit reached':w.approaching?' · nearing limit':'')+'.');
          }
          if(b.funding){
            add(result,'p',currency.format(b.headroomMicros/1e6)+' remains for a new test after active holds, across all applicable periods.');
            const meanings={'fundable-at-check':'room at last check','paused':'paused','rate-card-expired':'rate review needed',
              'active-at-check':'another test active at last check','attempt-limit':'attempt limit reached','insufficient-room':'not enough room for a new hold'};
            for(const [lane,f] of Object.entries(b.funding)){
              add(result,'p',lane+' ('+f.model+'): '+(meanings[f.status]||'status unavailable')+'. Conservative hold: '+currency.format(f.holdMicros/1e6)+'; not an expected charge.');
            }
          }
        }
      }
      const h=p.httpUsage;
      add(result,'h3','Other AI requests');
      if(h.status==='observed-text-estimates'){
        add(result,'p',currency.format(h.total.estimatedUsd)+' observed text-token estimates; '+h.total.unknownRequests+' requests lack a supported cost. Voice handshakes here are not voice replies.');
        const list=add(result,'ul','');
        for(const item of h.groups)add(list,'li',item.feature+' · '+(item.model||'model unknown')+' · '+currency.format(item.estimatedUsd)+' estimated · '+item.unknownRequests+' unknown');
      }else add(result,'p',h.status==='unavailable'?'The private HTTP ledger could not be read.':'The private HTTP ledger is not configured.');
      for(const [key,label] of Object.entries({model:'By model',feature:'By feature',customer:'By customer',session:'By session'})){
        add(result,'h3',label);
        const list=add(result,'ul','');
        for(const item of p.dimensions[key]){
          add(list,'li',item.id+' · '+currency.format(item.estimatedUsd)+' estimated · '+item.responses+' responses · '+item.unknownCosts+' unknown');
        }
        if(!list.children.length)add(list,'li','No recorded receipts in this date range.');
      }
    }catch{notice.textContent='Unable to load the private report.';}
    finally{button.disabled=false;}
  });
})();`;
const hash=createHash('sha256').update(script).digest('base64');
const headers=Object.freeze({
  'Cache-Control':'no-store','Pragma':'no-cache','X-Robots-Tag':'noindex, nofollow',
  'Content-Security-Policy':"default-src 'none'; script-src 'sha256-"+hash+"'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
});
const page='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>BeyondRep private voice cost</title>'+
  '<style>body{font:1rem/1.5 system-ui,sans-serif;max-width:44rem;margin:auto;padding:1rem;color:#18181b}label{display:block;margin:.6rem 0}input,button{font:inherit;min-height:44px;max-width:100%;box-sizing:border-box}li{overflow-wrap:anywhere}fieldset{min-width:0}summary{cursor:pointer}</style></head>'+
  '<body><main><h1>BeyondRep private voice cost</h1><p>Owner access only. The credential is used for this request and is not saved here.</p>'+
  '<form id="lookup"><fieldset><legend>Report range</legend><label>From UTC <input id="from" required type="date"></label><label>Through UTC <input id="through" required type="date"></label>'+
  '<label>Owner report credential <input id="secret" required type="password" autocomplete="off" maxlength="128"></label><button id="load">Load report</button></fieldset></form>'+
  '<p id="notice" role="status"></p><section id="result" aria-label="Voice cost results"></section></main><script>'+script+'</script></body></html>';
module.exports={page,headers};
