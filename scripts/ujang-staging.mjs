import {spawnSync} from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo=fileURLToPath(new URL('../',import.meta.url));
const guard=fileURLToPath(new URL('./ujang-fixture-network.mjs',import.meta.url));
const suites=Object.freeze({
  chat_smoke:['tests/opportunity-routing.test.mjs','tests/ujang-google-login.test.mjs','tests/mobile-chat-workspace.test.cjs','tests/nxa-capabilities.test.mjs'],
  connector_fixture:['tests/operations.test.mjs','tests/connectors-vault.test.mjs','tests/social-inbox-api.test.mjs','tests/social-webhook.test.mjs','tests/platform-adapters.test.mjs'],
  worker_fixture:['tests/ujang-nexaflow-proposal.pglite.mjs','tests/ujang-scheduler.test.mjs','tests/ujang-worker.test.mjs']
});

function main(){
  const [suite,revision,auditFile,...rest]=process.argv.slice(2);
  if(rest.length || !Object.hasOwn(suites,suite) || !/^[a-f0-9]{40}$/.test(revision||'') || !auditFile){
    console.error('Pakai: node scripts/ujang-staging.mjs <paket tetap> <SHA lengkap> <file audit baru>');
    return 2;
  }
  const shellEnv={};
  for(const name of ['PATH','SystemRoot','WINDIR','TMPDIR','TEMP','TMP','NODE_PATH']){
    if(process.env[name])shellEnv[name]=process.env[name];
  }
  const git=(args)=>spawnSync('git',args,{cwd:repo,env:shellEnv,encoding:'utf8',windowsHide:true});
  const head=git(['rev-parse','HEAD']);
  if(head.status!==0 || head.stdout.trim()!==revision || git(['diff','--quiet','HEAD','--']).status!==0){
    console.error('Revisi checkout tidak cocok atau ada perubahan tracked yang belum disimpan.');
    return 3;
  }
  const reportPath=resolve(auditFile);
  const audit=(event,record)=>writeFileSync(reportPath,JSON.stringify({event,...record})+'\n',{flag:'ax',mode:0o600});
  const start=Date.now();
  const record={environment:'development_isolated',suite,revision,started_at:new Date(start).toISOString(),data_scope:'FIXTURE_ONLY'};
  try { audit('STAGING_STARTED',record); }
  catch { console.error('File audit harus baru dan bisa ditulis.'); return 4; }
  const result=spawnSync(process.execPath,['--import',guard,'--test','--test-reporter=tap',...suites[suite]],{
    cwd:repo,env:shellEnv,encoding:'utf8',timeout:180000,maxBuffer:1024*1024,windowsHide:true
  });
  const count=(name)=>Number(result.stdout?.match(new RegExp('^# '+name+' (\\d+)$','m'))?.[1]||0);
  const tests=count('tests'), passed=count('pass'), failed=count('fail');
  const ok=result.status===0 && tests>0 && tests===passed && failed===0;
  const outcomes=[];
  if(suite==='worker_fixture'){
    for(const line of (result.stdout||'').split(/\r?\n/)){
      const m=line.match(/^# UJANG_GEMINI_QA (\{.+\})$/);
      if(!m)continue;
      try{
        const e=JSON.parse(m[1]);
        if(e.mode==='fixture' && e.status==='COMPLETED' && e.outbound===0 && e.calls===1 &&
           ['FIRST_TICK','DEDUPLICATION'].includes(e.stage))outcomes.push({stage:e.stage,status:e.status,provider_calls_in_fixture:e.calls,external_calls:e.outbound});
      }catch{}
    }
  }
  const audited=ok && (suite!=='worker_fixture' || new Set(outcomes.map(e=>e.stage)).size===2);
  const final={...record,status:audited?'PASSED':'FAILED',tests,passed,failed,duration_ms:Date.now()-start,
    ...(suite==='worker_fixture'?{automation:'NEXAFLOW_INTERNAL_PROPOSAL',reason:'PROPOSAL_DRAFT_FOR_REVENUE',outcomes}:{})};
  // Keep the durable audit metadata-only. Never persist stdout, prompts, or secrets.
  writeFileSync(reportPath,JSON.stringify({event:'STAGING_FINISHED',...final})+'\n',{flag:'a',mode:0o600});
  console.log(JSON.stringify(final));
  return audited?0:1;
}
process.exitCode=main();
