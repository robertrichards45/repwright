"use strict";
function nextBuildNumber(local, remote, project) {
  function integer(value, label, allowEmpty=false) {
    const s=String(value ?? "").trim();
    if (!s && allowEmpty) return 0;
    if (!/^\d+$/.test(s) || !Number.isSafeInteger(Number(s))) throw new Error("Invalid "+label);
    return Number(s);
  }
  const result=Math.max(integer(local,"local build"),integer(remote,"Apple build",true),integer(project,"CI build"))+1;
  if (!Number.isSafeInteger(result)) throw new Error("Build number overflow");
  return String(result);
}
module.exports = { nextBuildNumber };
if (require.main === module) {
  const fs = require("node:fs");
  const file = process.argv[2];
  const config = JSON.parse(fs.readFileSync(file, "utf8"));
  if (config.expo.ios.bundleIdentifier !== "com.robert.repwright") throw new Error("Unexpected bundle identifier");
  config.expo.ios.buildNumber = nextBuildNumber(config.expo.ios.buildNumber, process.argv[3], process.argv[4]);
  fs.writeFileSync(file, JSON.stringify(config, null, 2) + "\n");
  console.log(config.expo.ios.buildNumber);
}
