/** ٣ خلفيات فاتحة محايدة بديلة للكريمي + لقطة لكل واحدة على الرئيسية + تباين. */
import fs from 'node:fs';
import { makeSeed, startSeededOffice } from './harness.mjs';
import { chromium } from 'playwright';
const seed = makeSeed({ role: 'general_manager', clients: [{ id: 'c1', name: 'موكل', phone: '0100', branchId: 'main' }], cases: [], sessions: [] });
const dir = `/tmp/lbg-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 5020 + Math.floor(Math.random() * 9), dataDir: dir });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
const page = await ctx.newPage();
await page.addInitScript(() => { localStorage.setItem('app_active_theme', 'light'); window.electronAPI = { isElectron: true, platform: 'win32', edition: 'main', openGovWindow: async () => {}, getOfficeUiSecret: async () => '', getAppVersion: async () => ({ version: '1.0.2T' }), getPorts: async () => ({ hub: 0, ui: 0 }), p2p: { getDevices: async () => [] } }; });
await page.goto(`${office.base}/`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(10000);
const variants = [
  { id: 'A', hex: '#F1F2F4', label: 'رمادي فاتح محايد' },
  { id: 'B', hex: '#E9EAEC', label: 'رمادي أعمق قليلًا' },
  { id: 'C', hex: '#F5F6F8', label: 'أبيض مائل للرمادي' },
];
const lum = (hex) => { const c = hex.match(/\w\w/g).map(h => parseInt(h,16)/255).map(v => v <= 0.03928 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4)); return 0.2126*c[0]+0.7152*c[1]+0.0722*c[2]; };
const ratio = (a,b) => { const [x,y] = [lum(a),lum(b)].sort((m,n)=>n-m); return (x+0.05)/(y+0.05); };
for (const v of variants) {
  const info = await page.evaluate((hex) => {
    const root = document.documentElement;
    root.style.setProperty('--app-bg', hex);
    document.body.style.setProperty('background-color', hex, 'important');
    document.body.style.setProperty('background-image', 'none', 'important');
    const main = document.querySelector('#app-main');
    const cs = main ? getComputedStyle(main) : null;
    return { appBg: getComputedStyle(root).getPropertyValue('--app-bg').trim(), mainBg: cs && cs.backgroundColor, bodyBg: getComputedStyle(document.body).backgroundColor };
  }, v.hex);
  await page.waitForTimeout(700);
  const out = `/downloads/lightbg-${v.id}.png`;
  await page.screenshot({ path: out });
  console.log(v.id, v.hex, v.label, JSON.stringify(info), 'contrast(#101828)=', ratio(v.hex, '#101828').toFixed(2), 'contrast(#475569)=', ratio(v.hex,'#475569').toFixed(2), out);
}
await browser.close(); await office.stop?.();
process.exit(0);
