const PROD='https://autonomous-ai-agent-system.vercel.app';
const DB='https://lhqinxxgwsrduzdcxpox.supabase.co';
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const deny=/(^|[^a-z0-9])(?:kas(?:ir)?|pos|hrd|asnet|addr|telegram|reimbursement|employees|payslips|adi[\s._-]+sanggoro)(?=$|[^a-z0-9])/i;
const platforms=['telegram','instagram','facebook','linkedin','tiktok','whatsapp','whatsapp_business','discord','google_business_profile'];
const dbPlatforms=platforms.filter(p=>p!=='whatsapp_business').map(p=>p.toUpperCase());
const connectorSlugs=['github','google','gmail','drive','google-drive','google_drive','google-workspace','google_workspace','instagram','facebook','linkedin','tiktok','whatsapp','discord','google-business-profile'];
const clean=(s,len=120)=> {
  if(typeof s!=='string')return null;
  const v=s.normalize('NFKC').trim();
  return v&&v.length<=len&&!deny.test(v)&&!/[\u0000-\u001f]/.test(v)?v:null;
};
function project(key,rows){
  const seen=new Set(), result=[];
  for(const row of rows){
    const code=key==='provider' ? (typeof row[key]==='string' ? row[key].toLowerCase() : null) : clean(row[key] || '');
    if(!code||seen.has(code)|| (key==='slug'&&!connectorSlugs.includes(code)) ||
        (key==='provider'&&!platforms.includes(code)))continue;
    const status=typeof row.status==='string'&&/^[A-Z][A-Z0-9_]{0,32}$/i.test(row.status)?row.status.toUpperCase():null;
    const label=key==='provider'?code:clean(row.name);
    if(!label)continue;
    const at=key==='provider'?row.last_tested_at:row.updated_at;
    seen.add(code);
    const metadata=key==='skill_code'?{
      version:clean(row.version,32),
      qa_status:['PRODUCTION_VERIFIED','ISOLATED_PASSED'].includes(row.qa_status)?row.qa_status:'UNVERIFIED'
    }:{};
    result.push({code,label,status,at:typeof at==='string'&&Number.isFinite(Date.parse(at))?at:null,...metadata});
  }
  return result;
}
function createCatalog({verify,request=fetch}){
  return async (req,res)=>{
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Vary','Origin, Authorization');
    const origin=req.headers?.origin;
    if(origin&&origin!==PROD)return res.status(403).json({ok:false,reason:'ORIGIN_REJECTED'});
    if(origin===PROD)res.setHeader('Access-Control-Allow-Origin',PROD);
    res.setHeader('Allow','GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Methods','GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers','Authorization');
    if(req.method==='OPTIONS')return res.status(204).end();
    if(req.method!=='GET')return res.status(405).json({ok:false,reason:'METHOD_REJECTED'});
    const v=req.query?.view;
    if(!['catalog','connections'].includes(v))return res.status(404).json({ok:false,reason:'VIEW_NOT_FOUND'});
    try{
      const s=await verify(req);
      if(!s?.ok)return res.status(s?.status===403?403:401).json({ok:false,reason:'OWNER_REQUIRED'});
      const owner=s.user?.id;
      if(!uuid.test(owner||'')||new URL(s.sbUrl).origin!==DB||!s.sbAnon||!s.bearer)throw Error('scope');
      const signal=AbortSignal.timeout(5500);
      async function read(table,key,fields,limit,extra={}){
        const url=new URL('/rest/v1/'+table,DB);
        url.search=new URLSearchParams({select:fields,owner_id:'eq.'+owner,order:key+'.asc',limit:String(limit),...extra});
        const r=await request(url,{method:'GET',headers:{apikey:s.sbAnon,Authorization:'Bearer '+s.bearer},redirect:'error',cache:'no-store',signal});
        if(!r.ok)throw Error('catalog');
        const rows=await r.json();if(!Array.isArray(rows)||rows.length>limit)throw Error('rows');
        return project(key,rows);
      }
      const pairs=v==='catalog'?
        [['agents',read('ujang_agents','agent_code','agent_code,name,status,updated_at',150)],
         ['skills',read('nxa_skill_readiness','skill_code','skill_code,name,status,version,qa_status',500)]]:
        [['connectors',read('ujang_connectors','slug','slug,name,status,updated_at',40,{slug:'in.('+connectorSlugs.join(',')+')'})],
         ['social',read('ujang_social_accounts','provider','provider,status,last_tested_at',40,{provider:'in.('+dbPlatforms.join(',')+')',order:'last_tested_at.desc.nullslast'})]];
      const result=await Promise.allSettled(pairs.map(p=>p[1]));
      const data=Object.fromEntries(pairs.map(([k],i)=>[k,result[i].status==='fulfilled'?result[i].value:null]));
      return res.status(200).json({ok:true,data,at:new Date().toISOString()});
    }catch{return res.status(503).json({ok:false,reason:'CATALOG_UNAVAILABLE'});}
  };
}
module.exports={createCatalog, project};
