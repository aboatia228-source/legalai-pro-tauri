import fs from 'node:fs';
import { makeSeed, startSeededOffice } from '/tmp/v2/office/scripts/uitest/harness.mjs';
import { chromium } from 'playwright';
const seed = makeSeed({ role: 'general_manager', clients: [{ id:'c1', name:'موكل المجلدات', phone:'0100', branchId:'main' }], cases: [
  { id:'k_single', no:'2001', client:'موكل المجلدات', opponents:[{name:'خصم واحد'}], court:'أسيوط', caseType:'مدني', status:'متداولة', version:1 },
  { id:'k_shared', no:'2002', client:'موكل المجلدات', opponents:[{name:'خصم أول'},{name:'خصم تاني'}], court:'أسيوط', caseType:'مدني', status:'متداولة', version:1 }], sessions: [] });
const dir = `/tmp/probe-${Date.now()}`; fs.mkdirSync(dir,{recursive:true});
const office = await startSeededOffice({ seed, port: 4811, dataDir: dir });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport:{width:1400,height:1000}, extraHTTPHeaders: office.officeUiSecret ? {'x-legalai-office-ui': office.officeUiSecret} : {} });
const page = await ctx.newPage();
await page.addInitScript(() => { window.electronAPI = { isElectron:true, platform:'win32', edition:'main', openGovWindow: async()=>{}, getOfficeUiSecret: async()=>'', getAppVersion: async()=>({version:'1.0.2T'}), getPorts: async()=>({hub:0,ui:0}), p2p:{getDevices: async()=>[]} }; });
await page.goto(`${office.base}/`, { waitUntil:'domcontentloaded' });
await page.waitForTimeout(9000);
const nav = await page.evaluate(() => Array.from(document.querySelectorAll('button')).map(b=>(b.textContent||'').trim()).filter(t=>t.length>2 && t.length<40).slice(0,40));
console.log('NAV', JSON.stringify(nav));
const clicked = await page.getByRole('button', { name:'القضايا', exact:true }).first().click({timeout:5000}).then(()=>true).catch(()=>false);
await page.waitForTimeout(4000);
const info = await page.evaluate(() => {
  const all = Array.from(document.querySelectorAll('button')).map(b=>({t:(b.textContent||'').trim(), vis: b.offsetParent!==null}));
  return { total: all.length, mag: all.filter(x=>x.t.includes('المجلد')).slice(0,10), tables: document.querySelectorAll('table').length, rows: document.querySelectorAll('tbody tr').length, bodyLen: document.body.innerText.length, head: document.body.innerText.slice(0,300) };
});
console.log('CLICKED', clicked, JSON.stringify(info, null, 1));
await browser.close(); office.stop(); process.exit(0);
