const test=require("node:test");
const assert=require("node:assert/strict");
const {classifyLaunchLink}=require("../mobile/launch-link.ts");
test("widget navigation is an exact route separate from Coach check-in",()=>{
  assert.equal(classifyLaunchLink("repwright://workout"),"workout");
  assert.equal(classifyLaunchLink("repwright://workout/"),"workout");
  assert.equal(classifyLaunchLink("repwright://today"),"today");
  assert.equal(classifyLaunchLink("repwright://coach/check-in/"),"check-in");
  for(const unexpected of ["repwright://workout?mic=true","repwright://workout#train","repwright://workout/extra","repwright://coach/workout","https://repwright-production.up.railway.app/workout",undefined,null])
    assert.equal(classifyLaunchLink(unexpected),null);
});
