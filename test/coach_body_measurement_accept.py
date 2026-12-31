"""Coach records a typed body measurement through review, save, readback and undo.

Synthetic state only: no network, no AI provider. The review card must appear
before anything is written, the saved row must match what was confirmed, and a
question or a list must never become a measurement.
"""
import asyncio, os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")

SEED = """async () => {
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  st.settings = {...(st.settings || {}), bodyOn:true, nutritionOn:true};
  st.body = [];
  st.profile = {...(st.profile || {}), weightLb:null};
  await RWDB.put('kv','state',st);
}"""


class Fail(Exception):
    pass


def check(cond, label):
    if not cond:
        raise Fail(label)
    print("  ok", label)


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, service_workers="block")
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page()
        page.set_default_timeout(10000)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#coach")
        await page.evaluate(SEED)
        await page.reload()

        field = page.locator("#coachIn")
        await expect(field).to_be_visible()
        pending = page.locator("[data-act=coachChangeConfirm]")
        reply = page.locator("#chat .msg.a").last
        stored = lambda: page.evaluate("async () => await RWDB.get('kv','state')")

        async def say(text):
            await field.fill(text)
            await field.press("Enter")

        # A question is not a report: nothing is offered and nothing is written.
        await say("What should I weigh?")
        await page.wait_for_timeout(600)
        check(await pending.count() == 0, "a weight question offers no measurement card")
        check((await stored())["body"] == [], "a weight question writes nothing")

        # A list of two readings is ambiguous and must not be guessed at.
        await say("I weighed 212 pounds and my waist is 34 inches")
        await page.wait_for_timeout(600)
        check(await pending.count() == 0, "two readings in one sentence offer no card")
        check((await stored())["body"] == [], "two readings in one sentence write nothing")

        # One named reading becomes a review card with the exact number and unit.
        await say("I weighed 212 pounds today")
        await expect(pending.last).to_be_visible()
        await expect(reply).to_contain_text("record your weight today as 212 lb")
        check((await stored())["body"] == [], "the review card writes nothing before confirmation")
        await pending.last.click()
        await expect(page.locator("[data-act=coachChangeUndo]").last).to_be_visible()
        st = await stored()
        check(len(st["body"]) == 1 and st["body"][0]["weight"] == 212, "the confirmed weight is stored as 212 lb")
        check(st["profile"]["weightLb"] == 212, "the profile weight follows the saved measurement")
        check(st["body"][0]["measurementMeta"]["weight"]["unit"] == "lb", "the saved unit is recorded with the reading")

        # Undo removes only that reading and restores the previous profile weight.
        await page.locator("[data-act=coachChangeUndo]").last.click()
        await page.wait_for_timeout(800)
        st = await stored()
        check(st["body"] == [], "undo removes the measurement Coach added")
        check(st["profile"]["weightLb"] in (None, ""), "undo restores the previous profile weight")

        # Body fat in percent, and a kilogram reading converted once.
        await say("I measured my body fat 22 percent")
        await expect(pending.last).to_be_visible()
        await expect(reply).to_contain_text("body fat today as 22 %")
        await pending.last.click()
        await expect(page.locator("[data-act=coachChangeUndo]").last).to_be_visible()
        st = await stored()
        check(st["body"][0]["bodyFatPct"] == 22, "body fat is stored as 22 percent")

        await say("my weight is 96 kg")
        await expect(pending.last).to_be_visible()
        await pending.last.click()
        await expect(page.locator("[data-act=coachChangeUndo]").last).to_be_visible()
        st = await stored()
        check(abs(st["body"][0]["weight"] - 211.644) < 0.01, "96 kg is stored once, converted to pounds")
        check(st["body"][0]["measurementMeta"]["weight"]["original"] == 96, "the original kilogram reading is kept")

        # A stale review cannot overwrite a measurement saved in another tab.
        await say("I weighed 210 pounds")
        await expect(pending.last).to_be_visible()
        other = await ctx.new_page()
        await other.goto(BASE + "/#body")
        await expect(other.locator("#bodyDate")).to_be_visible()
        await other.wait_for_function("()=>{const d=document.querySelector('#bodyOptional');if(d)d.open=true;return !!d}"); await other.wait_for_function("()=>{const d=document.querySelector('#bodyMethods');if(d)d.open=true;return !!d}"); await other.locator("#b_neck").fill("16")
        await other.locator("#bodyLengthMethod").select_option("tape")
        saveButton = other.get_by_role("button", name="Save measurements", exact=True)
        await saveButton.click()
        # The button can stay mounted after a successful save. Wait for the
        # competing tab's durable write before approving the stale review.
        await other.wait_for_function("async()=> (await RWDB.get('kv','state'))?.body?.[0]?.neck===16")
        await pending.last.click()
        await page.wait_for_timeout(800)
        st = await stored()
        # If this ever fails again (seen once in CI, 2026-12-22, never locally), show what was stored.
        check(st["body"][0].get("neck") == 16, f"the other tab’s measurement survives (stored body: {st['body']})")
        check(all(r.get("weight") != 210 for r in st["body"]), "a stale review never writes its weight")

        # Body tracking off: a clear message and no card.
        await page.evaluate("""async () => {
          const st = await RWDB.get('kv','state');
          st.settings.bodyOn = false;
          await RWDB.put('kv','state',st);
        }""")
        await page.reload()
        await say("I weighed 205 pounds")
        await expect(reply).to_contain_text("Body tracking is off")
        check(await pending.count() == 0, "body tracking off offers no card")

        check(not errors, "no page errors: %s" % errors)
        await browser.close()
    print("PASS real app: Coach body measurement review, save, readback, undo, stale guard and off state")


asyncio.run(main())
