import path from 'node:path';
import os from 'node:os';
/** لقطة البار العلوي بعد شيل سطر «تصميم:» — فاتح وغامق. */
import fs from 'node:fs';
import { makeSeed, startSeededOffice } from './harness.mjs';
import { chromium } from 'playwright';
// مجلد اللقطات: /downloads على جهاز التطوير، ومجلد مؤقت على runner الـCI
// (المجلد مش موجود هناك، والسكربت كان بيقع ENOENT في مصفوفة القواعد).
const SHOTS = (() => {
  const wanted = process.env.LEGALAI_SHOTS_DIR || '/downloads';
  try { fs.mkdirSync(wanted, { recursive: true }); return wanted; } catch { return fs.mkdtempSync(path.join(os.tmpdir(), 'shots-')); }
})();

const seed = makeSeed({ role: 'general_manager', clients: [{ id: 'c1', name: 'موكل', phone: '0100', branchId: 'main' }], cases: [], sessions: [] });
const dir = `/tmp/topbar-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 5260 + Math.floor(Math.random() * 9), dataDir: dir });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
const page = await ctx.newPage();
await page.addInitScript(() => { window.electronAPI = { isElectron: true, platform: 'win32', edition: 'main', openGovWindow: async () => {}, getOfficeUiSecret: async () => '', getAppVersion: async () => ({ version: '1.0.2T' }), getPorts: async () => ({ hub: 0, ui: 0 }), p2p: { getDevices: async () => [] } }; });
await page.goto(`${office.base}/`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(9000);
for (const theme of ['dark', 'light']) {
  await page.evaluate((t) => { localStorage.setItem('app_active_theme', t); }, theme);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(7000);
  const info = await page.evaluate(() => {
    const bar = document.querySelector('.app-topbar');
    const credits = bar ? Array.from(bar.querySelectorAll('.app-credit, .app-credit--full')).length : -1;
    const txt = bar ? bar.innerText.replace(/\n/g, ' | ').slice(0, 160) : '';
    const strip = document.querySelector('.app-status-strip');
    const stripTxt = strip ? strip.innerText.replace(/\n/g, ' | ').slice(0, 120) : '';
    return { htmlCls: document.documentElement.className, topbarCredits: credits, topbarText: txt, stripText: stripTxt };
  });
  await page.locator('.app-topbar').screenshot({ path: `/downloads/topbar-${theme}.png` });
  console.log(theme, JSON.stringify(info));
}
await browser.close(); await office.stop?.(); process.exit(0);
