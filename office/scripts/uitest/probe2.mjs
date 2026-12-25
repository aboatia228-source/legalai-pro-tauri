import fs from 'node:fs';
import { makeSeed, startSeededOffice } from './harness.mjs';
import { chromium } from 'playwright';
const seed = makeSeed({ role: 'general_manager', clients: [{ id:'c1', name:'موكل', phone:'0100', branchId:'main' }], cases: [], sessions: [] });
const dir = `/tmp/probe2-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 4829, dataDir: dir });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport:{width:1280,height:800}, extraHTTPHeaders: office.officeUiSecret ? {'x-legalai-office-ui': office.officeUiSecret} : {} });
const page = await ctx.newPage();
await page.addInitScript(() => { window.electronAPI = { isElectron:true, platform:'win32', edition:'main', openGovWindow: async()=>{}, getOfficeUiSecret: async()=>'', getAppVersion: async()=>({version:'1.0.2T'}), getPorts: async()=>({hub:0,ui:0}), p2p:{getDevices: async()=>[]} }; });
await page.goto(`${office.base}/`, { waitUntil:'domcontentloaded' });
await page.waitForTimeout(9000);
const dom = await page.evaluate(() => {
  const bar = document.querySelector('.app-bottombar, .bottom-bar, nav');
  const main = document.querySelector('#app-main, .app-main, main');
  const cs = bar ? getComputedStyle(bar) : null;
  return {
    barClass: bar?.className || '(none)', barRect: bar?.getBoundingClientRect(),
    mainClass: main?.className || '(none)', mainId: main?.id || '', mainRect: main?.getBoundingClientRect(),
    barStyle: cs ? { bg: cs.backgroundColor, backdrop: cs.backdropFilter, opacity: cs.opacity, cardAlpha: cs.getPropertyValue('--card-alpha') } : null,
    scrollables: Array.from(document.querySelectorAll('*')).filter(e=>{const s=getComputedStyle(e); return /(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight+20;}).slice(0,6).map(e=>({cls:e.className?.toString().slice(0,50), id:e.id, sh:e.scrollHeight, ch:e.clientHeight})),
    surfaces: Array.from(document.querySelectorAll('.data-surface')).length,
  };
});
console.log('DOM', JSON.stringify(dom, null, 1));
const more = page.getByRole('button', { name: 'المزيد', exact: true }).first();
await more.click({ timeout: 5000 }).catch(()=>{});
await page.waitForTimeout(1500);
const after = await page.evaluate(() => Array.from(document.querySelectorAll('button,[role=button],a')).map(b=>(b.textContent||'').trim()).filter(t=>t && t.length<30).slice(0,60));
console.log('AFTER_MORE', JSON.stringify(after));
await browser.close(); office.stop(); process.exit(0);
