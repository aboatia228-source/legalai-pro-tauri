/**
 * قياس الحجم: مكتب فيه N سجل (موكلين وقضايا) وقياس اللي بيقراه صاحب المكتب:
 * كام ثانية بيفتح، كام ثانية الشاشة بتفتح، البحث بيرد في كام، التمرير بيهنج
 * ولا لأ، والـmain thread بيتقفل كام.
 *
 * الاستخدام: SCALE=10000 npx tsx scripts/uitest/scale-report.mjs
 * بيطبع سطر JSON أخير عشان يتسجل في تقرير المرحلة.
 */
import { chromium } from 'playwright';
import { makeSeed, startSeededOffice, openScreen } from './harness.mjs';

const N = Number(process.env.SCALE || 10000);
const CLIENTS = Math.round(N * 0.6);
const CASES = N - CLIENTS;

const clients = Array.from({ length: CLIENTS }, (_, i) => ({
  id: `c${i}`, name: `موكل ${i + 1}`, phone: `0100${String(1000000 + i).slice(0, 7)}`,
  status: 'active', branchId: 'main', capacity: i % 2 ? 'مدعي' : 'مدعى عليه',
}));
const cases = Array.from({ length: CASES }, (_, i) => ({
  id: `k${i}`, no: `قضية ${i + 1}`, client: `موكل ${(i % CLIENTS) + 1}`, clientId: `c${i % CLIENTS}`,
  court: 'محكمة أسيوط الابتدائية', status: 'متداولة', branchId: 'main', year: 2026,
}));

const t0 = Date.now();
const office = await startSeededOffice({ seed: makeSeed({ clients, cases }), port: 4920, captureLog: true });
const bootMs = Date.now() - t0;
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
const page = await ctx.newPage();
await page.addInitScript(() => {
  window.__long = [];
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long.push(Math.round(e.duration)); }).observe({ entryTypes: ['longtask'] }); } catch {}
});

const tNav = Date.now();
await page.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
// أول لحظة الشاشة فيها محتوى حقيقي
let openMs = -1;
for (let i = 0; i < 300; i++) {
  const nodes = await page.evaluate(() => document.querySelector('#app-main')?.querySelectorAll('*').length || 0).catch(() => 0);
  if (nodes > 60) { openMs = Date.now() - tNav; break; }
  await page.waitForTimeout(50);
}
await page.waitForTimeout(2500);
const loadLong = await page.evaluate(() => ({ max: Math.max(0, ...(window.__long || [0])), total: (window.__long || []).reduce((a, b) => a + b, 0), count: (window.__long || []).length }));

// فتح الشاشات الرئيسية
const screens = ['الموكلون', 'القضايا', 'الرول', 'المالية', 'قيد الاطلاع', 'المزيد'];
const perScreen = {};
for (const label of screens) {
  await page.evaluate(() => { window.__long = []; });
  const s = Date.now();
  const clicked = await openScreen(page, label).then(() => true).catch(() => false);
  if (!clicked) { perScreen[label] = null; continue; }
  let first = -1;
  for (let i = 0; i < 200; i++) {
    const nodes = await page.evaluate(() => document.querySelector('#app-main')?.querySelectorAll('*').length || 0).catch(() => 0);
    if (nodes > 60) { first = Date.now() - s; break; }
    await page.waitForTimeout(50);
  }
  await page.waitForTimeout(300);
  const lng = await page.evaluate(() => ({ max: Math.max(0, ...(window.__long || [0])), total: (window.__long || []).reduce((a, b) => a + b, 0) })).catch(() => ({ max: -1, total: -1 }));
  perScreen[label] = { firstMs: first, totalMs: Date.now() - s, longMaxMs: lng.max, longTotalMs: lng.total };
  if (label === 'المزيد') await page.keyboard.press('Escape').catch(() => {});
}

// البحث: جوه شاشة الموكلين — اكتب اسم موكل موجود واحسب لحد ما السطر يظهر
await openScreen(page, 'الموكلون').catch(() => {});
await page.waitForTimeout(1500);
const target = `موكل ${Math.max(1, Math.round(CLIENTS * 0.9))}`;
const searchBox = page.locator('#app-main input').filter({ hasNot: page.locator('[type="checkbox"]') }).first();
let searchMs = -1;
if (await searchBox.count().catch(() => 0)) {
  await page.evaluate(() => { window.__long = []; });
  const s = Date.now();
  await searchBox.fill(target, { timeout: 5000 }).catch(() => {});
  for (let i = 0; i < 200; i++) {
    const found = await page.evaluate((t) => (document.querySelector('#app-main')?.innerText || '').includes(t), target).catch(() => false);
    if (found) { searchMs = Date.now() - s; break; }
    await page.waitForTimeout(25);
  }
}
const searchLong = await page.evaluate(() => ({ max: Math.max(0, ...(window.__long || [0])), total: (window.__long || []).reduce((a, b) => a + b, 0) })).catch(() => ({ max: -1, total: -1 }));

// التمرير: 20 حركة على شاشة الموكلين، وقياس إطارات مفرومة وأطول مهمة
await openScreen(page, 'الموكلون').catch(() => {});
await page.waitForTimeout(1200);
const scroll = await page.evaluate(async () => {
  const host = document.querySelector('#app-main');
  const target = host ? (host.scrollHeight > host.clientHeight ? host : document.scrollingElement) : document.scrollingElement;
  const frames = [];
  let last = performance.now();
  const long = [];
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) long.push(Math.round(e.duration)); }).observe({ entryTypes: ['longtask'] }); } catch {}
  for (let i = 0; i < 20; i++) {
    target.scrollTop += 800;
    await new Promise((r) => requestAnimationFrame(() => { const now = performance.now(); frames.push(Math.round(now - last)); last = now; r(); }));
  }
  await new Promise((r) => setTimeout(r, 300));
  const sorted = frames.slice().sort((a, b) => a - b);
  return {
    frames: frames.length,
    medianFrameMs: sorted[Math.floor(sorted.length / 2)] || -1,
    worstFrameMs: sorted[sorted.length - 1] || -1,
    droppedFrames: frames.filter((f) => f > 34).length,
    longMaxMs: Math.max(0, ...long, 0),
    longTotalMs: long.reduce((a, b) => a + b, 0),
  };
});

const report = {
  scale: N, clients: CLIENTS, cases: CASES,
  seedAndBootMs: bootMs,
  openMs,
  loadLongTask: loadLong,
  screens: perScreen,
  searchMs, searchLongTask: searchLong,
  scroll,
  heapMb: await page.evaluate(() => (performance).memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : -1).catch(() => -1),
};
console.log('REPORT ' + JSON.stringify(report));
await browser.close().catch(() => {});
process.exit(0);
