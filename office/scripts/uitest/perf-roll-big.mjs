/** قياس الرول بحجم المكتب الحقيقي: 1000 موكل / 400 قضية / 300 جلسة، 390×844، وسيط ٣. */
import fs from 'node:fs';
import { makeSeed, startSeededOffice } from './harness.mjs';
import { chromium } from 'playwright';

const clients = Array.from({ length: 1000 }, (_, i) => ({ id: `c${i}`, name: `موكل ${i + 1}`, phone: `0100000${1000 + i}`, status: 'active', branchId: 'main' }));
const cases = Array.from({ length: 400 }, (_, i) => ({ id: `k${i}`, no: `${2000 + i}`, client: `موكل ${(i % 1000) + 1}`, court: 'محكمة أسيوط', status: 'متداولة', branchId: 'main' }));
const sessions = Array.from({ length: 300 }, (_, i) => ({ id: `s${i}`, caseId: `k${i}`, caseNo: `${2000 + i}`, client: `موكل ${(i % 1000) + 1}`, court: 'محكمة أسيوط', date: '2026-12-28', action: 'مرافعة', decision: 'حجز للحكم', branchId: 'main' }));
const seed = makeSeed({ role: 'general_manager', clients, cases, sessions });
const dir = `/tmp/perfroll-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 4860 + Math.floor(Math.random() * 30), dataDir: dir });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
const page = await ctx.newPage();
await page.addInitScript(() => {
  window.__long = [];
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long.push(Math.round(e.duration)); }).observe({ entryTypes: ['longtask'] }); } catch (e) {}
  window.electronAPI = { isElectron: true, platform: 'win32', edition: 'main', openGovWindow: async () => {}, getOfficeUiSecret: async () => '', getAppVersion: async () => ({ version: '1.0.2T' }), getPorts: async () => ({ hub: 0, ui: 0 }), p2p: { getDevices: async () => [] } };
});
await page.goto(`${office.base}/`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(9000);
// على 1280 الرول في البار؛ على الموبايل جوه «المزيد». بنجرّب البار الأول
// وبعدين نفتح «المزيد» ونضغط بالاسم الدلالي (مش إحداثيات).
const nav = async (label) => {
  const direct = page.getByRole('button', { name: label, exact: true }).first();
  if (await direct.count().catch(() => 0)) return direct;
  const more = page.getByRole('button', { name: 'المزيد', exact: true }).first();
  if (await more.count().catch(() => 0)) {
    await more.click({ timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(900);
  }
  return page.getByRole('button', { name: label, exact: true }).first();
};
const runs = [];
for (let i = 0; i < 3; i += 1) {
  await (await nav('الرئيسية')).click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await page.evaluate(() => { window.__long = []; });
  const t0 = Date.now();
  await (await nav('الرول')).click({ timeout: 5000 });
  // الاستقرار: نستنى عدد العناصر ما يتغيّرش مرتين ورا بعض
  let prev = -1; let stableAt = 0;
  for (let k = 0; k < 40; k += 1) {
    await page.waitForTimeout(150);
    const n = await page.evaluate(() => document.querySelectorAll('*').length);
    if (n === prev) { stableAt = Date.now() - t0; break; }
    prev = n;
  }
  const m = await page.evaluate(() => ({
    dom: document.querySelectorAll('*').length,
    rows: document.querySelectorAll('tbody tr').length,
    long: window.__long.length ? Math.max(...window.__long) : 0,
  }));
  runs.push({ open: stableAt, dom: m.dom, rows: m.rows, long: m.long });
}
const med = (k) => { const v = runs.map((r) => r[k]).sort((a, b) => a - b); return v[1]; };
console.log('ROLL_RUNS', JSON.stringify(runs));
console.log(`ROLL_MEDIAN open=${med('open')}ms dom=${med('dom')} rows=${med('rows')} longtask=${med('long')}ms`);
await browser.close(); office.stop(); process.exit(0);
