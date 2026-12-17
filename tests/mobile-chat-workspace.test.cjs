const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const moduleSource=fs.readFileSync('nxa-chat-inline-r2.js','utf-8');
const bridgeSource=';window.NXAWorkspaceBridge = '+moduleSource.split('(window.NXAWorkspaceBridge = ')[1].split('\n})),')[0]+'\n});';
const origin='https://autonomous-ai-agent-system.vercel.app';
const at='test-owner', other='test-other';
function fixture({url=origin,user=at,allowed=true,providerCode=200}={}){
 const calls=[], keys=new Map();
 const ctx={location:{origin:url},window:{},state:{supabase:{auth:{
  getSession:async()=>({data:{session:{user:{id:user},access_token:'test-auth',provider_token:'test-oauth'}}}),
  signInWithOAuth:async data=>{calls.push({oauth:data});return {error:null};}
 }}},sessionStorage:{setItem:(k,v)=>keys.set(k,v),removeItem:k=>keys.delete(k)},
 AbortSignal,fetch:async(u,opts)=>{
  calls.push({u,opts});
  return u.startsWith('/')?Response.json({ok:allowed},{status:allowed?200:403}):
   new Response('{}',{status:providerCode});
 }};
 vm.runInNewContext(bridgeSource,ctx);
 return {bridge:ctx.window.NXAWorkspaceBridge,calls,keys};
}
test('Workspace redirect reuses canonical Google login and requests only the selected service',async()=>{
 const f=fixture();await f.bridge.connect('drive');
 assert.equal(f.calls[0].u,'/api/nxa-autonomous-feed?view=connections');
 assert.equal(f.calls[1].oauth.provider,'google');
 assert.equal(f.calls[1].oauth.options.redirectTo,origin+'/ujang.html');
 assert.match(f.calls[1].oauth.options.scopes,/drive.metadata.readonly/);
 assert.doesNotMatch(f.calls[1].oauth.options.scopes,/gmail/);
 assert.doesNotMatch([...f.keys.values()].join(''),/test-auth|test-oauth/);
 const g=fixture();await g.bridge.connect('gmail');assert.match(g.calls[1].oauth.options.scopes,/gmail.readonly/);
 assert.doesNotMatch(g.calls[1].oauth.options.scopes,/drive/);
});
test('blocks preview, unknown provider, and unauthorized owner before Google redirect',async()=>{
 const f=fixture({url:'https://preview.example'});await assert.rejects(f.bridge.connect('drive'));assert.equal(f.calls.length,0);
 const g=fixture();await assert.rejects(g.bridge.connect('anything'));assert.equal(g.calls.length,0);
 const h=fixture({allowed:false});await assert.rejects(h.bridge.connect('drive'));assert.equal(h.calls.length,1);assert.equal(h.keys.size,0);
});
test('same-owner callback probes only metadata and does not return Google payload or token',async()=>{
 const f=fixture();assert.equal(await f.bridge.complete({service:'drive',owner:other}),'UNCONFIRMED');assert.equal(f.calls.length,0);
 assert.equal(await f.bridge.complete({service:'drive',owner:at}),'VERIFIED');
 assert.equal(f.calls[0].u,'https://www.googleapis.com/drive/v3/about?fields=kind');
 assert.equal(f.calls[0].opts.redirect,'error');
 const g=fixture({providerCode:403});
 assert.equal(await g.bridge.complete({service:'gmail',owner:at}),'PERMISSION_REQUIRED');
 assert.equal(g.calls[0].u,'https://gmail.googleapis.com/gmail/v1/users/me/profile?fields=historyId');
});
test('mobile keeps STOP and chat composer, removes duplicate header, and brings connection buttons to the top',()=>{
 const a=fs.readFileSync('nxa-autonomous.html','utf8');
 assert.equal(a,fs.readFileSync('public/nxa-autonomous.html','utf8'));
 assert.equal(fs.readFileSync('nxa-chat-inline-r2.js','utf8'),fs.readFileSync('public/nxa-chat-inline-r2.js','utf8'));
 assert.match(a,/id="emergencyStopMobile"/);assert.match(a,/interactive-widget=resizes-content/);
 assert.match(a,/#nxaChat:not\(\[hidden\]\)\) #view\{display:none\}/);
 assert.match(a,/height:auto!important;min-height:0!important/);
 assert.match(a,/grid.append\(workspaceControls\(\),vault,connections,social,acct\)/);
 assert.match(a,/button\.disabled=!session\(\)/);
});
