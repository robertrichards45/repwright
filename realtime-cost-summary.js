'use strict';
// Owner-side projection only. No HTTP route or identity resolver is provided here.
const safe=/^[A-Za-z0-9_.:-]{1,160}$/;
const scopes=new Set(['realtime-response','isolated-benchmark-voice','unattributed-feature']);
function summarizeReceipts(rows,owners,features){
  if(!Array.isArray(rows)||rows.length>100000||!(owners instanceof Map)||(features!==undefined&&!(features instanceof Map)))throw Error('Bounded trusted records required.');
  const groups={model:new Map(),feature:new Map(),customer:new Map(),session:new Map()},seen=new Map();
  const blank=()=>({responses:0,unknownCosts:0,estimatedNanos:0});
  const total=blank();
  const add=(counts,cost)=>{
    counts.responses++;
    if(cost===null)counts.unknownCosts++;
    else{
      counts.estimatedNanos+=cost;
      if(!Number.isSafeInteger(counts.estimatedNanos))throw Error('Cost total exceeds billing precision.');
    }
  };
  const result=b=>({...b,estimatedUsd:b.estimatedNanos/1e9,complete:b.unknownCosts===0});
  for(const row of rows){
    if(row?.version!==1||![row.session,row.response,row.model].every(x=>typeof x==='string'&&safe.test(x))||
       !(row.estimatedNanos===null||Number.isSafeInteger(row.estimatedNanos)&&row.estimatedNanos>=0))throw Error('Invalid trusted receipt.');
    const feature=features?(features.get(row.session)??'unattributed-feature'):'realtime-response';
    if(!scopes.has(feature))throw Error('Invalid trusted voice feature.');
    const customer=feature==='isolated-benchmark-voice'?'benchmark-operator':(owners.get(row.session)??'unattributed');
    if(typeof customer!=='string'||!safe.test(customer))throw Error('Invalid pseudonymous customer scope.');
    const key=JSON.stringify([row.session,row.response]),entry=JSON.stringify([row.model,feature,customer,row.estimatedNanos]);
    if(seen.has(key)){
      if(seen.get(key)!==entry)throw Error('Conflicting receipt metadata.');
      continue;
    }
    seen.set(key,entry);
    add(total,row.estimatedNanos);
    for(const [dimension,value] of Object.entries({model:row.model,feature,customer,session:row.session})){
      const group=groups[dimension];
      if(!group.has(value))group.set(value,blank());
      add(group.get(value),row.estimatedNanos);
    }
  }
  return {basis:'estimated from provider receipts; not reconciled to an invoice',total:result(total),
    dimensions:Object.fromEntries(Object.entries(groups).map(([dim,g])=>[dim,[...g].map(([id,b])=>({id,...result(b)}))]))};
}
module.exports={summarizeReceipts};
