import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const file=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('special view routes first; normal feed and browser behavior stay on their old handlers',()=>{
 const r=JSON.parse(file('vercel.json')).rewrites.filter(r=>r.source==='/api/nxa-autonomous-feed');
 assert.equal(r.length,2);
 assert.deepEqual(r[0].has,[{type:'query',key:'view',value:'opportunities'}]);
 assert.equal(r[0].destination,'/api/browse?nxa_view=opportunity-drafts&view=opportunities');
 assert.equal(r[1].destination,'/api/agent-runtime?ujang_route=nxa-autonomous-feed');
 assert.match(file('api/browse.js'),/return browse\(req,res\)/);
});
