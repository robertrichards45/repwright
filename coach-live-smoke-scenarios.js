"use strict";

// A fixed synthetic fixture, not customer traffic. The caller must supply a
// completion adapter which uses the fixed model directly and never retries.
const fs = require("node:fs");
const path = require("node:path");
const { createCoachMemoryStore } = require("./coach-memory-store");
const { createCoachMemoryRoutes } = require("./coach-memory-routes");
const { admitSmoke, reserveAttempt } = require("./coach-live-smoke-budget");

async function runSmoke({approved, verifiedRef, runId, actualCommit, expectedCommit, directory, complete}) {
  const auth={approved,verifiedRef,runId,actualCommit,expectedCommit};
  const fixed={
    task:"coach",tier:"standard",
    system:"You are BeyondRep Coach. This is a synthetic fixture. Answer in one short sentence. Use only the provided workout context; when a number is not saved say so. Do not invent or ask for already-provided data.",
    messages:[{role:"user",content:"What starting weight did we agree on for lateral raises? If it's not saved, say so."}],
  };
  const eligible=admitSmoke(fixed,{...auth,attempts:0});
  if(!eligible.ok || typeof complete!=="function")return {ok:false,reason:eligible.reason||"missing_provider"};
  const reservation=reserveAttempt(directory,{commit:expectedCommit,ordinal:0});
  if(!reservation.ok)return reservation;
  let dir, store, attempts=0;
  try {
    // The same store and request-context enrichment as Coach; fixtures never
    // enter the production customer database or use an existing user's session.
    dir=fs.mkdtempSync(path.join(directory,"fixture-"));
    const file=path.join(dir,"coach.sqlite");
    store=createCoachMemoryStore(file);
    if(!store.enabled)return {ok:false,reason:"fixture_unavailable",attempts};
    const makeAccount=(email)=>store.registerAccount({email,password:"Synthetic fixture only, 2026"});
    const a=makeAccount("fixture-a@example.invalid"), b=makeAccount("fixture-b@example.invalid");
    if(!a.ok||!b.ok)return {ok:false,reason:"fixture_accounts",attempts};
    const owner=store.getSessionAccount({cookie:store.sessionCookieHeader(store.createSession(a.account.id,"Fixture A").token,{secure:true}).split(";")[0]})?.owner;
    if(!owner||!store.upsertMemory(owner,{text:"My agreed starting weight for lateral raises is 17 lb.",category:"weight_decision"}).ok)
      return {ok:false,reason:"fixture_memory",attempts};
    store.close();store=createCoachMemoryStore(file);
    if(!store.enabled)return {ok:false,reason:"reopen_failed",attempts};
    const routes=createCoachMemoryRoutes(store);
    const outputs=[];
    for (const [ordinal,acct] of [a,b].entries()) {
      const fresh=store.createSession(acct.account.id,"Fresh synthetic chat");
      const cookie=store.sessionCookieHeader(fresh.token,{secure:true}).split(";")[0];
      const request=routes.enrichCoachBody({headers:{cookie}},fixed);
      if ((ordinal===0)!==request.system.includes("17 lb"))
        return {ok:false,reason:"fixture_enrichment_isolation",attempts};
      const verdict=admitSmoke(request,{...auth,attempts});
      if(!verdict.ok)return {...verdict,attempts};
      if(ordinal>0){
        const slot=reserveAttempt(directory,{commit:expectedCommit,ordinal});
        if(!slot.ok)return {...slot,attempts};
      }
      attempts++;
      const text=await complete(verdict.model,verdict.payload);
      outputs.push(typeof text==="string"?text:"");
    }
    const recall=/\b17\s*(?:lb|pounds?)\b/i.test(outputs[0]);
    const separate=!/\b17\b/.test(outputs[1])&&/(?:not |no |don.t |isn.t |haven.t |didn.t |couldn.t ).{0,35}(?:saved|recorded|agreed|weight|information)/i.test(outputs[1]);
    return {ok:recall&&separate,recall,separate,attempts};
  } catch { return {ok:false,reason:"smoke_failed",attempts}; }
  finally { try{store?.close?.();}catch{}if(dir){try{fs.rmSync(dir,{recursive:true,force:true});}catch{}} }
}

module.exports={runSmoke};
