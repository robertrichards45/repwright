const test=require("node:test");
const assert=require("node:assert/strict");
const {createDetector}=require("../public/wearable-motion");
const config={low:0.2,high:0.8,minCycleMs:400,maxCycleMs:4000,maxGapMs:300};
function feed(d,values,step=200){values.forEach((value,i)=>d.push({at:i*step,value}));return d.finish();}
test("two complete calibrated cycles count twice with local tempo",()=>{
 const d=createDetector(config);
 assert.deepEqual(feed(d,[0,.5,1,.5,0,.5,1,.5,0]),{reps:2,invalid:0,meanCycleMs:800,usable:true});
 assert.equal(d.finish().reps,2);
 assert.equal(d.push({at:1800,value:1}).reps,2);
});
test("stationary motion and starting above threshold do not invent reps",()=>{
 assert.equal(feed(createDetector(config),[0,0,0,0,0]).usable,false);
 assert.equal(feed(createDetector(config),[1,.5,0,.5,0]).reps,0);
});
test("incomplete cycle and implausibly fast movement cannot be submitted",()=>{
 assert.equal(feed(createDetector(config),[0,.5,1]).usable,false);
 assert.equal(feed(createDetector(config),[0,1,0],100).usable,false);
});
test("gap, duplicate, out-of-order, invalid readings poison the capture",()=>{
 for(const bad of [{at:800,value:0},{at:200,value:1},{at:100,value:1},{at:400,value:NaN}]){
  const d=createDetector(config);d.push({at:0,value:0});d.push({at:200,value:.5});d.push(bad);
  assert.equal(d.finish().usable,false);
 }
});
test("invalid calibration rejected",()=>{
 for(const patch of [{low:1},{minCycleMs:0},{maxGapMs:500},{maxCycleMs:Infinity}])
 assert.throws(()=>createDetector({...config,...patch}),RangeError);
});
