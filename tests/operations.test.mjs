import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import runtime from '../api/agent-runtime.js';
import { readFileSync, readdirSync } from 'node:fs';
const operations=(req,res)=>runtime({...req,query:{ujang_route:'operations'}},res);
import platform from '../api/platform-adapters.js';
import connectors from '../api/connectors.js';

const owner='owner-fixture';
const origin='https://autonomous-ai-agent-system.vercel.app';
const revision='1'.repeat(40);
const plan={environment:'development_isolated',suite:'worker_fixture',revision};
const researchId='0e250c4b-7e5a-4b9a-809d-f6e1c6379029';

test('authorized operations, official Analytics, and revision-bound isolated test approvals', async t => {
  Object.assign(process.env,{SUPABASE_URL:'https://lhqinxxgwsrduzdcxpox.supabase.co',SUPABASE_ANON_KEY:'fixture',UJANG_OWNER_USER_ID:owner,UJANG_OWNER_EMAIL:'owner@example.invalid'});
  for(const key of ['UJANG_GA4_PROPERTY_ID','UJANG_GA4_SERVICE_ACCOUNT_EMAIL','UJANG_GA4_PRIVATE_KEY']) delete process.env[key];
  const calls=[];
  let stopped=false, app=null, gaError=0, reportRows=1, gaReportOverride, nonOwner=false, flowMode="present";
  const resp=(body,status=200)=>Response.json(body,{status});
  t.mock.method(globalThis,'fetch',async (target,options={})=>{
    const u=new URL(target);
    calls.push({u,options});
    if(u.pathname==='/auth/v1/user')return resp(nonOwner?{id:'other-fixture',email:'other@example.invalid'}:{id:owner,email:'owner@example.invalid'});
    if(u.pathname==='/rest/v1/ujang_settings')return resp([{emergency_stopped:stopped}]);
    if(u.pathname==='/rest/v1/ujang_connector_runtime_controls')return resp([{master_stop:false}]);
    if(u.pathname==='/rest/v1/ujang_worker_heartbeats'){
      assert.equal(options.method,'GET');
      assert.equal(u.searchParams.get('owner_id'),'eq.'+owner);
      assert.equal(u.searchParams.get('worker_name'),'eq.ujang-ubuntu-flow');
      assert.equal(u.searchParams.get('select'),'status,last_heartbeat');
      if(flowMode==='empty')return resp([]);
      return resp([{status:'IDLE',last_heartbeat:'2024-12-14T03:01:39Z',body:'must not be exposed'}]);
    }
    if(u.pathname==='/rest/v1/ujang_flow_runs'){
      assert.equal(options.method,'GET');
      assert.equal(options.headers.Authorization,'Bearer owner-fixture-token');
      assert.equal(u.searchParams.get('owner_id'),'eq.'+owner);
      assert.equal(u.searchParams.get('select'),'id,created_at,status,source:events->0->>source');
      assert.equal(u.searchParams.get('automation_key'),'eq.nexaflow-proposal-v1');
      assert.equal(u.searchParams.get('limit'),'2');
      if(flowMode==='error')return resp({raw:'must not be exposed'},403);
      if(flowMode==='empty')return resp([]);
      return resp([{id:'69c353c1-264c-4f35-af52-ca0a93cf4927',created_at:'2026-12-14T03:01:39Z',status:'COMPLETED',source:'scheduler',payload:'must not be exposed',private_key:'must not be exposed'}]);
    }
    if(u.pathname==='/rest/v1/ujang_tasks'){
      assert.equal(options.method,'HEAD');
      assert.equal(u.searchParams.get('owner_id'),'eq.'+owner);
      return u.searchParams.has('status')?new Response(null,{status:416,headers:{'content-range':'*/0'}}):new Response(null,{status:206,headers:{'content-range':'0-0/3'}});
    }
    if(u.pathname==='/rest/v1/ujang_market_research_runs'){
      assert.equal(options.method,'GET');
      assert.equal(options.headers.Authorization,'Bearer owner-fixture-token');
      assert.equal(u.searchParams.get('owner_id'),'eq.'+owner);
      if(u.searchParams.get('id')!=='eq.'+researchId)return resp([]);
      return resp([{id:researchId,region:'Bogor',report:{
        product:{name:'Support Desk',cta:'https://example.com/demo'},
        segments:[{segment:'Perusahaan internet',evidence_status:'HYPOTHESIS_WITH_SOURCES',sources:[]}]
      }}]);
    }
    if(u.pathname==='/rest/v1/ujang_approvals'){
      if(options.method==='POST'){
        app={...JSON.parse(options.body),id:'fixture-approval'};
        return resp([app],201);
      }
      if(options.method==='PATCH'){
        assert.equal(u.searchParams.get('owner_id'),'eq.'+owner);
        assert.equal(u.searchParams.get('payload_hash'),'eq.'+app.payload_hash);
        app.action_type='CONSUMED';
        return resp([app]);
      }
      return resp(app?.status==='APPROVED'&&app.action_type==='PLATFORM_WRITE'?[app]:[]);
    }
    if(u.pathname==='/rest/v1/ujang_audit_logs')return new Response(null,{status:204});
    if(u.href==='https://oauth2.googleapis.com/token'){
      const jwt=options.body.get('assertion');
      const claim=JSON.parse(Buffer.from(jwt.split('.')[1],'base64url').toString('utf8'));
      assert.equal(claim.scope,'https://www.googleapis.com/auth/analytics.readonly');
      assert.equal(claim.aud,u.href);
      return resp({access_token:'fixture-ga-token'});
    }
    if(u.href==='https://analyticsdata.googleapis.com/v1beta/properties/12345:runReport'){
      assert.equal(options.headers.Authorization,'Bearer fixture-ga-token');
      const body=JSON.parse(options.body);
      assert.deepEqual(body.dateRanges,[{startDate:'14daysAgo',endDate:'yesterday'}]);
      assert.equal(body.dimensions,undefined);
      if(gaError)return resp({error:'must-not-be-returned'},gaError);
      if(gaReportOverride !== undefined)return resp(gaReportOverride);
      return resp({metricHeaders:[{name:'sessions'},{name:'activeUsers'}],rowCount:reportRows,...(reportRows?{rows:[{metricValues:[{value:'15'},{value:'10'}]}]}:{})});
    }
    throw Error('Unexpected fixture route '+u.hostname+u.pathname);
  });

  async function request(handler,body,token=true,method='POST'){
    const res={code:0,body:null,setHeader(){},status(code){this.code=code;return this;},json(body){this.body=body;return this;}};
    await handler({method,headers:{origin,...(token?{authorization:'Bearer owner-fixture-token'}:{})},body},res);
    return res;
  }
  assert.equal((await request(operations,{action:'operations_registry'},false)).code,401);
  const flow=()=>request(operations,{action:'ujang_flow_status'});
  assert.equal((await request(operations,{action:'ujang_flow_status'},false)).code,401);
  nonOwner=true;
  assert.equal((await flow()).code,403);
  nonOwner=false;
  assert.equal((await request(operations,{action:'ujang_flow_status',args:{owner_id:'other-fixture',table:'kas'}})).code,400);
  stopped=true;
  assert.equal((await flow()).code,403);
  stopped=false;
  assert.deepEqual((await flow()).body,{ok:true,status:'VERIFIED',scope:'UJANG_OWNER_FLOW_METADATA',vps_logs_verified:false,
    heartbeat:{at:'2024-12-14T03:01:39.000Z',status:'IDLE',fresh:false},runs:[{id:'69c353c1-264c-4f35-af52-ca0a93cf4927',created_at:'2026-12-14T03:01:39.000Z',status:'COMPLETED',source:'scheduler'}]});
  flowMode='empty';
  assert.equal((await flow()).body.status,'NO_DATA');
  flowMode='error';
  assert.deepEqual((await flow()).body,{ok:false,status:'FLOW_STATUS_UNVERIFIED'});
  flowMode='present';

  stopped=true;
  assert.equal((await request(operations,{action:'marketing_brief',args:{offer:'Helpdesk',audience:'ISP'}})).code,403);
  stopped=false;
  const registry=await request(operations,{action:'operations_registry'});
  assert.equal(registry.body.status,'REGISTRY_ONLY');
  assert.ok(registry.body.tools.every(x=>x.live_connection_verified===false));
  const marketReads=()=>calls.filter(x=>x.u.pathname==='/rest/v1/ujang_market_research_runs').length;
  const noResearch=await request(operations,{action:'marketing_brief',args:{offer:'Helpdesk',audience:'ISP'}});
  assert.equal(noResearch.code,409);
  assert.equal(noResearch.body.status,'RESEARCH_REQUIRED');
  assert.equal((await request(operations,{action:'marketing_brief',args:{research_id:researchId,offer:'Override'}})).code,400);
  assert.equal(marketReads(),0);
  const brief=await request(operations,{action:'marketing_brief',args:{research_id:researchId}});
  assert.equal(brief.code,200);
  assert.equal(brief.body.status,'DRAFT_ONLY');
  assert.equal(brief.body.research_id,researchId);
  assert.equal(brief.body.published,false);
  assert.equal(brief.body.owner_approval_required,true);
  assert.equal(marketReads(),1);
  assert.equal((await request(operations,{action:'marketing_brief',args:{research_id:'e2d67081-67b1-4e0d-8971-26081a2e903b'}})).body.status,'RESEARCH_NOT_FOUND');
  assert.equal((await request(operations,{action:'send_campaign'})).code,403);
  assert.equal((await request(operations,{action:'ga4_traffic_summary',args:{days:14,property:'other'}})).code,400);
  assert.equal((await request(operations,{action:'ga4_traffic_summary',args:{days:14}})).body.status,'NEEDS_CONFIG');
  assert.equal(calls.some(x=>x.u.hostname.endsWith('googleapis.com')),false);
  assert.deepEqual((await request(operations,{action:'ujang_task_summary'})).body.counts,{total:3,completed:0,in_progress:0});

  Object.assign(process.env,{
    UJANG_GA4_PROPERTY_ID:'12345',UJANG_GA4_SERVICE_ACCOUNT_EMAIL:'service@example.invalid',
    UJANG_GA4_PRIVATE_KEY:generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({type:'pkcs8',format:'pem'})
  });
  const ga=()=>request(operations,{action:'ga4_traffic_summary',args:{days:14}});
  assert.deepEqual((await ga()).body,{ok:true,status:'VERIFIED',days:14,sessions:15,active_users:10,http_status:200});
  reportRows=0;
  assert.equal((await ga()).body.status,'NO_DATA');
  gaReportOverride={metadata:{currencyCode:'USD',timeZone:'America/Los_Angeles'},kind:'analyticsData#runReport'};
  assert.deepEqual((await ga()).body,{ok:true,status:'NO_DATA',days:14});
  for(const malformed of [{}, {...gaReportOverride,rowCount:1}, {...gaReportOverride,metricHeaders:[{name:'wrong'}]}]){
    gaReportOverride=malformed;
    const rejected=await ga();
    assert.equal(rejected.code,502);
    assert.equal(rejected.body.status,'GOOGLE_INVALID_REPORT');
  }
  gaReportOverride=undefined;
  gaError=403;
  assert.deepEqual((await ga()).body,{ok:false,status:'GOOGLE_REPORT_FAILED',http_status:403});

  const unverified=await request(connectors,{action:'test_connection',slug:'generic',base_url:'https://fixture-probe.invalid'});
  assert.equal(unverified.body.status,'NOT_VERIFIED');
  assert.equal(calls.some(x=>x.u.hostname==='fixture-probe.invalid'),false);

  const create=(args)=>request(platform,{action:'request_approval',requested_action:'ujang_isolated_validation',args});
  assert.equal((await create({...plan,environment:'production'})).code,400);
  assert.equal((await create({...plan,command:'npm test'})).code,400);
  assert.equal((await create(plan)).code,201);
  assert.equal(app.payload_hash,createHash('sha256').update(JSON.stringify({action:'ujang_isolated_validation',args:plan})).digest('hex'));
  const verify=(args)=>request(platform,{action:'authorize_isolated_validation',approval_id:'fixture-approval',args});
  assert.equal((await verify(plan)).code,403);
  app.status='APPROVED';
  assert.equal((await verify({...plan,suite:'chat_smoke'})).code,403);
  const approval=await verify(plan);
  assert.equal(approval.code,200);
  assert.equal(approval.body.execution_started,false);
  assert.equal(approval.body.deploy_allowed,false);
  assert.equal((await verify(plan)).code,403);
});

test('Vercel operations rewrite shares the existing runtime within the Hobby function limit',()=>{
  const config=JSON.parse(readFileSync(new URL('../vercel.json',import.meta.url),'utf8'));
  assert.deepEqual(config.rewrites.find(r=>r.source==='/api/operations'),{source:'/api/operations',destination:'/api/agent-runtime?ujang_route=operations'});
  assert.equal(readdirSync(new URL('../api',import.meta.url),{recursive:true}).filter(f=>/\.(?:m?js|ts|py|go|rb)$/.test(f)).length,12);
});
