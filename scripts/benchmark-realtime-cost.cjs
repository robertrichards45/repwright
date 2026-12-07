'use strict';
const {RATE_DATE,RATE_SOURCE,scenario}=require('../realtime-cost');
const durations=[15,30,60,180,360];
const profiles=[
  ['Existing default, audio-to-audio',{model:'gpt-realtime-1.5'}],
  ['New flagship, same traffic',{model:'gpt-realtime-2.1'}],
  ['Current Mini, same traffic',{model:'gpt-realtime-2.1-mini'}],
  ['Mini, 35% handled locally and shorter request context',{model:'gpt-realtime-2.1-mini',localShare:.35,contextTokens:450,historyTurns:10}]
];
console.log(JSON.stringify({status:'synthetic only; not actual provider charges or measured quality',priceChecked:RATE_DATE,priceSource:RATE_SOURCE,
  scenarios:profiles.map(([label,config])=>({label,durations:durations.map(min=>scenario(min,config))}))},null,2));
