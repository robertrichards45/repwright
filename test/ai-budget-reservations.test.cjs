const test=require('node:test'),assert=require('node:assert/strict');
const {reserve,settle}=require('../ai-budget-reservations');
function fixture(){
  const boxes=new Map(),tails=new Map();
  const snapshot=period=>boxes.get(period)||{global:null,accounts:new Map(),reservations:new Map()};
  return {
    snapshot,
    transact(period,fn){
      const promise=(tails.get(period)||Promise.resolve()).catch(()=>{}).then(async()=>{
        const old=snapshot(period),box={global:old.global,accounts:new Map(old.accounts),reservations:new Map(old.reservations)};
        const key=(a,b)=>a+'/'+b;
        const tx={getGlobal:()=>box.global,putGlobal:x=>{box.global=x;},getAccount:a=>box.accounts.get(a),
          putAccount:(a,x)=>box.accounts.set(a,x),getReservation:(a,b)=>box.reservations.get(key(a,b)),
          putReservation:(a,b,x)=>box.reservations.set(key(a,b),x)};
        const result=await fn(tx);
        boxes.set(period,box);
        return result;
      });
      tails.set(period,promise);
      return promise;
    }
  };
}
const period='2026-12', base={period,actor:'account-a',operation:'request-1',estimate:25,accountCap:40,globalCap:60};
const outcome=(patch={})=>({period,actor:base.actor,operation:base.operation,outcome:'billed',charge:10,...patch});
test('two devices racing with one operation are admitted exactly once',async()=>{
  const db=fixture();
  const result=await Promise.all([reserve(db,base),reserve(db,base)]);
  assert.deepEqual(result,[{status:'admitted'},{status:'duplicate'}]);
  assert.deepEqual(await reserve(db,{...base,estimate:26}),{status:'operation_mismatch'});
  assert.deepEqual(db.snapshot(period).global,{held:25,settled:0,paused:false});
});
test('a single transaction enforces both account and global caps',async()=>{
  const db=fixture();
  assert.equal((await reserve(db,base)).status,'admitted');
  assert.equal((await reserve(db,{...base,operation:'next'})).status,'account_limit');
  assert.equal((await reserve(db,{...base,actor:'account-b'})).status,'admitted');
  assert.equal((await reserve(db,{...base,actor:'account-c'})).status,'global_limit');
  assert.equal(db.snapshot(period).global.held,50);
});
test('uncertain provider outcome cannot free funds; confirmed settlement is replay-safe',async()=>{
  const db=fixture();
  await reserve(db,base);
  assert.equal((await settle(db,{period,actor:base.actor,operation:base.operation,outcome:'unknown'})).status,'held');
  assert.equal(db.snapshot(period).global.held,25);
  assert.equal((await settle(db,outcome())).status,'settled');
  assert.equal((await settle(db,outcome())).status,'duplicate');
  assert.equal((await settle(db,outcome({charge:11}))).status,'operation_mismatch');
  assert.deepEqual(db.snapshot(period).global,{held:0,settled:10,paused:false});
  assert.equal((await reserve(db,{...base,operation:'second'})).status,'admitted');
});
test('higher actual charge pauses new reservations in the affected period',async()=>{
  const db=fixture();
  await reserve(db,base);
  assert.equal((await settle(db,outcome({charge:26}))).status,'settled_over_estimate');
  assert.equal((await reserve(db,{...base,actor:'account-b'})).status,'paused');
  assert.equal((await reserve(db,{...base,period:'2027-01'})).status,'admitted');
  assert.deepEqual(db.snapshot(period).global,{held:0,settled:26,paused:true});
});
test('zero budgets fail closed and missing or malformed results never settle another actor',async()=>{
  const db=fixture();
  assert.equal((await reserve(db,{...base,globalCap:0})).status,'global_limit');
  await assert.rejects(reserve(db,{...base,estimate:0}),/limits/);
  await assert.rejects(reserve(db,{...base,period:'2026-13'}),/scope/);
  await reserve(db,base);
  assert.equal((await settle(db,outcome({actor:'account-b'}))).status,'not_found');
  await assert.rejects(settle(db,outcome({outcome:'unknown'})),/outcome/);
  const noCharge={period,actor:base.actor,operation:base.operation,outcome:'confirmed_no_charge'};
  assert.equal((await settle(db,noCharge)).status,'settled');
  assert.equal((await settle(db,noCharge)).status,'duplicate');
  assert.deepEqual(db.snapshot(period).global,{held:0,settled:0,paused:false});
});
