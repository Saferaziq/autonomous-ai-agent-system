import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
const file=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('special view routes first; normal feed and browser behavior stay on their old handlers',()=>{
 const r=JSON.parse(file('vercel.json')).rewrites.filter(r=>r.source==='/api/nxa-autonomous-feed');
 assert.equal(r.length,2);
 assert.deepEqual(r[0].has,[{type:'query',key:'view',value:'opportunities'}]);
 assert.equal(r[0].destination,'/api/browse?nxa_view=opportunity-drafts&view=opportunities');
 assert.equal(r[1].destination,'/api/agent-runtime?ujang_route=nxa-autonomous-feed');
 assert.match(file('api/browse.js'),/return browse\(req,res\)/);
});
test('Vercel Hobby 12-function limit and lib/ujang/security.js imports stay valid',async()=>{
 const apiFns=readdirSync(new URL('../api',import.meta.url)).filter(f=>f.endsWith('.js')&&!f.startsWith('_'));
 assert.ok(apiFns.length<=12,`Expected <= 12 Vercel Hobby functions in api/, found ${apiFns.length}: ${apiFns.join(', ')}`);
 const route=await import('../lib/ujang/opportunity-feed-route.js');
 const browse=await import('../api/browse.js');
 assert.equal(typeof route.default,'function');
 assert.equal(typeof browse.default,'function');
});
test('NXA dashboard and inline chat runtime align with NXA capabilities and preserve guardrails',()=>{
 const html=file('nxa-autonomous.html');
 assert.equal(html,file('public/nxa-autonomous.html'));
 assert.match(html,/Riwayat penyesuaian skor/);
 assert.match(html,/showModal\(\)/);
 assert.match(html,/aria-labelledby/);
 assert.match(html,/trigger\.isConnected\)\s*trigger\.focus|trigger\?\.isConnected\)\s*trigger\.focus/);
 assert.doesNotMatch(html,/window\.(alert|confirm)\(/);
 assert.match(html,/\/nxa-dashboard-ops\.js/);
 assert.match(html,/\/nxa-dashboard-core\.js/);

 const ops=file('nxa-dashboard-ops.js');
 assert.equal(ops,file('public/nxa-dashboard-ops.js'));
 assert.doesNotMatch(ops,/window\.(alert|confirm)\(/);
 assert.match(ops,/NXA_TABLES/);
 assert.match(ops,/openCreateAgentDialog/);
 assert.match(ops,/openCreateSkillDialog/);
 assert.match(ops,/openCreateDevGoalDialog/);
 assert.match(ops,/nxa_dev_goals/);
 assert.match(ops,/ujang_workflows/);

 const core=file('nxa-dashboard-core.js');
 assert.equal(core,file('public/nxa-dashboard-core.js'));
 assert.doesNotMatch(core,/window\.(alert|confirm)\(/);
 assert.match(core,/__bootNxaChat/);

 const r2=file('nxa-chat-inline-r2.js');
 assert.equal(r2,file('public/nxa-chat-inline-r2.js'));
 assert.match(r2,/\/nxa-chat-inline-r2-base\.js/);
 assert.match(r2,/"create_agent"/);
 assert.match(r2,/"create_skill"/);
 assert.match(r2,/"queue_dev_goal"/);
 assert.match(r2,/checkCoreSession\(gateOwner,pref\[0\],pref\[1\]\)/);
 for(const blocked of ['kas_entries','hrd_settings','employees','payslips','leave_requests','technician_assets','transfer_ownership','modify_owner_identity']){
  assert.ok(r2.includes(blocked),`Expected blocked identifier ${blocked} in nxa-chat-inline-r2.js`);
 }
});


