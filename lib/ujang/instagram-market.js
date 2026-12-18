import { adminFetch } from './auth.js';
import { loadToken, graph } from './instagram-messaging.js';

const ID='17841418442364963', USERNAME='nxaautonomous', OWNER='fa2c2a90-46b7-4633-bd89-6571aa6f9e37';
const forbidden=/(?:^|[._-])(?:hrd|kas|kasir|asnet|addr|adi[_-]?sanggoro)(?:$|[._-])/i;
const modes=new Set(['own','business','hashtag','activity']);
const numeric=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0?x:null;
function clean(value,n=400){
  return typeof value==='string'?value.replace(/[\u0000-\u001f]/g,' ').replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,'[email disamarkan]').replace(/(?:\+?\d[\s().-]?){8,15}\d/g,'[nomor disamarkan]').replace(/(?:EAA|IGAA|AIza|sk-)[A-Za-z0-9_-]{20,}/g,'[kredensial disamarkan]').slice(0,n):'';
}
function safeUrl(value){
  try{const u=new URL(value);return u.protocol==='https:'&&['instagram.com','www.instagram.com'].includes(u.hostname)&&/^\/(?:p|reel|tv)\/[A-Za-z0-9_-]+\/?$/.test(u.pathname)?'https://www.instagram.com'+u.pathname:null}catch{return null}
}
function profile(raw,expected){
  if(typeof raw?.username!=='string'||!/^\w[\w.]{0,29}$/.test(raw.username)||raw.username.toLowerCase()!==expected.toLowerCase())return null;
  return {username:raw.username,followers:numeric(raw.followers_count),posts:numeric(raw.media_count),source:'https://www.instagram.com/'+raw.username+'/'};
}
function posts(rows){
  if(!Array.isArray(rows))return [];
  return rows.slice(0,20).filter(x=>x&&typeof x==='object').map(x=>({
    source:safeUrl(x.permalink),caption:clean(x.caption,400),type:['IMAGE','VIDEO','CAROUSEL_ALBUM','REELS'].includes(x.media_type)?x.media_type:'UNKNOWN',
    date:typeof x.timestamp==='string'&&Number.isFinite(Date.parse(x.timestamp))?new Date(x.timestamp).toISOString():null,
    likes:numeric(x.like_count),comments:numeric(x.comments_count)
  }));
}
export function analyze(posts,followers=null){
  const withCounts=posts.filter(p=>p.likes!==null&&p.comments!==null);
  const values=withCounts.map(p=>p.likes+p.comments).sort((a,b)=>a-b);
  const middle=Math.floor(values.length/2);
  const median=values.length?(values.length%2?values[middle]:(values[middle-1]+values[middle])/2):null;
  const types={},tags={},days={};
  for(const p of posts){
    types[p.type]=(types[p.type]||0)+1;
    if(p.date){const day=p.date.slice(0,10);days[day]=(days[day]||0)+1}
    const matches=new Set((p.caption.match(/#[\p{L}\p{N}_]{1,50}/gu)||[]).map(x=>x.toLowerCase()));
    for(const t of matches)tags[t]=(tags[t]||0)+1;
  }
  return {sample_size:posts.length,posts_with_visible_counts:withCounts.length,median_interactions:median,
    median_interactions_per_100_followers:median!==null&&followers>0?Math.round(median/followers*10000)/100:null,
    media_types:types,sample_posts_by_day:days,frequent_hashtags:Object.entries(tags).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,10).map(([tag,count])=>({tag,count})),
    strongest_posts:withCounts.sort((a,b)=>(b.likes+b.comments)-(a.likes+a.comments)).slice(0,5).filter(x=>x.source)};
}
function error(r,mode){
  const status=r.error||'INVALID_RESPONSE';
  return {ok:false,status,mode,meta_code:r.meta_code??null,http_status:r.http_status??null,checked_at:new Date().toISOString(),
    reason:status==='META_DENIED'?'Meta menolak izin atau fitur ini. Periksa konfigurasi dan App Review.':status==='TOKEN_INVALID'?'Access Token Instagram tidak valid atau kedaluwarsa.':status==='RATE_LIMITED'?'Batas permintaan Meta tercapai. Coba lagi setelah jeda.':'Data resmi Meta belum dapat diverifikasi.'};
}
const MEDIA='id,caption,media_type,permalink,timestamp,like_count,comments_count';
export function marketArgs(body){
  const mode=String(body?.mode||'own');
  if(!modes.has(mode))return null;
  if(mode==='own'||mode==='activity')return body?.query==null||body.query===''?{mode}:null;
  const query=typeof body?.query==='string'?body.query.trim().replace(mode==='business'?/^@/:/^#/,''):'';
  const valid=mode==='business'?/^[A-Za-z0-9_][A-Za-z0-9_.]{0,29}$/.test(query):/^[\p{L}\p{N}_]{1,60}$/u.test(query);
  if(!valid||forbidden.test(query))return null;
  return {mode,query:query.toLowerCase()};
}
export async function instagramMarket(auth,body){
  const args=marketArgs(body);
  if(auth.user.id!==OWNER)return {ok:false,status:'OWNER_REQUIRED'};
  if(!args)return {ok:false,status:'INVALID_RESEARCH_INPUT',reason:'Gunakan satu username bisnis atau satu hashtag tanpa URL.'};
  const {mode,query}=args;
  const checked_at=new Date().toISOString();
  if(mode==='activity'){
    const rows=await adminFetch(auth.config,'ujang_social_events?select=event_type,received_at,sanitized_payload&owner_id=eq.'+encodeURIComponent(auth.user.id)+'&provider=eq.INSTAGRAM&processing_status=eq.PROCESSED&order=received_at.desc&limit=100');
    if(!Array.isArray(rows))return error({error:'INVALID_RESPONSE'},mode);
    const counts={},metrics=[],commentSamples=[];
    for(const row of rows){
      if(typeof row.event_type!=='string'||!/^INSTAGRAM_[A-Z_]{2,40}$/.test(row.event_type))continue;
      counts[row.event_type]=(counts[row.event_type]||0)+1;
      if(row.event_type==='INSTAGRAM_STORY_INSIGHTS'){
        const m=row.sanitized_payload?.metrics;const r=numeric(m?.reach);
        if(r!==null)metrics.push(r);
      }
      if(['INSTAGRAM_COMMENTS','INSTAGRAM_LIVE_COMMENTS','INSTAGRAM_MENTIONS'].includes(row.event_type)&&commentSamples.length<5){
        const t=clean(row.sanitized_payload?.text,180);if(t)commentSamples.push(t);
      }
    }
    return {ok:true,status:'VERIFIED',mode,checked_at,scope:'ACCOUNT_WEBHOOK_SAMPLE',sample_size:rows.length,latest_at:rows[0]?.received_at??null,counts,
      story_reach_sample:metrics.length?{stories:metrics.length,total:metrics.reduce((a,b)=>a+b,0)}:null,comment_samples:commentSamples,
      note:'Maksimal 100 event akun terakhir. Jumlah event bukan jumlah seluruh pengguna atau ukuran pasar.'};
  }
  const credential=await loadToken(auth);
  if(credential.error)return error(credential,mode);
  const token=credential.token;
  if(mode==='business'){
    const r=await graph(token,ID,{fields:'business_discovery.username('+query+'){username,followers_count,media_count,media.limit(20){'+MEDIA+'}}'});
    if(r.error)return error(r,mode);
    const data=r.data?.business_discovery;const account=profile(data,query);
    if(!account)return error({error:'ACCOUNT_NOT_AVAILABLE'},mode);
    const samples=posts(data.media?.data);
    return {ok:true,status:'VERIFIED',mode,checked_at,scope:'PUBLIC_PROFESSIONAL_ACCOUNT',account,analysis:analyze(samples,account.followers),posts:samples.filter(x=>x.source),note:'Profil profesional publik yang diminta. Hasil hanya kandidat untuk ditinjau; bukan bukti kebutuhan atau minat membeli.'};
  }
  if(mode==='hashtag'){
    const search=await graph(token,'ig_hashtag_search',{user_id:ID,q:query});
    if(search.error)return error(search,mode);
    const id=search.data?.data?.[0]?.id;
    if(!id||typeof id!=='string'||!/^\d{1,32}$/.test(id))return {ok:true,status:'NO_RESULTS',mode,query,checked_at,scope:'HASHTAG_SEARCH',analysis:analyze([]),posts:[],note:'Meta tidak mengembalikan hashtag untuk pencarian ini.'};
    const media=await graph(token,id+'/recent_media',{user_id:ID,fields:'id,caption,media_type,permalink,timestamp,like_count,comments_count',limit:'20'});
    if(media.error)return error(media,mode);
    if(!Array.isArray(media.data?.data))return error({error:'INVALID_RESPONSE'},mode);
    const samples=posts(media.data.data);
    return {ok:true,status:'VERIFIED',mode,query,checked_at,scope:'RECENT_HASHTAG_SAMPLE',analysis:analyze(samples),posts:samples.filter(x=>x.source),source:'https://www.instagram.com/explore/tags/'+encodeURIComponent(query)+'/',note:'Sampel maksimum 20 hasil recent_media. Tidak mewakili semua Instagram dan tidak membuktikan perubahan tren dari waktu ke waktu.'};
  }
  const [raw,media,insights]=await Promise.all([
    graph(token,ID,{fields:'id,username,followers_count,media_count'}),
    graph(token,ID+'/media',{fields:MEDIA,limit:'20'}),
    graph(token,ID+'/insights',{metric:'reach',period:'day',metric_type:'total_value'})
  ]);
  if(raw.error)return error(raw,mode);
  const account=profile(raw.data,USERNAME);
  if(!account||raw.data?.id!==ID)return error({error:'ACCOUNT_MISMATCH'},mode);
  const validMedia=!media.error&&Array.isArray(media.data?.data);
  const samples=validMedia?posts(media.data.data):[];
  const reach=insights.error?null:numeric(insights.data?.data?.find(x=>x.name==='reach')?.total_value?.value);
  return {ok:true,status:!validMedia||insights.error||reach===null?'PARTIAL':'VERIFIED',mode,checked_at,scope:'OWN_ACCOUNT_SAMPLE',account,
    analysis:analyze(samples,account.followers),posts:samples.filter(x=>x.source),insights:{reach,reach_status:insights.error|| (reach===null?'UNAVAILABLE':'VERIFIED'),
    media_status:media.error|| (Array.isArray(media.data?.data)?'VERIFIED':'INVALID_RESPONSE')},
    note:'Maksimal 20 media; median interaksi menggunakan jumlah suka dan komentar yang terlihat. Reach mengikuti periode yang dikembalikan Meta.'};
}
