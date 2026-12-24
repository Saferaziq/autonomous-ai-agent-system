import test from 'node:test';
import assert from 'node:assert/strict';
import {extractLippoTenantCards,scanBogorMallDirectory,mallCandidates} from '../lib/ujang/bogor-business-directory.js';
const html='<h1>Tenant Directory</h1><div>NEW TENANT</div><h4>Kopi Uji</h4><p>F&amp;B, Beverage, Coffee</p><span>GF</span><a>See Details</a><h4>Retail Uji</h4><p>Fashion &amp; Accessories, Clothing</p><span>UG</span><a>See Details</a><script>PRIVATE</script><h4>Not verified</h4><p>F&amp;B, Food</p>';
test('mall directory accepts only visible categorized tenant cards',async()=>{
 const rows=extractLippoTenantCards(html);
 assert.deepEqual(rows.map(r=>r.name),['Kopi Uji','Retail Uji']);
 const verified=await scanBogorMallDirectory({read:async(url,opts)=>({ok:true,url,structuredSignals:opts.inspectStructuredData(html)})});
 assert.equal(verified.length,2);
 const kasir=mallCandidates(verified,'NexaFlow Kasir',['Kedai kopi dan kafe']);
 assert.equal(kasir.length,1);assert.equal(kasir[0].status,'CANDIDATE_NEEDS_VALIDATION');
 const hrd=mallCandidates(verified,'NexaFlow Karyawan & HRD',['Usaha retail multi cabang']);
 assert.equal(hrd.length,1);assert.ok(hrd[0].unknowns.includes('Jumlah cabang aktual'));
});
test('wrong redirect and failed reads never produce candidates',async()=>{
 assert.deepEqual(await scanBogorMallDirectory({read:async()=>({ok:true,url:'https://wrong.example/',structuredSignals:extractLippoTenantCards(html)})}),[]);
 assert.deepEqual(await scanBogorMallDirectory({read:async()=>({ok:false})}),[]);
});
import {municipalHrdCandidates} from '../lib/ujang/chat-market-intelligence.js';
import {extractBogorDirectoryCards} from '../lib/ujang/daily-kasir-prospects.js';
test('municipal HRD fallback is separately scoped, deduplicated and explicitly hypothetical',()=>{
 const rows=[{name:'Toko Uji',source_url:'https://perkawis.kotabogor.go.id/tempat/toko-uji-1',source_kind:'MUNICIPAL_DIRECTORY',locality:'Kota Bogor',segment:'Retail'},{name:'Kafe Uji',source_url:'https://perkawis.kotabogor.go.id/tempat/kafe-uji-2',source_kind:'MUNICIPAL_DIRECTORY',locality:'Kota Bogor',segment:'Restoran'}];
 const candidates=municipalHrdCandidates([...rows,...rows],['Usaha retail multi cabang','Jaringan kafe dan restoran'],10);
 assert.equal(candidates.length,2);assert.ok(candidates.every(c=>c.score===25&&c.segment.includes('hipotesis')&&c.unknowns.includes('Jumlah karyawan')));
 const listing='<span>Supermarket</span></div><div><h2>Toko Uji</h2><div><a href="https://perkawis.kotabogor.go.id/tempat/toko-uji-1">';
 assert.deepEqual(extractBogorDirectoryCards(listing),[]);
 assert.equal(extractBogorDirectoryCards(listing,5,true)[0].segment,'Retail');
});
