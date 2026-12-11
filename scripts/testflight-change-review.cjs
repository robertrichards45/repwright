"use strict";
// Advisory release planning only: never skips tests or triggers a build.
const { execFileSync } = require("node:child_process");
function classify(paths) {
  const buckets={native:[],bridge:[],web:[],distribution:[],other:[]};
  for(const p of [...new Set(paths)].sort()){
    if(typeof p!=="string" || !p || p.includes("\0") || p.startsWith("/") || p.split("/").includes("..")) throw Error("Invalid changed path");
    if(p.startsWith("mobile/") && !p.startsWith("mobile/fastlane/")) buckets.native.push(p);
    else if(["public/app.js","public/guided-session.js","public/live-coach.js","public/db.js","scripts/check-ios-bridge.cjs"].includes(p)) buckets.bridge.push(p);
    else if(p.startsWith("mobile/fastlane/")||p===".github/workflows/ios-testflight.yml"||p==="codemagic.yaml"||p.startsWith("scripts/testflight-")||p.startsWith("docs/testflight-")||p==="docs/codemagic-testflight.example.yaml"||p===".github/workflows/testflight-offline.yml"||p===".github/workflows/ios.yml") buckets.distribution.push(p);
    else if(p.startsWith("public/")||p==="server.js"||p==="package.json"||p==="package-lock.json") buckets.web.push(p);
    else buckets.other.push(p);
  }
  const recommendations=[];
  if(buckets.native.length) recommendations.push("Native build candidate: verify the changed shell and native dependencies.");
  if(buckets.bridge.length) recommendations.push("Bridge compatibility review required: verify new web code with the previously installed iOS shell.");
  if(buckets.distribution.length) recommendations.push("Distribution review required; changes alone must not activate Apple uploads.");
  if(buckets.web.length) recommendations.push("Web/backend changes may not require a new IPA; run application regression tests.");
  if(buckets.other.length) recommendations.push("Unclassified paths require review; do not infer that a new native build is unnecessary.");
  if(!recommendations.length) recommendations.push("No changed paths between the supplied revisions.");
  return {counts:Object.fromEntries(Object.entries(buckets).map(([k,v])=>[k,v.length])),recommendations};
}
function changes(base, head, run=execFileSync) {
  for(const ref of [base,head]) if(!/^[0-9a-f]{40}$/.test(ref??"")) throw Error("Supply full, lowercase Git commit SHAs");
  // No network; fail if either commit is missing. NUL framing supports spaces.
  const data=run("git",["diff","--name-only","--no-renames","-z",base,head,"--"],{encoding:"utf8"});
  if(data && !data.endsWith("\0")) throw Error("Malformed Git path output");
  return classify(data.split("\0").filter(Boolean));
}
module.exports={classify,changes};
if(require.main===module){
  if(process.argv.length!==4) throw Error("Usage: node scripts/testflight-change-review.cjs BASE_SHA HEAD_SHA");
  console.log(JSON.stringify(changes(process.argv[2],process.argv[3]),null,2));
}
