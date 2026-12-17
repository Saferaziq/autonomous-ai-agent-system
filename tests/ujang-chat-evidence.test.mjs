import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const page=readFileSync(new URL('../ujang.html',import.meta.url),'utf8');
const a=page.indexOf('    const UJANG_PERSISTENCE_SCOPE');
const b=page.indexOf('    function getUjangTtsVoices()',a);
const {guardUjangPersistenceClaim,ujangPersistenceStatus}=vm.runInNewContext(page.slice(a,b)+';({guardUjangPersistenceClaim,ujangPersistenceStatus})',{safeAssistantChatText:v=>String(v)});
test('the exact simulator deletion request is answered without fake actions',()=>{
 for(const x of ['hapusa semua data simulasi','Hapus semua data dummy UJANG','Apakah draf simulasi pernah disimpan?', 'Cek apakah riwayat chat dihapus dari database.']){
  const m=ujangPersistenceStatus(x);
  assert.match(m,/Belum terverifikasi/);
  assert.match(m,/dapat menyimpan riwayat chat secara otomatis/);
 }
});
test('fake cleanup and false non-persistence claims cannot reach chat',()=>{
 for(const x of ['Seluruh draf dan laporan simulasi tersebut telah sepenuhnya dibersihkan dari memori aktif saya.', 'Draf tidak pernah disimpan ke dalam database permanen.', 'Saya sudah menghapus data dari Supabase.', 'Laporan itu tidak disimpan di riwayat chat.']){
  assert.notEqual(guardUjangPersistenceClaim(x),x);
  assert.match(guardUjangPersistenceClaim(x),/belum terverifikasi/);
 }
});
test('internal drafts and uncertain honest reports still pass',()=>{
 for(const x of ['Susun draf simulasi ISP. Jangan simpan di database produksi.','Buat draf dan beri hipotesis, jangan hapus file produksi.']){
  assert.equal(ujangPersistenceStatus(x),'');
 }
 for(const x of ['Saya belum memeriksa riwayat chat.','Sektor A dugaan insiden bersama.','Tool membaca status worker dari Supabase.']){
  assert.equal(guardUjangPersistenceClaim(x),x);
 }
});
test('production chat invokes guards before speaking and returning both paths',()=>{
 assert.match(page,/const persistenceResponse = ujangPersistenceStatus\(prompt\);[\s\S]*?return persistenceResponse;/);
 assert.match(page,/const honestReply = guardUjangPersistenceClaim\(reply\);[\s\S]*?return honestReply;/);
 assert.match(page,/const reply = guardUjangPersistenceClaim\(raw\);[\s\S]*?speakUjang\(reply\);\s*return finalOut;/);
});
