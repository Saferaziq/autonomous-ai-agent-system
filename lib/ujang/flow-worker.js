import {checkRuntimeStops} from './security.js';
import {adminFetch} from './auth.js';

import {safeDraft} from './flow-text.mjs';
export {safeDraft};

async function rpc(c,p_op,p_data={}){
  const response=await fetch(c.sbUrl+'/rest/v1/rpc/ujang_flow',{
    method:'POST',headers:{apikey:c.sbAnon,Authorization:'Bearer '+c.bearer,'Content-Type':'application/json'},
    body:JSON.stringify({p_op,p_data}),signal:AbortSignal.timeout(12000)
  });
  if(!response.ok)throw Error('QUEUE_UNAVAILABLE');
  return response.json();
}

const traceId = value => typeof value==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
export async function appendFlowTrace(c,ownerId,id,agent,eventType,status){
  if(![ownerId,id,agent].every(traceId)||
     !['NODE_STARTED','NODE_FINISHED'].includes(eventType)||
     !['RUNNING','FAILED','COMPLETED','RETRY_SCHEDULED'].includes(status)) return false;
  try{
    await adminFetch(c,'ujang_agent_execution_events',{
      method:'POST',prefer:'return=minimal',signal:AbortSignal.timeout(1500),
      body:{owner_id:ownerId,agent_id:agent,correlation_id:id,event_type:eventType,status,
        summary:'FLOW_AGENT_STEP',safe_metadata:{scope:'FLOW_AGENT_STEP'}}
    });
    return true;
  }catch{return false}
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
    const startedTrace=appendFlowTrace(c,ownerId,id,agent,'NODE_STARTED','RUNNING');
    let finalTrace='FAILED';
    try {
      let result;
      if(safeDraft(role)&&safeDraft(text)){
        try{
          result=await infer(text,'Tulis hanya draf teks maksimal 6000 karakter. Jangan panggil tool atau klaim tindakan eksternal. Gunakan peran ini: '+role);
        }catch{
          if(await rpc(c,'retry',{id,lease})==='RETRY') finalTrace='RETRY_SCHEDULED';
          continue;
        }
      }
      const status=await rpc(c,'finish',{id,lease,text:safeDraft(result?.text)?result.text:'',
        provider:result?.provider,model:result?.model});
      if(status==='COMPLETED')completed++;
      if(['COMPLETED','QUEUED'].includes(status))finalTrace='COMPLETED';
    } finally {
      await startedTrace;
      await appendFlowTrace(c,ownerId,id,agent,'NODE_FINISHED',finalTrace);
    }
  }
  return completed;
}
