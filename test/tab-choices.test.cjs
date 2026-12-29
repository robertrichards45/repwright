const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs");
const U = require("../public/coach-unified-tools.js"), app = fs.readFileSync(require.resolve("../public/app.js"), "utf8");
test("the tab choices on screen and the ones Coach can set are the same list", () => {
  const block = app.slice(app.indexOf("const TAB_CHOICES"), app.indexOf("const TAB_INFO"));
  const keys = [...block.matchAll(/\["([a-z]+)","[^"]+","([a-z]+)","[^"]+"\]/g)].map(m => m[1]);
  assert.ok(keys.length >= 20);
  assert.deepEqual([...keys].sort(), [...U.SETTINGS_SCHEMA.tabs.values].sort());
  for (const key of keys) assert.ok(app.includes(`VIEWS.${key} =`) || app.includes(`VIEWS.${key}=`) || fs.readdirSync("public").some(f => f.endsWith(".js") && fs.readFileSync("public/" + f, "utf8").match(new RegExp("VIEWS\\." + key + "\\s*="))), key);
});
test("Coach's tab change keeps order, drops the fixed ends and refuses a fifth", () => {
  assert.deepEqual(U.checkSetting("tabs", ["today", "history", "coach", "history", "more"]), {ok:true, value:["history", "coach"]});
  assert.equal(U.checkSetting("tabs", ["train", "plan", "coach", "fuel", "body"]).ok, false);
  assert.equal(U.checkSetting("tabs", ["owner"]).ok, false);
});
