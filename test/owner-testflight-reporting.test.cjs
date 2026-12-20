const test = require("node:test"), assert = require("node:assert/strict");
const {generateKeyPairSync, verify} = require("node:crypto");
const {createTestFlightReporting} = require("../owner-testflight-reporting");
const {privateKey,publicKey} = generateKeyPairSync("ec",{namedCurve:"prime256v1"});
const env = {RW_ASC_REPORTING_APP_ID:"123", RW_ASC_REPORTING_ISSUER_ID:"issuer",RW_ASC_REPORTING_KEY_ID:"key",
  RW_ASC_REPORTING_PRIVATE_KEY:privateKey.export({type:"pkcs8",format:"pem"})};
const record = (id,state) => ({type:"betaTesters", id, attributes:{state,email:"private@example.com",firstName:"Private"}});
const response = (data,next=null) => ({ok:true,json:async()=>({data,links:{next}})});
const next = "https://api.appstoreconnect.apple.com/v1/betaTesters?filter%5Bapps%5D=123&fields%5BbetaTesters%5D=state&cursor=next";

test("missing Apple reporting configuration never uses telemetry or invents tester counts", async()=>{
  const r = await createTestFlightReporting({}, {fetchImpl:()=>assert.fail("no Apple call")}).getRoster();
  assert.equal(r.status,"not_connected");
  assert.equal(r.rosterRecords,null);
  assert.equal(r.installed,null);
  assert.equal(r.active24h,null);
});

test("Apple roster uses read-only scoped ES256 token, app filter, pagination, opaque ID deduplication and aggregate counts", async()=>{
  let calls = 0;
  const client = createTestFlightReporting(env,{now:()=>1234567890000,fetchImpl:async(url,opts)=>{
    calls++;
    const u = new URL(url); assert.equal(u.origin,"https://api.appstoreconnect.apple.com");
    assert.equal(u.pathname,"/v1/betaTesters"); assert.equal(u.searchParams.get("filter[apps]"),"123");
    assert.equal(u.searchParams.get("fields[betaTesters]"),"state");
    assert.equal(opts.method,"GET"); assert.equal(opts.redirect,"error");
    const [h,p,s] = opts.headers.Authorization.slice(7).split(".");
    const header=JSON.parse(Buffer.from(h,"base64url")), payload=JSON.parse(Buffer.from(p,"base64url"));
    assert.equal(header.alg,"ES256");assert.equal(payload.aud,"appstoreconnect-v1");
    assert.equal(payload.exp-payload.iat,300); assert.deepEqual(payload.scope,["GET /v1/betaTesters"]);
    assert.ok(verify("sha256",Buffer.from(h+"."+p),{key:publicKey,dsaEncoding:"ieee-p1363"},Buffer.from(s,"base64url")));
    return calls===1 ? response([record("a","INVITED"),record("b","INSTALLED"),record("c","ACCEPTED")],next)
      : response([record("b","INSTALLED"),record("d","REVOKED"),record("e","NOT_INVITED"),record("f","UNEXPECTED")]);
  }});
  const [a,b]=await Promise.all([client.getRoster(),client.getRoster()]);
  assert.deepEqual(a,b); assert.equal(calls,2,"concurrent reads share a single pagination run");
  assert.equal(a.status,"connected");assert.equal(a.rosterRecords,6);
  assert.equal(a.invited,1);assert.equal(a.installed,1);assert.equal(a.accepted,1);assert.equal(a.revoked,1);
  assert.equal(a.notInvited,1);assert.equal(a.unknownState,1);assert.equal(a.active24h,null);
  assert.doesNotMatch(JSON.stringify(a),/private@example|Private|BEGIN PRIVATE KEY|issuer/);
  await client.getRoster();assert.equal(calls,2,"cached");
});

test("failure or untrusted pagination never reports a partial roster as zero or leaks credentials", async()=>{
  let calls=0;
  const client=createTestFlightReporting(env,{fetchImpl:async()=>{calls++;return response([record("a","INVITED")],"https://example.test/v1/betaTesters?filter%5Bapps%5D=123&fields%5BbetaTesters%5D=state");}});
  const a=await client.getRoster();assert.equal(a.status,"unavailable");assert.equal(a.rosterRecords,null);assert.equal(calls,1);
  assert.equal((await createTestFlightReporting(env,{fetchImpl:async()=>({ok:false,status:403})}).getRoster()).rosterRecords,null);
  const empty=await createTestFlightReporting(env,{fetchImpl:async()=>response([])}).getRoster();
  assert.equal(empty.status,"connected");assert.equal(empty.rosterRecords,0);
});
