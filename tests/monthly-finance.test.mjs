import test from 'node:test';
import assert from 'node:assert/strict';
import {buildMonthlyFinance,readMonthlyFinance} from '../lib/ujang/monthly-finance.js';
const uuid=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
const owner=uuid(1), company=uuid(2),other=uuid(3);
let base={month:'2026-12',owner,companies:[{id:company,owner_id:owner,company_name:'NXA'},{id:other,owner_id:owner,company_name:'Other'}],invoices:[],expenses:[]};
const invoice={id:uuid(5),owner_id:owner,company_id:company,amount_idr:500,paid_amount_idr:500,payment_status:'PAID',payment_proof_url:'fixture',created_at:'2026-11-30T17:00:00Z',paid_at:'2026-12-01T00:00:00Z'};
const expense={id:uuid(6),owner_id:owner,company_id:company,amount_idr:200,incurred_at:'2026-12-01'};
test('monthly groups use WIB, never mix companies, and never fabricate taxes or profit',()=>{
 const [a,b]=buildMonthlyFinance({...base,invoices:[invoice],expenses:[expense,{...expense,id:uuid(7),company_id:other,amount_idr:40}]});
 assert.equal(a.invoiced_idr,500);assert.equal(a.recorded_receipts_idr,500);assert.equal(a.expenses_idr,200);assert.equal(a.recorded_receipts_less_expenses_idr,300);assert.equal(a.tax_payable_idr,null);assert.equal(a.net_margin_pct,null);assert.equal(b.expenses_idr,40);
});
test('unverified or undated records never inflate receipts',()=>{
 const [a]=buildMonthlyFinance({...base,invoices:[{...invoice,payment_proof_url:null}],expenses:[{...expense,incurred_at:null}]});
 assert.equal(a.recorded_receipts_idr,0);assert.equal(a.unverified_payment_count,1);assert.equal(a.undated_count,1);
});
test('owner mismatch, duplicate row and unknown company rejected',()=>{
 for(const invoices of [[{...invoice,owner_id:uuid(99)}],[invoice,invoice],[{...invoice,company_id:uuid(99)}]])assert.throws(()=>buildMonthlyFinance({...base,invoices}));
});
test('unassigned company is distinct from named companies',()=>{
 const g=buildMonthlyFinance({...base,expenses:[{...expense,company_id:null}]});assert.equal(g.length,3);assert.equal(g[2].company_id,null);assert.equal(g[2].expenses_idr,200);
});
const auth={sbUrl:'https://lhqinxxgwsrduzdcxpox.supabase.co',user:{id:owner},bearer:'fixture',sbAnon:'fixture'};
const now=()=>new Date('2026-12-27T00:00:00Z');
test('monthly report reads Owner-scoped rows, respects STOP and verifies complete response',async()=>{
 let calls=0;const request=async url=>{calls++;assert.equal(url.searchParams.get('owner_id'),'eq.'+owner);const rows=url.pathname.endsWith('ujang_companies')?base.companies:[];return Response.json(rows,{headers:{'content-range':rows.length?'0-1/2':'*/0'}})};
 const [code,data]=await readMonthlyFinance({},auth,{request,now,stops:async()=>true});assert.equal(code,200);assert.equal(data.status,'RECORDED_DATA_ONLY');assert.equal(data.reports.length,2);assert.equal(calls,3);
 assert.equal((await readMonthlyFinance({month:'2027-01'},auth,{request,now,stops:async()=>true}))[0],400);
 assert.equal((await readMonthlyFinance({},auth,{request,now,stops:async()=>false}))[0],423);
 assert.equal((await readMonthlyFinance({},auth,{request:async()=>Response.json([],{headers:{'content-range':'*/1'}}),now,stops:async()=>true}))[0],502);
});
test('dashboard and chat bundles parse and the finance command is connected',async()=>{
 const {readFileSync}=await import('node:fs');const vm=await import('node:vm');
 for(const file of ['nxa-core-3.js','nxa-chat-inline-r4.js']){
  const js=readFileSync(file,'utf8');assert.equal(js,readFileSync('public/'+file,'utf8'));new vm.Script(js);
 }
 const js=readFileSync('nxa-chat-inline-r4.js','utf8');
 const context=vm.createContext({});vm.runInContext(js.slice(js.indexOf('function nxaPublicChatCommand('),js.indexOf('function formatNxaMarketingDraft('))+';this.parse=nxaPublicChatCommand;',context);
 assert.equal(JSON.stringify(context.parse('Tampilkan laporan keuangan bulanan 2026-12')),JSON.stringify({action:'monthly_finance_report',args:{month:'2026-12'}}));
 assert.equal(JSON.stringify(context.parse('Tampilkan laporan keuangan bulanan')),JSON.stringify({action:'monthly_finance_report',args:{}}));
 assert.match(readFileSync('nxa-core-3.js','utf8'),/Buka laporan bulan ini/);
});
