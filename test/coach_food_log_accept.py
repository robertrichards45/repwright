"""Nutrition diary editing by Coach: "change the chicken breast to 8 ounces" resizes an entry with a recorded amount, "I only ate half of that" halves the last food logged today, "remove the snack I just
logged" removes it, "move that meal to yesterday" moves it to yesterday's diary, and "the protein bar was 250 calories"
sets that entry's recorded values, "rename the protein bar to Quest Bar" renames it and "I had another chicken breast" logs a copy today. Each shows the change first, saves only
on yes, "no" saves nothing and "undo that" puts the entry back. Synthetic records, no AI consent, all non-loopback traffic
blocked."""
import asyncio, os, sys
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("RW_BASE", "http://127.0.0.1:3187")
DAYS = """const key = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const now = new Date(), y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);"""
SEED = """async () => { %s
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  Object.assign(st, {imported:true, welcomeDismissed:true});
  Object.assign(st.settings, {units:'lb', nutritionOn:true, aiConsent:false, guideAutoStart:false, guideSpoken:false, readinessCheckIn:false, guidedWarmupOffer:false, automaticWorkoutReviews:false});
  await RWDB.put('kv','state', st);
  await RWDB.put('meals', key(now), [{id:'f1', name:'Oatmeal', src:'manual', cal:300, protein:10, carbs:54, fat:6},
    {id:'f2', name:'Protein bar', src:'manual', cal:210, protein:20, carbs:22, fat:7}]);
  await RWDB.put('meals', key(y), [{id:'k1', name:'Chicken breast (6 oz)', src:'estimate', cal:270, protein:51, fat:6}]);
}""" % DAYS
DIARY = """async () => { %s
  const pick = list => (list || []).map(e => [e.id, e.cal]);
  return {today:pick(await RWDB.get('meals', key(now))), yesterday:pick(await RWDB.get('meals', key(y)))}; }""" % DAYS

