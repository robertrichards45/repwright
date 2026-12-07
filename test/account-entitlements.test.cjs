const test=require('node:test'),assert=require('node:assert/strict');
const {resolveEntitlements:resolve}=require('../account-entitlements');
const now=Date.UTC(2026,11,7),subject='test-user',identity={subject,verified:true},account={subject,status:'active'};
const grant=(patch={})=>({kind:'beta',subject,status:'active',approved:true,tier:'pro',startsAt:now-1000,expiresAt:now+1000,...patch});
test('accounts fail closed for unauthenticated identity, missing records and suspension',()=>{
  for(const x of [{identity:{subject,verified:false},account},{identity,account:null},{identity,account:{...account,status:'suspended'}},{identity,account:{...account,subject:'another'}}]){
    const r=resolve({...x,now,grants:[grant()]});
    assert.equal(r.canUseAccount,false);
    assert.equal(r.canJoinPrivateBeta,false);
    assert.equal(r.tier,'free');
  }
});
test('beta access and temporary premium are scoped to the active approved grant',()=>{
  const r=resolve({identity,account,now,grants:[grant()]});
  assert.equal(r.canJoinPrivateBeta,true);assert.equal(r.tier,'pro');
  for(const bad of [{subject:'other'},{expiresAt:now},{startsAt:now+1},{approved:false},{status:'revoked'}]){
    const r=resolve({identity,account,now,grants:[grant(bad)]});
    assert.equal(r.canJoinPrivateBeta,false);assert.equal(r.tier,'free');
  }
});
test('only a verified billing transaction enables the purchased tier, not a beta role',()=>{
  const maybe=grant({kind:'store',tier:'elite',approved:false});
  assert.equal(resolve({identity,account,now,grants:[maybe]}).tier,'free');
  const r=resolve({identity,account,now,grants:[{...maybe,verifiedTransaction:true}]});
  assert.equal(r.tier,'elite');assert.equal(r.canJoinPrivateBeta,false);
});
test('founder must match trusted binding, and owner administration additionally requires MFA',()=>{
  const founder={...account,founderApproved:true};
  assert.equal(resolve({identity,account:founder,founderSubject:'different',now}).tier,'free');
  assert.equal(resolve({identity,account,founderSubject:subject,now}).tier,'free');
  const member=resolve({identity,account:founder,founderSubject:subject,now});
  assert.equal(member.tier,'elite');assert.equal(member.source,'founder');assert.equal(member.canUseOwnerControls,false);
  assert.equal(resolve({identity:{...identity,mfaVerified:true},account:founder,founderSubject:subject,now}).canUseOwnerControls,true);
  assert.equal(resolve({identity:{...identity,mfaVerified:true},account:{...founder,status:'suspended'},founderSubject:subject,now}).canUseOwnerControls,false);
});
test('equivalent grants are resolved consistently regardless of stored order',()=>{
  const grants=[grant(),grant({kind:'complimentary'}),grant({kind:'store',verifiedTransaction:true})];
  const first=resolve({identity,account,now,grants});
  const second=resolve({identity,account,now,grants:grants.slice().reverse()});
  assert.deepEqual(first,second);
  assert.deepEqual(first,{canUseAccount:true,canJoinPrivateBeta:true,tier:'pro',source:'store',canUseOwnerControls:false});
});
test('permanent complimentary access requires explicit approval and can still be revoked',()=>{
  const comp=grant({kind:'complimentary',tier:'elite',expiresAt:null,lifetime:true});
  assert.equal(resolve({identity,account,now,grants:[comp]}).tier,'elite');
  for(const patch of [{status:'revoked'},{approved:false},{lifetime:false},{kind:'beta'},{kind:'store',verifiedTransaction:true}]){
    const r=resolve({identity,account,now,grants:[{...comp,...patch}]});
    assert.equal(r.tier,'free');
    assert.equal(r.canJoinPrivateBeta,false);
  }
});
