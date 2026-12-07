'use strict';
// Provider call IDs come only from an authenticated server response, never the client.
const HOST='https://api.openai.com';
const ID=/^rtc_[A-Za-z0-9_-]{1,160}$/;
function callIdFromLocation(location){
  if(typeof location!=='string'||location.length>240)return null;
  return /^(?:https:\/\/api\.openai\.com)?\/v1\/realtime\/calls\/(rtc_[A-Za-z0-9_-]{1,160})$/.exec(location)?.[1]??null;
}
function monitoringURL(id){
  if(typeof id!=='string'||!ID.test(id))throw Error('Invalid provider voice call ID.');
  return 'wss://api.openai.com/v1/realtime?call_id='+encodeURIComponent(id);
}
async function hangupCoachCall(provider,id,request=fetch){
  if(provider?.name!=='openai'||typeof provider.key!=='string'||!provider.key||typeof id!=='string'||!ID.test(id))
    throw Error('Invalid provider voice call scope.');
  try{
    const response=await request(HOST+'/v1/realtime/calls/'+encodeURIComponent(id)+'/hangup',{
      method:'POST',headers:{Authorization:'Bearer '+provider.key},redirect:'error',signal:AbortSignal.timeout(8000)
    });
    return response.ok?{status:'ended'}:response.status===404?{status:'not_found'}:{status:'unknown'};
  }catch{return {status:'unknown'};}
}
module.exports={callIdFromLocation,monitoringURL,hangupCoachCall};
