/** مين بيعمل الـDOM الكبير في كل شاشة: عدد العناصر تحت كل ابن مباشر للأرضية. */
import fs from 'node:fs';
import { makeSeed, startSeededOffice } from './harness.mjs';
import { chromium } from 'playwright';
const clients = Array.from({ length: 1000 }, (_, i) => ({ id: `c${i}`, name: `موكل ${i + 1}`, phone: `0100000${1000 + i}`, status: 'active', branchId: 'main' }));
const cases = Array.from({ length: 400 }, (_, i) => ({ id: `k${i}`, no: `${2000 + i}`, client: `موكل ${(i % 1000) + 1}`, court: 'أسيوط', status: 'متداولة', branchId: 'main' }));
const seed = makeSeed({ role: 'general_manager', clients, cases, sessions: [] });
const dir = `/tmp/dombr-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 4950 + Math.floor(Math.random() * 9), dataDir: dir });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
const page = await ctx.newPage();
await page.addInitScript(() => { window.electronAPI = { isElectron: true, platform: 'win32', edition: 'main', openGovWindow: async () => {}, getOfficeUiSecret: async () => '', getAppVersion: async () => ({ version: '1.0.2T' }), getPorts: async () => ({ hub: 0, ui: 0 }), p2p: { getDevices: async () => [] } }; });
await page.goto(`${office.base}/`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(9000);
// نفس المحدّد اللي شغّال في perf-sections-big: زرار الشريط بالظبط، مش role=button
// (الشريط بيستخدم <button> جوه .app-bottombar، والاسم الدلالي مش دايمًا مطابق).
const nav = (label) => page.locator('.app-bottombar button, .app-bottombar a').filter({ hasText: new RegExp('^' + label + '$'), exact: true }).first();
for (const label of ['الموكلون', 'القضايا', 'المالية']) {
  await nav(label).click({ timeout: 5000 }).catch(() => {});
  const shown = await page.evaluate(() => document.body.innerText.slice(0, 60));
  await page.waitForTimeout(3500);
  const r = await page.evaluate(() => {
    const main = document.querySelector('#app-main');
    const total = document.querySelectorAll('*').length;
    const kids = main ? Array.from(main.children).map((el) => ({ cls: (el.className || '').toString().slice(0, 50), n: el.querySelectorAll('*').length })) : [];
    const rows = document.querySelectorAll('tbody tr').length;
    const cards = document.querySelectorAll('.app-card').length;
    return { total, rows, cards, kids: kids.sort((a, b) => b.n - a.n).slice(0, 4) };
  });
  console.log(label, JSON.stringify(r), '| شاشة:', JSON.stringify(shown.replace(/\n/g, ' ')));
}
await browser.close(); office.stop(); process.exit(0);
