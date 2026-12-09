"""Atomic reviewed food append against real local IndexedDB. No API calls."""
import asyncio
import os
from playwright.async_api import async_playwright

BASE = os.environ.get("RW_BASE", "http://127.0.0.1:3187")

async def main():
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        context = await browser.new_context()
        async def route(request):
            if not request.request.url.startswith(BASE + "/") or "/api/" in request.request.url:
                return await request.abort()
            return await request.continue_()
        await context.route("**/*", route)
        page = await context.new_page()
        await page.goto(BASE)
        await page.wait_for_function("typeof window.RWDB?.appendReviewedFoodEntry === 'function'")
        result = await page.evaluate("""async()=>{
          const verify=(value, label)=>{if(!value)throw Error(label);};
          const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
          const dayKey=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
          const now=new Date(), previous=new Date(now); previous.setDate(previous.getDate()-1);
          const earlier=new Date(now); earlier.setDate(earlier.getDate()-2);
          const tomorrow=new Date(now); tomorrow.setDate(tomorrow.getDate()+1); tomorrow.setHours(0,0,0,0);
          const today=dayKey(now), yesterday=dayKey(previous), prior=dayKey(earlier);
          const row=(id,name,cal=100)=>({id,name,cal,protein:10,carbs:6,fat:4,src:"manual"});
          const source=row("source","Greek yogurt"), remaining=row("remaining","Rice"), other=row("other","Eggs");
          await RWDB.put("meals",prior,[source,other]);
          await RWDB.put("meals",today,[remaining]);
          const make=(item,patch={})=>({sourceDay:prior,sourceId:source.id,sourceExpected:JSON.stringify(source),
            day:today,item,itemExpected:JSON.stringify(item),localDay:today,validUntil:+tomorrow,...patch});
          const first=make(row("first","Greek yogurt",200));
          const results=await Promise.all([RWDB.appendFoodEntry(today,other),RWDB.appendReviewedFoodEntry(first)]);
          verify(results[1].saved&&!results[1].duplicate,"atomic append succeeds");
          verify(equal(await RWDB.get("meals",today),[remaining,other,first.item]),"concurrent target addition stays in order");
          verify(equal(await RWDB.get("meals",prior),[source,other]),"source neighbors stay exact");

          await RWDB.put("meals",prior,[{...source,cal:110},other]);
          const second=make(row("second","Greek yogurt",200));
          verify((await RWDB.appendReviewedFoodEntry(second)).reason==="source-changed","changed source must not append");
          verify((await RWDB.appendReviewedFoodEntry(first)).duplicate===true,"exact stored entry still proves an idempotent retry");
          const collision={...first.item,cal:300};
          verify((await RWDB.appendReviewedFoodEntry(make(collision))).reason==="id-conflict","same ID with new content cannot overwrite");
          verify(equal(await RWDB.get("meals",today),[remaining,other,first.item]),"stale source, collision and retry do not replace entries");

          await RWDB.put("meals",yesterday,[other,source]);
          const sameDay=make(row("same-day","Greek yogurt",175),{sourceDay:yesterday,day:yesterday});
          verify((await RWDB.appendReviewedFoodEntry(sameDay)).saved,"source in the target day is safe");
          verify(equal(await RWDB.get("meals",yesterday),[other,source,sameDay.item]),"same-day source and unrelated entries stay exact");
          const altered=make(row("altered","Greek yogurt"),{sourceDay:yesterday});
          altered.item.cal+=1;
          verify((await RWDB.appendReviewedFoodEntry(altered)).reason==="invalid","entry changed since review");
          const expired=make(row("expired","Greek yogurt"),{sourceDay:yesterday,validUntil:Date.now()-1});
          verify((await RWDB.appendReviewedFoodEntry(expired)).reason==="expired","review expired");
          const liveNow=Date.now, midnight=new Date(now);midnight.setHours(0,0,0,0);
          const beforeRollover=await RWDB.get("meals",today);
          for(const clock of [+tomorrow,+midnight-1]){
            let reads=0;
            Date.now=()=>++reads>=4?clock:+now;
            try{
              const shifted=make(row("rollover","Greek yogurt"),{sourceDay:yesterday,validUntil:+tomorrow+86400000});
              verify((await RWDB.appendReviewedFoodEntry(shifted)).reason==="expired","crossing either local midnight before put is blocked by the database");
            }finally{Date.now=liveNow;}
            verify(equal(await RWDB.get("meals",today),beforeRollover),"expired clock never changed the diary");
          }
          verify((await RWDB.appendReviewedFoodEntry(make(row("date","Greek yogurt"),{day:prior}))).reason==="invalid-day","only the reviewed today's or yesterday's date is allowed");
          await RWDB.put("meals",yesterday,[source,source]);
          verify((await RWDB.appendReviewedFoodEntry(make(row("ambiguous","Greek yogurt"),{sourceDay:yesterday}))).reason==="source-changed","ambiguous source ID fails closed");
          await RWDB.put("meals",yesterday,{existing:"preserve a malformed legacy destination"});
          const invalid=await RWDB.appendReviewedFoodEntry(make(row("invalid-day","Greek yogurt"),{day:yesterday}));
          verify(invalid.reason==="invalid-day"&&(await RWDB.get("meals",yesterday)).existing,"malformed destination is not replaced");
          return "reviewed_food_entry_db_accept: PASS";
        }""")
        print(result)
        await browser.close()

if __name__ == "__main__":
    asyncio.run(main())
