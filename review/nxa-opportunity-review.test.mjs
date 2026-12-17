import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import feed from '../lib/ujang/opportunity-feed.cjs';
const owner='00000000-0000-4000-8000-000000000001', task='00000000-0000-4000-8000-000000000002', id='a'.repeat(64);
const dims=Object.fromEntries(Object.entries({evidence:6,urgency:0,fit:20,testability:12}).map(([k,points])=>[k,{points,reason:k}]));
const rank='Referensi teknis saja, belum ada bukti minat beli.';
const item={id,score:{value:38,max:100,label:'Perlu validasi',dimensions:dims}};
const stamp={revision:1,decision_id:'review-isp-001',decision:'VALIDATED',reason_code:'SERVICE_FIT_CONFIRMED',note:'Layak diuji',from_score:38,to_score:40,
 deltas_from_baseline:{evidence:0,urgency:0,fit:3,testability:0},delta_from_previous:{evidence:0,urgency:0,fit:3,testability:0},ranking_reason:rank};
const row={owner_id:owner,task_id:task,draft_id:id,revision:1,state:{draft_id:id,rule_version:1,revision:1,history:[stamp],
 score:{value:40,max:100,label:'Perlu validasi',ranking_reason:rank,dimensions:{...dims,fit:{points:23,reason:'Tinjauan kecocokan'}}}}};
const research={owner_id:owner,task_id:task,topic:'Otomasi ISP',sources:[{url:'https://github.com/example/help'}],opportunity_draft:{
 id,status:'DRAFT',version:1,research_task_id:task,topic:'Otomasi ISP',problem:'Tiket lambat',
 target_buyer:'Pengelola ISP',next_action:'Uji alur',kill_criteria:'Hentikan bila tidak dibutuhkan',
 score:{...item.score,ranking_reason:rank},evidence_sources:[{url:'https://github.com/example/help',kind:'technical_reference'}]}};
test('projects verified history without overriding thin evidence',()=>{
 const x=feed.projectFeedback(row,item,owner,task);
 assert.equal(x.owner_review.before,38);assert.equal(x.owner_review.after,40);assert.equal(x.score.label,'Perlu validasi');
 assert.equal(x.owner_review.delta.fit,3);assert.equal(x.owner_review.history.length,1);
});
test('rejects other owners, mismatched or unsafe data, and thin evidence promotions',()=>{
 assert.throws(()=>feed.projectFeedback(row,item,task,task),/scope/);
 const x=structuredClone(row);x.state.score.label='Layak ditinjau';assert.throws(()=>feed.projectFeedback(x,item,owner,task));
 const y=structuredClone(row);y.state.history[0].note='akses HRD';
 assert.equal(feed.projectFeedback(y,item,owner,task).owner_review.note,null);
});
async function call(method,auth,feedback=[]){
 const calls=[];const handler=feed.createOpportunityFeed({
 verify:async()=>auth?{ok:true,user:{id:owner},sbUrl:'https://lhqinxxgwsrduzdcxpox.supabase.co',sbAnon:'anon',bearer:'owner'}:{ok:false,status:401},
 request:async (url,opts)=>{calls.push([url.pathname,opts.method]);assert.equal(opts.headers.Authorization,'Bearer owner');
 return Response.json(url.pathname.endsWith('/nxa_research_notes')?[research]:feedback);}
 });
 const r={code:200,setHeader(){},status(n){this.code=n;return this;},json(data){this.body=data;return this;},end(){return this;}};
 await handler({method,headers:{},query:{view:'opportunities'}},r);return {r,calls};
}
test('no writes and no anonymous reads; owner sees exact draft/history or empty state',async()=>{
 const post=await call('POST',true);assert.equal(post.r.code,405);assert.deepEqual(post.calls,[]);
 const unauth=await call('GET',false);assert.equal(unauth.r.code,401);assert.deepEqual(unauth.calls,[]);
 const empty=await call('GET',true);assert.equal(empty.r.body.data.opportunities.items[0].owner_review.status,'UNREVIEWED');
 const reviewed=await call('GET',true,[row]);assert.equal(reviewed.r.body.data.opportunities.items[0].owner_review.status,'VALIDATED');
 assert.ok(reviewed.calls.every(c=>c[1]==='GET'));
});
test('panel has read-only native modal, heading association and focus restoration',()=>{
 const html=readFileSync(new URL('../public/nxa-autonomous.html',import.meta.url),'utf8');
 assert.equal(html,readFileSync(new URL('../nxa-autonomous.html',import.meta.url),'utf8'));
 assert.match(html,/Riwayat penyesuaian skor/);assert.match(html,/showModal\(\)/);
 assert.match(html,/aria-labelledby/);assert.match(html,/trigger\.isConnected\?trigger:/);
 assert.doesNotMatch(html,/window\.(alert|confirm)\(/);
});
