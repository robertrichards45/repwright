"""Synthetic native StoreKit event wiring. Never calls Apple or a paid provider."""
import os
import asyncio
from playwright.async_api import async_playwright,expect
HOST=os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
async def main():
 async with async_playwright() as p:
  browser=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
  ctx=await browser.new_context(service_workers="block")
  await ctx.add_init_script("""window.RW_NATIVE={platform:'ios'};window.sentNative=[];
    window.ReactNativeWebView={postMessage:raw=>sentNative.push(JSON.parse(raw))};""")
  page=await ctx.new_page()
  calls=[]
  entitlements_available=False
  account_allowed=False
  token="52349084-3eca-411f-86d1-02cf7a19c542"
  ticket="3c27b7d2-48bb-4132-a568-70bf4a032942"
  async def route(r):
   u=r.request.url
   if not u.startswith(HOST+"/"): return await r.abort()
   if u.endswith("/api/subscriptions/account-token"):
    assert r.request.method=="POST"
    return await r.fulfill(status=200 if account_allowed else 401,json={"ok":account_allowed,"appAccountToken":token if account_allowed else None})
   if u.endswith("/api/subscriptions/verify"):
    calls.append(r.request.post_data_json["signedTransactionInfo"])
    return await r.fulfill(json={"ok":True,"tier":"elite","active":True,"transactionId":"tx_"+calls[-1],
                                 "subject":"acct_fixture" if calls[-1]!="restoreB" else "acct_other","finishTicket":ticket})
   if u.endswith("/api/entitlements"):
    return await r.fulfill(status=200 if entitlements_available else 503,json={"ok":entitlements_available,"tier":"pro","subject":"acct_fixture"})
   if r.request.method not in ("GET","HEAD"): return await r.abort()
   return await r.continue_()
  await ctx.route("**/*",route)
  await page.goto(HOST+"/#subscriptions")
  await expect(page.get_by_role("heading",name="Subscription & Account")).to_be_visible()
  if HOST.startswith(("http://127.0.0.1:", "http://localhost:")):
   buy=page.get_by_role("button",name="Subscribe Pro ($9.99/mo)")
   await buy.click()
   await expect(page.get_by_text("Sign in before testing a subscription purchase.")).to_be_visible()
   assert await page.evaluate("()=>sentNative.filter(m=>m.type.startsWith('storekitPurchase'))")==[]
   account_allowed=True
   await buy.click()
   await page.wait_for_function("()=>sentNative.some(m=>m.type==='storekitPurchaseForAccount')")
   assert await page.evaluate("()=>sentNative.filter(m=>m.type.startsWith('storekitPurchase'))")==[
      {"type":"storekitPurchaseForAccount","productId":"com.beyondrep.pro.monthly","appAccountToken":token}]
   assert calls==[]
  async def event(detail):
   await page.evaluate("(detail)=>dispatchEvent(new CustomEvent('rw-storekit-result',{detail}))",detail)
  await event({"op":"purchase","result":{"status":"pending"}})
  await expect(page.get_by_text("Apple approval is pending. No subscription has been activated here.")).to_be_visible()
  assert calls==[]
  await event({"op":"purchase","result":{"status":"purchased","signedTransactionInfo":"receiptA"}})
  await expect(page.get_by_text("Purchase received, but current access could not be confirmed. Try Restore Purchases.")).to_be_visible()
  assert calls==["receiptA"]
  assert await page.evaluate("()=>sentNative.filter(m=>m.type==='storekitFinishForAccount')")==[]
  assert await page.evaluate("()=>window.__rw.state.S.settings.serverTier")!="elite"
  await event({"op":"restore","restoreStatus":"failed"})
  await expect(page.get_by_text("Could not restore purchases from the App Store. Please try again.")).to_be_visible()
  assert calls==["receiptA"]
  await event({"op":"restore","restoreStatus":"completed","results":[]})
  await expect(page.get_by_text("No restorable App Store purchases were returned.")).to_be_visible()
  assert calls==["receiptA"]
  entitlements_available=True
  await event({"op":"restore","restoreStatus":"completed","results":[{"status":"purchased","signedTransactionInfo":s} for s in ["restoreA","restoreB","restoreA"]]})
  await expect(page.get_by_text("Subscription access confirmed (pro).")).to_be_visible()
  assert calls==["receiptA","restoreA","restoreB"]
  assert await page.evaluate("()=>window.__rw.state.S.settings.serverTier")=="pro"
  if HOST.startswith(("http://127.0.0.1:", "http://localhost:")):
   assert await page.evaluate("()=>sentNative.filter(m=>m.type==='storekitFinishForAccount')")==[
      {"type":"storekitFinishForAccount","transactionId":"tx_restoreA","ticket":ticket}]

  print("PASS mounted native purchase/restore envelope, failed readback, exact restored tier, no provider")
  await browser.close()
asyncio.run(main())
