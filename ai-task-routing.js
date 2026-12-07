'use strict';
// A staged quality/cost policy; the deployed default stays on the configured model.
// Only server-labelled tasks are considered, never a model or tier supplied in the request body.
const light='gpt-4.1-mini',planning='gpt-5-mini';
function createAiRouting(env={}){
  const mode=String(env.RW_AI_TEXT_ROUTING??'off').trim().toLowerCase();
  const enabled=mode==='balanced-preview';
  return {invalid:mode!=='off'&&!enabled,enabled,
    forTask(provider,feature,options){
      if(!enabled||provider?.name!=='openai')return {provider,options,tier:'baseline'};
      if(feature==='training-plan')return {provider:{...provider,model:planning,reasoningEffort:'low'},options,tier:'planning'};
      if(feature==='dialogue'&&isStandaloneConceptQuestion(options?.messages)){
        return {provider:{...provider,model:light},options:{...options,messages:compactDialogue(options.messages)},tier:'conversation'};
      }
      // Screenshots, vision and arbitrary structured calls retain their exact current quality path.
      return {provider,options,tier:'baseline'};
    },
  };
}
const plainConcept='(?:rpe|rir|amrap|emom|deload(?: week)?|working set|warm[ -]up set|progressive overload)';
const directDefinition=new RegExp('^(?:(?:what is|what[’\']s|define|explain) (?:an? )?'+plainConcept+
  '|what does '+plainConcept+' (?:mean|stand for))[?.!]?$','i');
function isStandaloneConceptQuestion(messages){
  const last=Array.isArray(messages)?messages.at(-1):null;
  if(last?.role!=='user'||typeof last.content!=='string'||last.content.length>100)return false;
  // Unknown, multi-part, context-dependent, personal and safety-related questions keep the baseline.
  // Do not ask a second paid model to decide which model to use.
  return directDefinition.test(last.content.trim());
}
function compactDialogue(messages){
  if(!Array.isArray(messages)||messages.length<3)return messages;
  // Keep at least the eight most recent messages and all of them if reasonably small.
  // Drop whole *older exchanges*, never the newest user text or one side of its exchange.
  const preferred=16000,maxMessages=10,count=m=>Buffer.byteLength(typeof m?.content==='string'?m.content:'','utf8');
  let selected=messages,bytes=messages.reduce((n,m)=>n+count(m),0);
  while(selected.length>8&&(bytes>preferred||selected.length>maxMessages)){
    let cutoff=selected.findIndex((m,i)=>i>0&&m?.role==='user');
    if(cutoff===-1||selected.length-cutoff<8)break;
    bytes-=selected.slice(0,cutoff).reduce((n,m)=>n+count(m),0);
    selected=selected.slice(cutoff);
  }
  return selected;
}
module.exports={createAiRouting,compactDialogue,isStandaloneConceptQuestion};
