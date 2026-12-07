'use strict';
const {randomUUID}=require('node:crypto');
const {ProviderError}=require('./ai-provider');
const {createRealtimeObserver}=require('./realtime-observer');
const {startCoachCall}=require('./live-coach');
const {monitoringURL,hangupCoachCall}=require('./realtime-provider-control');

function connectProvider(url, options){return new WebSocket(url,options);}

// Observation lane, not spend enforcement. Only receives provider-authenticated events.
// Keep credentials and provider call IDs within the server. Do not parse customer audio.
function createRealtimeMonitor({
  store,provider,connect=connectProvider,create=startCoachCall,end=hangupCoachCall,
  now=Date.now,id=randomUUID,timer=setTimeout,cancel=clearTimeout,
  connectMs=4000,absoluteMs=12*60000,idleMs=90000,maxSessions=12,warn=()=>{},
}={}){
  if(!store||typeof store.begin!=='function'||typeof store.finish!=='function'||typeof store.record!=='function'||
      provider?.name!=='openai'||typeof provider.key!=='string'||!provider.key||
      !Number.isInteger(maxSessions)||maxSessions<1||maxSessions>100||
      !Number.isInteger(connectMs)||connectMs<1||connectMs>30000||
      !Number.isInteger(absoluteMs)||absoluteMs<connectMs||absoluteMs>15*60000||
      !Number.isInteger(idleMs)||idleMs<1||idleMs>absoluteMs)
    throw Error('An explicit private Realtime observer is required.');
  let active=0,closed=false;
  const sessions=new Set();
  async function start(body,{signal}={}){
    if(closed||signal?.aborted)throw new ProviderError('Live Coach is unavailable.',503);
    if(active>=maxSessions)throw new ProviderError('Live Coach is busy. Try again shortly.',429);
    active++;
    let observer,socket,call,session,deadline,idleDeadline,handshake,finished,opened=false,persisted=false;
    let uncertain=false;
    const pending=new Set();
    let abortStartup=()=>{};
    const job={stop};
    sessions.add(job);
    const aborted=()=>{uncertain=true;abortStartup();void stop('unconfirmed',true);};
    if(signal)signal.addEventListener('abort',aborted,{once:true});
    function stop(status,requestHangup=false){
      if(finished)return finished;
      finished=Promise.resolve().then(async()=>{
        cancel(deadline);cancel(idleDeadline);cancel(handshake);
        if(signal)signal.removeEventListener('abort',aborted);
        // Keep reading during the termination attempt. Any missing terminal usage remains unknown.
        let result;
        if(requestHangup&&call){try{result=await end(provider,call);}catch{}}
        const terminal=status==='provider-ended'&&result?.status==='ended'&&!uncertain;
        try{socket?.close();}catch{}
        if(observer){
          try{
            const summary=await observer.finish({providerEnded:terminal,completeCapture:false});
            if(summary.unknownReceipts>0)uncertain=true;
          }catch{uncertain=true;}
        }
        if(persisted){try{await store.finish({session,status:terminal&&!uncertain?'provider-ended':status==='failed'?'failed':'unconfirmed',at:now()});}
          catch{warn('Voice metering could not store closure.');}}
      }).finally(()=>{active--;sessions.delete(job);});
      return finished;
    }
    function noteActivity(){
      if(!opened||finished)return;
      cancel(idleDeadline);
      idleDeadline=timer(()=>{void stop('provider-ended',true);},idleMs);
      idleDeadline?.unref?.();
    }
    async function observe({id:callId,model}){
      call=callId;
      if(signal?.aborted||finished){
        // A call can arrive after the browser left; release it server-side even if cleanup ran before its ID arrived.
        try{await end(provider,call);}catch{}
        throw new ProviderError('Live Coach setup was cancelled.',503);
      }
      session=id();
      await store.begin({session,model,actor:null,at:now()}); // legacy passcode is not a customer identity
      persisted=true;
      observer=createRealtimeObserver({session,model,onReceipt:row=>store.record(row,now()),onActivity:noteActivity});
      if(signal?.aborted||closed||finished){
        // stop may have started before the database write completed.
        await store.finish({session,status:'unconfirmed',at:now()});
        if(!finished)await stop('unconfirmed',true);
        throw new ProviderError('Live Coach setup was cancelled.',503);
      }
      try{
        socket=connect(monitoringURL(callId),{headers:{Authorization:'Bearer '+provider.key},redirect:'error'});
      }catch{throw new ProviderError('Live Coach metering could not connect.',503);}
      await new Promise((resolve,reject)=>{
        let settled=false;
        const fail=()=>{
          if(finished&&settled)return;
          uncertain=true;
          if(!settled){settled=true;cancel(handshake);reject(new ProviderError('Live Coach metering could not connect.',503));}
          else if(!finished)void stop('unconfirmed',true);
        };
        abortStartup=fail;
        handshake=timer(fail,connectMs);handshake?.unref?.();
        socket.addEventListener('error',fail);
        socket.addEventListener('close',fail);
        socket.addEventListener('open',()=>{
          if(settled||finished||signal?.aborted)return fail();
          opened=true;settled=true;cancel(handshake);
          resolve();
        });
        socket.addEventListener('message',event=>{
          // Do not leave observation running if the sink cannot keep up or store authoritative receipts.
          if(pending.size>=64){uncertain=true;void stop('unconfirmed',true);return;}
          const work=observer.consume(event.data);
          pending.add(work);
          void work.then(out=>{
            if(['sink_unavailable','conflicting_receipt','invalid','capacity'].includes(out.status)){
              uncertain=true;void stop('unconfirmed',true);
            }
          },()=>{uncertain=true;void stop('unconfirmed',true);}).finally(()=>pending.delete(work));
        });
      });
      if(finished||signal?.aborted)throw new ProviderError('Live Coach setup was cancelled.',503);
      deadline=timer(()=>{void stop('provider-ended',true);},absoluteMs);deadline?.unref?.();
      noteActivity();
    }
    try{
      const answer=await create(provider,body,undefined,{onProviderCall:observe});
      if(!opened||finished||signal?.aborted)throw new ProviderError('Live Coach metering is unavailable.',503);
      return answer;
    }catch(e){
      await stop('failed',true);throw e;
    }
  }
  return {start,active:()=>active,async close(){
    closed=true;
    await Promise.all([...sessions].map(s=>s.stop('unconfirmed',true)));
  }};
}
module.exports={createRealtimeMonitor};
