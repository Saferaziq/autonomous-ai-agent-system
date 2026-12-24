import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { dailyMarketingRoute, dailyMarketReport } from '../lib/ujang/daily-marketing.js';
import { readPublicPage } from '../lib/ujang/browse-route.js';
import { extractProspectSignals, rankDailyKasirProspects, scanDailyKasirProspects } from '../lib/ujang/daily-kasir-prospects.js';

const now = () => new Date('2026-12-24T01:12:00Z');
const site='https://kopi-bogor.example.com/';
const business={
  '@type':'CafeOrCoffeeShop',name:'Kopi Uji Bogor',url:site,
  address:{addressLocality:'Kota Bogor',streetAddress:'Alamat privat fixture'},
  telephone:'081234567891',email:'private@example.com',
  openingHours:'Mo-Su 08:00-20:00',hasMenu:'https://kopi-bogor.example.com/menu'
};
const html = (...items) => '<title>Kopi Uji Bogor</title><body>Kopi Uji Bogor. Kopi dan kafe Bogor.</body>'+
   '<script type="application/ld+json">'+JSON.stringify({'@graph':items})+'</script>';
const searchResult = url => ({url,title:'Kopi Uji Bogor',snippet:'Kedai kopi dan kafe Bogor',link_kind:'direct',source_kind:'website'});
const readFixture = (url,opts) => readPublicPage(url,{
  ...opts,resolveHost:async()=>[{address:'93.184.216.34'}],
  request:async()=>Object.assign(Readable.from([Buffer.from(html(business,business))]),{
    statusCode:200,headers:{'content-type':'text/html'}
  })
});

test('reads real HTML format; structured candidate does not expose contact/address fields',async()=>{
  const page=await readFixture(site,{inspectStructuredData:extractProspectSignals});
  assert.equal(page.structuredSignals.length,2);
  assert.equal(page.structuredSignals[0].locality,'Kota Bogor');
  assert.doesNotMatch(JSON.stringify(page),/081234567891|private@example.com|Alamat privat fixture/);
  assert.equal(Object.hasOwn(await readFixture(site,{}),'structuredSignals'),false);
});

test('rejects news snippets, off-area sites, closed businesses, and unrelated directory entities',async()=>{
  const offArea={...business,address:{addressLocality:'Bandung'}};
  const closed={...business,description:'Tutup permanen'};
  const otherHost={...business,url:'https://third-party.example.org/'};
  assert.equal(extractProspectSignals(html(offArea,closed)).length,0);
  let attempts=0;
  const result=await scanDailyKasirProspects({now,
    search:async()=>({results:[{...searchResult('https://news.google.com/rss/demo'),source_kind:'news'},searchResult(site)]}),
    read:async()=>{attempts++;return {ok:true,url:site,title:'Kopi Uji Bogor',text:'Kafe',structuredSignals:extractProspectSignals(html(otherHost))};}
  });
  assert.equal(attempts,2);
  assert.deepEqual(result,{status:'NO_VERIFIED_CANDIDATES',directory_status:'SOURCE_UNAVAILABLE',candidates:[]});
});

test('ranks fit by evidence and keeps demand unknown; duplicates are excluded',async()=>{
  const search=async()=>({results:[searchResult(site),searchResult(site+'menu')]});
  const result=await scanDailyKasirProspects({now,search,read:readFixture});
  const ranked=rankDailyKasirProspects(result,'Kedai kopi dan kafe');
  assert.equal(ranked.candidates.length,1);
  assert.equal(ranked.candidates[0].score,90);
  assert.equal(ranked.candidates[0].status,'CANDIDATE_NEEDS_VALIDATION');
  assert.ok(ranked.candidates[0].unknowns.includes('Minat beli'));
  assert.ok(ranked.candidates[0].unknowns.includes('Status buka aktual'));
  assert.equal(rankDailyKasirProspects(result,null).candidates[0].score,70);
});

