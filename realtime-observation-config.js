'use strict';
const {openRealtimeMeterStore}=require('./realtime-meter-store');
const {createRealtimeMonitor}=require('./realtime-monitor');
const {createOwnerVoiceReport}=require('./realtime-owner-report');
const {createPrivateCostReport}=require('./ai-cost-report-reader');
const {createGovernedVoiceStaging}=require('./governed-voice-staging');
function configureRealtimeObservation(env,{provider,publicDir,passcode,warn=()=>{}}={}){
  const selected=String(env.RW_REALTIME_OBSERVATION??'off').trim().toLowerCase();
  // "blocked" is a deliberate Live Coach kill switch; it is not a wallet-wide cap.
  const stagingOnly=selected==='staging';
  if(selected==='off')return {mode:'off'};
  if(selected==='blocked')return {mode:'blocked'};
  if(!['observe','staging'].includes(selected)||provider?.name!=='openai'||typeof WebSocket!=='function'){
    warn('Live Coach is blocked because its observation configuration is invalid.');
    return {mode:'blocked',stagingOnly};
  }
  let store;
  try{
    store=openRealtimeMeterStore(env.RW_REALTIME_METER_DIRECTORY,{publicDir});
    const monitor=selected==='observe'?createRealtimeMonitor({store,provider,warn}):null;
    const readHttpCosts=env.RW_AI_RATE_CATALOG_FILE&&env.RW_USAGE_LEDGER_FILE?range=>createPrivateCostReport({
      ledgerFile:env.RW_USAGE_LEDGER_FILE,catalogFile:env.RW_AI_RATE_CATALOG_FILE,
      privateDir:env.RW_REALTIME_METER_DIRECTORY,publicDir,...range
    }):undefined;
    let staging;
    try{if(selected==='staging')staging=createGovernedVoiceStaging(env,{store,provider,passcode});}
    catch{warn('The isolated voice budget test is disabled because its explicit configuration is invalid.');}
    const owner=createOwnerVoiceReport({store,ownerToken:env.RW_REALTIME_OWNER_REPORT_TOKEN,appPasscode:passcode,readHttpCosts,readBenchmarkBudget:staging?.budget});
    if(env.RW_REALTIME_OWNER_REPORT_TOKEN&&!owner)warn('Live Coach owner report is disabled due to its configuration.');
    return {mode:selected==='observe'?'observe':'blocked',stagingOnly,monitor,owner,staging,close:async()=>{await monitor?.close();await store.close();}};
  }catch{
    if(store)void store.close().catch(()=>{});
    warn('Live Coach is blocked because its private observer could not start.');
    return {mode:'blocked',stagingOnly};
  }
}
module.exports={configureRealtimeObservation};
