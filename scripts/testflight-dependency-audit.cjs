"use strict";
// Produce a small, deterministic report from npm audit v2 JSON.
// Reports known advisories; does not install or upgrade dependencies.
const fs = require("node:fs");
const levels = ["info","low","moderate","high","critical"];
function summarize(report) {
  if (!report || report.error || report.auditReportVersion !== 2 ||
      !report.metadata?.vulnerabilities || !report.vulnerabilities ||
      typeof report.vulnerabilities !== "object" || Array.isArray(report.vulnerabilities))
    throw Error("npm audit did not return a valid advisory report");
  const totals = Object.fromEntries(levels.map(k=>[k,0]));
  const packages = [];
  for (const [name,v] of Object.entries(report.vulnerabilities)) {
    if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i.test(name) ||
        !levels.includes(v.severity) || !Array.isArray(v.via) ||
        typeof v.range !== "string" || !Array.isArray(v.nodes))
      throw Error("Unexpected npm advisory record");
    totals[v.severity]++;
    const fix = v.fixAvailable === true ? "available" :
      v.fixAvailable === false ? "unavailable" :
      v.fixAvailable && typeof v.fixAvailable.name==="string" && typeof v.fixAvailable.version==="string"
        ? {name:v.fixAvailable.name,version:v.fixAvailable.version,semverMajor:v.fixAvailable.isSemVerMajor===true}
        : "unknown";
    const advisorySources=v.via.filter(x=>x&&typeof x==="object").map(x=>({
      source:typeof x.source==="number"?x.source:null,
      title:typeof x.title==="string"?x.title.slice(0,250):"",
      url:typeof x.url==="string"&&/^https:\/\/github\.com\/advisories\/GHSA-[a-z0-9-]+$/i.test(x.url)?x.url:null,
      range:typeof x.range==="string"?x.range:""
    }));
    packages.push({name,severity:v.severity,direct:v.isDirect===true,range:v.range,
      affectedPaths:v.nodes.length,viaPackages:v.via.filter(x=>typeof x==="string"),advisories:advisorySources,fix});
  }
  for (const level of levels)
    if (report.metadata.vulnerabilities[level]!==totals[level]) throw Error("Inconsistent npm audit totals");
  const total=Object.values(totals).reduce((a,b)=>a+b,0);
  if(report.metadata.vulnerabilities.total!==total) throw Error("Inconsistent npm audit total");
  return {total,counts:totals,packages:packages.sort((a,b)=>levels.indexOf(b.severity)-levels.indexOf(a.severity)||a.name.localeCompare(b.name)),requiresReview:total>0};
}
module.exports={summarize};
if(require.main===module){
  if(process.argv.length!==4||!["0","1"].includes(process.argv[3]))
    throw Error("npm audit command failed or usage is invalid");
  const result=summarize(JSON.parse(fs.readFileSync(process.argv[2],"utf8")));
  if ((process.argv[3]==="0") !== (result.total===0))
    throw Error("npm audit exit status does not match advisory report");
  console.log(JSON.stringify(result,null,2));
  if(result.requiresReview) console.log("Dependency advisories require review; no automatic upgrades performed.");
}