class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390, "height":844}, is_mobile=True, has_touch=True, service_workers="block")
        blocked = []
        async def loopback(r):
            if not r.request.url.startswith(BASE + "/"):
                blocked.append(r.request.url); return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True, "ai":False, "passcode":False})
            return await r.continue_()
        await ctx.route("**/*", loopback)
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#today")
        await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.evaluate(SEED); await page.reload()
        await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.goto(BASE + "/#coach")
        field = page.locator("#coachIn")
        answers = page.locator("#chat .msg.a")
        async def say(text):
            i = await answers.count()
            await field.fill(text); await field.press("Enter")
            await expect(answers.nth(i)).to_be_visible()
            return answers.nth(i)
        Y = [["k1", 270]]
        original = {"today":[["f1", 300], ["f2", 210]], "yesterday":Y}

        r = await say("I only ate half of that")
        await expect(r).to_contain_text("Protein bar")
        await expect(r).to_contain_text("105 calories")
        check(await page.evaluate(DIARY) == original, "nothing saves before yes")
        r = await say("yes")
        await expect(r).to_contain_text("Saved: Protein bar is now 105 calories")
        check(await page.evaluate(DIARY) == {"today":[["f1", 300], ["f2", 105]], "yesterday":Y}, "the protein bar is half the portion")
        r = await say("undo that")
        await expect(r).to_contain_text("back to what you logged")
        check(await page.evaluate(DIARY) == original, "undo restored the full portion")

        r = await say("I ate half of the oatmeal")
        await expect(r).to_contain_text("150 calories")
        r = await say("no")
        await expect(r).to_contain_text("didn’t change anything")
        check(await page.evaluate(DIARY) == original, "no saves nothing")

        r = await say("Remove the snack I just logged")
        await expect(r).to_contain_text("remove it")
        r = await say("yes")
        await expect(r).to_contain_text("Removed Protein bar")
        check(await page.evaluate(DIARY) == {"today":[["f1", 300]], "yesterday":Y}, "the protein bar is gone from today")
        r = await say("undo that")
        await expect(r).to_contain_text("The diary entry is back")
        check(await page.evaluate(DIARY) == original, "undo put the protein bar back in its place")

        r = await say("Move that meal to yesterday")
        await expect(r).to_contain_text("move it to yesterday’s diary")
        r = await say("yes")
        await expect(r).to_contain_text("Moved Protein bar to yesterday’s diary")
        check(await page.evaluate(DIARY) == {"today":[["f1", 300]], "yesterday":Y + [["f2", 210]]}, "the protein bar moved to yesterday")
        r = await say("undo that")
        await expect(r).to_contain_text("original day")
        check(await page.evaluate(DIARY) == {"today":[["f1", 300], ["f2", 210]], "yesterday":Y}, "undo moved it back to today")

        r = await say("change the chicken breast from yesterday to 8 ounces")
        await expect(r).to_contain_text("At 8 oz it would be 360 calories")
        r = await say("yes")
        await expect(r).to_contain_text("Saved: Chicken breast (8 oz) is now 360 calories")
        check((await page.evaluate(DIARY))["yesterday"] == [["k1", 360]], "yesterday's chicken is now 8 oz")
        r = await say("undo that")
        await expect(r).to_contain_text("back to what you logged")
        r = await say("change the oatmeal to 8 ounces")
        await expect(r).to_contain_text("doesn’t say how much you logged")
        check(await page.evaluate(DIARY) == original, "a food with no recorded amount changes nothing")

        r = await say("the protein bar was 250 calories")
        await expect(r).to_contain_text("I’ll change it to 250 calories")
        r = await say("yes")
        await expect(r).to_contain_text("Saved: Protein bar now shows 250 calories")
        check((await page.evaluate(DIARY))["today"] == [["f1", 300], ["f2", 250]], "the protein bar now shows 250 calories")
        r = await say("undo that")
        await expect(r).to_contain_text("back to what you logged")
        r = await say("the oatmeal had 12 g protein and 8 g fat")
        await expect(r).to_contain_text("I’ll change it to 12 g protein and 8 g fat")
        r = await say("no")
        check(await page.evaluate(DIARY) == original, "no keeps the oatmeal's values")

        r = await say("I had the protein bar twice")
        await expect(r).to_contain_text("I’ll change it to twice what you logged, 420 calories")
        r = await say("no")
        r = await say("I ate 2 eggs, not 3")
        await expect(r).to_contain_text("couldn’t find “eggs”")
        check(await page.evaluate(DIARY) == original, "a count with no matching food, or a no, changes nothing")

        r = await say("the oatmeal was one serving instead of two")
        await expect(r).to_contain_text("I’ll change it to 1 serving instead of the 2 you logged, 150 calories")
        r = await say("no")
        r = await say("I had the protein bar yesterday, not today")
        await expect(r).to_contain_text("move it to yesterday’s diary")
        r = await say("no")
        check(await page.evaluate(DIARY) == original, "no keeps the servings and the day as logged")

        NAMES = """async () => { %s return (await RWDB.get('meals', key(now))).map(e => e.name); }""" % DAYS
        r = await say("rename the protein bar to Quest Bar")
        await expect(r).to_contain_text("I’ll rename it Quest Bar and keep its values")
        r = await say("yes")
        await expect(r).to_contain_text("Saved: Protein bar is now called Quest Bar")
        check(await page.evaluate(NAMES) == ["Oatmeal", "Quest Bar"] and await page.evaluate(DIARY) == original, "only the name changed")
        r = await say("undo that")
        await expect(r).to_contain_text("back to what you logged")
        check(await page.evaluate(NAMES) == ["Oatmeal", "Protein bar"], "undo puts the name back")
        # A past day's entry renamed by its day: the food diary, not a workout, even though the words name a day
        r = await say("rename yesterday's chicken breast to grilled chicken")
        await expect(r).to_contain_text("I’ll rename it Grilled chicken and keep its values")
        r = await say("no")
        check(await page.evaluate(DIARY) == original, "no keeps yesterday's chicken as logged")
        r = await say("I had another chicken breast")
        await expect(r).to_contain_text("I’ll log it again in today’s diary, which adds 270 calories to today")
        r = await say("yes")
        await expect(r).to_contain_text("Saved: Chicken breast (6 oz) is logged again in today’s diary")
        after = await page.evaluate(DIARY)
        check(after["yesterday"] == Y and after["today"][:2] == original["today"] and len(after["today"]) == 3 and after["today"][2][1] == 270,
              "a copy of yesterday's chicken is added today and yesterday's stays")
        r = await say("undo that")
        await expect(r).to_contain_text("The copy Coach added was removed")
        check(await page.evaluate(DIARY) == original, "undo removes only the copy")
        r = await say("log the oatmeal again")
        await expect(r).to_contain_text("I’ll log it again in today’s diary, which adds 300 calories to today")
        EDIT = """async cal => { %s const list = await RWDB.get('meals', key(now)); list[0] = {...list[0], cal}; await RWDB.put('meals', key(now), list); }""" % DAYS
        await page.evaluate(EDIT, 150)
        r = await say("yes")
        await expect(r).to_contain_text("Nothing was saved because the records changed")
        await expect(answers.last).to_contain_text("which adds 150 calories to today")
        check(await page.evaluate(DIARY) == {"today":[["f1", 150], ["f2", 210]], "yesterday":Y}, "an entry changed in the meantime is not copied")
        r = await say("no")
        await page.evaluate(EDIT, 300)

        r = await say("I didn't eat the oatmeal")
        await expect(r).to_contain_text("I found Oatmeal in today’s diary (300 calories). I’ll remove it.")
        r = await say("no")
        r = await say("delete everything I logged today")
        await expect(r).to_contain_text("Nothing was removed. I remove one entry at a time, so tell me which one, like a food (“remove the oatmeal”)")
        # The whole day's diary is cleared only after a yes, and undo brings every entry back.
        r = await say("clear my food log")
        await expect(r).to_contain_text("Today’s food diary has 2 entries, 510 calories. I’ll remove all of them. Save it?")
        r = await say("no")
        check(await page.evaluate(DIARY) == original, "no keeps the oatmeal, and everything isn't read as one entry")
        r = await say("remove all my food from today")
        await expect(r).to_contain_text("Today’s food diary has 2 entries, 510 calories. I’ll remove all of them. Save it?")
        r = await say("yes")
        await expect(r).to_contain_text("Cleared: today’s food diary is empty. 2 entries (510 calories) removed.")
        check(await page.evaluate(DIARY) == {"today":[], "yesterday":Y}, "today's diary is empty and yesterday's is untouched")
        r = await say("undo that")
        await expect(r).to_contain_text("Today’s food diary entries are back.")
        check(await page.evaluate(DIARY) == original, "undo restores both entries in order")
        # Today's diary changed after the review: nothing is removed, and the review is shown again with the new total.
        r = await say("clear today's food diary")
        await page.evaluate(EDIT, 320)
        r = await say("yes")
        await expect(r).to_contain_text("Nothing was saved because the records changed")
        await expect(answers.last).to_contain_text("Today’s food diary has 2 entries, 530 calories.")
        r = await say("no")
        await page.evaluate(EDIT, 300)
        check(await page.evaluate(DIARY) == original, "a changed day is not cleared")

        r = await say("the oatmeal was 2 servings")
        await expect(r).to_contain_text("I found Oatmeal in today’s diary (300 calories). I’ll count what you logged as 1 serving and change it to 2 servings, 600 calories. Save it?")
        check(await page.evaluate(DIARY) == original, "servings change nothing before yes")
        r = await say("yes")
        await expect(r).to_contain_text("Saved: Oatmeal is now 600 calories")
        check(await page.evaluate(DIARY) == {"today":[["f1", 600], ["f2", 210]], "yesterday":Y}, "the oatmeal is two servings")
        r = await say("the oatmeal was 2 servings")
        await expect(r).to_contain_text("Oatmeal is already logged as 2 servings in today’s diary. Nothing changed.")
        r = await say("make the oatmeal 1 serving")
        await expect(r).to_contain_text("I’ll change it to 1 serving instead of the 2 you logged, 300 calories")
        r = await say("yes")
        await expect(r).to_contain_text("Saved: Oatmeal is now 300 calories")
        check(await page.evaluate(DIARY) == original, "one serving again, not halved twice")
        r = await say("undo that")
        await expect(r).to_contain_text("back to what you logged")
        check(await page.evaluate(DIARY) == {"today":[["f1", 600], ["f2", 210]], "yesterday":Y}, "undo put the two servings back")
        r = await say("make the oatmeal 1 serving")
        r = await say("yes")
        check(await page.evaluate(DIARY) == original, "back to one serving")
        r = await say("make the protein bar 1 serving")
        await expect(r).to_contain_text("Protein bar is already logged as 1 serving in today’s diary. Nothing changed.")
        check(await page.evaluate(DIARY) == original, "the same serving count changes nothing")

        r = await say("I had a banana instead of the oatmeal")
        await expect(r).to_contain_text("I found Oatmeal in today’s diary (300 calories). I’ll replace it with Banana (medium), 105 calories, using the common foods list. Save it?")
        check(await page.evaluate(DIARY) == original, "a swap changes nothing before yes")
        r = await say("yes")
        await expect(r).to_contain_text("Saved: Oatmeal is now Banana (medium), 105 calories, in today’s diary.")
        check(await page.evaluate(DIARY) == {"today":[["f1", 105], ["f2", 210]], "yesterday":Y}, "the oatmeal is now a banana")
        r = await say("undo that")
        await expect(r).to_contain_text("back to what you logged")
        check(await page.evaluate(DIARY) == original, "undo put the oatmeal back")
        r = await say("I had chicken breast instead of the protein bar")
        await expect(r).to_contain_text("I’ll replace it with Chicken breast (6 oz), 270 calories, using the values you logged for it on")
        r = await say("no")
        r = await say("I had apples instead of the oatmeal")
        await expect(r).to_contain_text("I’ll replace it with Apple (medium), 95 calories, using the common foods list")
        r = await say("no")
        r = await say("I had granola instead of the oatmeal")
        await expect(r).to_contain_text("I don’t have nutrition values for granola yet.")
        check(await page.evaluate(DIARY) == original, "no keeps the protein bar, and a food with no values changes nothing")

        r = await say("copy yesterday's food to today")
        await expect(r).to_contain_text("Yesterday’s diary has 1 entry, 270 calories. I’ll copy it into today’s diary. Today’s 2 entries (510 calories) stay as they are.")
        check(await page.evaluate(DIARY) == original, "nothing is copied before yes")
        r = await say("yes")
        await expect(r).to_contain_text("today’s diary now has yesterday’s 1 entry, 270 calories")
        after = await page.evaluate(DIARY)
        check(after["yesterday"] == Y and after["today"][:2] == original["today"] and len(after["today"]) == 3
              and after["today"][2][1] == 270 and after["today"][2][0] != "k1", "yesterday's chicken is copied into today with its own id")
        r = await say("undo that")
        await expect(r).to_contain_text("copies of yesterday’s food were removed")
        check(await page.evaluate(DIARY) == original, "undo removes only the copies")
        # Yesterday's diary changed after the review: nothing is copied, and the review is shown again with the new values.
        r = await say("copy yesterday's food to today")
        YEDIT = """async cal => { %s const list = await RWDB.get('meals', key(y)); list[0] = {...list[0], cal}; await RWDB.put('meals', key(y), list); }""" % DAYS
        await page.evaluate(YEDIT, 300)
        r = await say("yes")
        await expect(r).to_contain_text("Nothing was saved because the records changed")
        await expect(answers.last).to_contain_text("Yesterday’s diary has 1 entry, 300 calories.")
        check(await page.evaluate(DIARY) == {"today":original["today"], "yesterday":[["k1", 300]]}, "a changed day is not copied")
        r = await say("no")
        await page.evaluate(YEDIT, 270)
        check(await page.evaluate(DIARY) == original, "yesterday is back as seeded")
        # A second copy of foods today already has is named before the yes; a no keeps today as it is.
        r = await say("log the chicken breast again")
        r = await say("yes")
        await expect(r).to_contain_text("is logged again in today’s diary")
        r = await say("I ate the same as yesterday")
        await expect(r).to_contain_text("Today’s diary already has all of these foods, so they’d be logged a second time.")
        r = await say("no")
        check(len((await page.evaluate(DIARY))["today"]) == 3, "no adds nothing")
        r = await say("remove the chicken breast from my food log")
        r = await say("yes")
        check(await page.evaluate(DIARY) == original, "the chicken copy is removed again")

        r = await say("remove the pizza from my food log")
        await expect(r).to_contain_text("couldn’t find")
        check(await page.evaluate(DIARY) == original, "a food that isn't logged changes nothing")
        # A time earlier today names today's diary, a portion can be written as "8oz", and "my last food entry" is the newest one
        r = await say("the oatmeal this morning was 400 calories")
        await expect(r).to_contain_text("I found Oatmeal in today’s diary (300 calories)")
        r = await say("no")
        r = await say("the chicken breast from yesterday was 8oz")
        await expect(r).to_contain_text("At 8 oz it would be 360 calories")
        r = await say("no")
        r = await say("delete my last food entry")
        await expect(r).to_contain_text("I’ll remove it. Is that right?")
        r = await say("no")
        # A meal beside the food only helps find it; "log the X as N calories" sets values; "I had a banana, not the oatmeal" swaps
        r = await say("I had 2 oatmeals for breakfast, not 1")
        await expect(r).to_contain_text("600 calories")
        r = await say("no")
        r = await say("log the protein bar as 250 calories")
        await expect(r).to_contain_text("I’ll change it to 250 calories")
        r = await say("no")
        r = await say("I had a banana, not the oatmeal")
        await expect(r).to_contain_text("I’ll replace it with Banana (medium), 105 calories")
        r = await say("no")
        check(await page.evaluate(DIARY) == original, "no keeps every entry as logged")
        check(not errors, f"no page errors {errors}")
        check(not blocked, f"no network outside the app {blocked}")
        await ctx.close(); await browser.close()
    print("coach_food_log_accept: PASS")

try:
    asyncio.run(main())
except Fail as e:
    print("FAIL", e); sys.exit(1)
