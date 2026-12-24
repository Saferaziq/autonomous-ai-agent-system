import test from 'node:test';
import assert from 'node:assert/strict';
import {createCipheriv,createHash,randomBytes} from 'node:crypto';
import {collectDailyAnalytics,attachDailyAnalytics,tiktokPeriod} from '../lib/ujang/daily-analytics.js';
import {dailyMarketingRoute} from '../lib/ujang/daily-marketing.js';
const key='fixture-entropy-key-only-for-mock-testing';
const token='fixture-token-not-a-real-token';
const iv=randomBytes(12);
const cipher=createCipheriv('aes-256-gcm',createHash('sha256').update(key).digest(),iv);
const row={encrypted_value:Buffer.concat([cipher.update(token),cipher.final()]).toString('base64'),iv_hex:iv.toString('hex'),auth_tag_hex:cipher.getAuthTag().toString('hex')};
const env={UJANG_VAULT_KEY:key,UJANG_TIKTOK_ADVERTISER_ID:'123456',CRON_SECRET:'fixture',SUPABASE_URL:'https://fixture.example',SUPABASE_ANON_KEY:'fixture'};
const claim={status:'CLAIMED',claim_id:'claim',day:'2026-12-24',public_seeds:[{id:'11111111-1111-1111-1111-111111111111',product_id:'p1'}]};
const validReport={code:0,data:{page_info:{total_page:1,total_number:1},list:[{dimensions:{ad_id_v2:'a'},metrics:{impressions:'120',clicks:'6',spend:'1000'}}]}};
test('confirmed claim combines actual-shaped fixture metrics, scopes, period offsets, and campaign attribution; no credentials in report',async()=>{
  const dates=[],ga=[];
  const metrics=await collectDailyAnalytics(claim,{status:'ANALYTICS_READY',tiktok:row},{env,
    traffic:async(days,campaign,offset)=>{ga.push([days,campaign,offset]);return [200,{ok:true,status:'VERIFIED',sessions:1,active_users:1}];},
    fetcher:async(url,options)=>{assert.equal(options.headers['Access-Token'],token);const q=new URL(url).searchParams;dates.push([q.get('start_date'),q.get('end_date')]);return {ok:true,json:async()=>validReport};}});
  assert.deepEqual(dates.sort(),[['2026-12-10','2026-12-16'],['2026-12-17','2026-12-23']]);
  assert.ok(ga.some(([d,c,o])=>d===7&&c===''&&o===7));
  assert.ok(ga.some(([d,c])=>d===7&&c==='nxa_11111111111111111111111111111111'));
  assert.equal(metrics.tiktok.current.ctr_pct,5);
  const out=attachDailyAnalytics({report:{status:'RESEARCHED',prospect_reports:[{status:'FOUND',candidates:[{score:90}]}]},message:'Riset publik'},metrics);
  assert.equal(out.report.prospect_reports[0].candidates[0].score,90);
  assert.match(out.message,/Sampel GA4 belum cukup/);
  assert.match(out.message,/bukan tren organik/);assert.ok(!JSON.stringify(out).includes(token));assert.ok(!JSON.stringify(out).includes(row.encrypted_value));
});
test('incomplete, duplicate, invalid, empty, and failed TikTok reports retain distinct status',async()=>{
  for(const [report,expected] of [
    [{...validReport,data:{...validReport.data,page_info:{total_page:2,total_number:101}}},'COVERAGE_UNCONFIRMED'],
    [{code:0,data:{list:[]}},'COVERAGE_UNCONFIRMED'],
    [{code:0,data:{list:[],page_info:{total_page:0,total_number:0}}},'NO_DATA'],
    [{code:40001},'UNAVAILABLE']]){
    const result=await tiktokPeriod({day:claim.day,advertiserId:'123',token,fetcher:async()=>({ok:true,json:async()=>report})});
    assert.equal(result.status,expected);
  }
});
test('gated lookup failure does not call upstream; stop after claim aborts entire run',async()=>{
  const blocked=await collectDailyAnalytics(claim,{status:'STALE_CLAIM'},{env,traffic:async()=>assert.fail(),fetcher:async()=>assert.fail()});
  assert.equal(blocked.status,'UNAVAILABLE');
  const res={setHeader(){},status(code){this.code=code;return this;},json(body){this.body=body;return this;}};
  const calls=[];
  await dailyMarketingRoute({method:'GET',headers:{authorization:'Bearer fixture'}},res,{env,call:async(_,action)=>{calls.push(action);return action==='claim'?claim:{status:'STOP_OR_UNKNOWN'};},produce:async()=>assert.fail(),collectAnalytics:async()=>assert.fail()});
  assert.deepEqual(calls,['claim','analytics']);assert.equal(res.body.status,'STOP_OR_UNKNOWN');
});
test('unavailable tiktok does not erase valid GA4 or infer data',async()=>{
  const metrics=await collectDailyAnalytics(claim,{status:'ANALYTICS_READY',tiktok:null},{env,traffic:async()=>[200,{ok:true,status:'NO_DATA'}],fetcher:async()=>assert.fail()});
  assert.equal(metrics.ga4.current.status,'NO_DATA');assert.equal(metrics.tiktok.current.status,'VAULT_UNAVAILABLE');
});
