import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const page=readFileSync(new URL('../ujang.html',import.meta.url),'utf8');
const pub=readFileSync(new URL('../public/ujang.html',import.meta.url),'utf8');
const lum=hex=>hex.slice(1).match(/../g).map(s=>parseInt(s,16)/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4).reduce((r,v,i)=>r+v*[.2126,.7152,.0722][i],0);
const contrast=(a,b)=>(Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05);
const color=(rule,prop)=>rule.match(new RegExp('(?:^|[;{ ])'+prop+'\\s*:\\s*(#[0-9a-f]{6})!important','i'))?.[1];
for(const theme of ['light','dark']){
 test(theme+' Owner text and toolbar meet 4.5:1 minimum',()=>{
  const match=selector=>page.match(new RegExp('body\\[data-nf-theme="'+theme+'"\\] #mainContent '+selector+'\\s*\\{([^}]+)\\}'))?.[1];
  const rules=[match('\\.ujang-owner-bubble'),match('\\.ujang-chat-toolbar :is\\(button,select\\)')];
  for(const rule of rules){
   assert.ok(rule);
   const ink=color(rule,'color'), bg=color(rule,'background');
   assert.ok(ink&&bg);const actual=contrast(ink,bg);
   assert.ok(actual>=4.5,String(actual));console.log(theme,actual.toFixed(2));
  }
  assert.match(page,/ujang-owner-bubble max-w/);assert.match(page,/ujang-chat-toolbar flex/);
  assert.equal(page,pub);
 });
}
