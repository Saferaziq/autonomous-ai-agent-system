const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs');
const {projectOpportunity,projectFeedback,publicReview,createOpportunityFeed}=require('../lib/ujang/opportunity-feed.cjs');
const owner='a0a0a0a0-0000-4000-8000-000000000001',task='b0b0b0b0-0000-4000-8000-000000000002';
const id='a'.repeat(64), dims=['evidence','urgency','fit','testability'];
const dimension=pts=>Object.fromEntries(dims.map((k,i)=>[k,{points:pts[i],reason:'Alasan dimensi '+i}]));
const sparseScore={value:38,max:100,label:'Perlu validasi',ranking_reason:'Referensi teknis tidak membuktikan minat beli.',dimensions:dimension([6,0,20,12])};
const ref={url:'https://github.com/example/tool',kind:'technical_reference'};
const note={owner_id:owner,task_id:task,topic:'Audit reservasi',sources:[{url:ref.url}],opportunity_draft:{
 id,research_task_id:task,status:'DRAFT',version:1,topic:'Audit reservasi',problem:'Jadwal kosong',target_buyer:'Tim klinik',
 next_action:'Uji asumsi tanpa data pribadi',kill_criteria:'Hentikan tanpa bukti',score:sparseScore,evidence_sources:[ref]}};
const shift=n=>Object.fromEntries(dims.map((k,i)=>[k,i===2?n:0]));
const entry={decision:'VALIDATED',decision_id:'review-2026-01',reason_code:'SERVICE_FIT_CONFIRMED',note:'Catatan validasi',
 revision:1,from_score:38,to_score:40,delta_from_previous:shift(3),deltas_from_baseline:shift(3),ranking_reason:'Kesesuaian ditinjau, bukan bukti permintaan.'};
const row={owner_id:owner,task_id:task,draft_id:id,revision:1,state:{draft_id:id,revision:1,rule_version:1,history:[entry],
 score:{...sparseScore,value:40,ranking_reason:entry.ranking_reason,dimensions:dimension([6,0,23,12])}}};
const item=projectOpportunity(note,owner);
test('an unreviewed draft has empty history and no manufactured delta',()=>{
 const x=publicReview(item);assert.equal(x.review_status,'UNREVIEWED');assert.deepEqual(x.score_history,[]);
 assert.equal(x.decision_id,null);assert.equal(x.score_delta,null);assert.equal(x.dimension_deltas,null);assert.equal(x.requires_validation,true);
});
test('validated technical-only draft stays DRAFT with validation label and presents real ids and dimensions',()=>{
 const x=publicReview(projectFeedback(row,item,owner,task));
 assert.equal(x.status,'DRAFT');assert.equal(x.requires_validation,true);assert.equal(x.review_status,'VALIDATED');
 assert.equal(x.decision_id,entry.decision_id);assert.equal(x.score_before,38);assert.equal(x.score_after,40);
 assert.equal(x.score_delta,2);assert.deepEqual(x.dimension_deltas,shift(3));
 assert.equal(x.score_history[0].reason_code,'SERVICE_FIT_CONFIRMED');
 assert.equal(x.score_history[0].decision_id,x.decision_id);
});
test('rejects strong label on technical-only data and refuses foreign owner, repeats, and score drift',()=>{
 const wrong=structuredClone(note);wrong.opportunity_draft.score.label='Layak ditinjau';
 assert.equal(projectOpportunity(wrong,owner),null);
 assert.throws(()=>projectFeedback({...row,owner_id:'unknown'},item,owner,task));
 const bad=structuredClone(row);bad.state.history[0].to_score=42;
 assert.throws(()=>projectFeedback(bad,item,owner,task));
 const duplicate=structuredClone(row);duplicate.revision=duplicate.state.revision=2;
 duplicate.state.history.push({...entry,revision:2,from_score:40,delta_from_previous:shift(0)});
 assert.throws(()=>projectFeedback(duplicate,item,owner,task));
});
test('does not project isolated notes or strings resembling credentials',()=>{
 const sensitive=structuredClone(row);sensitive.state.history[0].note='token: private value';
 sensitive.state.history[0].decision_id='ghp_abcdefghijklmno';
 const r=publicReview(projectFeedback(sensitive,item,owner,task));
 assert.equal(r.note,null);assert.equal(r.decision_id,null);
 const blocked=structuredClone(note);blocked.opportunity_draft.problem='HRD sensitif';
 assert.equal(projectOpportunity(blocked,owner),null);
});
test('POST returns 405 and unauthorized GET never reads Supabase; approved GET is owner-scoped and no-store',async()=>{
 const queries=[];
 const fixture=(allow)=>createOpportunityFeed({verify:async()=>allow?{ok:true,user:{id:owner},sbUrl:'https://lhqinxxgwsrduzdcxpox.supabase.co',sbAnon:'anon',bearer:'owner'}:{ok:false},request:async(url,opt)=>{
  queries.push([url,opt]);return Response.json(url.pathname.endsWith('nxa_research_notes')?[note]:[row]);}});
 const request=async(method,allow)=>{const result={headers:{},setHeader(k,v){this.headers[k]=v;},status(c){this.code=c;return this;},json(b){this.body=b;return this;}};
 await fixture(allow)({method,headers:{},query:{view:'opportunities'}},result);return result;};
 assert.equal((await request('POST',false)).code,405);assert.equal((await request('GET',false)).code,401);assert.equal(queries.length,0);
 const r=await request('GET',true);assert.equal(r.code,200);assert.equal(r.headers['Cache-Control'],'private, no-store');
 assert.equal(r.body.data.opportunities.items[0].score_history.length,1);
 assert.equal(queries.length,2);assert.match(queries[1][0].pathname,/nxa_opportunity_feedback_current$/);
 for(const [url,opt] of queries){assert.equal(opt.method,'GET');assert.equal(url.searchParams.get('owner_id'),'eq.'+owner);}
});
test('responsive wrapping and native dialog keyboard/focus contract are synchronized',()=>{
 const h=fs.readFileSync('nxa-autonomous.html','utf8');
 assert.equal(h,fs.readFileSync('public/nxa-autonomous.html','utf8'));
 const css=fs.readFileSync('nxa-dash-b.css','utf8'), boot=fs.readFileSync('nxa-dash-boot.js','utf8');
 assert.equal(css,fs.readFileSync('public/nxa-dash-b.css','utf8'));
 assert.equal(boot,fs.readFileSync('public/nxa-dash-boot.js','utf8'));
 assert.match(h,/href="\/nxa-dash-b\.css"/);
 assert.match(h,/src="\/nxa-dash-boot\.js"/);
 assert.match(css,/\.opp-dialog\{[^}]*overflow-wrap:anywhere/);
 assert.match(boot,/dlg\.showModal\(\)[;,]close\.focus\(\)/);
 assert.match(boot,/dlg\.addEventListener\("cancel",ev=>\{ev\.preventDefault\(\)[;,]dlg\.close\(\)/);
 assert.match(boot,/focus\(\{preventScroll:!0\}\)/);
 assert.match(boot,/Belum ada keputusan atau penyesuaian skor/);
});
if (process.env.NXA_OPPORTUNITY_FIXTURE) {
 const reviewed=publicReview(projectFeedback(row,item,owner,task));
 const unreviewed={...publicReview(item),id:'b'.repeat(64)};
 fs.writeFileSync(process.env.NXA_OPPORTUNITY_FIXTURE,JSON.stringify({
  ok:true,data:{opportunities:{status:'OK',items:[reviewed,unreviewed],omitted:0}}
 }));
}
