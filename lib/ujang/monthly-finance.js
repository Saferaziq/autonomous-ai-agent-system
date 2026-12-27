const DB='https://lhqinxxgwsrduzdcxpox.supabase.co';
const LIMIT=1000;
const id=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const amount=v=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?v:typeof v==='string'&&/^\d+$/.test(v)&&Number.isSafeInteger(Number(v))?Number(v):null;
const validDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const monthOfStamp=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))?new Date(Date.parse(v)+7*3600000).toISOString().slice(0,7):null;
function freshGroup(company_id,name){return {company_id,name,invoice_count:0,invoiced_idr:0,recorded_receipts_idr:0,recorded_receipt_count:0,unverified_payment_count:0,expense_count:0,expenses_idr:0,undated_count:0};}
function add(obj,key,v){const n=amount(v);if(n===null||!Number.isSafeInteger(obj[key]+n))throw Error('DATA_INVALID');obj[key]+=n;}
export function buildMonthlyFinance({month,owner,companies,invoices,expenses}){
 if(!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month)||!id(owner)||![companies,invoices,expenses].every(x=>Array.isArray(x)&&x.length<=LIMIT))throw Error('DATA_INVALID');
 const groups=new Map();for(const row of companies){if(row.owner_id!==owner||!id(row.id)||typeof row.company_name!=='string'||groups.has(row.id))throw Error('SCOPE_INVALID');groups.set(row.id,freshGroup(row.id,row.company_name.slice(0,140)));}
 const group=row=>{if(row.owner_id!==owner)throw Error('SCOPE_INVALID');if(row.company_id==null){if(!groups.has(null))groups.set(null,freshGroup(null,'Belum dialokasikan ke perusahaan'));return groups.get(null);}if(!groups.has(row.company_id))throw Error('COMPANY_SCOPE_INVALID');return groups.get(row.company_id);};
 for(const [rows,kind] of [[invoices,'invoice'],[expenses,'expense']]){
  const seen=new Set();
  for(const row of rows){
   if(!id(row.id)||seen.has(row.id))throw Error('DATA_INVALID');seen.add(row.id);
   const g=group(row);
   if(kind==='invoice'){
    const created=monthOfStamp(row.created_at),paid=monthOfStamp(row.paid_at);
    if(!created){g.undated_count++;continue;}
    if(created===month){add(g,'invoiced_idr',row.amount_idr);g.invoice_count++;}
    if(paid===month){
     const received=amount(row.paid_amount_idr),billed=amount(row.amount_idr);
     if(row.payment_status==='PAID'&&received!==null&&received>0&&billed!==null&&received<=billed&&typeof row.payment_proof_url==='string'&&row.payment_proof_url.trim()){
      add(g,'recorded_receipts_idr',received);g.recorded_receipt_count++;
     }else{g.unverified_payment_count++;}
    }else if(created===month&&row.payment_status==='PAID'&&!paid)g.unverified_payment_count++;
   }else{
    if(!validDate(row.incurred_at)){g.undated_count++;continue;}
    if(row.incurred_at.slice(0,7)===month){add(g,'expenses_idr',row.amount_idr);g.expense_count++;}
   }
  }
 }
 return [...groups.values()].map(g=>({...g,recorded_receipts_less_expenses_idr:g.recorded_receipts_idr-g.expenses_idr,
  tax_status:'NEEDS_PROFILE_AND_REVIEW',taxable_amount_idr:null,tax_payable_idr:null,tax_due_date:null,tax_payment_status:'UNKNOWN',
  net_profit_idr:null,net_margin_pct:null}));
}
export async function readMonthlyFinance(args,auth,{request=fetch,now=()=>new Date(),stops=async()=>false}={}){
 const month=args.month??monthOfStamp(now().toISOString());
 if(Object.keys(args).some(k=>k!=='month')||!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month)||month>monthOfStamp(now().toISOString()))return [400,{ok:false,status:'INVALID_MONTH'}];
 if(auth.sbUrl!==DB||!id(auth.user?.id)||!auth.bearer||!auth.sbAnon)return [403,{ok:false,status:'SCOPE_INVALID'}];
 if(!await stops())return [423,{ok:false,status:'LOCKED'}];
 async function rows(table,select){
  const url=new URL('/rest/v1/'+table,DB);url.search=new URLSearchParams({select,owner_id:'eq.'+auth.user.id,order:'id.asc',limit:String(LIMIT)});
  const r=await request(url,{method:'GET',headers:{apikey:auth.sbAnon,Authorization:'Bearer '+auth.bearer,Prefer:'count=exact'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(6000)});
  if(!r.ok)throw Error('READ_FAILED');const data=await r.json(); const count=r.headers.get('content-range')?.match(/\/(\d+)$/)?.[1];
  if(!Array.isArray(data)||count===undefined||Number(count)!==data.length||data.length>LIMIT)throw Error('INCOMPLETE_READ');
  return data;
 }
 try{
  const [companies,invoices,expenses]=await Promise.all([
   rows('ujang_companies','id,owner_id,company_name'),rows('ujang_invoices','id,owner_id,company_id,amount_idr,payment_status,created_at,paid_at,paid_amount_idr,payment_proof_url'),rows('ujang_expenses','id,owner_id,company_id,amount_idr,incurred_at')]);
  if(!await stops())return [423,{ok:false,status:'LOCKED'}];
  const reports=buildMonthlyFinance({month,owner:auth.user.id,companies,invoices,expenses});
  return [200,{ok:true,status:'RECORDED_DATA_ONLY',month,reports,source:'NXA_OWNER_LEDGER',external_payment_verified:false,tax_calculation_verified:false,notes:'Penerimaan berdasarkan bukti yang tercatat. Status pembayaran eksternal, kelengkapan biaya, laba bersih, dan pajak belum terverifikasi.'}];
 }catch{return [502,{ok:false,status:'FINANCE_DATA_UNAVAILABLE_OR_INCOMPLETE'}];}
}
