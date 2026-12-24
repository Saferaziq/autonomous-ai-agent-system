import test from 'node:test';
import assert from 'node:assert/strict';
import { verifySegmentPages } from '../lib/ujang/market-research.js';
import { readPublicPage } from '../lib/ujang/browse-route.js';
import {Readable} from 'node:stream';
const row=(host,type,direct=true)=>({url:'https://'+host+'/article',host,title:'Kafe Bogor',type,direct,segment_relevance:true,evidence_kind:'SEARCH_SNIPPET'});
const seg={segment:'Kedai kopi dan kafe',sources:[row('one.example.org','DEMAND_CONTEXT'),row('two.example.org','DEMAND_CONTEXT'),row('three.example.org','COMPETITOR_OFFER')],evidence_status:'HYPOTHESIS_WITH_SOURCES',evidence_score:100};
test('snippets alone, unrelated page, and unavailable page cannot qualify a target',async()=>{
 const out=await verifySegmentPages(seg,'Bogor',async(url)=>({ok:true,url,text:'Cerita wisata Bogor, berita olahraga dan navigasi'}));
 assert.equal(out.evidence_status,'INSUFFICIENT_EVIDENCE');assert.equal(out.pages.length,0);assert.equal(out.evidence_score,0);
});
test('tries alternate sources and requires two read publishers covering both intents',async()=>{
 const out=await verifySegmentPages(seg,'Bogor',async(url)=>url.includes('one.')?{ok:false}:{ok:true,url,title:'Kafe Bogor',text:'Kafe Bogor menghadapi tantangan operasional; solusi aplikasi dan harga layanan.'});
 assert.equal(out.evidence_status,'HYPOTHESIS_WITH_SOURCES');assert.equal(out.pages.length,2);assert.equal(out.independent_hosts,2);assert.ok(out.pages.every(p=>p.evidence_kind==='PAGE_READ'));
});
test('rejects a Google News page without a verified publisher redirect',async()=>{
 const candidate=row('news.google.com','DEMAND_CONTEXT',false);
 const out=await verifySegmentPages({...seg,sources:[candidate]},'Bogor',async(url)=>({ok:true,url,text:'Kafe Bogor menghadapi tantangan operasional'}));
 assert.equal(out.pages.length,0);
});
test('article reader avoids irrelevant menus and keeps existing private-address protections',async()=>{
 const url='https://source.example.org/article';
 const result=await readPublicPage(url,{preferArticle:true,resolveHost:async()=>[{address:'93.184.216.34'}],request:async()=>Object.assign(Readable.from([Buffer.from('<nav>Bisnis Mom Olahraga</nav><article><h1>Kafe Bogor</h1><p>Kafe Bogor menghadapi tantangan operasional.</p></article>')]),{statusCode:200,headers:{'content-type':'text/html'}})});
 assert.match(result.text,/tantangan operasional/);assert.doesNotMatch(result.text,/Bisnis Mom/);
 await assert.rejects(()=>readPublicPage(url,{resolveHost:async()=>[{address:'127.0.0.1'}]}),/URL_BLOCKED/);
});
