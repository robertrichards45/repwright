"use strict";
// The command prints a verifier. It cannot start a paid test or read credentials locally.
// Only fictitious fixtures are sent. Interactive state and audio checks are separate.
const fs=require("node:fs");
const cases=require("../test/coach-review-cases.json");
const {coachingPrinciples,coachingReview}=require("../public/coach-proactive");
const capabilities=require("../public/coach-capabilities");
const groups=[["beginner","meet","food"],["knee","shift","stall"],["return","runner","gyms"],
  ["goals","urgent"],["help","checkin"],["minor","pregnancy","risk"],["vague","memory","quiet"],["runreview","half"]];
const voice=["beginner","meet","stall","gyms","urgent"];
function instructions(baseline=false) {
  const app=fs.readFileSync(require.resolve("../public/app.js"),"utf8");
  const talk=app.split("const COACH_TALK = `")[1].split("`;")[0];
  const intro=app.split('const intro = `You are ${name === "Coach"')[1].split("a practical fitness coach.")[1].split("The athlete logs")[0];
  if(!intro||intro.length>2000||!talk.includes("Opinion first"))throw Error("Check current Coach instructions");
  return ["You are BeyondRep Coach, a practical fitness coach."+intro+"The athlete logs weights in pounds. Never diagnose injuries.",
    talk,...Object.values(coachingPrinciples),...baseline?[]:[...Object.values(coachingReview),capabilities.prompt()]].join("\n");
}
async function replay(batch,system,send,log){
  let calls=0,errors=0;
  for(const {id,profile,turns} of batch){
    const messages=[];
    for(const content of turns){
      messages.push({role:"user",content});
      const body=JSON.stringify({task:"coach",messages,system:system+"\nSynthetic training log & profile: "+profile});
      if(new TextEncoder().encode(body).length>16000||++calls>7)throw Error("outside test budget");
      const res=await send(body);
      if(!res.ok){
        errors++;
        const e=await res.json().catch(()=>({}));
        log([id,calls,"HTTP "+res.status+" "+(e?.error?.includes("complete answer")?"incomplete":"unavailable")]);
        if([401,403,429,402].includes(res.status))throw Error("stop");
        break;
      }
      const answer=(await res.json()).text;
      if(typeof answer!=="string"||!answer.trim())throw Error("no answer");
      log([id,calls,answer]);
      messages.push({role:"assistant",content:answer});
    }
  }
  if(errors)throw Error("missing replies");
  return calls;
}
function source(index,baseline=false) {
  if(!Number.isInteger(index)||!groups[index])throw Error("Choose a valid group number");
  const batch=groups[index].map(id=>cases.find(c=>c.id===id));
  return `const url=new URL(process.env.TARGET_URL!);
if (url.hostname!=="repwright-production.up.railway.app" || url.protocol!=="https:")throw Error("wrong origin");
const health=await (await fetch(url.origin+"/api/health",{redirect:"error"})).json();
if(!health.ai||health.model!=="gpt-6-luna"||(process.env.OPENAI_MODEL_DIALOGUE && process.env.OPENAI_MODEL_DIALOGUE!=="gpt-6-luna")||!process.env.APP_PASSCODE)throw Error("no approved test route");
const send=(body:string)=>fetch(url.origin+"/api/ai",{method:"POST",body,redirect:"error",headers:{"Content-Type":"application/json","x-rw-provider":"openai","x-rw-pass":process.env.APP_PASSCODE!},signal:AbortSignal.timeout(30000)});
await (${replay.toString()})(${JSON.stringify(batch)},${JSON.stringify(instructions(baseline))},send,(x:any)=>console.log(JSON.stringify(x)));`;
}
if(require.main===module)console.log(source(Number(process.argv[2]),process.argv[3]==="baseline"));
module.exports={cases,groups,source,replay,instructions,voice};
