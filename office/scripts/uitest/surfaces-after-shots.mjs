import path from 'node:path';
import os from 'node:os';
/** لقطات شاشة «الربط والمزامنة» بعد توحيد أسطح البطاقات — ثيمين. */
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
const dir = `/tmp/surfshot-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 5000 + Math.floor(Math.random() * 9), dataDir: dir });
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
await page.locator('button, [role="tab"], a, div').filter({ hasText: /^الربط والمزامنة$/, exact: true }).last().click({ timeout: 5000 }).catch(() => {});
await page.waitForTimeout(3000);
for (const theme of ['dark', 'light']) {
  await page.evaluate((t) => { localStorage.setItem('app_active_theme', t); }, theme);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(4000);
  await page.locator('button, [role="tab"], a, div').filter({ hasText: /^الربط والمزامنة$/, exact: true }).last().click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(2500);
  const out = `/downloads/surfaces-after-${theme}.png`;
  await page.screenshot({ path: out });
  const info = await page.evaluate(() => {
    const s = document.querySelector('.app-status-strip');
    const cs = s ? getComputedStyle(s) : null;
    const card = document.querySelector('.app-card.app-card');
    const ccs = card ? getComputedStyle(card) : null;
    return { htmlCls: document.documentElement.className, stripColor: cs && cs.color, stripBg: cs && cs.backgroundColor,
      cardBg: ccs && ccs.backgroundColor, cardBlur: ccs && ccs.backdropFilter };
  });
  console.log(theme, JSON.stringify(info), out);
}
await browser.close(); await office.stop?.();
process.exit(0);
