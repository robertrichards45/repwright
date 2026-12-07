'use strict';
const fs=require('node:fs'),path=require('node:path');
const {observedUsage,estimate}=require('./realtime-cost');
const code=/^[A-Za-z0-9_.:-]{1,160}$/;
const validTimestamp=n=>Number.isSafeInteger(n)&&n>=0&&n<8640000000000000;
const features=new Set(['realtime-response','isolated-benchmark-voice']);
const purposes=new Set(['observing','provider-ended','unconfirmed','failed']);
const responseStatuses=new Set(['completed','cancelled','incomplete','failed','unknown']);
const isCode=s=>typeof s==='string'&&code.test(s);
const has=(child,parent)=>child===parent||child.startsWith(parent+path.sep);
function verifyPrivateDirectory(directory,publicDir){
  if(typeof directory!=='string'||!path.isAbsolute(directory))throw Error('Voice meter needs an absolute private directory.');
  const resolved=path.resolve(directory),real=fs.realpathSync(resolved);
  const stat=fs.lstatSync(resolved);
  if(real!==resolved||!stat.isDirectory()||(stat.mode&0o077)!==0||(typeof process.getuid==='function'&&stat.uid!==process.getuid()))
    throw Error('Voice meter directory must be owned by the service and mode 0700.');
  if(publicDir&&has(real,fs.realpathSync(publicDir)))throw Error('Cannot store voice metering in the public directory.');
  return real;
}
function verifyPrivateFile(file){
  try{
    const stat=fs.lstatSync(file);
    if(!stat.isFile()||stat.nlink!==1||(stat.mode&0o077)!==0||(typeof process.getuid==='function'&&stat.uid!==process.getuid()))
      throw Error('Insecure voice metering file.');
  }catch(e){if(e.code!=='ENOENT')throw e;}
}
function openRealtimeMeterStore(directory,{publicDir}={}){
  const {DatabaseSync}=require('node:sqlite');
  const file=path.join(verifyPrivateDirectory(directory,publicDir),'voice-meter.sqlite');
  for(const suffix of ['', '-journal','-wal','-shm'])verifyPrivateFile(file+suffix);
  const fd=fs.openSync(file,fs.constants.O_CREAT|fs.constants.O_RDWR|fs.constants.O_NOFOLLOW,0o600);
  fs.closeSync(fd);
  const db=new DatabaseSync(file);
  try { db.exec(
    'PRAGMA foreign_keys=ON; PRAGMA busy_timeout=1000; PRAGMA synchronous=FULL;'+
    'CREATE TABLE IF NOT EXISTS meter_session (id TEXT PRIMARY KEY, model TEXT NOT NULL, actor TEXT, started INTEGER NOT NULL, ended INTEGER, status TEXT NOT NULL) STRICT;'+
    'CREATE TABLE IF NOT EXISTS meter_response (session TEXT NOT NULL REFERENCES meter_session(id), response TEXT NOT NULL, model TEXT NOT NULL, status TEXT NOT NULL, ts INTEGER NOT NULL, usage TEXT, nanos INTEGER, PRIMARY KEY(session,response)) STRICT;'+
    'CREATE INDEX IF NOT EXISTS meter_sessions_by_time ON meter_session(started);'+
    'CREATE INDEX IF NOT EXISTS meter_responses_by_time ON meter_response(ts);'+
    'CREATE TABLE IF NOT EXISTS guard_operation (id TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT;'+
    'CREATE TABLE IF NOT EXISTS guard_bucket (id TEXT PRIMARY KEY, held INTEGER NOT NULL CHECK(held>=0), spent INTEGER NOT NULL CHECK(spent>=0)) STRICT;'+
    'CREATE TABLE IF NOT EXISTS guard_state (id INTEGER PRIMARY KEY CHECK(id=1), paused INTEGER NOT NULL CHECK(paused IN(0,1))) STRICT;'
  );
    db.exec('BEGIN IMMEDIATE');
    if(!db.prepare('PRAGMA table_info(meter_session)').all().some(c=>c.name==='feature'))
      db.exec("ALTER TABLE meter_session ADD COLUMN feature TEXT NOT NULL DEFAULT 'realtime-response'");
    db.exec('COMMIT');
  }catch(e){db.close();throw e;}
  const begin=db.prepare("INSERT INTO meter_session (id,model,actor,started,ended,status,feature) VALUES (?,?,?,?,NULL,'observing',?)");
  const stop=db.prepare("UPDATE meter_session SET ended=?,status=? WHERE id=? AND status='observing'");
  const sessionLookup=db.prepare("SELECT status,model,started FROM meter_session WHERE id=?");
  const prior=db.prepare("SELECT model,status,usage,nanos FROM meter_response WHERE session=? AND response=?");
  const insert=db.prepare("INSERT INTO meter_response VALUES (?,?,?,?,?,?,?)");
  const sessionRows=db.prepare("SELECT id,model,actor,started,ended,status,feature FROM meter_session WHERE started<=? AND (ended IS NULL OR ended>=?) ORDER BY started DESC LIMIT ?");
  const responseRows=db.prepare("SELECT session,response,model,status,ts,nanos FROM meter_response WHERE ts BETWEEN ? AND ? ORDER BY ts DESC LIMIT ?");
  const getOp=db.prepare("SELECT data FROM guard_operation WHERE id=?");
  const putOp=db.prepare("INSERT INTO guard_operation VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data");
  const getBucket=db.prepare("SELECT held,spent FROM guard_bucket WHERE id=?");
  const putBucket=db.prepare("INSERT INTO guard_bucket VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET held=excluded.held,spent=excluded.spent");
  const paused=db.prepare("SELECT paused FROM guard_state WHERE id=1");
  const setPaused=db.prepare("INSERT INTO guard_state VALUES (1,?) ON CONFLICT(id) DO UPDATE SET paused=excluded.paused");
  let tail=Promise.resolve();
  let closing=false;
  function serial(job){
    if(closing)return Promise.reject(Error("Voice metering is closed."));
    const next=tail.then(job);tail=next.catch(()=>{});return next;
  }
  function transact(job){
    return serial(async()=>{
      db.exec('BEGIN IMMEDIATE');
      try{
        const out=await job({
          getOperation:id=>{const r=getOp.get(id);return r?JSON.parse(r.data):null;},
          putOperation:(id,data)=>putOp.run(id,JSON.stringify(data)),
          getBucket:id=>getBucket.get(id),
          putBucket:(id,data)=>putBucket.run(id,data.held,data.spent),
          isPaused:()=>paused.get()?.paused===1,
          pauseForOverrun:()=>setPaused.run(1),
        });
        db.exec('COMMIT');return out;
      }catch(e){db.exec('ROLLBACK');throw e;}
    });
  }
  function record(row,at){
    if(!row||!isCode(row.session)||!isCode(row.response)||!isCode(row.model)||!responseStatuses.has(row.status)||!validTimestamp(at))
      throw Error('Invalid voice receipt.');
    const current=sessionLookup.get(row.session);
    if(current?.status!=='observing'||current.model!==row.model||at<current.started)throw Error('Voice receipt scope is unavailable.');
    // Re-project allowed fields; never store the raw event or trust a cost supplied by a caller.
    const u=row.usage;
    let projected=null;
    if(u){
      const labels=['text','audio','image'];
      const only=group=>Object.fromEntries(labels.map(k=>[k,group?.[k]]));
      const input=only(u.input), output=only(u.output), cached=only(u.cached);
      const toTokens=(parts,ks)=>Object.fromEntries(ks.map(k=>[k+'_tokens',parts[k]]));
      const total=(parts,ks)=>ks.reduce((n,k)=>n+parts[k],0);
      if(labels.every(k=>[input[k],output[k],cached[k]].every(n=>Number.isSafeInteger(n)&&n>=0))&&output.image===0){
        projected=observedUsage({input_tokens:total(input,labels),output_tokens:total(output,labels),
          input_token_details:{...toTokens(input,labels),cached_tokens:total(cached,labels),cached_tokens_details:toTokens(cached,labels)},
          output_token_details:toTokens(output,['text','audio'])});
      }
    }
    const metered=projected&&row.status!=='unknown'?estimate(row.model,projected):null;
    const payload=projected?JSON.stringify(projected):null;
    const before=prior.get(row.session,row.response);
    if(before){
      if(before.model!==row.model||before.status!==row.status||before.usage!==payload||before.nanos!==(metered?.nanos??null))throw Error('Conflicting voice receipt.');
      return false;
    }
    insert.run(row.session,row.response,row.model,row.status,at,payload,metered?.nanos??null);
    return true;
  }
  return {
    transact,
    begin({session,model,actor=null,feature='realtime-response',at}){
      if(!isCode(session)||!isCode(model)||(actor!==null&&!isCode(actor))||!features.has(feature)||!validTimestamp(at))throw Error('Invalid voice metering scope.');
      return serial(()=>begin.run(session,model,actor,at,feature));
    },
    finish({session,status,at}){
      if(!isCode(session)||!purposes.has(status)||status==='observing'||!validTimestamp(at))throw Error('Invalid voice session closure.');
      return serial(()=>{
        const current=sessionLookup.get(session);
        if(!current||at<current.started)throw Error('Voice session closure has no matching start.');
        return stop.run(at,status,session).changes===1;
      });
    },
    record:(row,at)=>serial(()=>record(row,at)),
    snapshot({from,through,maxRows=10000}){
      if(!validTimestamp(from)||!validTimestamp(through)||from>through||
        through-from>31*86400000||!Number.isSafeInteger(maxRows)||maxRows<1||maxRows>10000)throw Error('Invalid voice report scope.');
      return serial(()=>{
        const sessions=sessionRows.all(through,from,maxRows+1),responses=responseRows.all(from,through,maxRows+1);
        return {sessions:sessions.slice(0,maxRows),responses:responses.slice(0,maxRows),truncated:sessions.length>maxRows||responses.length>maxRows};
      });
    },
    async close(){if(closing)return;closing=true;await tail;db.close();},
  };
}
module.exports={openRealtimeMeterStore};
