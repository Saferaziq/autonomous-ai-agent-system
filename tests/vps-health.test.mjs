import test from 'node:test';
import assert from 'node:assert/strict';
import {checkVpsHealth,sshHealthArgs,parseHealthReport} from '../scripts/ujang-vps-health.mjs';

const env={UJANG_VPS_HOST:'192.0.2.22',UJANG_VPS_PORT:'2222',
  UJANG_VPS_HEALTH_IDENTITY:process.platform==='win32'?'C:/test/key':'/test/key',
  UJANG_VPS_KNOWN_HOSTS:process.platform==='win32'?'C:/test/hosts':'/test/hosts'};
const report={version:1,uptime_seconds:51,load_1m:.2,memory_available_kib:12000,root_use_percent:17};
test('VPS health uses pinned host identity, fixed non-admin account, one report',()=>{
  for(const [key,value] of [['UJANG_VPS_HOST','--proxy'],['UJANG_VPS_PORT','65536'],['UJANG_VPS_KNOWN_HOSTS','relative']]){
    assert.throws(()=>sshHealthArgs({...env,[key]:value}),/VPS_CONFIGURATION_REQUIRED/);
  }
  let calls=0;
  const result=checkVpsHealth({...env,SSHPASS:'not-passed',UJANG_VPS_COMMAND:'not-executed'},(bin,args,opts)=>{
    calls++;
    assert.deepEqual(args.slice(-3),['--','192.0.2.22','report-v1']);
    for(const v of ['ujang-health','StrictHostKeyChecking=yes','PasswordAuthentication=no','ClearAllForwardings=yes','BatchMode=yes'])assert.ok(args.includes(v));
    assert.equal(opts.env.SSHPASS,undefined);
    assert.equal(opts.timeout,15000);
    return {status:0,stdout:JSON.stringify(report)};
  });
  assert.equal(calls,1);
  assert.deepEqual(result,report);
});
test('VPS rejects invalid and oversized-scope report fields and host changes',()=>{
  assert.throws(()=>parseHealthReport(JSON.stringify({...report,token:'never-echo'})),/VPS_REPORT_INVALID/);
  assert.throws(()=>parseHealthReport(JSON.stringify({...report,root_use_percent:101})),/VPS_REPORT_INVALID/);
  assert.throws(()=>checkVpsHealth(env,()=>({status:255,stderr:'Host key verification failed. other details'})),/^Error: VPS_HOST_UNVERIFIED$/);
  assert.throws(()=>checkVpsHealth(env,()=>({status:255,stderr:'Permission denied.'})),/^Error: VPS_AUTH_REQUIRED$/);
});
