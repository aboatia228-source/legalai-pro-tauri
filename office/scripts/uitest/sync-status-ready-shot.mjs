import path from 'node:path';
import os from 'node:os';
/** لقطة حالة «شغال»: بنحفظ عنوان المكتب في localStorage قبل التحميل، فالكارت
 *  بيسأل /api/health فعليًا ويطلع أخضر. */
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
const dir = `/tmp/ready-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 4980 + Math.floor(Math.random() * 9), dataDir: dir });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
const page = await ctx.newPage();
await page.addInitScript((base) => {
  try { localStorage.setItem('legalai_hub_url', base); } catch { /* ignore */ }
  window.electronAPI = { isElectron: true, platform: 'win32', edition: 'main', openGovWindow: async () => {}, getOfficeUiSecret: async () => '', getAppVersion: async () => ({ version: '1.0.2T' }), getPorts: async () => ({ hub: 0, ui: 0 }), p2p: { getDevices: async () => [] } };
}, office.base);
// «بيجهّز» لحظة عابرة — بنبطّأ رد /api/health ٣ ثواني عشان نلقطها، وبعدين
// بنشيل التأخير ونلقط «شغال». ده تعطيل مقصود للفحص مش سلوك المنتج.
await page.route('**/api/health', async (route) => { await new Promise((r) => setTimeout(r, 3000)); await route.continue().catch(() => {}); });
await page.goto(`${office.base}/`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(9000);
await page.locator('.app-bottombar button, .app-bottombar a').filter({ hasText: new RegExp('^المزيد$'), exact: true }).first().click({ timeout: 5000 }).catch(() => {});
await page.waitForTimeout(1000);
await page.getByText('المستخدمون والمزامنة', { exact: true }).first().click({ timeout: 5000 }).catch(() => {});
await page.waitForTimeout(2000);
await page.locator('[role="tab"]').filter({ hasText: /الربط والمزامنة/, exact: true }).first().click({ timeout: 5000 }).catch(() => {});
await page.waitForTimeout(1500);
await page.screenshot({ path: `${SHOTS}/sync-status-starting.png` });
await page.unroute('**/api/health');
await page.waitForTimeout(6000);
const label = await page.evaluate(() => {
  const el = Array.from(document.querySelectorAll('div')).find((d) => (d.textContent || '').includes('سيرفر المكتب:'));
  return el ? (el.textContent || '').slice(0, 120) : '(مفيش)';
});
console.log('CARD_TEXT', JSON.stringify(label));
await page.screenshot({ path: `${SHOTS}/sync-status-ok.png` });
await browser.close(); office.stop(); process.exit(0);
