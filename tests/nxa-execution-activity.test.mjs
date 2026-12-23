import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { activityEvent, groupActivity } from '../lib/ujang/execution-activity.js';
import { createFeedHandler } from '../lib/ujang/nxa-autonomous-feed.js';
import { appendFlowTrace } from '../lib/ujang/flow-worker.js';

const owner='d1275610-bd8a-4360-81a8-11bbb5b01010', db='https://lhqinxxgwsrduzdcxpox.supabase.co';
const skill='36c60c10-50a7-41a6-b9aa-fc80159c328c',correlation='EX-MXY3SBP9-WM4K';
const stamp='2026-12-23T01:12:10.000Z';
const row={owner_id:owner,correlation_id:correlation,event_type:'TOOL_FINISHED',status:'NO_DATA',
  tool:'ga4_traffic_summary',http:200,execution:'EX-MXY3SBPA-WM4K',occurred_at:stamp,
  agent_hint:'pretend agent',summary:'notes user-provided secret',safe_metadata:{token:'should not escape'}};

test('grouping uses shared IDs only; legacy hints cannot become agent or skill claims',()=>{
  const finish=activityEvent(row,owner);
  assert.equal(finish.status,'NO_DATA');
  assert.equal(finish.agentId,null);
  assert.equal(finish.skill,null);
  assert.equal(finish.receipt,row.execution);
  assert.equal(activityEvent({...row,owner_id:skill},owner),null);
  assert.equal(activityEvent({...row,correlation_id:'user content'},owner),null);
  assert.equal(activityEvent({...row,tool:'sb_secret_testKey'},owner).tool,null);
  const started=activityEvent({...row,event_type:'TOOL_STARTED',status:'RUNNING',occurred_at:'2026-12-23T01:12:01.000Z'},owner);
  const [group]=groupActivity([finish,started]);
  assert.equal(group.id,correlation);
  assert.deepEqual(group.events.map(x=>x.type),['TOOL_STARTED','TOOL_FINISHED']);
  assert.doesNotMatch(JSON.stringify(group),/pretend|secret|should not escape/);
});

test('only explicit versioned skill scope and verified flow identity are displayed',()=>{
  const tested=activityEvent({...row,event_type:'NODE_FINISHED',skill_id:skill,
    scope:'LOCAL_APP_TEST',skill_code:'APPQA-TEST',skill_version:'1.0.0'},owner);
  assert.deepEqual(tested.skill,{id:skill,scope:'LOCAL_APP_TEST',code:'APPQA-TEST',version:'1.0.0'});
  assert.equal(activityEvent({...row,skill_id:skill,scope:'LOCAL_APP_TEST',skill_code:'APPQA-TEST',skill_version:'1.0.0'},owner).skill,null);
  const actual=activityEvent({...row,event_type:'NODE_FINISHED',scope:'FLOW_AGENT_STEP',agent_id:skill},owner);
  assert.equal(actual.agentId,skill);
  assert.match(actual.label,/hasil langkah agen/i);
});

test('feed rejects unauthorized access and projects safe, owner-scoped fields without raw logs',async()=>{
  const get=async verified=>{
    const handler=createFeedHandler({verify:async()=>verified?{ok:true,user:{id:owner},bearer:'session',sbUrl:db,sbAnon:'fixture'}:{ok:false,status:401},
      fetcher:async(input,opt)=>{
        assert.ok(verified);
        assert.equal(opt.method,'GET');
        const u=new URL(input);
        assert.equal(u.searchParams.get('owner_id'),'eq.'+owner);
        if(u.pathname.endsWith('/ujang_agent_execution_events')){
          assert.doesNotMatch(u.searchParams.get('select'),/summary|archive|prompt|,safe_metadata,/);
          assert.equal(u.searchParams.get('limit'),'90');
          return Response.json([row,{...row,owner_id:skill}]);
        }
        if(u.pathname.endsWith('/nxa_daily_marketing_runs'))return Response.json([{owner_id:owner,status:'RESEARCHED',
          run_day:'2026-12-23',finished_at:stamp,prospects:[{status:'FOUND',candidates:[
            {name:'Kafe Contoh',score:35,source_url:'https://example.org/menu?utm_source=test',source_kind:'MUNICIPAL_DIRECTORY'},
            {name:'URL rahasia',score:40,source_url:'https://example.org?password=hidden'}
          ]}]}]);
        return Response.json([]);
      }});
    const res={setHeader(){},status(code){this.code=code;return this},json(body){this.body=body;return this}};
    await handler({method:'GET',headers:{},query:{trace:'1'}},res);
    return res;
  };
  assert.equal((await get(false)).code,401);
  const {body}=await get(true);
  assert.equal(body.data.activityTrace.items.length,1);
  assert.equal(body.data.activityTrace.items[0].events.length,1);
  assert.equal(body.data.dailyMarketResearch.items[0].prospects.candidates.length,1);
  assert.doesNotMatch(JSON.stringify(body),/notes user|hidden|fixture|pretend|token/);
});

