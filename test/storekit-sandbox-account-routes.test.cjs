"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {spawn} = require("node:child_process");
const net = require("node:net");
const {generateKeyPairSync, sign} = require("node:crypto");
const hasSqlite = (()=>{try{return !!require("node:sqlite").DatabaseSync}catch{return false}})();

test("sandbox purchase and restore are scoped to the same signed account", {skip:!hasSqlite}, async () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"br-storekit-account-http-"));
  const {publicKey,privateKey}=generateKeyPairSync("ec",{namedCurve:"P-256"});
  const port = await new Promise((resolve,reject)=>{
    const probe=net.createServer();
    probe.once("error",reject);
    probe.listen(0,"127.0.0.1",()=>{
      const n=probe.address().port;
      probe.close(error=>error?reject(error):resolve(n));
    });
  });
  const child=spawn(process.execPath,[path.join(__dirname,"..","server.js")],{env:{
    PATH:process.env.PATH, HOME:dir, PORT:String(port), APP_PASSCODE:"fixture-shared-access",
    RW_COACH_MEMORY_FILE:path.join(dir,"memory","coach.sqlite"),
    RW_ENTITLEMENTS_FILE:path.join(dir,"entitlements.json"),
    RW_APPLE_JWS_PUBLIC_KEY:publicKey.export({type:"spki",format:"pem"}),
    RW_STOREKIT_ACCOUNT_SANDBOX:"1",
  },stdio:["ignore","pipe","ignore"]});
  try {
    await new Promise((resolve,reject)=>{
      let output="";
      const timer=setTimeout(()=>reject(Error("Fixture server did not start")),8000);
      child.once("exit",code=>{clearTimeout(timer);reject(Error("Fixture exited "+code))});
      child.stdout.on("data",b=>{
        output+=b;
        const m=output.match(/BeyondRep on :(\d+)/);
        if(m&&Number(m[1])){clearTimeout(timer);resolve();}
      });
    });
    const root="http://127.0.0.1:"+port;
    const post=(p,body,headers={})=>fetch(root+p,{method:"POST",headers:{"content-type":"application/json",...headers},body:JSON.stringify(body)});
    const create=async (label)=>{
      const r=await post("/api/coach-memory/auth/register",{email:label+"@example.invalid",password:"fixture-test-password"});
      assert.equal(r.status,201);const cookie=r.headers.get("set-cookie").split(";")[0];await r.json();return cookie;
    };
    const a=await create("alpha"), b=await create("bravo");
    const tokenPath="/api/subscriptions/account-token", verifyPath="/api/subscriptions/verify";
    assert.equal((await post(tokenPath,{},{"x-rw-pass":"fixture-shared-access"})).status,401);
    assert.equal((await post(tokenPath,{},{cookie:a,origin:"https://example.invalid"})).status,400);
    const getToken=async cookie=>{
      const r=await post(tokenPath,{}, {cookie});
      assert.equal(r.status,200);assert.equal(r.headers.get("cache-control"),"no-store");return (await r.json()).appAccountToken;
    };
    const aToken=await getToken(a), bToken=await getToken(b);
    assert.ok(aToken&&bToken&&aToken!==bToken);
    const receipt=(claims)=>{
      const enc=v=>Buffer.from(JSON.stringify(v)).toString("base64url");
      const fields={bundleId:"com.beyondrep.app",environment:"Sandbox",productId:"com.beyondrep.pro.monthly",transactionId:"synthetic_tx_alpha",purchaseDate:Date.now()-5000,expiresDate:Date.now()+86400_000,inAppOwnershipType:"PURCHASED",...claims};
      const body=enc({alg:"ES256"})+"."+enc(fields);
      return body+"."+sign("SHA256",Buffer.from(body),{key:privateKey,dsaEncoding:"ieee-p1363"}).toString("base64url");
    };
    const valid=receipt({appAccountToken:aToken.toUpperCase()});
    const verify=(cookie,jws,body={})=>post(verifyPath,{signedTransactionInfo:jws,...body},{cookie});
    assert.equal((await verify(a,receipt({}),{appAccountToken:aToken})).status,403);
    assert.equal((await verify(a,receipt({appAccountToken:aToken,inAppOwnershipType:"FAMILY_SHARED"}))).status,403);
    assert.equal((await verify(a,receipt({appAccountToken:aToken,environment:"Production"}))).status,403);
    assert.equal((await verify(b,valid)).status,403);
    const owned=await verify(a,valid);
    assert.equal(owned.status,200);
    const payload=await owned.json();
    assert.equal(payload.appAccountToken,undefined);
    assert.equal(payload.tier,"pro");
    const ackPath="/api/subscriptions/finish-ticket";
    const ack={ticket:payload.finishTicket,transactionId:"synthetic_tx_alpha",appAccountToken:aToken};
    assert.equal(typeof ack.ticket,"string");
    assert.equal((await post(ackPath,{...ack,transactionId:"unrelated_tx"})).status,403);
    assert.equal((await post(ackPath,{...ack,appAccountToken:bToken})).status,403);
    assert.equal((await post(ackPath,ack)).status,200);
    assert.equal((await post(ackPath,ack)).status,403);

    assert.equal((await verify(a,valid)).status,200);
    const get=async cookie=>(await (await fetch(root+"/api/entitlements",{headers:{cookie}})).json());
    assert.equal((await get(a)).tier,"pro");
    const renewed=receipt({appAccountToken:aToken,transactionId:"synthetic_tx_renew",originalTransactionId:"synthetic_tx_alpha",
      productId:"com.beyondrep.elite.monthly",purchaseDate:Date.now()-1000});
    assert.equal((await verify(a,renewed)).status,200);
    const replay=await verify(a,valid);
    assert.equal(replay.status,200);
    const old=await replay.json();
    assert.equal(old.superseded,true);
    assert.equal(old.finishTicket,undefined);
    assert.equal((await get(a)).tier,"elite");

    assert.equal((await get(b)).tier,"free");
    assert.equal((await post("/api/subscriptions/apple-webhook",{})).status,503);
    assert.equal((await post("/api/account/delete",{confirm:"DELETE"},{cookie:a})).status,200);
    assert.equal((await verify(a,valid)).status,401);
    assert.equal((await get(b)).tier,"free");
  } finally {
    if(child.exitCode===null&&child.signalCode===null){const exit=new Promise(r=>child.once("exit",r));child.kill();await exit;}
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
