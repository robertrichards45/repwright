"use strict";
// Inspect Expo's evaluated static iOS mods. This is not a compiled-app or
// device test. No Apple credentials, network calls or generated native files.
const fs = require("node:fs");
const { validateConfig } = require("./testflight-release-gate.cjs");

function checkNativePreflight(source, evaluated) {
  const expected = validateConfig(source);
  const requireCheck = (ok, label) => { if (!ok) throw Error("iOS preflight: " + label); };
  requireCheck(evaluated?.ios?.bundleIdentifier === expected.bundleIdentifier, "evaluated bundle identity differs");
  requireCheck(evaluated.name === source.name && evaluated.version === expected.version, "evaluated name or version differs");
  requireCheck(evaluated.ios.buildNumber === expected.buildNumber, "evaluated build number differs");
  requireCheck(evaluated.scheme === source.scheme && evaluated.extra?.appUrl === source.extra.appUrl, "evaluated app URL or scheme differs");
  const mods = evaluated?._internal?.modResults?.ios;
  requireCheck(mods?.infoPlist && mods?.entitlements, "Expo static iOS mod results missing");
  const info = mods.infoPlist;
  const ent = mods.entitlements;
  requireCheck(info.CFBundleDisplayName === source.name, "generated display name differs");
  requireCheck(Array.isArray(info.WKAppBoundDomains) && info.WKAppBoundDomains.length === 1 &&
    info.WKAppBoundDomains[0] === new URL(source.extra.appUrl).hostname, "generated app-bound domain differs");
  requireCheck(Array.isArray(info.CFBundleURLTypes) && info.CFBundleURLTypes.some(u =>
    Array.isArray(u?.CFBundleURLSchemes) && u.CFBundleURLSchemes.includes(source.scheme)), "generated deep-link scheme missing");
  const descriptions = ["NSCameraUsageDescription","NSMicrophoneUsageDescription","NSLocationWhenInUseUsageDescription",
    "NSPhotoLibraryUsageDescription","NSSpeechRecognitionUsageDescription","NSHealthShareUsageDescription",
    "NSHealthUpdateUsageDescription"];
  for (const key of descriptions) requireCheck(typeof info[key] === "string" && info[key].trim().length > 0, "missing generated " + key);
  requireCheck(ent["com.apple.developer.healthkit"] === true, "generated HealthKit entitlement missing");
  requireCheck(ent["get-task-allow"] !== true, "unexpected explicit debug entitlement");
  const ats = info.NSAppTransportSecurity ?? {};
  for (const key of ["NSAllowsArbitraryLoads","NSAllowsArbitraryLoadsInWebContent","NSAllowsArbitraryLoadsForMedia"])
    requireCheck(ats[key] !== true, "unrestricted transport security override: " + key);
  requireCheck(Object.keys(ats.NSExceptionDomains ?? {}).length === 0, "unexpected transport domain exceptions");
  const plugins = new Map(source.plugins.filter(Array.isArray));
  const backgroundModes = info.UIBackgroundModes ?? [];
  requireCheck(Array.isArray(backgroundModes), "invalid background modes");
  if (plugins.get("expo-location")?.isIosBackgroundLocationEnabled === true) {
    requireCheck(backgroundModes.includes("location"), "configured background location mode missing");
    requireCheck(typeof info.NSLocationAlwaysAndWhenInUseUsageDescription === "string" &&
      info.NSLocationAlwaysAndWhenInUseUsageDescription.trim(), "missing background location permission");
  }
  const audio = plugins.get("expo-audio") || {};
  if (audio.enableBackgroundPlayback === true || audio.enableBackgroundRecording === true)
    requireCheck(backgroundModes.includes("audio"), "configured background audio mode missing");
  return { status:"PASS", bundleIdentifier:expected.bundleIdentifier, version:expected.version,
    buildNumber:expected.buildNumber, generatedBackgroundModes:[...backgroundModes],
    nativeCompilationVerified:false, deviceBehaviorVerified:false };
}
module.exports={checkNativePreflight};
if(require.main===module){
  if(process.argv.length!==4) throw Error("Usage: node scripts/testflight-native-preflight.cjs APP_JSON EXPO_INTROSPECT_JSON");
  const source=JSON.parse(fs.readFileSync(process.argv[2],"utf8")).expo;
  const evaluated=JSON.parse(fs.readFileSync(process.argv[3],"utf8"));
  console.log(JSON.stringify(checkNativePreflight(source,evaluated),null,2));
}
