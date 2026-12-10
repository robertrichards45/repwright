"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {nextBuildNumber}=require("./testflight-build-number.cjs");
for(const [local,remote,project,expected] of [["9","","1","10"],["9","15","3","16"],["9","15","21","22"],["9","0","1","10"],["9"," 42\n","3","43"]]) {
  test("build number "+[local,remote,project].join("/"),()=>assert.equal(nextBuildNumber(local,remote,project),expected));
}
for(const bad of ["error","1.2","-1","9007199254740991"]) {
  test("reject invalid Apple build "+bad,()=>assert.throws(()=>nextBuildNumber("9",bad,"1")));
}
