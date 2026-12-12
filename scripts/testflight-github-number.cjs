"use strict";
const fs = require("node:fs");
const { validateConfig } = require("./testflight-release-gate.cjs");

function allocateBuildNumber(base, run, attempt, previous) {
  if (![base,run,attempt,previous].every(value => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)))) {
    throw Error("Build base, run, attempt, and checked-in build must be positive integers");
  }
  const major = Number(base) + Math.floor((Number(run) - 1) / 100);
  if (major > 9999 || Number(attempt) > 99 || major <= Number(previous)) {
    throw Error("Build number is exhausted or below the checked-in build. Use a higher build base.");
  }
  return [major, (Number(run) - 1) % 100, Number(attempt)].join(".");
}

module.exports = {allocateBuildNumber};
if (require.main === module) {
  const file = process.argv[2];
  const config = JSON.parse(fs.readFileSync(file,"utf8"));
  const {buildNumber} = validateConfig(config.expo);
  config.expo.ios.buildNumber = allocateBuildNumber(process.env.BUILD_BASE || "1000",process.env.GITHUB_RUN_NUMBER,
    process.env.GITHUB_RUN_ATTEMPT,buildNumber);
  fs.writeFileSync(file,JSON.stringify(config,null,2)+"\n");
  console.log("Native version "+config.expo.version+" ("+config.expo.ios.buildNumber+")");
}
