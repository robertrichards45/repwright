"use strict";
// A fixed owner offset plus Codemagic's project-wide counter avoids duplicates
// even when Apple has not indexed an earlier upload yet. Fail closed on stale values.
function nextBuildNumber(local, remote, project, offset) {
  const integer=(value,label,allowEmpty=false)=>{
    const s=String(value??"").trim();
    if (!s && allowEmpty) return 0;
    if (!/^(0|[1-9]\d*)$/.test(s) || !Number.isSafeInteger(Number(s))) throw new Error("Invalid "+label);
    return Number(s);
  };
  const previous=integer(local,"local build");
  const apple=integer(remote,"Apple build",true);
  const counter=integer(project,"project build");
  const base=integer(offset,"owner build offset");
  if (previous<1 || counter<1) throw new Error("Build numbers and project counter must be positive");
  const candidate=base+counter;
  if (!Number.isSafeInteger(candidate)) throw new Error("Build number overflow");
  if (candidate<=Math.max(previous,apple)) throw new Error("Build number is not newer; increase owner offset or check Apple state");
  return String(candidate);
}
function validateGate(env) {
  if (env.CM_BRANCH!=="main" || env.CM_PULL_REQUEST_NUMBER) throw Error("Only a main-branch build can distribute");
  if (env.BEYONDREP_TESTFLIGHT_ENABLED!=="1") throw Error("Owner opt-in required");
  if (!/^[1-9]\d*$/.test(env.APP_STORE_APPLE_ID??"")) throw Error("Missing numeric Apple app ID");
  if (!/^(0|[1-9]\d*)$/.test(env.BEYONDREP_TESTFLIGHT_BUILD_OFFSET??"")) throw Error("Missing numeric owner build offset");
  if (!/^[1-9]\d*$/.test(env.PROJECT_BUILD_NUMBER??"")) throw Error("Missing project build counter");
}
module.exports={nextBuildNumber,validateGate};
if(require.main===module){
  if(process.argv[2]==="--gate"){validateGate(process.env);console.log("TestFlight owner/main gate passed");}
  else{
    const fs=require("node:fs");
    const file=process.argv[2];
    const config=JSON.parse(fs.readFileSync(file,"utf8"));
    if(config.expo.ios.bundleIdentifier!=="com.robert.repwright")throw Error("Unexpected bundle identifier");
    config.expo.ios.buildNumber=nextBuildNumber(config.expo.ios.buildNumber,process.argv[3],process.argv[4],process.argv[5]);
    fs.writeFileSync(file,JSON.stringify(config,null,2)+"\n");
    console.log(config.expo.ios.buildNumber);
  }
}
