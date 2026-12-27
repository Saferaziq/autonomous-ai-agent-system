import test from 'node:test';
import assert from 'node:assert/strict';
import { getAllowedOrigins,getSupabaseEnv,safeHashEqual } from '../lib/ujang/security.js';
import gate,{classifyRisk} from '../api/policy-gate.js';
const url='https://lhqinxxgwsrduzdcxpox.supabase.co';
test('only the NXA DB is accepted; disabled origins cannot be restored by config',t=>{
 const keys=['SUPABASE_URL','SUPABASE_ANON_KEY','UJANG_ALLOWED_ORIGINS'];
 const old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 t.after(()=>{for(const k of keys) old[k]===undefined?delete process.env[k]:process.env[k]=old[k]});
 process.env.SUPABASE_ANON_KEY='fixture';
 for(const target of ['https://example.org',url+'/auth',url+'?a=b',url+'@elsewhere.invalid',url.replace('https:','http:')]){
  process.env.SUPABASE_URL=target; assert.equal(getSupabaseEnv().code,'CONFIG_TARGET_NOT_ALLOWED');
 }
 process.env.SUPABASE_URL=url+'/'; assert.equal(getSupabaseEnv().sbUrl,url);
 process.env.UJANG_ALLOWED_ORIGINS='https://nexaflow-kas.vercel.app,https://nexaflow-hrd.vercel.app,https://autonomous-ai-agent-system.vercel.app';
 assert.equal(getAllowedOrigins().has('https://nexaflow-kas.vercel.app'),false);
 assert.equal(getAllowedOrigins().has('https://nexaflow-hrd.vercel.app'),false);
 assert.equal(getAllowedOrigins().has('https://autonomous-ai-agent-system.vercel.app'),true);
});
test('approval SHA-256 comparison fails safely for malformed input',()=>{
 assert.equal(safeHashEqual('a'.repeat(64),'A'.repeat(64)),true);
 for(const invalid of ['あ'.repeat(64),'g'.repeat(64),'a'.repeat(63),null])assert.equal(safeHashEqual(invalid,'a'.repeat(64)),false);
});
test('Owner identity transfer cannot be approved through agent policy',async t=>{
 Object.assign(process.env,{SUPABASE_URL:url,SUPABASE_ANON_KEY:'fixture',UJANG_OWNER_USER_ID:'owner',UJANG_OWNER_EMAIL:'owner@example.test'});
 let calls=0;
 t.mock.method(globalThis,'fetch',async input=>{calls++; assert.match(String(input),/\/auth\/v1\/user$/); return Response.json({id:'owner',email:'owner@example.test'});});
 for(const action of ['transfer_ownership','modify_owner_identity','TRANSFER_OWNERSHIP']){
  const res={setHeader(){},status(code){this.code=code;return this},json(body){this.body=body}};
  await gate({method:'POST',headers:{authorization:'Bearer fixture'},body:{action,args:{},approval_id:'approved-fixture'}},res);
  assert.equal(res.code,403);assert.equal(res.body.status,'OWNER_IDENTITY_IMMUTABLE');
 }
 assert.equal(calls,3);
 assert.deepEqual(classifyRisk('lead_qualification'),{risk:'LOW',requireApproval:false});
});
