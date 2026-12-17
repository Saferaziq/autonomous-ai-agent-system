import { spawnSync } from 'node:child_process';
import { isIP } from 'node:net';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

const account='ujang-health';
const pin='ujang-approved-vps';
export function sshHealthArgs(env) {
  const host=String(env.UJANG_VPS_HOST||'');
  const port=String(env.UJANG_VPS_PORT||'');
  const identity=String(env.UJANG_VPS_HEALTH_IDENTITY||'');
  const known=String(env.UJANG_VPS_KNOWN_HOSTS||'');
  const allowedFile=p=>isAbsolute(p)&&/^[A-Za-z0-9_./:\\\-]+$/.test(p);
  if(isIP(host)!==4 || !/^\d{1,5}$/.test(port) || Number(port)<1 || Number(port)>65535 ||
     !allowedFile(identity) || !allowedFile(known))throw Error('VPS_CONFIGURATION_REQUIRED');
  return ['-F','none','-T','-p',port,'-l',account,'-i',identity,
    '-o','IdentitiesOnly=yes','-o','IdentityAgent=none','-o','BatchMode=yes',
    '-o','PubkeyAuthentication=yes','-o','PasswordAuthentication=no','-o','KbdInteractiveAuthentication=no',
    '-o','StrictHostKeyChecking=yes','-o','UpdateHostKeys=no',
    '-o','GlobalKnownHostsFile=none','-o','UserKnownHostsFile='+known,'-o','HostKeyAlias='+pin,
    '-o','HostKeyAlgorithms=ssh-ed25519','-o','ClearAllForwardings=yes',
    '-o','ForwardAgent=no','-o','ForwardX11=no','-o','ConnectTimeout=7',
    '-o','ServerAliveInterval=5','-o','ServerAliveCountMax=1','--',host,'report-v1'];
}

export function parseHealthReport(text) {
  const fields=['version','uptime_seconds','load_1m','memory_available_kib','root_use_percent'];
  let row;
  try { row=JSON.parse(text); } catch { throw Error('VPS_REPORT_INVALID'); }
  if(!row || Array.isArray(row) || fields.some(k=>typeof row[k]!=='number'||!Number.isFinite(row[k])||row[k]<0) ||
     Object.keys(row).length!==fields.length || row.version!==1 ||
     !Number.isSafeInteger(row.uptime_seconds) || !Number.isSafeInteger(row.memory_available_kib) ||
     !Number.isSafeInteger(row.root_use_percent) || row.root_use_percent>100)throw Error('VPS_REPORT_INVALID');
  return Object.fromEntries(fields.map(k=>[k,row[k]]));
}

export function checkVpsHealth(env,run=spawnSync) {
  const args=sshHealthArgs(env);
  let bin='/usr/bin/ssh';
  const childEnv={};
  if(process.platform==='win32'){
    const root=process.env.SystemRoot||'C:\\Windows';
    bin=root+'\\System32\\OpenSSH\\ssh.exe';
    childEnv.SystemRoot=root;
    if(process.env.USERPROFILE) childEnv.USERPROFILE=process.env.USERPROFILE;
  }
  const result=run(bin,args,{encoding:'utf8',timeout:15000,maxBuffer:4096,windowsHide:true,env:childEnv});
  if(result.error || result.status!==0){
    const error=String(result.stderr||'');
    const status=/host key verification failed|remote host identification has changed/i.test(error)?'VPS_HOST_UNVERIFIED':
      /permission denied/i.test(error)?'VPS_AUTH_REQUIRED':result.error?.code==='ETIMEDOUT'?'VPS_TIMEOUT':'VPS_SSH_FAILED';
    throw Error(status);
  }
  return parseHealthReport(result.stdout);
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const mode=process.argv[2];
  try {
    if(process.argv.length!==3 || !['--check','--check-config'].includes(mode))throw Error('USE_EXPLICIT_CHECK_MODE');
    if(mode==='--check-config'){
      sshHealthArgs(process.env);
      console.log(JSON.stringify({ok:true,status:'CONFIG_VALID_NOT_CONNECTED',scope:'VPS_HEALTH_READ_ONLY'}));
    }else{
      console.log(JSON.stringify({ok:true,status:'VERIFIED',scope:'VPS_HEALTH_READ_ONLY',report:checkVpsHealth(process.env)}));
    }
  } catch(err){ console.log(JSON.stringify({ok:false,status:/^[A-Z0-9_]+$/.test(err?.message||'')?err.message:'VPS_SSH_FAILED'}));process.exitCode=1; }
}