const claim = {
  status:'CLAIMED',claim_id:'fixture-claim',day:'2026-12-24',
  public_seeds:[
    {id:'a',product_id:'kasir',product:{name:'NexaFlow Kasir'},region:'Indonesia',
      segments:['Kedai kopi dan kafe','Restoran independen','Bisnis F&B multi outlet']},
    {id:'b',product_id:'other',product:{name:'Penawaran lain'},region:'Indonesia',
      segments:['Perusahaan jasa','Toko ritel','Bengkel independen']}
  ]
};
const env={CRON_SECRET:'fixture',SUPABASE_URL:'https://fixture.example.org',SUPABASE_ANON_KEY:'fixture'};
const makeResponse=()=>({setHeader(){},status(code){this.code=code;return this;},json(body){this.body=body;return this;}});
const request={method:'GET',headers:{authorization:'Bearer fixture'}};

test('scheduled entrypoint appends pilot candidates to the same report/Chat write, even if market evidence is thin',async()=>{
  const searches=[], calls=[];
  let saved;
  const response=await dailyMarketingRoute(request,makeResponse(),{env,
    call:async(_config,action,args)=>{
      calls.push(action);
      if(action==='claim')return claim;
      if(action==='analytics')return {status:'ANALYTICS_READY'};
      saved=args;
      return {status:'REPORTED',day:claim.day,result:saved.p_report.status};
    },
    collectAnalytics:async()=>({status:'UNAVAILABLE'}),
    produce:cl=>dailyMarketReport(cl,{now,read:readFixture,search:async q=>{
      searches.push(q);
      return {results:q.includes('situs resmi')?[searchResult(site)]:[],diagnostics:[{outcome:'HTTP_OK'}]};
    }})
  });
  assert.equal(response.code,200);
  assert.deepEqual(calls,['claim','analytics','finish']);
  assert.equal(saved.p_report.marketing_intelligence.status,'UNAVAILABLE');
  assert.equal(searches.filter(q=>q.includes('situs resmi')).length,1);
  assert.equal(saved.p_report.status,'INSUFFICIENT_EVIDENCE');
  assert.equal(saved.p_report.prospect_reports[0].product_id,'kasir');
  assert.equal(saved.p_report.prospect_reports.length,1);
  assert.match(saved.p_message,/Calon pelanggan pilot · Bogor[\s\S]+Kopi Uji Bogor/);
  assert.match(saved.p_message,/Tidak ada pesan yang dikirim/);
});

test('STOP and duplicate cron claims skip all research and do not notify Chat again',async()=>{
  for(const state of ['STOP_OR_UNKNOWN','ALREADY_CLAIMED']) {
    const calls=[];
    const response=await dailyMarketingRoute(request,makeResponse(),{env,
      call:async(_config,action)=>{calls.push(action);return {status:state};},
      produce:async()=>assert.fail('must not run')
    });
    assert.deepEqual(calls,['claim']);
    assert.equal(response.body.status,state);
  }
});

test('distinguishes provider outage from genuine lack of qualifying candidates',async()=>{
  for(const [search,status] of [
    [async()=>{throw Error('upstream');},'SOURCE_UNAVAILABLE'],
    [async()=>({results:[],diagnostics:[{outcome:'HTTP_OK'}]}),'NO_VERIFIED_CANDIDATES']
  ]) {
    assert.deepEqual(await scanDailyKasirProspects({search,now,read:async()=>assert.fail('should not fetch')}),
      {status,directory_status:'SOURCE_UNAVAILABLE',candidates:[]});
  }
});

test('uses municipal directory when search yields no useful website; verifies listing detail and ranks lower',async()=>{
  const venue='https://perkawis.kotabogor.go.id/tempat/kopi-kota-129';
  const card='<span class="rounded">Cafe</span></div><div><h2>Kopi Kota</h2><div><a href="'+venue+'">Selengkapnya</a></div>';
  const result=await scanDailyKasirProspects({now,search:async()=>({results:[]}),
    read:async(url,{inspectStructuredData})=>({ok:true,url,text:'Data direktori',
      structuredSignals:inspectStructuredData(url===venue?'<h1>Kopi Kota</h1>':card)})
  });
  const ranked=rankDailyKasirProspects(result,'Kedai kopi dan kafe');
  assert.equal(ranked.candidates.length,1);
  assert.equal(ranked.candidates[0].source_url,venue);
  assert.equal(ranked.candidates[0].score,55);
  assert.match(ranked.candidates[0].reasons[0],/direktori Pemkot/);
});
