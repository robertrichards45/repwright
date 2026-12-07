'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {summarizeReceipts}=require('../realtime-cost-summary');
const row={version:1,session:'s1',response:'r1',model:'gpt-realtime-2.1-mini',estimatedNanos:10000000,transcript:'private-data'};
test('owner projection groups by feature, model, pseudonymous account and session; unknown costs remain visible',()=>{
 const o=summarizeReceipts([row,row,{...row,session:'s2',estimatedNanos:null}],new Map([['s1','acct-1']]));
 assert.deepEqual(o.total,{responses:2,unknownCosts:1,estimatedNanos:1e7,estimatedUsd:.01,complete:false});
 assert.deepEqual(o.dimensions.customer.map(c=>c.id),['acct-1','unattributed']);
 assert.equal(o.dimensions.session.length,2);assert.equal(o.dimensions.model.length,1);
 assert.equal(o.dimensions.feature[0].id,'realtime-response');
 assert.ok(!JSON.stringify(o).includes('private-data'));
 assert.throws(()=>summarizeReceipts([row,{...row,estimatedNanos:0}],new Map()),/Conflicting/);
});
