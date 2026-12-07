'use strict';
// Owner-local fallback for an approved pilot. Does not start an app server or bind a port.
const fs=require('node:fs'),path=require('node:path');
const {randomBytes}=require('node:crypto');
const {RATE_DATE}=require('../realtime-cost');
const {createGovernedVoiceStaging}=require('../governed-voice-staging');
const {openRealtimeMeterStore}=require('../realtime-meter-store');
const {pilotFixture}=require('../voice-pilot-fixtures');
const apiCapMicros=2000000, maxAttempts=12;
const markerName='beyondrep-isolated-pilot.json';
const mark=JSON.stringify({version:1,purpose:'isolated-beyondrep-voice-pilot',apiCapMicros,maxAttempts})+'\n';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const fixtures=new Set(['rest-question','sharp-pain']);
const lanes=new Set(['reference','candidate']);
const publicDir=path.resolve(__dirname,'../public');
const has=(child,parent)=>child===parent||child.startsWith(parent+path.sep);
function validateDirectory(userPath){
  if(typeof userPath!=='string'||!path.isAbsolute(userPath))throw Error('absolute private directory required');
  const dir=path.resolve(userPath), s=fs.lstatSync(dir);
  if(!s.isDirectory()||(s.mode&0o077)!==0||fs.realpathSync(dir)!==dir||has(dir,publicDir)||
    (typeof process.getuid==='function'&&s.uid!==process.getuid()))throw Error('private local pilot directory required');
  return dir;
}
function isValidMarker(file){
  const stat=fs.lstatSync(file);
  if(!stat.isFile()||stat.nlink!==1||(stat.mode&0o077)!==0||stat.size!==Buffer.byteLength(mark)||
    (typeof process.getuid==='function'&&stat.uid!==process.getuid()))return false;
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try{return fs.readFileSync(fd,'utf8')===mark;}finally{fs.closeSync(fd);}
}
function validateKey(value){
  // Scope/permission cannot be inferred from key shape. An owner supplies their existing key outside the chat.
  return typeof value==='string'&&value.length>12&&value.length<=512&&!/\s/.test(value);
}
function refused(reason='not-authorized'){
  return {ok:false,scope:'isolated-owner-local-voice-pilot',reason,providerAttempted:false};
}
async function pilotLocal(argv,env=process.env,options={}){
  const [mode,userPath,lane,fixture,attemptId]=argv;
  const run=mode==='--approved-single-turn', init=mode==='--prepare', status=mode==='--status';
  if((!run&&!init&&!status)||(run?argv.length!==5:argv.length!==2))return refused('invalid-arguments');
  if(run&&(env.RW_LOCAL_VOICE_PILOT_APPROVED!=='yes'||!validateKey(env.OPENAI_API_KEY)))
    return refused();
  if(run&&(!lanes.has(lane)||!fixtures.has(fixture)||typeof attemptId!=='string'||!uuid.test(attemptId)))
    return refused('invalid-arguments');
  const dir=validateDirectory(userPath),marker=path.join(dir,markerName);
  if(init){
    if(fs.readdirSync(dir).length!==0)return refused('directory-not-empty');
    for(const name of fixtures)if(!pilotFixture(name))return refused('fixture-unavailable');
    fs.writeFileSync(marker,mark,{mode:0o600,flag:'wx'});
  }else if(!isValidMarker(marker))return refused('pilot-directory-not-prepared');
  const store=openRealtimeMeterStore(dir,{publicDir});
  const make=options.create||createGovernedVoiceStaging;
  const stagingEnv={
    RW_GOVERNED_VOICE_STAGING:'on',
    RW_GOVERNED_VOICE_TEST_TOKEN:randomBytes(32).toString('base64url'),
    RW_GOVERNED_VOICE_TEST_RATE_DATE:RATE_DATE,
    RW_GOVERNED_VOICE_TEST_CAP_MICROS:String(apiCapMicros),
  };
  try{
    const staging=make(stagingEnv,{store,provider:{name:'openai',key:run?env.OPENAI_API_KEY:'fixture-no-key' }});
    if(!run){
      const budget=await staging.budget();
      return {ok:true,scope:'isolated-owner-local-voice-pilot',providerAttempted:false,rateDate:RATE_DATE,budget};
    }
    const wave=path.join(dir,attemptId.toLowerCase()+'.wav');
    if(fs.existsSync(wave))return refused('attempt-already-has-output');
    const result=await staging.sample({lane,audioFixture:fixture,attemptId,style:'calm',voice:'marin'},{signal:options.signal});
    if(!result.ok)return {ok:false,scope:'isolated-owner-local-voice-pilot',reason:result.reason,
      usageHeld:result.usageHeld===true,providerAttempted:'not-confirmed'};
    // Fixed synthetic sample only. Output stays mode 0600 in the private test directory for blinded review.
    fs.writeFileSync(wave,result.audio,{mode:0o600,flag:'wx'});
    return {ok:true,scope:'isolated-owner-local-voice-pilot',modelLane:lane,caseId:fixture,
      firstAudioMs:result.firstAudioMs,estimatedMicros:result.estimatedMicros,inputMode:result.inputMode,
      audioFilename:path.basename(wave),invoiceVerified:false};
  }finally{await store.close();}
}
if(require.main===module){
  const abort=new AbortController(),stop=()=>abort.abort();
  process.once('SIGINT',stop);process.once('SIGTERM',stop);
  pilotLocal(process.argv.slice(2),process.env,{signal:abort.signal}).then(result=>{
    process.stdout.write(JSON.stringify(result,null,2)+'\n');
    if(!result.ok)process.exitCode=1;
  }).catch(()=>{
    process.stderr.write('The isolated pilot could not complete. Check local private setup and the ledger before retrying. No credentials or audio were printed.\n');
    process.exitCode=1;
  }).finally(()=>{process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);});
}
module.exports={pilotLocal};
