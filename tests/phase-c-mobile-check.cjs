const { chromium }=require('playwright-core');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
(async()=>{
 const browser=await chromium.launch({executablePath:await require('@sparticuz/chromium').executablePath(),headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-renderer-backgrounding']});
 try{
 const page=await browser.newPage({viewport:{width:360,height:760},isMobile:true,deviceScaleFactor:2,hasTouch:true});
 await page.route('https://**/*',r=>r.abort());
 await page.goto(pathToFileURL(process.cwd()+'/local-check/fixture.html').href+'#opportunities');
 await page.getByText('Review: VALIDATED · 38 → 40/100',{exact:true}).waitFor();
 assert.equal(await page.getByText('DRAFT · Perlu validasi · 40/100',{exact:true}).count(),1);
 const btn=page.getByRole('button',{name:'Riwayat dan sumber (1)',exact:true}).first();
 await btn.focus();await page.keyboard.press('Enter');
 const dlg=page.getByRole('dialog');await dlg.waitFor();
 assert.equal(await dlg.getByRole('button',{name:'Tutup'}).evaluate(el=>el===document.activeElement),true);
 assert.equal(await dlg.getByText(/review-2026-01/).count(),1);
 await page.keyboard.press('Tab');
 assert.equal(await dlg.evaluate(el=>el.contains(document.activeElement)),true);
 assert.equal(await dlg.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
 assert.equal(await page.locator('html').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
 await page.keyboard.press('Escape');await dlg.waitFor({state:'hidden'});
 assert.equal(await btn.evaluate(el=>el===document.activeElement),true);
 const empty=page.getByRole('button',{name:'Riwayat dan sumber (1)',exact:true}).last();
 await empty.focus();await page.keyboard.press('Enter');
 await dlg.getByText('Belum ada keputusan atau penyesuaian skor.',{exact:true}).waitFor();
 await page.keyboard.press('Escape');await dlg.waitFor({state:'hidden'});
 assert.equal(await empty.evaluate(el=>el===document.activeElement),true);
 console.log('PASS 360px: no horizontal overflow; Enter, Tab, Escape, restored focus; reviewed and empty cases');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
