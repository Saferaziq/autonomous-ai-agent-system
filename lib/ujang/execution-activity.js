const BLOCKED_LABEL = /(?:kas_entries|kas_settings|hrd_settings|payslips|leave_requests|employees|technician_assets|asnet|sanggoro|sb_secret|gh[pousr]_|github_pat|bearer|password|credential|apikey|api_key|AIza|^sk-|^eyJ)/i;
const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const RECEIPT = /^EX-[A-Z0-9]{5,16}-[A-Z0-9]{1,8}$/;
const STAGES = {
  TASK_RECEIVED: 'Permintaan diterima', TASK_COMPLETED: 'Respons selesai',
  TASK_FAILED: 'Pekerjaan gagal', TASK_BLOCKED: 'Pekerjaan ditahan',
  AGENT_ASSIGNED: 'Agen ditugaskan (bukan bukti selesai)',
  NODE_STARTED: 'Langkah mulai', NODE_FINISHED: 'Langkah selesai',
  TOOL_STARTED: 'Percobaan tool dimulai', TOOL_FINISHED: 'Hasil tool tercatat',
  RESEARCH_RESULT: 'Hasil pencarian tercatat', QA_PASSED: 'QA lulus', QA_FAILED: 'QA gagal',
  APPROVAL_REQUIRED: 'Menunggu persetujuan', APPROVAL_GRANTED: 'Persetujuan tercatat',
  APPROVAL_DENIED: 'Persetujuan ditolak', RETRY_SCHEDULED: 'Percobaan ulang dijadwalkan'
};
const STATUSES = new Set(('RECORDED RUNNING EXECUTED VERIFIED FAILED BLOCKED COMPLETED '+
  'NO_DATA NO_RESULTS RESULTS_FOUND DRAFT_ONLY NO_CHANGES READY_REVIEW QUEUED PENDING '+
  'SKIPPED DENIED APPROVED RETRY_SCHEDULED IN_PROGRESS NOT_IMPLEMENTED NOT_CONNECTED '+
  'LOCKDOWN STOP_OR_UNKNOWN PARTIAL NEEDS_CONFIG NOT_CONFIGURED').split(' '));
const FAILURE_CODES = new Set(('POLICY_DENIED LOCKDOWN STOP_OR_UNKNOWN TRANSPORT_ERROR '+
  'INVALID_TOOL_RESULT EXECUTOR_EXCEPTION SEARCH_FAILED EMPTY GOOGLE_REPORT_FAILED '+
  'GOOGLE_INVALID_REPORT GOOGLE_AUTH_FAILED GOOGLE_PRIVATE_KEY_INVALID GOOGLE_REPORT_UNREACHABLE '+
  'NEEDS_CONFIG NOT_CONFIGURED UNAUTHORIZED OPERATION_FAILED').split(' '));
const TOOLS = new Set(('supabase_query supabase_admin web_search ujang_task_summary connector_status '+
  'lead_pipeline_summary instagram_market_research instagram_connection_status product_catalog_summary marketing_brief '+
  'operations_registry upsert_product telegram_inbox_status queue_dev_goal create_skill create_agent ujang_flow_status '+
  'sync_products isp_outreach_draft create_tool ujang_authoring ga4_traffic_summary gmail_list gmail_read drive_search drive_read').split(' '));
const SCOPES = new Set(['LOCAL_APP_TEST','COMPOSITION_TEST','COMPOSITION_RUN','TEXT_TRANSFORM']);

export const traceColumns = [
  'id','owner_id','task_id','agent_id','correlation_id','event_type','status','occurred_at',
  'tool:safe_metadata->>tool','execution:safe_metadata->>execution_id','http:safe_metadata->http_status',
  'code:safe_metadata->>error_code','skill_id:safe_metadata->>skill_id',
  'skill_code:safe_metadata->>skill_code','skill_version:safe_metadata->>skill_version',
  'scope:safe_metadata->>scope'
].join(',');

const shortCode = v => typeof v==='string' && /^[a-z][a-z0-9_-]{0,59}$/i.test(v) && !BLOCKED_LABEL.test(v) ? v : null;
const iso = v => typeof v==='string' && /^\d{4}-\d{2}-\d{2}T/.test(v) && Number.isFinite(Date.parse(v)) ? v : null;
const uuid = v => typeof v==='string' && UUID.test(v)?v:null;
export function activityEvent(row,ownerId) {
  if (row?.owner_id!==ownerId || !Object.hasOwn(STAGES,row.event_type)) return null;
  const run=typeof row.correlation_id==='string' && (RECEIPT.test(row.correlation_id)||UUID.test(row.correlation_id)) ? row.correlation_id:null;
  const at=iso(row.occurred_at);
  if(!run || !at) return null;
  const scope=SCOPES.has(row.scope)?row.scope:null;
  const skill=scope && /^NODE_(?:STARTED|FINISHED)$/.test(row.event_type) &&
    uuid(row.skill_id) && shortCode(row.skill_code) && typeof row.skill_version==='string' &&
    /^v?\d{1,4}(?:\.\d{1,4}){1,3}$/.test(row.skill_version)
    ? {id:row.skill_id,code:row.skill_code,version:row.skill_version,scope} : null;
  const label=skill ? (row.event_type==='NODE_STARTED'?'Skill mulai':'Hasil skill tercatat') : row.scope==='FLOW_AGENT_STEP' && uuid(row.agent_id) && row.event_type==='NODE_STARTED'?'Langkah agen dimulai':
      row.scope==='FLOW_AGENT_STEP' && uuid(row.agent_id) && row.event_type==='NODE_FINISHED'?'Hasil langkah agen tercatat':STAGES[row.event_type];
  const tool=/^TOOL_|^RESEARCH_RESULT$/.test(row.event_type) && TOOLS.has(row.tool) ? row.tool : null;
  const status=STATUSES.has(row.status)?row.status:'UNKNOWN';
  const receipt=typeof row.execution==='string'&&RECEIPT.test(row.execution)?row.execution:null;
  return {id:uuid(row.id),run,at,type:row.event_type,label,status,
    taskId:uuid(row.task_id),agentId:uuid(row.agent_id),skill,tool,receipt,
    http:Number.isInteger(row.http)&&row.http>=100&&row.http<=599?row.http:null,
    code:FAILURE_CODES.has(row.code)?row.code:null};
}

export function groupActivity(events) {
  const grouped = new Map();
  for(const event of events) {
    if(!grouped.has(event.run))grouped.set(event.run,[]);
    grouped.get(event.run).push(event);
  }
  return [...grouped].map(([id,steps])=>{
    steps.sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
    const last=steps.at(-1);
    return {id,at:last.at,status:last.status,events:steps};
  }).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)).slice(0,18);
}
