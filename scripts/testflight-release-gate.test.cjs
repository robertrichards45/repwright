"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { validateConfig, validateManifest, fileDigest, promote } = require("./testflight-release-gate.cjs");
// Creating symlinks on Windows needs Developer Mode or elevation; skip those fixtures where it is refused.
const symlinkTestSkip=(()=>{try{const d=fs.mkdtempSync(path.join(os.tmpdir(),"rw-symlink-probe-"));fs.symlinkSync(d,path.join(d,"link"));fs.rmSync(d,{recursive:true,force:true});return false;}catch{return "This Windows account cannot create symlinks (Developer Mode or elevation needed)";}})();
const cfg = {
  name:"BeyondRep", scheme:"repwright", version:"1.5.1",
  ios:{bundleIdentifier:"com.robert.repwright",buildNumber:"1001",infoPlist:{
    CFBundleDisplayName:"BeyondRep",WKAppBoundDomains:["repwright-production.up.railway.app"],
    NSCameraUsageDescription:"camera",NSMicrophoneUsageDescription:"mic",
    NSLocationWhenInUseUsageDescription:"location",NSPhotoLibraryUsageDescription:"photos"
  }},
  extra:{appUrl:"https://repwright-production.up.railway.app/"},
  plugins:[["@kingstinct/react-native-healthkit",{NSHealthShareUsageDescription:"heart rate"}],["expo-speech-recognition",{}],["expo-audio",{}]]
};
const bytes=Buffer.from("synthetic IPA");
const sha="a".repeat(40);
const manifest={sourceCommit:sha,bundleIdentifier:cfg.ios.bundleIdentifier,marketingVersion:cfg.version,buildNumber:cfg.ios.buildNumber,distribution:"internal-testflight-only",ipaSha256:crypto.createHash("sha256").update(bytes).digest("hex")};
test("valid native configuration",()=>assert.equal(validateConfig(cfg).buildNumber,"1001"));
for (const [name,mutate] of [
  ["identity",x=>x.ios.bundleIdentifier="bad"],["origin",x=>x.extra.appUrl="https://bad.example/"],
  ["scheme",x=>x.scheme="bad"],["version",x=>x.version="1.2"],["build",x=>x.ios.buildNumber="0"],
  ["microphone",x=>delete x.ios.infoPlist.NSMicrophoneUsageDescription],["domain",x=>x.ios.infoPlist.WKAppBoundDomains=[]],
  ["health",x=>x.plugins.shift()],["audio",x=>x.plugins.pop()]
]) test("reject configuration "+name,()=>{const x=structuredClone(cfg);mutate(x);assert.throws(()=>validateConfig(x))});
test("valid manifest",()=>assert.doesNotThrow(()=>validateManifest(manifest,cfg,sha,bytes)));
for (const [key,value] of Object.entries({sourceCommit:"b".repeat(40),bundleIdentifier:"wrong",marketingVersion:"2.0.0",buildNumber:"1000",distribution:"public",ipaSha256:"bad"}))
  test("reject manifest "+key,()=>assert.throws(()=>validateManifest({...manifest,[key]:value},cfg,sha,bytes)));
test("reject modified IPA",()=>assert.throws(()=>validateManifest(manifest,cfg,sha,Buffer.from("changed"))));
function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"beyondrep-release-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.mkdirSync(path.join(root,"mobile"));
  const pending=path.join(root,"build/testflight-quarantine"), ready=path.join(root,"build/testflight");
  fs.mkdirSync(pending,{recursive:true});
  fs.writeFileSync(path.join(root,"mobile/app.json"),JSON.stringify({expo:cfg}));
  fs.writeFileSync(path.join(pending,"BeyondRep.ipa"),bytes);
  fs.writeFileSync(path.join(pending,"manifest.json"),JSON.stringify(manifest));
  return {root,pending,ready};
}
test("verified directory promoted atomically",t=>{const f=fixture(t);promote(f.root,sha);assert.ok(fs.existsSync(path.join(f.ready,"BeyondRep.ipa")));assert.ok(!fs.existsSync(f.pending));});
test("wrong SHA leaves artifact quarantined",t=>{const f=fixture(t);assert.throws(()=>promote(f.root,"b".repeat(40)));assert.ok(!fs.existsSync(f.ready));assert.ok(fs.existsSync(f.pending));});
test("duplicate IPA leaves artifact quarantined",t=>{const f=fixture(t);fs.writeFileSync(path.join(f.pending,"Other.ipa"),bytes);assert.throws(()=>promote(f.root,sha));assert.ok(!fs.existsSync(f.ready));});
test("existing publishing directory not overwritten",t=>{const f=fixture(t);fs.mkdirSync(f.ready);assert.throws(()=>promote(f.root,sha));assert.ok(fs.existsSync(f.pending));});

test("reject additional trusted domain",()=>{const x=structuredClone(cfg);x.ios.infoPlist.WKAppBoundDomains.push("example.com");assert.throws(()=>validateConfig(x));});
test("reject non-string domain list",()=>{const x=structuredClone(cfg);x.ios.infoPlist.WKAppBoundDomains="repwright-production.up.railway.app";assert.throws(()=>validateConfig(x));});
test("reject duplicate plugin declarations",()=>{const x=structuredClone(cfg);x.plugins.push("expo-audio");assert.throws(()=>validateConfig(x));});
test("reject numeric or unsafe build numbers",()=>{for(const build of [1001,"9007199254740992"]){const x=structuredClone(cfg);x.ios.buildNumber=build;assert.throws(()=>validateConfig(x));}});
test("stream hash across multiple chunks",t=>{const f=fixture(t);const p=path.join(f.pending,"BeyondRep.ipa");const data=Buffer.alloc(2*1024*1024+17,42);fs.writeFileSync(p,data);assert.equal(fileDigest(p),crypto.createHash("sha256").update(data).digest("hex"));});
test("reject empty artifact",t=>{const f=fixture(t);fs.truncateSync(path.join(f.pending,"BeyondRep.ipa"),0);assert.throws(()=>promote(f.root,sha));assert.ok(!fs.existsSync(f.ready));});
test("reject symlink IPA",{skip:symlinkTestSkip},t=>{const f=fixture(t);const p=path.join(f.pending,"BeyondRep.ipa");fs.renameSync(p,path.join(f.root,"target"));fs.symlinkSync(path.join(f.root,"target"),p);assert.throws(()=>promote(f.root,sha));assert.ok(!fs.existsSync(f.ready));});
test("reject hardlinked IPA",t=>{const f=fixture(t);fs.linkSync(path.join(f.pending,"BeyondRep.ipa"),path.join(f.root,"target"));assert.throws(()=>promote(f.root,sha));assert.ok(!fs.existsSync(f.ready));});
test("reject symlink manifest",{skip:symlinkTestSkip},t=>{const f=fixture(t);const p=path.join(f.pending,"manifest.json");fs.renameSync(p,path.join(f.root,"target"));fs.symlinkSync(path.join(f.root,"target"),p);assert.throws(()=>promote(f.root,sha));});
test("reject symlink quarantine directory",{skip:symlinkTestSkip},t=>{const f=fixture(t);const target=path.join(f.root,"target");fs.renameSync(f.pending,target);fs.symlinkSync(target,f.pending);assert.throws(()=>promote(f.root,sha));});
test("reject dangling destination symlink",{skip:symlinkTestSkip},t=>{const f=fixture(t);fs.symlinkSync(path.join(f.root,"missing"),f.ready);assert.throws(()=>promote(f.root,sha));assert.ok(fs.lstatSync(f.ready).isSymbolicLink());});
