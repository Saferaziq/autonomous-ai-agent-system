import {checkRuntimeStops} from './security.js';
import {adminFetch} from './auth.js';

const sensitive = /(?:bearer\s+\S+|\b(?:sk-|ghp_|gho_|sb_secret_|github_pat_|AIza|eyJ)[\w.-]{12,}|\d{7,12}:[\w-]{30,}|(?:password|token|secret|api[_ -]?key)\s*[:=])/i;
export function safeDraft(value){
  return typeof value==='string' && value.trim().length>0 && value.length<=6000 &&
    !sensitive.test(value) && !/["'](?:tool|tool_calls?|function_call)["']\s*:/i.test(value);
}

async function rpc(c,p_op,p_data={}){
  const response=await fetch(c.sbUrl+'/rest/v1/rpc/ujang_flow',{
    method:'POST',headers:{apikey:c.sbAnon,Authorization:'Bearer '+c.bearer,'Content-Type':'application/json'},
    body:JSON.stringify({p_op,p_data}),signal:AbortSignal.timeout(12000)
  });
  if(!response.ok)throw Error('QUEUE_UNAVAILABLE');
  return response.json();
}

// A lease is acquired atomically in SQL. Revalidate the agent immediately before inference.
export async function drainFlows(c,ownerId,infer,{now=Date.now,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
  const deadline=now()+235000;
  let completed=0;
  for(let i=0;i<32&&now()<deadline;i++){
    const job=await rpc(c,'claim');
    if(!job){
      const rows=await adminFetch(c,'ujang_flow_runs?select=due,status&owner_id=eq.'+encodeURIComponent(ownerId)+
        '&status=in.(QUEUED,RETRY,RUNNING)&order=due.asc&limit=20');
      if(!rows.length||rows.some(r=>r.status==='RUNNING'&&Date.parse(r.due)>now()))break;
      const delay=Math.max(500,Date.parse(rows[0].due)-now());
      if(!Number.isFinite(delay)||now()+delay>=deadline)break;
      await sleep(delay);
      continue;
    }
    const {id,agent,lease,role,text}=job;
    const guard=await checkRuntimeStops({...c,ownerId,agentId:agent});
    if(!guard.ok)throw Error('WORKER_STOPPED');
    const current=await adminFetch(c,'ujang_flow_runs?select=id&owner_id=eq.'+encodeURIComponent(ownerId)+
      '&id=eq.'+encodeURIComponent(id)+'&lease=eq.'+encodeURIComponent(lease)+'&status=eq.RUNNING');
    if(current?.[0]?.id!==id)continue;
    let result;
    if(safeDraft(role)&&safeDraft(text)){
      try{
        result=await infer(text,'Tulis hanya draf teks maksimal 6000 karakter. Jangan panggil tool atau klaim tindakan eksternal. Gunakan peran ini: '+role);
      }catch{
        await rpc(c,'retry',{id,lease});
        continue;
      }
    }
    const status=await rpc(c,'finish',{id,lease,text:safeDraft(result?.text)?result.text:'',
      provider:result?.provider,model:result?.model});
    if(status==='COMPLETED')completed++;
  }
  return completed;
}
