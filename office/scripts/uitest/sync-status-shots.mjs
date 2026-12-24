/** لقطات حالة سيرفر المكتب: بيجهّز/شغال/فيه مشكلة + الإشعار + التقرير. */
import fs from 'node:fs';
import { makeSeed, startSeededOffice } from './harness.mjs';
import { chromium } from 'playwright';
const seed = makeSeed({ role: 'general_manager', clients: [{ id: 'c1', name: 'موكل', phone: '0100', branchId: 'main' }], cases: [], sessions: [] });
const dir = `/tmp/syncshot-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 4960 + Math.floor(Math.random() * 9), dataDir: dir });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
const page = await ctx.newPage();
await page.addInitScript(() => { window.electronAPI = { isElectron: true, platform: 'win32', edition: 'main', openGovWindow: async () => {}, getOfficeUiSecret: async () => '', getAppVersion: async () => ({ version: '1.0.2T' }), getPorts: async () => ({ hub: 0, ui: 0 }), p2p: { getDevices: async () => [] } }; });
await page.goto(`${office.base}/`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(9000);
const bar = (label) => page.locator('.app-bottombar button, .app-bottombar a').filter({ hasText: new RegExp('^' + label + '$'), exact: true }).first();
await bar('المزيد').click({ timeout: 5000 }).catch(() => {});
await page.waitForTimeout(1000);
await page.getByText('المستخدمون والمزامنة', { exact: true }).first().click({ timeout: 5000 }).catch(() => {});
await page.waitForTimeout(2500);
// تاب «الربط والمزامنة» — مش role=button، فبنلاقيه بالنص في أي عنصر قابل للضغط
const tab = page.locator('button, [role="tab"], a, div').filter({ hasText: /^الربط والمزامنة$/, exact: true }).last();
console.log('TAB_COUNT', await tab.count().catch(() => 0));
await tab.click({ timeout: 5000 }).catch(() => {});
await page.waitForTimeout(3000);
// القسم طويل: الحالة جوّه «ربط هذا الهاتف» في آخر الشاشة — بنمرّر لآخرها.
await page.evaluate(async () => { const m = document.querySelector('#app-main'); if (m) for (let i = 0; i < 6; i += 1) { m.scrollTop = m.scrollHeight; await new Promise(r => setTimeout(r, 300)); } });
await page.waitForTimeout(800);
const status = page.locator('text=سيرفر المكتب').first();
console.log('STATUS_COUNT', await status.count().catch(() => 0));
await page.screenshot({ path: '/downloads/sync-status-ready.png' });
await browser.close(); office.stop(); process.exit(0);
