'use strict';
const {createHash} = require('node:crypto');
const ROLES = new Set(['DEVELOPER','RESEARCH_CORE','SECURITY_QA']);
const CATEGORIES = new Set(['DEVELOPER','RESEARCH_CORE','SECURITY_QA']);
const OWNER = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const RESTRICTED = /(?:^|[^a-z0-9])(?:kas(?:ir)?|pos|hrd|asnet|addr|reimbursement|payslips?|employees|leave[\s._-]+requests|technician[\s._-]+assets|(?:pt[\s._-]+)?adi[\s._-]+sanggoro)(?=$|[^a-z0-9])/i;
const SECRET_LIKE = /(?:github_pat_|gh[pousr]_|-----BEGIN |(?:bearer|api[_ -]?key|password|service[_ -]?role)\s*[:=]|https?:\/\/[^\s/@]+:[^\s/@]+@)/i;
const TEXT = /^[\p{L}\p{M}\p{N} .,:()\-–/]+$/u;
const end = (http,status) => ({http,body:{ok:false,status}});
function field(value,max) {
  if (typeof value!=='string') return null;
  const s=value.normalize('NFKC').trim();
  return s.length && s.length<=max && TEXT.test(s) ? s : null;
}
// Only called from an explicit owner review flow after STOP checks.
// An inactive registry record is not proof of execution or test coverage.
async function stageRegistryDraft({session,stop,approval,kind,payload,insert,recordAudit}) {
  if (session?.verified!==true || typeof session.ownerId!=='string' || !OWNER.test(session.ownerId))
    return end(403,'OWNER_REQUIRED');
  if (stop?.allowed!==true) return end(423,'RUNTIME_STOP');
  if (approval?.action!=='STAGE_REGISTRY_DRAFT' || approval.ownerId!==session.ownerId || approval.confirmed!==true)
    return end(403,'OWNER_REVIEW_REQUIRED');
  const agent=kind==='agent';
  if (!agent && kind!=='skill') return end(400,'OUT_OF_SCOPE');
  const allowed=new Set(['name','description',agent?'role':'category']);
  if (!payload || Object.getPrototypeOf(payload)!==Object.prototype ||
      Object.keys(payload).some(key=>!allowed.has(key))) return end(400,'DRAFT_FIELDS_REJECTED');
  const name=field(payload.name,120);
  const description=payload.description===undefined ? null : field(payload.description,500);
  const group=agent?payload.role:payload.category;
  if (!name || (payload.description!==undefined && !description) ||
      !(agent?ROLES:CATEGORIES).has(group)) return end(400,'DRAFT_FIELDS_REJECTED');
  if ([name,description].some(x=>x&&(RESTRICTED.test(x)||SECRET_LIKE.test(x))))
    return end(403,'DRAFT_CONTENT_OUT_OF_SCOPE');
  const state=agent?'DISABLED':'DRAFT';
  const table=agent?'ujang_agents':'ujang_skills';
  const code=(agent?'AGT_DRAFT_':'SKL_DRAFT_')+createHash('sha256')
    .update(JSON.stringify([session.ownerId,kind,name.toLowerCase(),group])).digest('hex').slice(0,20).toUpperCase();
  const row=agent
    ? {owner_id:session.ownerId,agent_code:code,name,description,role:group,category:'AUTONOMOUS',entity_type:'AGENT',
       permissions_scope:'NONE',status:state,spent_usd:0,tokens_used:0,error_count:0}
    : {owner_id:session.ownerId,skill_code:code,name,description,category:group,version:'1.0.0',risk_level:'LOW',status:state};
  let result;
  try {
    // Adapter must enforce the same owner and unique code, and must not update an existing active entry.
    result=await insert({table,row,conflict:agent?'agent_code':'skill_code',onConflict:'ignore'});
  } catch {
    return end(503,'DRAFT_WRITE_UNCONFIRMED');
  }
  if (result?.duplicate===true) return end(409,'DRAFT_ALREADY_EXISTS');
  const saved=result?.row;
  if (result?.ok!==true || saved?.owner_id!==session.ownerId || saved?.status!==state ||
      saved?.[agent?'agent_code':'skill_code']!==code || !saved.id) return end(503,'DRAFT_WRITE_UNCONFIRMED');
  let audit=false;
  try { audit=(await recordAudit({owner_id:session.ownerId,event_type:'NXA_REGISTRY_DRAFT_STAGED',kind,code}))?.ok===true; }
  catch {}
  return {http:audit?201:207,body:{ok:true,status:audit?'DRAFT_STAGED':'DRAFT_STAGED_AUDIT_UNCONFIRMED',kind,
    id:saved.id,registry_status:state,auditRecorded:audit}};
}
module.exports=Object.freeze({stageRegistryDraft});
