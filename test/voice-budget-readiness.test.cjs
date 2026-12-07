'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createGovernedVoiceStaging}=require('../governed-voice-staging');
const {openRealtimeMeterStore}=require('../realtime-meter-store');
const {keysAt,reserveVoice}=require('../ai-spend-guard');
const {RATE_DATE}=require('../realtime-cost');
const opt={skip:Number(process.versions.node.split('.')[0])<22};
function setup(t,{cap=2000000,clock=Date.parse(RATE_DATE+'T11:00:00Z')}={}){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'br-readiness-'));
  const store=openRealtimeMeterStore(dir);
  t.after(async()=>{await store.close();fs.rmSync(dir,{force:true,recursive:true});});
  const env={RW_GOVERNED_VOICE_STAGING:'on',RW_GOVERNED_VOICE_TEST_TOKEN:'a'.repeat(40),
    RW_GOVERNED_VOICE_TEST_CAP_MICROS:String(cap),RW_GOVERNED_VOICE_TEST_RATE_DATE:RATE_DATE};
  const staging=createGovernedVoiceStaging(env,{store,now:()=>clock,create:()=>({run(){throw Error('status must never run a provider test');}})});
  return {store,staging,cap,clock,set at(value){clock=value;}};
}
test('readiness shows each tested lane’s true fit before a campaign reaches its cap',opt,async t=>{
  const {staging,store,cap,clock}=setup(t);
  const actor='owner-voice-benchmark';
  const before=await staging.budget();
  assert.equal(before.funding.reference.status,'fundable-at-check');
  assert.equal(before.funding.candidate.status,'fundable-at-check');
  assert.equal(before.headroomMicros,2000000);
  assert.equal((await reserveVoice(store,{actor,operation:'fixture-active-hold',now:clock,endsBy:clock+1000,holdMicros:850000,
    policy:{globalDaily:cap,globalMonthly:cap,userDaily:cap,userMonthly:cap,stagingLifetime:cap,stagingAdmissions:12}})).status,'admitted');
  const r=await staging.budget();
  assert.equal(r.campaign.observedMicros,0);
  assert.equal(r.campaign.heldMicros,850000);
  assert.equal(r.campaign.atLimit,false);
  assert.equal(r.headroomMicros,1150000);
  assert.equal(r.funding.reference.status,'fundable-at-check');
  assert.equal(r.funding.candidate.status,'insufficient-room');
  assert.deepEqual(await staging.budget(),r,'readiness does not create an attempt or hold');
  await staging.pause();
  assert.equal((await staging.budget()).funding.reference.status,'paused');
});

test('includes the upcoming UTC bucket, and fails closed when the reviewed rate ages out',opt,async t=>{
  const clock=Date.parse(RATE_DATE+'T23:59:55Z');
  const h=setup(t,{clock});
  const next=keysAt('owner-voice-benchmark',clock+15000)[0].key;
  await h.store.transact(tx=>tx.putBucket(next,{held:1100000,spent:0}));
  const r=await h.staging.budget();
  assert.equal(r.limits.daily.heldMicros,0);
  assert.equal(r.headroomMicros,900000);
  assert.equal(r.funding.reference.status,'insufficient-room');
  h.at=clock+8*86400000;
  assert.equal((await h.staging.budget()).funding.candidate.status,'rate-card-expired');
});
