import path from 'node:path';
import os from 'node:os';
/** لقطة الرئيسية على الثيم الفاتح (بريز 0552) + تمييز البطاقات عن الخلفية بدون بلور. */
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
const dir = `/tmp/lhome-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 5200 + Math.floor(Math.random() * 9), dataDir: dir });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
const page = await ctx.newPage();
await page.addInitScript(() => { localStorage.setItem('app_active_theme', 'light'); window.electronAPI = { isElectron: true, platform: 'win32', edition: 'main', openGovWindow: async () => {}, getOfficeUiSecret: async () => '', getAppVersion: async () => ({ version: '1.0.2T' }), getPorts: async () => ({ hub: 0, ui: 0 }), p2p: { getDevices: async () => [] } }; });
await page.goto(`${office.base}/`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(10000);
await page.screenshot({ path: `${SHOTS}/light-breeze-home.png` });
console.log(JSON.stringify(await page.evaluate(() => {
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--app-bg').trim();
  const bodyBg = getComputedStyle(document.body).backgroundColor;
  const cards = Array.from(document.querySelectorAll('.app-card')).slice(0, 4).map((el) => {
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, border: cs.borderTopColor, bw: cs.borderTopWidth, shadow: cs.boxShadow.slice(0, 60) };
  });
  return { appBg: bg, bodyBg, cards };
}), null, 1));
await browser.close(); await office.stop?.(); process.exit(0);
