// Isolated, in-memory test. Run with @electric-sql/pglite 0.3.14 and pass the migration path as the first argument.
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();
const owner='00000000-0000-4000-8000-000000000001';
await db.exec(`create schema auth;create role authenticated;create role anon;
create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('qa.uid',true),'')::uuid $$;
create table ujang_memory(id uuid primary key default gen_random_uuid(),owner_id uuid,company_id uuid,tenant_id uuid,category text,content text,source text,is_expired boolean default false,created_at timestamp default now());
create table ujang_settings(owner_id uuid,emergency_stopped boolean);
create table ujang_connector_runtime_controls(owner_id uuid,master_stop boolean);
insert into ujang_settings values('${owner}',false);
insert into ujang_connector_runtime_controls values('${owner}',false);`);
await db.exec(readFileSync(process.argv[2],'utf8'));
const write=async(op,txt='Contoh',id=null)=>(await db.query("select public.ujang_owner_memory_write($1,'QA',$2,$3) id",[op,txt,id])).rows[0].id;
await assert.rejects(write('record'),/OWNER_REQUIRED/);
await db.exec("set qa.uid='"+owner+"'");
const id=await write('record');
assert.equal(id,await write('learn','contoh'));
assert.equal(id,await write('expire',null,id));
assert.equal(id,await write('restore',null,id));
await assert.rejects(write('record','password=fixture'),/INVALID_MEMORY/);
await assert.rejects(write('unknown'),/UNKNOWN_OPERATION/);
await db.exec("update ujang_memory set tenant_id=gen_random_uuid()");
await assert.rejects(write('expire',null,id),/MEMORY_NOT_FOUND/);
assert.notEqual(id,await write('record'));
for(const sql of ['update ujang_settings set emergency_stopped=true','update ujang_settings set emergency_stopped=false; update ujang_connector_runtime_controls set master_stop=true','delete from ujang_connector_runtime_controls']){
 await db.exec(sql);await assert.rejects(write('record'),/STOP_OR_UNKNOWN/);
}
console.log('PASS memory transaction, scope, dedup, expiry, restore, denied secrets, unknown commands, STOP and missing controls');
await db.close()
