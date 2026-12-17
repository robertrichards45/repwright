"use strict";
const test=require("node:test"), assert=require("node:assert/strict");
const fs=require("node:fs"), os=require("node:os"), path=require("node:path");
const {createDeviceAccess,PENDING_COOKIE,SESSION_COOKIE}=require("../ai-device-access");
const key="synthetic-admin-key-do-not-use-in-production";
const header=cookie=>({cookie:cookie.split(";")[0]});

test("device approval only authorizes the requesting device, survives restart and is revocable", t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"rw-access-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,"access.json"), publicDir=path.resolve(__dirname,"../public");
  const create=()=>createDeviceAccess(file,key,{publicDir});
  const access=create();
  assert.equal(access.enabled,true);
  assert.equal(access.adminAuthorized("wrong"),false);
  assert.equal(access.adminAuthorized(key),true);
  const request=access.request({},"iPhone");
  assert.equal(request.request.label,"iPhone");
  assert.match(request.cookie,new RegExp("^"+PENDING_COOKIE+"="));
  const pending=header(request.cookie);
  assert.equal(access.authorized(pending),false);
  assert.equal(access.redeem(pending,"iPhone").status,"pending");
  assert.equal(access.redeem({},"iPhone").status,"expired");
  assert.equal(access.approve(request.request.id),true);
  assert.equal(access.redeem({},"iPhone").status,"expired");
  const issue=access.redeem(pending,"iPhone");
  assert.equal(issue.status,"connected");
  assert.match(issue.cookie,new RegExp("^"+SESSION_COOKIE+"="));
  assert.match(issue.cookie,/Secure; HttpOnly; SameSite=Strict/);
  const session=header(issue.cookie);
  assert.equal(access.authorized(session),true);
  assert.equal(access.authorized(pending),false);
  assert.equal(access.redeem(pending,"iPhone").status,"expired");
  assert.equal(access.authorized({cookie:session.cookie+"; "+session.cookie}),false);
  const persisted=fs.readFileSync(file,"utf8");
  assert.ok(!persisted.includes(session.cookie.split("=")[1]));
  assert.ok(!persisted.includes(pending.cookie.split("=")[1]));
  const restarted=create();
  assert.equal(restarted.authorized(session),true);
  const [device]=restarted.list().devices;
  assert.equal(restarted.revoke(device.id),true);
  assert.equal(restarted.authorized(session),false);
  assert.equal(create().authorized(session),false);
});

test("requests expire, sessions renew only while valid, malformed stores and public paths fail closed",t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"rw-access-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const publicDir=path.resolve(__dirname,"../public"), file=path.join(dir,"auth.json");
  let at=Date.now();
  const access=createDeviceAccess(file,key,{publicDir,now:()=>at});
  const pending=access.request({},"Browser");
  at=pending.request.expiresAt+1;
  assert.equal(access.approve(pending.request.id),false);
  assert.equal(access.redeem(header(pending.cookie),"Browser").status,"expired");
  const session=header(access.migrate("Browser").cookie);
  const issued=access.list().devices[0];
  at=issued.expiresAt-1000;
  assert.equal(access.status(session).authorized,true);
  assert.ok(access.status(session).authorized);
  at=access.list().devices[0].expiresAt+1;
  assert.equal(access.authorized(session),false);
  fs.writeFileSync(file,"broken");
  assert.equal(createDeviceAccess(file,key,{publicDir}).enabled,false);
  assert.equal(createDeviceAccess(path.join(publicDir,"forbidden.json"),key,{publicDir}).enabled,false);
});

test("verified workflow OIDC remains separately capped and cannot migrate to device access",async t=>{
  const {generateKeyPairSync,sign}=require("node:crypto");
  const {spawn}=require("node:child_process");
  const {ISSUER,AUDIENCE}=require("../test-oidc");
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"rw-oidc-access-"));
  const {privateKey,publicKey}=generateKeyPairSync("rsa",{modulusLength:2048});
  const jwk={...publicKey.export({format:"jwk"}),kid:"fixture",alg:"RS256",use:"sig"};
  const enc=value=>Buffer.from(JSON.stringify(value)).toString("base64url");
  const at=Math.floor(Date.now()/1000), repository="fixture/beyondrep";
  const data=enc({alg:"RS256",kid:"fixture"})+"."+enc({iss:ISSUER,aud:AUDIENCE,repository,
    ref:"refs/heads/main",workflow_ref:repository+"/.github/workflows/real-ai-coach.yml@refs/heads/main",
    iat:at-1,exp:at+300,run_id:"1"});
  const credential=data+"."+sign("RSA-SHA256",Buffer.from(data),privateKey).toString("base64url");
  const source=`
    const http=require("http"), listen=http.Server.prototype.listen;
    http.Server.prototype.listen=function(...args){this.once("listening",()=>console.log("PORT="+this.address().port));return listen.apply(this,args);};
    global.fetch=async url=>String(url).startsWith("https://token.actions.githubusercontent.com/")
      ? Response.json({keys:[JSON.parse(process.env.FIXTURE_JWK)]}) : new Response("",{status:404});
    require("./server");`;
  const child=spawn(process.execPath,["-e",source],{cwd:path.resolve(__dirname,".."),env:{
    PATH:process.env.PATH,PORT:"0",OPENAI_API_KEY:"fixture-only",APP_PASSCODE:"fixture-legacy",
    RW_AI_ACCESS_FILE:path.join(dir,"access.json"),RW_AI_ACCESS_ADMIN_KEY:key,
    TEST_OIDC_REPOSITORY:repository,TEST_AI_DAILY_REQUESTS:"2",FIXTURE_JWK:JSON.stringify(jwk)
  },stdio:["ignore","pipe","pipe"]});
  t.after(()=>{child.kill();fs.rmSync(dir,{recursive:true,force:true});});
  const port=await new Promise((resolve,reject)=>{
    let output=""; const timer=setTimeout(()=>reject(Error("fixture server did not start")),5000);
    child.stdout.on("data",data=>{output+=data;const match=/PORT=(\d+)/.exec(output);if(match){clearTimeout(timer);resolve(Number(match[1]));}});
    child.on("error",error=>{clearTimeout(timer);reject(error);});
  });
  const post=(route,pass,body={})=>fetch("http://127.0.0.1:"+port+route,{method:"POST",
    headers:{"content-type":"application/json","x-rw-provider":"openai","x-rw-pass":pass},body:JSON.stringify(body)});
  assert.equal((await post("/api/ai-access/migrate",credential)).status,401);
  for(const status of [200,200,429]){
    assert.equal((await post("/api/model-check",credential,{kind:"catalog"})).status,status);
  }
  assert.equal((await post("/api/model-check","fixture-legacy",{kind:"catalog"})).status,200);
});
