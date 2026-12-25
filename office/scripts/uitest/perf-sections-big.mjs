/** قياس زمن فتح كل قسم + حجم الـDOM + أطول long task + أبطأ طلب شبكة. */
import { makeSeed, startSeededOffice } from './harness.mjs';
import fs from 'node:fs';
import { chromium } from 'playwright';

const clients = Array.from({ length: 100 }, (_, i) => ({ id: `c${i}`, name: `موكل ${i + 1}`, phone: `010000${1000 + i}`, status: 'active', branchId: 'main' }));
const cases = Array.from({ length: 100 }, (_, i) => ({ id: `k${i}`, no: `قضية ${i + 1}`, client: `موكل ${i + 1}`, court: 'محكمة أسيوط', status: 'متداولة', branchId: 'main' }));
const seed = makeSeed({ role: 'general_manager', clients, cases });
const dir = `/tmp/perfbig-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 4970 + Math.floor(Math.random() * 9), dataDir: dir });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
const page = await ctx.newPage();
await page.addInitScript(() => {
  localStorage.setItem('app_system_palette', 'rgold');
  localStorage.setItem('app_active_theme', 'dark');
  window.__long = [];
  try {
    new PerformanceObserver((list) => { for (const e of list.getEntries()) window.__long.push(Math.round(e.duration)); }).observe({ entryTypes: ['longtask'] });
  } catch (e) {}
});
const slow = [];
page.on('response', async (r) => {
  try { const t = r.request().timing(); const ms = t ? Math.round(t.responseEnd) : 0; if (ms > 500) slow.push(`${r.url().replace(office.base, '')} ${ms}ms`); } catch {}
});
await page.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(5000);

const tab = (label) => page.locator('.app-bottombar button, .app-bottombar a').filter({ hasText: new RegExp('^' + label + '$'), exact: true }).first();
const rows = [];
for (const label of ['الرئيسية', 'الموكلون', 'القضايا', 'الرول', 'المالية', 'قيد الاطلاع', 'المتصفح', 'الذكاء القضائي']) {
  await page.evaluate(() => { window.__long = []; });
  slow.length = 0;
  const t0 = Date.now();
  try { await tab(label).click({ timeout: 6000 }); } catch { continue; }
  // أول لحظة يظهر فيها محتوى القسم + عدد العناصر وقتها (قبل ما الباقي يتبني)
  let tFirst = -1, domFirst = -1;
  for (let i = 0; i < 40; i++) {
    const d = await page.evaluate(() => document.querySelectorAll('#app-main *').length);
    if (d > 60) { tFirst = Date.now() - t0; domFirst = d; break; }
    await page.waitForTimeout(50);
  }
  await page.waitForTimeout(400);
  const ms = Date.now() - t0;
  const m = await page.evaluate(() => ({
    dom: document.querySelectorAll('*').length,
    cards: document.querySelectorAll('#app-main section, #app-main .liquid-glass-card').length,
    long: (window.__long || []).slice().sort((a, b) => b - a)[0] || 0,
    heap: (performance).memory ? Math.round((performance).memory.usedJSHeapSize / 1048576) : -1,
  }));
  rows.push({ label, ms, ...m, slow: slow.slice(0, 2).join(' | ') });
  console.log(`PERF ${label} | first=${tFirst}ms domFirst=${domFirst} settled=${ms}ms dom=${m.dom} longestTask=${m.long}ms`);
}
const worst = rows.slice().sort((a, b) => b.ms - a.ms)[0];
console.log(`PERF_WORST ${worst?.label} ${worst?.ms}ms`);
await browser.close();
if (office.stop) await office.stop();
process.exit(0);
