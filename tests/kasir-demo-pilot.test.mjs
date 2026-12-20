import assert from 'node:assert/strict';
import test from 'node:test';
import { createKasirDemoRoute } from '../lib/ujang/kasir-demo-pilot.js';

const id = '8791a59e-0742-4c4b-89a4-caf5c30acee5';
const site = 'https://autonomous-ai-agent-system.vercel.app';
const env = {
  CRON_SECRET:'1'.repeat(64),
  SUPABASE_URL:'https://lhqinxxgwsrduzdcxpox.supabase.co',
  SUPABASE_ANON_KEY:'fixture-anon'
};
const headers = {origin:site,'content-type':'application/json','x-vercel-forwarded-for':'192.0.2.5'};

async function run(handler,body,options={}) {
  const res = {
    headers:{},
    setHeader(name,value) { this.headers[name]=value; },
    status(code) { this.code=code; return this; },
    json(data) { this.body=data; return this; }
  };
  await handler({method:'POST',headers,body:{visit_id:id,...body},...options},res);
  return res;
}

test('demo intake tracks the selected channel and records only a contact that explicitly consented',async()=>{
  const seen=[];
  const handler=createKasirDemoRoute({env,request:async(url,options)=>{
    assert.equal(url,env.SUPABASE_URL+'/rest/v1/rpc/nxa_kasir_demo_capture');
    assert.equal(options.redirect,'error');
    const data=JSON.parse(options.body);
    assert.match(data.p_rate_key,/^[0-9a-f]{64}$/);
    assert.ok(!options.body.includes(headers['x-vercel-forwarded-for']));
    assert.equal(data.p_visit,id);
    assert.equal(data.p_channel,'instagram');
    seen.push(data);
    return Response.json('ACCEPTED');
  }});
  const click=await run(handler,{action:'click',channel:'instagram'});
  assert.equal(click.code,202);
  assert.equal(click.headers['Cache-Control'],'private, no-store');
  assert.equal(seen[0].p_email,null);
  const data={action:'request',channel:'instagram',email:' Kontak@example.invalid ',business:' Warung Uji '};
  assert.equal((await run(handler,data)).code,400);
  assert.equal((await run(handler,{...data,consent:true},{headers:{...headers,origin:'https://elsewhere.example'}})).code,403);
  assert.equal((await run(handler,{...data,consent:true})).code,202);
  assert.equal(seen.length,2);
  assert.equal(seen[1].p_email,'kontak@example.invalid');
  assert.equal(seen[1].p_business,'Warung Uji');
});

test('demo stage changes require the Owner and apply one expected transition',async()=>{
  const handler=createKasirDemoRoute({env,
    auth:async req=>req.headers.authorization ? {ok:true,user:{id:'owner-fixture'},config:{}}
      : {ok:false,status:401},
    ownerDb:async(_,path,options)=>{
      const u=new URL(path,env.SUPABASE_URL);
      assert.equal(u.searchParams.get('owner_id'),'eq.owner-fixture');
      assert.equal(u.searchParams.get('visit_id'),'eq.'+id);
      assert.equal(u.searchParams.get('stage'),'eq.QUALIFIED');
      assert.deepEqual(options.body,{stage:'DEMO'});
      return [{visit_id:id,stage:'DEMO'}];
    }
  });
  assert.equal((await run(handler,{action:'advance',stage:'QUALIFIED'})).code,401);
  assert.equal((await run(handler,{action:'advance',stage:'QUALIFIED'},{headers:{...headers,authorization:'Bearer owner'}})).code,200);
  assert.equal((await run(handler,{action:'advance',stage:'CLICK'},{headers:{...headers,authorization:'Bearer owner'}})).code,400);
});
