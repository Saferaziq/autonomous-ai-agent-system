import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../public/demo-kasir.js',import.meta.url),'utf8');
const html = readFileSync(new URL('../public/demo-kasir.html',import.meta.url),'utf8');
const origin = 'https://autonomous-ai-agent-system.vercel.app';

function fixture(search=''){
  const dom = new Map(), tags=[], requests=[], navigation=[], trail=[];
  let inserted=false;
  const element=id=>{
    if(!dom.has(id))dom.set(id,{hidden:false,listeners:new Map(),addEventListener(type,fn){this.listeners.set(type,fn);}});
    return dom.get(id);
  };
  Object.assign(element('demo-form'),{content:{cloneNode(){return {}}},before(){inserted=true;}});
  element('business').focus=()=>{};
  const window={};
  runInNewContext(source,{
    window, URL, URLSearchParams, AbortSignal, Date, crypto:{randomUUID:()=> 'test-visit-id'},
    location:{search,origin,assign(url){navigation.push(url);}}, history:{state:null,replaceState(s,title,url){trail.push(url);}},
    document:{getElementById:element,createElement:()=>({}),head:{appendChild(tag){tags.push(tag);}}},
    fetch(url,options){requests.push({url,body:JSON.parse(options.body)});return Promise.resolve(new Response(null,{status:204}));}
  });
  return {window, tags, requests,navigation,trail,element,inserted:()=>inserted,
    allow:()=>element('analytics-allow').listeners.get('click')(),
    start:()=>element('start').listeners.get('click')()};
}

test('before consent the Kasir landing loads no Google tag and demo works unchanged',()=>{
  assert.match(html,/<template id="demo-form">\s*<form id="demo"/);
  assert.doesNotMatch(html,/googletagmanager/);
  const f=fixture('?utm_source=instagram');
  assert.equal(f.tags.length,0);
  assert.equal(f.inserted(),false);
  f.start();
  assert.equal(f.inserted(),true);
  assert.equal(f.requests[0].body.action,'click');
  assert.equal(f.requests[0].body.channel,'instagram');
  f.allow();
  assert.equal(f.tags.length,0);
});

test('explicit consent emits one sanitized GA4 page view; CTA navigates without mounting form',()=>{
  const f=fixture('?utm_source=instagram&utm_medium=social&utm_campaign=nxa_kasir_demo&email=private%40example.invalid');
  f.allow();f.allow();
  assert.equal(f.tags.length,1);
  assert.equal(f.tags[0].src,'https://www.googletagmanager.com/gtag/js?id=G-J1E5VPCHFX');
  const q=f.window.dataLayer.map(args=>Array.from(args));
  assert.equal(q[0][2].analytics_storage,'denied');
  assert.equal(q[1][2].analytics_storage,'granted');
  assert.equal(q[1][2].ad_user_data,'denied');
  assert.equal(q.filter(x=>x[0]==='event'&&x[1]==='page_view').length,1);
  assert.equal(q[4][2].page_location,origin+'/demo-kasir?utm_source=instagram&utm_medium=social&utm_campaign=nxa_kasir_demo');
  assert.equal(q[4][2].page_referrer,'');
  assert.equal(f.trail[0],q[4][2].page_location);
  assert.doesNotMatch(JSON.stringify(q),/private|@example/);
  f.start();
  assert.equal(f.inserted(),false);
  assert.equal(f.navigation[0],origin+'/demo-kasir?demo=1&utm_source=instagram');
  assert.equal(f.requests.length,0);
});

test('form document cannot start optional GA4 even if the button is clicked programmatically',()=>{
  const f=fixture('?demo=1&utm_source=instagram');
  f.allow();
  assert.equal(f.inserted(),true);
  assert.equal(f.tags.length,0);
  assert.equal(f.requests.length,1);
  assert.equal(f.requests[0].url,'/api/demo-kasir');
});
