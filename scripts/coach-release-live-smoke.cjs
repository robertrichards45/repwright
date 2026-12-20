"use strict";

// Called only from the existing main-branch OIDC workflow, after manual
// approval of the exact commit. Never print credentials or model replies.
(async()=>{
  const sha=process.env.EXPECTED_RELEASE_SHA || "";
  if (!/^[0-9a-f]{40}$/.test(sha) || process.env.GITHUB_REF!=="refs/heads/main" || sha!==process.env.GITHUB_SHA)
    throw Error("The workflow must run on the exact expected main commit.");
  const endpoint=process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const credential=process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if(!endpoint || !credential)throw Error("GitHub OIDC is unavailable.");
  const url=new URL(endpoint);
  url.searchParams.set("audience","beyondrep-real-ai");
  const oidc=await fetch(url,{headers:{authorization:"Bearer "+credential},signal:AbortSignal.timeout(15000)});
  if(!oidc.ok)throw Error("GitHub did not issue a test credential.");
  const token=(await oidc.json()).value;
  if(typeof token!=="string"||!token.startsWith("eyJ"))throw Error("Invalid test credential.");
  const response=await fetch("https://repwright-production.up.railway.app/api/ai",{
    method:"POST",headers:{"content-type":"application/json","x-rw-pass":token,"x-rw-provider":"openai"},
    body:JSON.stringify({task:"cappedCoachReleaseSmoke",expectedCommit:sha}),signal:AbortSignal.timeout(145000),redirect:"error"
  });
  const result=await response.json().catch(()=>({}));
  console.log(JSON.stringify({status:response.status,commit:result.commit,passed:result.ok===true,recall:result.recall===true,isolation:result.separate===true,attempts:result.attempts||0}));
  if(!response.ok||result.commit!==sha||result.ok!==true||result.attempts!==2)process.exitCode=1;
})().catch(error=>{console.error(error.message);process.exitCode=1;});