test('browser tool wrapper records actual result, not prompts, guesses, or raw provider output',async()=>{
  const script=readFileSync('nxa-chat-inline-r4.js','utf8');
  const start=script.indexOf('async function writeAgentExecutionEvent');
  const end=script.indexOf('function genExecId',start);
  const writes=[];
  const state={user:{id:owner},supabase:{from:table=>{
    assert.equal(table,'ujang_agent_execution_events');
    return {insert:value=>({abortSignal:async()=>{writes.push(value);return {error:null}}})};
  }}};
  const run=runInNewContext(script.slice(start,end)+'\nexecuteAgentTool;',{
    state,AbortSignal,genExecId:()=>correlation,executeAgentToolCore:async()=>{
      assert.equal(writes.length,1,'before actual tool runs');
      return {ok:false,status:'BLOCKED',error_code:'LOCKDOWN',http_status:403,execution_id:row.execution,payload:'raw-private'};
    }
  });
  const result=await run(row.tool,{password:'secret-password'},{correlationId:correlation,agentHint:'made up'});
  assert.equal(result.trace_receipt_saved,true);
  assert.deepEqual(writes.map(x=>x.event_type),['TOOL_STARTED','TOOL_FINISHED']);
  assert.deepEqual(writes.map(x=>x.correlation_id),[correlation,correlation]);
  assert.equal(writes[1].status,'BLOCKED');
  assert.equal(writes[1].safe_metadata.execution_id,row.execution);
  assert.doesNotMatch(JSON.stringify(writes),/raw-private|secret-password|made up/);
});

test('flow trace writer stores authorized worker identity without role, task text, or output',async()=>{
  const prev=global.fetch;
  try{
    const writes=[];
    global.fetch=async(url,opt)=>{assert.equal(new URL(url).pathname,'/rest/v1/ujang_agent_execution_events');writes.push(JSON.parse(opt.body));return new Response(null,{status:201});};
    assert.equal(await appendFlowTrace({sbUrl:db,sbAnon:'anon',bearer:'token'},owner,skill,owner,'NODE_FINISHED','COMPLETED'),true);
    assert.equal(writes[0].agent_id,owner);
    assert.equal(writes[0].correlation_id,skill);
    assert.doesNotMatch(JSON.stringify(writes),/token|payload|role/);
    assert.equal(await appendFlowTrace({sbUrl:db,sbAnon:'anon',bearer:'token'},owner,skill,'inferred-name','NODE_FINISHED','COMPLETED'),false);
    assert.equal(writes.length,1);
  } finally { global.fetch=prev; }
});

test('logs panel shows timelines, partial results, and no attributed agent when missing',()=>{
  const script=readFileSync('public/nxa-core-3.js','utf8');
  const begin=script.indexOf('function renderExecutionActivity()');
  const end=script.indexOf('const dailyResearchLabels',begin);
  function node(tag,text){return {tag,text,dataset:{},children:[],append(...children){this.children.push(...children);}}}
  const groups=groupActivity([activityEvent(row,owner),activityEvent({...row,event_type:'TASK_COMPLETED',status:'COMPLETED'},owner)]);
  const panel=runInNewContext(script.slice(begin,end)+'\nrenderExecutionActivity();',{
    w:title=>node('section',title),m:text=>node('p',text),f:node,E:()=>true,
    Se:()=>true,Pe:()=>groups,v:x=>x,I:()=>({agents:[]}),c:x=>x,y:x=>x,de:{status:x=>x}
  });
  assert.match(JSON.stringify(panel),/Agen belum teridentifikasi/);
  assert.match(JSON.stringify(panel),/ga4_traffic_summary/);
  assert.match(JSON.stringify(panel),/tanpa data/);
  assert.match(script,/function Xe\(t,a\)\{t.append\(renderExecutionActivity\(\),renderDailyExecutionCheck\(\)/);
});
