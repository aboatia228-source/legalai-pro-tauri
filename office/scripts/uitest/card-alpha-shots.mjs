import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { makeSeed, startSeededOffice } from './harness.mjs';
import { chromium } from 'playwright';
// مجلد اللقطات: /downloads على جهاز التطوير، ومجلد مؤقت على runner الـCI
// (المجلد مش موجود هناك، والسكربت كان بيقع ENOENT في مصفوفة القواعد).
const SHOTS = (() => {
  const wanted = process.env.LEGALAI_SHOTS_DIR || '/downloads';
  try { fs.mkdirSync(wanted, { recursive: true }); return wanted; } catch { return fs.mkdtempSync(path.join(os.tmpdir(), 'shots-')); }
})();

const seed = makeSeed({ role: 'general_manager', clients: [{ id: 'c1', name: 'موكل الشفافية', phone: '0100', branchId: 'main' }], cases: [], sessions: [] });
const dir = `/tmp/cashots-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 4837, dataDir: dir });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
const page = await ctx.newPage();
await page.addInitScript(() => { window.electronAPI = { isElectron: true, platform: 'win32', edition: 'main', openGovWindow: async () => {}, getOfficeUiSecret: async () => '', getAppVersion: async () => ({ version: '1.0.2T' }), getPorts: async () => ({ hub: 0, ui: 0 }), p2p: { getDevices: async () => [] } }; });
await page.goto(`${office.base}/`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(9000);
await page.screenshot({ path: `${SHOTS}/card-alpha-home-0.png` });
await page.getByRole('button', { name: 'المزيد', exact: true }).first().click({ timeout: 5000 }).catch(() => {});
await page.waitForTimeout(1200);
await page.getByRole('button', { name: 'إعدادات المستخدم', exact: true }).first().click({ timeout: 5000 }).catch(() => {});
await page.waitForTimeout(2500);
const slider = page.locator('input[type="range"]').first();
for (const v of [0.5, 1]) {
  await slider.evaluate((el, val) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, String(val));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, v);
  await page.waitForTimeout(700);
  await page.screenshot({ path: `/downloads/card-alpha-settings-${Math.round(v * 100)}.png` });
  await page.getByRole('button', { name: 'الرئيسية', exact: true }).first().click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(1800);
  await page.screenshot({ path: `/downloads/card-alpha-home-${Math.round(v * 100)}.png` });
  await page.getByRole('button', { name: 'المزيد', exact: true }).first().click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(1000);
  await page.getByRole('button', { name: 'إعدادات المستخدم', exact: true }).first().click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(2000);
}
await browser.close(); office.stop(); console.log('SHOTS_DONE');
