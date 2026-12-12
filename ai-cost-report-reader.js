'use strict';
// Private, read-only cost report input adapter. Does not enable usage collection or serve HTTP.
const fs=require('node:fs/promises');
const path=require('node:path');
const {constants}=require('node:fs');
const {summarize}=require('./ai-cost-report');
const {isUnsafeMode}=require('./private-file-guard');
const MAX_LEDGER=32*1024*1024,MAX_CATALOG=1024*1024,MAX_ROWS=250000;
const within=(p,root)=>p===root||p.startsWith(root+path.sep);
async function readPrivateSnapshot(file,{privateDir,publicDir,maxBytes}){
  if(!path.isAbsolute(file)||!path.isAbsolute(privateDir)||!path.isAbsolute(publicDir)||!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>MAX_LEDGER)throw Error('Explicit absolute private input paths required');
  const root=await fs.realpath(privateDir),publicRoot=await fs.realpath(publicDir);
  const parent=await fs.realpath(path.dirname(file)),actual=path.join(parent,path.basename(file));
  if(root===publicRoot||within(root,publicRoot)||within(actual,publicRoot)||!within(actual,root))throw Error('Input must stay in the approved private directory outside public assets');
  const handle=await fs.open(actual,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const st=await handle.stat();
    if(!st.isFile()||isUnsafeMode(st.mode)||st.nlink!==1)throw Error('Unsafe report input file');
    if(st.size>maxBytes)throw Error('Report input exceeds size limit');
    // Read a bounded snapshot; concurrent appends are not included until a later report.
    const bytes=Buffer.alloc(st.size);let offset=0;
    while(offset<bytes.length){
      const r=await handle.read(bytes,offset,bytes.length-offset,offset);
      if(!r.bytesRead)throw Error('Report input changed during read; retry');
      offset+=r.bytesRead;
    }
    const after=await handle.stat();
    if(after.size<st.size||after.nlink!==1||isUnsafeMode(after.mode)||!after.isFile())throw Error('Report input changed during read; retry');
    try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{throw Error('Invalid UTF-8 report input');}
  }finally{await handle.close();}
}
function parseLedger(text){
  if(typeof text!=='string'||Buffer.byteLength(text)>MAX_LEDGER)throw Error('Invalid bounded ledger snapshot');
  if(!text)return [];
  if(!text.endsWith('\n'))throw Error('Ledger has an incomplete final line; retry after the write finishes');
  const lines=text.slice(0,-1).split('\n');
  if(lines.length>MAX_ROWS)throw Error('Ledger exceeds row limit');
  return lines.map((line,i)=>{
    try{const row=JSON.parse(line);if(!row||typeof row!=='object'||Array.isArray(row))throw Error();return row;}
    catch{throw Error('Invalid ledger record at line '+(i+1));}
  });
}
async function createPrivateCostReport({ledgerFile,catalogFile,privateDir,publicDir,from,through}){
  const opts={privateDir,publicDir};
  const [raw,catalogRaw]=await Promise.all([
    readPrivateSnapshot(ledgerFile,{...opts,maxBytes:MAX_LEDGER}),
    readPrivateSnapshot(catalogFile,{...opts,maxBytes:MAX_CATALOG})
  ]);
  let catalog;
  try{catalog=JSON.parse(catalogRaw);}catch{throw Error('Invalid price catalog JSON');}
  const report=summarize(parseLedger(raw),catalog,{from,through});
  return {...report,inputSnapshot:'bounded private ledger file; appended records may be excluded until next report'};
}
module.exports={readPrivateSnapshot,parseLedger,createPrivateCostReport};
