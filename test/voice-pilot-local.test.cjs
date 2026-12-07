'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {pilotLocal}=require('../scripts/run-voice-pilot-local.cjs');
const opts={skip:Number(process.versions.node.split('.')[0])<22};
const id='00000000-0000-4000-8000-000000000001';
function directory(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'br-local-pilot-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}
test('preflight and status never call the provider, keep an isolated spend marker, and refuse a preexisting directory',opts,async t=>{
  const dir=directory(t), occupied=directory(t);
  fs.writeFileSync(path.join(occupied,'unrelated'),'retain');
  const environment={OPENAI_API_KEY:'fixture-secret-never-read-on-preflight',RW_LOCAL_VOICE_PILOT_APPROVED:'yes'};
  const boot=await pilotLocal(['--prepare',dir],environment);
  assert.equal(boot.providerAttempted,false);
  assert.deepEqual(boot.budget.campaign.admissions,{used:0,limit:12});
  assert.equal(boot.budget.campaign.capMicros,2000000);
  assert.equal((await pilotLocal(['--status',dir],{})).budget.campaign.heldMicros,0);
  assert.equal((await pilotLocal(['--prepare',dir],{})).reason,'directory-not-empty');
  assert.equal((await pilotLocal(['--prepare',occupied],{})).reason,'directory-not-empty');
  assert.equal(fs.readFileSync(path.join(occupied,'unrelated'),'utf8'),'retain');
  assert.doesNotMatch(JSON.stringify(boot),/fixture-secret/);
});
test('a named attempt requires an explicit isolated-run opt-in and output stays private without reusing the attempt',opts,async t=>{
  const dir=directory(t), key='fixture-existing-key-do-not-print';
  let calls=0;
  assert.equal((await pilotLocal(['--approved-single-turn',dir,'candidate','rest-question',id],{OPENAI_API_KEY:key},{
    create:()=>{calls++;throw Error('must never reach');}
  })).reason,'not-authorized');
  assert.deepEqual(fs.readdirSync(dir),[]);
  await pilotLocal(['--prepare',dir],{});
  const env={OPENAI_API_KEY:key,RW_LOCAL_VOICE_PILOT_APPROVED:'yes'};
  const inject={create:(verified,{provider})=>{
    assert.equal(provider.key,key);
    assert.equal(verified.RW_GOVERNED_VOICE_TEST_CAP_MICROS,'2000000');
    return {sample:async body=>{
      calls++;
      assert.deepEqual(body,{lane:'candidate',audioFixture:'rest-question',attemptId:id,style:'calm',voice:'marin'});
      return {ok:true,audio:Buffer.from('RIFF fixture'),estimatedMicros:12,firstAudioMs:111,inputMode:'synthetic-audio'};
    }};
  }};
  const argv=['--approved-single-turn',dir,'candidate','rest-question',id];
  const report=await pilotLocal(argv,env,inject);
  assert.equal(report.ok,true);
  assert.equal(report.invoiceVerified,false);
  assert.equal(calls,1);
  const appFile=path.join(dir,report.audioFilename);
  assert.equal(fs.statSync(appFile).mode&0o777,0o600);
  assert.doesNotMatch(JSON.stringify(report),/fixture-existing|RIFF fixture/);
  assert.equal((await pilotLocal(argv,env,inject)).reason,'attempt-already-has-output');
  assert.equal(calls,1);
});
