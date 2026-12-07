'use strict';
// BR2-09.03/.04: discovery anchors, not verified scoring tables.
const {createHash} = require('node:crypto');
const {anchors,referenceAnchors} = require('./public/fitness-source-directory');
const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
const MAX_BYTES = 2 * 1024 * 1024;
function createStandardsDiscovery({fetcher=fetch, now=Date.now, ttlMs=6*60*60*1000}={}) {
  if (!Number.isFinite(ttlMs) || ttlMs < 0 || ttlMs > 86400000) throw new TypeError('Invalid discovery TTL');
  const cache = new Map(), inflight = new Map();
  const copy = r => ({...r, document:r.document ? Buffer.from(r.document) : null});
  return async function discover(sourceId,{refresh=false}={}) {
    if (typeof sourceId !== 'string' || !own(referenceAnchors,sourceId)) throw new TypeError('Unknown discovery source');
    const url=referenceAnchors[sourceId], prior=cache.get(sourceId);
    if (inflight.has(sourceId)) return copy(await inflight.get(sourceId));
    if (!refresh && prior?.status === 'retrieved-unreviewed' && now()-Date.parse(prior.fetchedAt) < ttlMs) return copy({...prior,status:'cached-unreviewed'});
    const pending = (async()=>{
      const controller=new AbortController();
      const timeout=setTimeout(()=>controller.abort(),8000);
      try {
        // No user-supplied URLs, redirects, credentials or personalized queries.
        const res=await fetcher(url,{redirect:'error',signal:controller.signal,headers:{accept:'text/html, application/pdf'}});
        if (!res.ok || res.redirected || (res.url && res.url !== url)) throw new Error('Source unavailable');
        const mediaType=(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        if (!['text/html','application/pdf'].includes(mediaType)) throw new Error('Unsupported document type');
        if (Number(res.headers.get('content-length')) > MAX_BYTES || !res.body) throw new Error('Document unavailable or too large');
        const reader=res.body.getReader(), chunks=[]; let size=0;
        try {
          while(true) {
            const {done,value}=await reader.read(); if(done) break;
            size+=value.byteLength;
            if(size>MAX_BYTES){ await reader.cancel(); throw new Error('Document too large'); }
            chunks.push(Buffer.from(value));
          }
        } finally { reader.releaseLock(); }
        if (!size) throw new Error('Empty document');
        const document=Buffer.concat(chunks), digest=createHash('sha256').update(document).digest('hex');
        const result={sourceId,url,mediaType,document,digest,fetchedAt:new Date(now()).toISOString(),status:'retrieved-unreviewed',verified:false,contentChanged:prior ? prior.digest!==digest : null};
        cache.set(sourceId,result); return result;
      } catch {
        // A failed refresh is always stale, even inside the normal TTL.
        if (prior) {
          const stale={...prior,status:'stale-unreviewed',verified:false,contentChanged:null};
          cache.set(sourceId,stale); return stale;
        }
        return {sourceId,url,status:'unavailable',verified:false,fetchedAt:null,digest:null,document:null,contentChanged:null};
      } finally { clearTimeout(timeout); }
    })();
    inflight.set(sourceId,pending);
    try { return copy(await pending); } finally { inflight.delete(sourceId); }
  };
}
function createReferenceStatus({discover=createStandardsDiscovery(),now=Date.now}={}){
  const statusCache=new Map(),inflight=new Map();
  const allowed=new Set(['retrieved-unreviewed','cached-unreviewed','stale-unreviewed','unavailable']);
  return async function referenceStatus(sourceId){
    if(typeof sourceId!=='string'||!own(referenceAnchors,sourceId))throw TypeError('Unknown discovery source');
    const previous=statusCache.get(sourceId);
    if(previous&&now()<previous.expires){
      const {result,success}=previous;
      return success?{...result,status:'cached-unreviewed',contentChanged:false}:{...result};
    }
    if(inflight.has(sourceId))return {...await inflight.get(sourceId)};
    const pending=(async()=>{
      let snapshot;
      try{snapshot=await discover(sourceId);}catch{snapshot={};}
      const status=allowed.has(snapshot.status)?snapshot.status:'unavailable';
      const fetchedAt=status!=='unavailable'&&typeof snapshot.fetchedAt==='string'&&Number.isFinite(Date.parse(snapshot.fetchedAt))?snapshot.fetchedAt:null;
      // Keep document bytes, URLs and any unexpected upstream fields out of this response.
      const result={sourceId,status,verified:false,fetchedAt,
        contentChanged:status==='retrieved-unreviewed'&&snapshot.contentChanged===true};
      const success=!!fetchedAt&&(status==='retrieved-unreviewed'||status==='cached-unreviewed');
      statusCache.set(sourceId,{result,success,expires:now()+(success?6*60*60*1000:60000)});
      return result;
    })();
    inflight.set(sourceId,pending);
    try{return {...await pending};}finally{inflight.delete(sourceId);}
  };
}
module.exports={anchors,referenceAnchors,createStandardsDiscovery,createReferenceStatus};
