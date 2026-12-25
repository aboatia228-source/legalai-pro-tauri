import fs from 'node:fs';
import { makeSeed, startSeededOffice } from './harness.mjs';
import { chromium } from 'playwright';
const seed = makeSeed({ role: 'general_manager', clients: [{ id: 'c1', name: 'موكل', phone: '0100', branchId: 'main' }], cases: [], sessions: [] });
const dir = `/tmp/psp-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 4970 + Math.floor(Math.random() * 9), dataDir: dir });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
const page = await ctx.newPage();
await page.addInitScript(() => { window.electronAPI = { isElectron: true, platform: 'win32', edition: 'main', openGovWindow: async () => {}, getOfficeUiSecret: async () => '', getAppVersion: async () => ({ version: '1.0.2T' }), getPorts: async () => ({ hub: 0, ui: 0 }), p2p: { getDevices: async () => [] } }; });
await page.goto(`${office.base}/`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(9000);
await page.locator('.app-bottombar button, .app-bottombar a').filter({ hasText: new RegExp('^المزيد$'), exact: true }).first().click({ timeout: 5000 }).catch(() => {});
await page.waitForTimeout(1000);
await page.getByText('المستخدمون والمزامنة', { exact: true }).first().click({ timeout: 5000 }).catch(() => {});
await page.waitForTimeout(2500);
const syncTab = page.locator('[role="tab"]').filter({ hasText: /الربط والمزامنة/, exact: true }).first();
console.log('SYNC_TAB_COUNT', await syncTab.count().catch(() => 0));
await syncTab.click({ timeout: 5000 }).catch(() => {});
console.log('ARIA_SELECTED', await syncTab.getAttribute('aria-selected').catch(() => null));
await page.waitForTimeout(3000);
const info = await page.evaluate(() => {
  const txt = document.body.innerText;
  return {
    hasStatusText: txt.includes('سيرفر المكتب'),
    hasPairingHeading: txt.includes('ربط هذا الهاتف'),
    hasSyncHeading: txt.includes('الربط والمزامنة'),
    tail: txt.slice(-600).replace(/\n+/g, ' | '),
  };
});
console.log(JSON.stringify(info, null, 1));
await browser.close(); office.stop(); process.exit(0);
