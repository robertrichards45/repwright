// Validate public master index/tracker consistency without external access or paid AI.
"use strict";
const fs=require("node:fs");
const path=require("node:path");
const root=path.resolve(__dirname,"..");
const doc=fs.readFileSync(path.join(root,"docs/MASTER_AUTONOMOUS_DEVELOPMENT_INDEX.md"),"utf8");
const tracker=JSON.parse(fs.readFileSync(path.join(root,"docs/MASTER_DEVELOPMENT_TRACKER.json"),"utf8"));
const ids=[...doc.matchAll(/^- \[[ xX]\] ([A-Z]+-\d+) /gm)].map(m=>m[1]);
const errors=[];
if(tracker.schemaVersion!==1||!Array.isArray(tracker.requirements))throw Error("Invalid tracker schema");
const states=new Set(["needs-reconciliation","planned","in-progress","blocked","implemented","verified","deferred"]);
const seen=new Set();
for(const r of tracker.requirements){
 if(!r||typeof r.id!=="string"){errors.push("Missing requirement ID");continue;}
 if(seen.has(r.id))errors.push("Duplicate "+r.id);
 seen.add(r.id);
 if(!ids.includes(r.id))errors.push("Unindexed "+r.id);
 if(typeof r.scope!=="string"||!r.scope.trim()||typeof r.owner!=="string"||!r.owner.trim()||!states.has(r.status)||typeof r.next!=="string"||!r.next.trim()||!Array.isArray(r.evidence))errors.push("Incomplete "+r.id);
 if(r.status==="verified"&&(!Array.isArray(r.evidence)||!r.evidence.some(e=>e&&typeof e.commit==="string"&&/^[a-f0-9]{40}$/.test(e.commit)&&typeof e.reference==="string"&&e.reference.trim()&&typeof e.level==="string"&&e.level.trim())))errors.push("Verified without exact evidence "+r.id);
 if((r.status==="blocked"||r.status==="deferred")&&!(typeof r.blocker==="string"&&r.blocker.trim()))errors.push("Missing blocker "+r.id);
}
if(new Set(ids).size!==ids.length)errors.push("Duplicate index ID");
for(const id of ids)if(!seen.has(id))errors.push("Missing tracker row "+id);
if(errors.length){console.error(errors.join("\n"));process.exitCode=1;}
else console.log("Master tracker: "+ids.length+" unique scope IDs mapped. Topic-level coverage only; private reconciliation remains separate.");
