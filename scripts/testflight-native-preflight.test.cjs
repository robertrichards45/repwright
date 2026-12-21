"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {checkNativePreflight}=require("./testflight-native-preflight.cjs");
const source=require("../mobile/app.json").expo;
function fixture(){
  const p=source.ios.infoPlist;
  return {name:source.name,version:source.version,scheme:source.scheme,extra:structuredClone(source.extra),
    ios:{bundleIdentifier:source.ios.bundleIdentifier,buildNumber:source.ios.buildNumber},
    _internal:{modResults:{ios:{infoPlist:{...structuredClone(p),
      CFBundleURLTypes:[{CFBundleURLSchemes:[source.scheme]}],
      NSSpeechRecognitionUsageDescription:"Speech recognition",
      NSHealthShareUsageDescription:"Heart rate",
      NSHealthUpdateUsageDescription:"BeyondRep does not write health data",
      NSLocationAlwaysAndWhenInUseUsageDescription:"Outdoor workouts",
      UIBackgroundModes:[...new Set([...(p.UIBackgroundModes||[]),"location"])]},entitlements:{"com.apple.developer.healthkit":true}}}}};
}
test("evaluated native configuration is compatible without claiming device proof",()=>{
  const r=checkNativePreflight(source,fixture());
  assert.equal(r.status,"PASS"); assert.equal(r.nativeCompilationVerified,false); assert.equal(r.deviceBehaviorVerified,false);
});
for(const [label,mutate] of [
  ["bundle",x=>x.ios.bundleIdentifier="wrong"],
  ["version",x=>x.version="0.0.1"],
  ["build",x=>x.ios.buildNumber="0"],
  ["URL",x=>x.extra.appUrl="https://other.example/"],
  ["scheme",x=>x.scheme="other"],
  ["mod results",x=>delete x._internal],
  ["display name",x=>x._internal.modResults.ios.infoPlist.CFBundleDisplayName="Wrong"],
  ["domain",x=>x._internal.modResults.ios.infoPlist.WKAppBoundDomains.push("other.example")],
  ["deep link",x=>x._internal.modResults.ios.infoPlist.CFBundleURLTypes=[]],
  ["HealthKit",x=>x._internal.modResults.ios.entitlements["com.apple.developer.healthkit"]=false],
  ["HealthKit update purpose",x=>delete x._internal.modResults.ios.infoPlist.NSHealthUpdateUsageDescription],
  ["debug entitlement",x=>x._internal.modResults.ios.entitlements["get-task-allow"]=true],
  ["arbitrary transport",x=>x._internal.modResults.ios.infoPlist.NSAppTransportSecurity={NSAllowsArbitraryLoads:true}],
  ["arbitrary web transport",x=>x._internal.modResults.ios.infoPlist.NSAppTransportSecurity={NSAllowsArbitraryLoadsInWebContent:true}],
  ["arbitrary media transport",x=>x._internal.modResults.ios.infoPlist.NSAppTransportSecurity={NSAllowsArbitraryLoadsForMedia:true}],
  ["transport exceptions",x=>x._internal.modResults.ios.infoPlist.NSAppTransportSecurity={NSExceptionDomains:{"example.com":{}}}],
  ["speech permission",x=>delete x._internal.modResults.ios.infoPlist.NSSpeechRecognitionUsageDescription],
  ["camera permission",x=>x._internal.modResults.ios.infoPlist.NSCameraUsageDescription=""],
  ["photo permission",x=>delete x._internal.modResults.ios.infoPlist.NSPhotoLibraryUsageDescription],
  ["background location",x=>x._internal.modResults.ios.infoPlist.UIBackgroundModes=[]],
  ["background location permission",x=>delete x._internal.modResults.ios.infoPlist.NSLocationAlwaysAndWhenInUseUsageDescription]
]) test("reject "+label,x=>{const f=fixture();mutate(f);assert.throws(()=>checkNativePreflight(source,f),/iOS preflight/);});
test("enabled background audio requires evaluated audio mode",()=>{
  const changed=structuredClone(source);changed.plugins.find(p=>p[0]==="expo-audio")[1].enableBackgroundPlayback=true;
  const f=fixture();f._internal.modResults.ios.infoPlist.UIBackgroundModes=["location"];assert.throws(()=>checkNativePreflight(changed,f),/background audio/);
  f._internal.modResults.ios.infoPlist.UIBackgroundModes.push("audio");
  assert.equal(checkNativePreflight(changed,f).status,"PASS");
});
