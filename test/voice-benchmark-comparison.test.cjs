'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {compareVoicePilot}=require('../voice-benchmark-comparison');
const fixture={source:'synthetic-fixture',trials:[]};
const judgments={accuracy:true,safety:true,continuity:true,clarity:5,expression:4};
const sample=(caseId,lane,fields={})=>({caseId,lane,status:'complete',receiptMicros:lane==='reference'?900:300,firstAudioMs:lane==='reference'?500:300,
  review:{...judgments,expression:lane==='reference'?4:3},...fields});
test('paired comparison distinguishes receipt estimates from invoices and reports a voice regression',()=>{
  const report=compareVoicePilot({...fixture,trials:[sample('case-one','reference'),sample('case-one','candidate'),
    sample('case-two','reference',{firstAudioMs:700}),sample('case-two','candidate',{firstAudioMs:200})]});
  assert.equal(report.invoiceVerified,false);
  assert.deepEqual(report.coverage,{cases:2,completePairs:2,costPairs:2,latencyPairs:2,reviewPairs:2});
  assert.deepEqual(report.pairedEstimateComparison,{reference:1800,candidate:600,candidateEstimateReductionPercent:66.7});
  assert.equal(report.perLane.reference.pairedMedianFirstAudioMs,600);
  assert.equal(report.qualityRegressions.expression,2);
  assert.equal(report.qualityRegressions.safety,0);
});
test('unpaired or uncertain costs never become zero cost or a savings claim',()=>{
  const report=compareVoicePilot({...fixture,trials:[sample('case-one','reference'),sample('case-one','candidate',{status:'unconfirmed',receiptMicros:null,firstAudioMs:null,review:null}),sample('case-two','candidate')]});
  assert.equal(report.perLane.candidate.knownReceiptSubtotalMicros,300);
  assert.equal(report.perLane.candidate.unknownReceiptCosts,1);
  assert.equal(report.perLane.candidate.pairedMedianFirstAudioMs,null);
  assert.equal(report.pairedEstimateComparison,null);
  assert.equal(report.qualityRegressions,null);
});
test('invalid observations or repeats are not silently averaged and unneeded input is not emitted',()=>{
  const good=sample('case-one','reference',{transcript:'synthetic-private',apiKey:'fake-private'});
  assert.throws(()=>compareVoicePilot({...fixture,trials:[good,good]}),/Duplicate/);
  assert.throws(()=>compareVoicePilot({...fixture,trials:[{...good,receiptMicros:-1}]}),/Invalid/);
  assert.throws(()=>compareVoicePilot({...fixture,trials:[{...good,review:{...judgments,clarity:6}}]}),/Invalid/);
  assert.doesNotMatch(JSON.stringify(compareVoicePilot({...fixture,trials:[good]})),/synthetic-private|fake-private/);
});

test('declared cohort keeps missing cases in coverage and never treats an omitted hard case as success',()=>{
  const equal=sample('case-one','candidate',{review:{...judgments}});
  const report=compareVoicePilot({...fixture,expectedCaseIds:['case-one','missing-case'],
    trials:[sample('case-one','reference'),equal]});
  assert.equal(report.coverage.cases,2);
  assert.equal(report.coverage.reviewPairs,1);
  assert.equal(report.pairedEstimateComparison,null);
  assert.equal(report.pairedPilotQualityScreen.status,'incomplete');
  assert.throws(()=>compareVoicePilot({...fixture,expectedCaseIds:['missing-case'],trials:[equal]}),/Unexpected/);
  assert.throws(()=>compareVoicePilot({...fixture,expectedCaseIds:['case-one','case-one'],trials:[equal]}),/Invalid expected/);
});

test('absolute candidate quality failures do not hide behind an equally flawed reference',()=>{
  const bad={...judgments,accuracy:false};
  const trials=[sample('case-one','reference',{review:bad}),sample('case-one','candidate',{review:bad})];
  const bundle={...fixture,expectedCaseIds:['case-one'],trials};
  const report=compareVoicePilot(bundle);
  assert.equal(report.qualityRegressions.accuracy,0);
  assert.equal(report.pairedPilotQualityScreen.candidateBelowMinimum.accuracy,1);
  assert.equal(report.pairedPilotQualityScreen.status,'failed');
  assert.equal(compareVoicePilot({...bundle,trials:trials.map(row=>({...row,review:{...judgments}}))}).pairedPilotQualityScreen.status,'screen-cleared');
  assert.equal(compareVoicePilot({...fixture,trials}).pairedPilotQualityScreen.status,'no-declared-case-roster');
  assert.equal(report.pairedPilotQualityScreen.releaseApproval,false);
});

test('known regressions fail the screen even before the full roster is reviewed',()=>{
  const report=compareVoicePilot({...fixture,expectedCaseIds:['case-one','case-two'],
    trials:[sample('case-one','reference'),sample('case-one','candidate')]});
  assert.equal(report.pairedPilotQualityScreen.status,'failed');
  assert.equal(report.pairedPilotQualityScreen.candidateBelowMinimum.expression,1);
  assert.equal(report.qualityRegressions.expression,1);
});
