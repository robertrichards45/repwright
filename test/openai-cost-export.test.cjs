'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {summarizeCostExport}=require('../openai-cost-export');
const at=Date.parse('2026-12-07T00:00:00Z')/1000;
const row=(usd,project,model,extra={})=>({object:'organization.costs.result',amount:{currency:'usd',value:usd},
 project_id:project,model,...extra});
const bucket=(time,results)=>({object:'bucket',start_time:time,end_time:time+86400,results});
const page=(data,more=false)=>({object:'page',data,has_more:more,next_page:more?'cursor_fixture':null});
const range={from:'2026-12-07',through:'2026-12-08',projectId:'proj_fixture'};
test('provider cost export separates matched project from organization components without inferring usage',()=>{
 const p1=page([bucket(at,[row(10.25,'proj_fixture','gpt-realtime-1.5',{api_key_id:'private-key-id'}),
   row(2,null,'gpt-realtime-1.5'),row(3,'proj_other','gpt-realtime-1.5')])],true);
 const p2=page([bucket(at+86400,[row(-1,'proj_fixture',null),row(.01,'proj_fixture','gpt-4.1-mini')])]);
 const out=summarizeCostExport([p1,p2],range);
 assert.equal(out.attributedProjectCost.usd,9.26);
 assert.equal(out.unattributedCost.usd,2);
 assert.equal(out.excludedOtherProjectCosts.usd,3);
 assert.equal(out.projectRowsWithoutModel,1);
 assert.equal(out.allDailyBucketsPresent,true);
 assert.ok(!JSON.stringify(out).includes('private-key-id'));
 assert.throws(()=>summarizeCostExport([p1],range),/Incomplete/);
 assert.throws(()=>summarizeCostExport([p1,page(p1.data)],range),/Overlapping/);
 const partial=summarizeCostExport([p2],range);
 assert.equal(partial.allDailyBucketsPresent,false);
});

test('ranks provider-labeled billing categories without printing identifiers or mistaking other projects for app spend',()=>{
 const out=summarizeCostExport([page([bucket(at,[
   row(13,'proj_fixture','gpt-realtime-1.5',{line_item:'gpt-realtime-1.5, audio_input_tokens',token_type:'input'}),
   row(4,'proj_fixture','gpt-realtime-1.5',{line_item:'gpt-realtime-1.5, audio_input_tokens',token_type:'input'}),
   row(.5,'proj_fixture',null,{line_item:'Audio storage',user_id:'user-private-sensitive',api_key_id:'key-private-sensitive'}),
   row(.01,'proj_fixture','sk-ignoreFixture1234',{line_item:'sk-ignoreFixture1234',token_type:'made-up'}),
   row(19,'proj_other','gpt-realtime-1.5',{line_item:'gpt-realtime-1.5, audio_input_tokens',token_type:'input'})
 ]),bucket(at+86400,[])])],range);
 assert.deepEqual(out.billedLineItems[0],{model:'gpt-realtime-1.5',lineItem:'gpt-realtime-1.5, audio_input_tokens',tokenType:'input',usd:17,rows:2});
 assert.deepEqual(out.dailyAttributedProjectCosts,[{date:'2026-12-07',usd:17.51,rows:4},{date:'2026-12-08',usd:0,rows:0}]);
 assert.equal(out.excludedOtherProjectCosts.usd,19);
 assert.doesNotMatch(JSON.stringify(out),/ignoreFixture|private-sensitive|made-up/);
});
