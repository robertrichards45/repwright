'use strict';
// BR2-09.04/.05/.06/.07 partial: private, confirmed custom test snapshots and measured gaps.
const {createHash} = require('node:crypto');
const {normalizeCustomSpec,analyzeVerifiedPreparation} = require('./fitness-test-scoring');
const requireThat = (ok,message) => { if (!ok) throw new TypeError(message); };
const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
const date = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0,10) === v;
const digest = v => createHash('sha256').update(JSON.stringify(v)).digest('hex');
function createCustomSnapshot(input) {
  const spec=normalizeCustomSpec(input);
  return {schema:1,official:false,fingerprint:digest(spec),spec};
}
function verifySnapshot(snapshot) {
  requireThat(snapshot && snapshot.schema===1 && snapshot.official===false,'Custom snapshot required');
  const normalized=createCustomSnapshot(snapshot.spec);
  requireThat(normalized.fingerprint===snapshot.fingerprint,'Snapshot version or rules changed');
  return normalized;
}
function appendCustomVersion(history,snapshot) {
  requireThat(Array.isArray(history),'Version history required');
  const previous=history.map(verifySnapshot), next=verifySnapshot(snapshot);
  const same=previous.find(p=>p.spec.id===next.spec.id && p.spec.version===next.spec.version);
  if(same) {
    requireThat(same.fingerprint===next.fingerprint,'Existing version cannot be replaced; confirm a new version');
    return previous;
  }
  return [...previous,next];
}
function analyzePreparation(snapshot,options) {
  return analyzeVerifiedPreparation(verifySnapshot(snapshot),options);
}
module.exports={createCustomSnapshot,verifySnapshot,appendCustomVersion,analyzePreparation};
