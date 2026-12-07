'use strict';

/*
 * Server-only record transition contract. No routes, credentials, users or storage adapter are enabled.
 * The caller must obtain ownerId from authenticated identity, then run both the entity write and receipt
 * write in one durable, serializable transaction scoped to that owner. Never trust an owner in an envelope.
 */
const {createHash}=require('node:crypto');
const KINDS=new Set(['program','workout','meal','measurement','goal','fitness-test','fitness-result']);
const FIELDS=new Set(['operationId','recordId','kind','intent','baseRevision','data']);
const IDENT=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,96}$/.test(v);
const REV=v=>Number.isSafeInteger(v)&&v>=0&&v<Number.MAX_SAFE_INTEGER;
const plain=v=>v&&typeof v==='object'&&!Array.isArray(v)&&[Object.prototype,null].includes(Object.getPrototypeOf(v));
const LIMIT_BYTES=256*1024;

function error(message){throw new TypeError(message);}
function own(o,k){return Object.hasOwn(o,k);}

function canonicalJson(value){
  let nodes=0, stringBytes=0;
  function charge(s){
    stringBytes+=Buffer.byteLength(s,'utf8');
    if(stringBytes>LIMIT_BYTES)error('Record is too large.');
  }
  function copy(v,depth){
    if(++nodes>25000||depth>24)error('Record is too complex.');
    if(v===null||typeof v==='boolean')return v;
    if(typeof v==='string'){charge(v);return v;}
    if(typeof v==='number'&&Number.isFinite(v))return v;
    if(Array.isArray(v)){if(v.length>25000)error('Record is too complex.');return v.map(x=>copy(x,depth+1));}
    if(!plain(v))error('Record must contain only JSON values.');
    const out=Object.create(null);
    for(const k of Object.keys(v).sort()){
      charge(k);
      if(['__proto__','constructor','prototype'].includes(k))error('Unsupported record field.');
      const desc=Object.getOwnPropertyDescriptor(v,k);
      if(!desc||!('value' in desc))error('Record must contain only JSON values.');
      out[k]=copy(desc.value,depth+1);
    }
    return out;
  }
  if(!plain(value))error('Record data must be a JSON object.');
  const text=JSON.stringify(copy(value,0));
  if(Buffer.byteLength(text,'utf8')>LIMIT_BYTES)error('Record is too large.');
  return text;
}

function normalize(input){
  if(!plain(input)||Object.keys(input).some(k=>!FIELDS.has(k)))error('Invalid record operation.');
  const {operationId,recordId,kind,intent,baseRevision}=input;
  if(!IDENT(operationId)||!IDENT(recordId)||!KINDS.has(kind)||!['put','delete'].includes(intent)||!REV(baseRevision))error('Invalid record operation.');
  if(intent==='delete'&&own(input,'data'))error('A deletion cannot contain record data.');
  const payload=intent==='put'?canonicalJson(input.data):null;
  const fingerprint=createHash('sha256').update(JSON.stringify([recordId,kind,intent,baseRevision,payload])).digest('hex');
  return {operationId,recordId,kind,intent,baseRevision,payload,fingerprint};
}

async function applyRecordOperation(store,authenticatedOwnerId,input){
  if(!IDENT(authenticatedOwnerId)||typeof store?.transact!=='function')error('An authenticated account and transaction store are required.');
  const op=normalize(input);
  return store.transact(authenticatedOwnerId,async tx=>{
    const oldReceipt=await tx.getReceipt(op.operationId);
    if(oldReceipt){
      if(oldReceipt.fingerprint!==op.fingerprint)return {status:'operation_mismatch'};
      return {status:'replayed',revision:oldReceipt.revision,deleted:oldReceipt.deleted};
    }
    const prior=await tx.getRecord(op.kind,op.recordId);
    // Scope records and receipts by the authenticated owner in the adapter as well.
    if(prior?.deleted)return {status:'deleted',revision:prior.revision};
    const current=prior?.revision??0;
    if(current!==op.baseRevision)return {status:'conflict',revision:current};
    if(!REV(current+1))return {status:'revision_limit',revision:current};
    if(op.intent==='delete'&&!prior)return {status:'not_found'};
    const deleted=op.intent==='delete',revision=current+1;
    const row={kind:op.kind,recordId:op.recordId,revision,deleted,...(deleted?{}:{data:JSON.parse(op.payload)})};
    // Deletion replaces the active payload with metadata. A separate retention policy must govern backups.
    await tx.putRecord(row);
    await tx.putReceipt(op.operationId,{fingerprint:op.fingerprint,revision,deleted});
    return {status:'applied',revision,deleted};
  });
}
module.exports={applyRecordOperation};
