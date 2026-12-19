const test=require("node:test"),assert=require("node:assert/strict"),fs=require("fs"),os=require("os"),path=require("path");
const {webBuildFingerprint,minNativeVersion}=require("../web-build");
test("fingerprint changes with app code and ignores artwork",()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"wb-"));
  fs.writeFileSync(path.join(dir,"app.js"),"one");fs.writeFileSync(path.join(dir,"index.html"),"<p>");
  const a=webBuildFingerprint(dir);assert.match(a,/^[0-9a-f]{16}$/);
  fs.writeFileSync(path.join(dir,"logo.webp"),"x");assert.equal(webBuildFingerprint(dir),a);
  fs.writeFileSync(path.join(dir,"app.js"),"two");assert.notEqual(webBuildFingerprint(dir),a);
  assert.equal(webBuildFingerprint(path.join(dir,"missing")),null);
});
test("the real public folder has a fingerprint",()=>assert.match(webBuildFingerprint(path.join(__dirname,"..","public")),/^[0-9a-f]{16}$/));
test("minimum iPhone app version accepts only plain version numbers",()=>{
  assert.equal(minNativeVersion("1.6.0"),"1.6.0");assert.equal(minNativeVersion(""),null);assert.equal(minNativeVersion("latest"),null);assert.equal(minNativeVersion("1.6; rm"),null);
});
