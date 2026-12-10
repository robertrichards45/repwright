const test=require('node:test'), assert=require('node:assert/strict');
const P=require('../public/plan-image');
function png(w,h){
  const bytes=Buffer.alloc(33);
  Buffer.from([137,80,78,71,13,10,26,10]).copy(bytes);
  bytes.writeUInt32BE(13,8); bytes.write('IHDR',12);
  bytes.writeUInt32BE(w,16);bytes.writeUInt32BE(h,20);
  return bytes;
}
function jpeg(w,h,marker=194){
  const bytes=Buffer.alloc(31);
  Buffer.from([255,216,255,225,0,8,16,16,16,16,16,16,255,marker,0,11,8]).copy(bytes);
  bytes.writeUInt16BE(h,17); bytes.writeUInt16BE(w,19);
  return bytes;
}
test('inspect PNG and JPEG headers without decoding or requesting a file',async()=>{
  assert.deepEqual(P.dimensions(png(1250,520)),{width:1250,height:520,format:'png'});
  assert.deepEqual(P.dimensions(jpeg(1440,900)),{width:1440,height:900,format:'jpeg'});
  assert.deepEqual(await P.inspect(new Blob([jpeg(1440,900,192)],{type:'image/jpeg'})),{width:1440,height:900,format:'jpeg'});
  assert.deepEqual(await P.inspect(new Blob([png(390,162)])),{width:390,height:162,format:'png'});
});
test('reject incorrect or oversized input before reading beyond the bounded header',async()=>{
  assert.throws(()=>P.dimensions(png(4000,2000)),/6 megapixels/);
  assert.throws(()=>P.dimensions(png(6000,100)),/4,000/);
  assert.throws(()=>P.dimensions(jpeg(100,0)),/6 megapixels/);
  assert.throws(()=>P.dimensions(Buffer.from('<svg viewBox="0 0 500 500"></svg>')),/standard PNG or JPEG/);
  assert.throws(()=>P.dimensions(jpeg(1000,1000,218)),/standard PNG or JPEG/);
  const truncated=jpeg(100,100);truncated[5]=255;
  assert.throws(()=>P.dimensions(truncated),/standard PNG or JPEG/);
  await assert.rejects(P.inspect(new Blob([png(390,162)],{type:'image/svg+xml'})),/standard PNG or JPEG/);
  let read=false;
  await assert.rejects(P.inspect({size:P.maxBytes+1,slice(){read=true;}}),/2 MB/);
  assert.equal(read,false);
  const observed=[];
  assert.equal((await P.inspect({size:P.maxBytes,type:'image/png',slice(...args){observed.push(args);return new Blob([png(390,162)]);}})).height,162);
  assert.deepEqual(observed,[[0,P.maxHead]]);
});

test('versioned OCR engine assets match checked hashes and are not in startup cache',()=>{
  const fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path');
  const root=path.resolve(__dirname,'..'),dir=path.join(root,'vendor','plan-ocr-7.0.0');
  const listing=fs.readFileSync(path.join(dir,'SHA256SUMS'),'utf8').trim().split('\n');
  assert.equal(listing.length,5);
  let size=0;
  for(const line of listing){
    const [sha,file]=line.split('  ');
    assert.match(sha,/^[\da-f]{64}$/);
    assert.match(file,/^[\w.\-]+$/);
    const data=fs.readFileSync(path.join(dir,file));
    assert.equal(crypto.createHash('sha256').update(data).digest('hex'),sha);
    size+=data.length;
  }
  assert.ok(size<6*1024*1024);
  const sw=fs.readFileSync(path.join(root,'public','sw.js'),'utf8');
  assert.doesNotMatch(sw,/tesseract|traineddata|plan-ocr-7/);
  assert.match(sw,/"plan-image\.js"/);
});


test("local history OCR imports only explicit, complete user-checked workout rows",()=>{
  const {parseCheckedLocalText:parse}=require("../public/workout-screenshot");
  const lines=["Workout: Evening bench","Date: 2026-12-01 17:30","Exercise: Bench press","Warm-up 1: 20 kg × 10","Set 1: 60 kg x 8","Set 2: 65 kg x 6"];
  assert.deepEqual(parse(lines.join("\n")),[{name:"Evening bench",date:"2026-12-01",time:"17:30",exercises:[{
    name:"Bench press",kind:"strength",sets:[{t:"w",w:20,u:"kg",r:10},{t:"n",w:60,u:"kg",r:8},{t:"n",w:65,u:"kg",r:6}]
  }]}]);
  for(const bad of [
    lines.join("\n").replace("2026-12-01","2026-02-30"),
    lines.join("\n").replace("60 kg","60"), lines.join("\n").replace("65 kg","2065 kg"),
    lines.join("\n").replace("Set 2","Set 1"),lines.slice(0,3).join("\n"),
    lines.slice(1).join("\n"),lines.join("\n")+"\nMaybe another set, not sure"
  ])assert.throws(()=>parse(bad));
});

test('cancelled local OCR preparation never reports success or starts a subsequent asset request',async()=>{
  const fs=require('node:fs'),vm=require('node:vm');
  const src=fs.readFileSync(require.resolve('../public/plan-image.js'),'utf8');
  for(const cancelAt of ['match','last-add']){
    const c=new AbortController(),calls=[];
    const cache={match:async path=>{
      calls.push('match');
      if(cancelAt==='match')c.abort();
      return false;
    },add:async request=>{calls.push('add');if(calls.filter(x=>x==='add').length===5)c.abort();}};
    const module={exports:{}};
    vm.runInNewContext(src,{module,Request:class{},navigator:{serviceWorker:{controller:{}}},caches:{open:async()=>cache}});
    await assert.rejects(module.exports.prepare(c.signal),/Image reading cancelled/);
    if(cancelAt==='match')assert.deepEqual(calls,['match']);
    else assert.equal(calls.filter(x=>x==='add').length,5);
  }
});
test('cancellation during cached OCR readiness stops before loading the engine or starting a deadline',async()=>{
  const fs=require('node:fs'),vm=require('node:vm');
  const src=fs.readFileSync(require.resolve('../public/plan-image.js'),'utf8');
  for(const cached of [true,false]){
    const c=new AbortController(),module={exports:{}};
    let starts=0,timers=0;
    vm.runInNewContext(src,{module,Uint8Array,DataView,navigator:{serviceWorker:{controller:{}}},
      caches:{open:async()=>({match:async()=>{c.abort();return cached?{}:undefined;}})},
      Tesseract:{get createWorker(){starts++;return async()=>{throw Error('Unexpected worker');}}},
      setTimeout(){timers++;return 1;},clearTimeout(){}});
    await assert.rejects(module.exports.recognize(new Blob([png(390,162)]),c.signal),/Image reading cancelled/);
    assert.equal(starts,0);
    assert.equal(timers,0);
  }
});
