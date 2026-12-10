"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {summarize}=require("./testflight-dependency-audit.cjs");
const empty=()=>({auditReportVersion:2,vulnerabilities:{},metadata:{vulnerabilities:{info:0,low:0,moderate:0,high:0,critical:0,total:0}}});
function report(){
  const r=empty();r.metadata.vulnerabilities.moderate=1;r.metadata.vulnerabilities.total=1;
  r.vulnerabilities.pkg={severity:"moderate",isDirect:false,range:"<1.2.0",nodes:["node_modules/pkg"],via:[{source:123,title:"Example",url:"https://github.com/advisories/GHSA-xxxx-yyyy-zzzz",range:"<1.2.0"}],fixAvailable:{name:"parent",version:"2.0.0",isSemVerMajor:true}};
  return r;
}
test("no known advisories",()=>assert.equal(summarize(empty()).requiresReview,false));
test("reports transitive advisory and major fix",()=>{const x=summarize(report());assert.equal(x.total,1);assert.equal(x.packages[0].direct,false);assert.equal(x.packages[0].fix.semverMajor,true);});
test("reject API errors",()=>assert.throws(()=>summarize({error:{code:"E503"}})));
test("reject inconsistent metadata",()=>{const x=report();x.metadata.vulnerabilities.total=0;assert.throws(()=>summarize(x));});
test("reject inconsistent severity",()=>{const x=report();x.metadata.vulnerabilities.moderate=0;assert.throws(()=>summarize(x));});
test("reject missing package nodes",()=>{const x=report();delete x.vulnerabilities.pkg.nodes;assert.throws(()=>summarize(x));});
test("do not report untrusted advisory URLs",()=>{const x=report();x.vulnerabilities.pkg.via[0].url="https://example.com/secret";assert.equal(summarize(x).packages[0].advisories[0].url,null);});
test("distinguish inherited advisory and available fix",()=>{const x=report();x.vulnerabilities.pkg.via=["child"];x.vulnerabilities.pkg.fixAvailable=true;const y=summarize(x).packages[0];assert.deepEqual(y.viaPackages,["child"]);assert.equal(y.fix,"available");});
