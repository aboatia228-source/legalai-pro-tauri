/**
 * تقسيمة زمن الإقلاع على الواجهة المبنية: من أول طلب للصفحة لحد أول صف بيانات.
 * ملاحظة: ده **مش** قياس على المثبَّت — المثبَّت ويندوز وبيتقاس على الـrunner
 * أو جهاز المستخدم. ده قياس الواجهة نفسها (سيرفر محلي جاهز).
 */
import fs from 'node:fs';
import { makeSeed, startSeededOffice } from './harness.mjs';
import { chromium } from 'playwright';

const big = process.argv.includes('--big');
const clients = Array.from({ length: big ? 1000 : 3 }, (_, i) => ({ id: `c${i}`, name: `موكل ${i + 1}`, phone: `0100000${1000 + i}`, status: 'active', branchId: 'main' }));
const cases = Array.from({ length: big ? 400 : 2 }, (_, i) => ({ id: `k${i}`, no: `${2000 + i}`, client: `موكل ${(i % clients.length) + 1}`, court: 'أسيوط', status: 'متداولة', branchId: 'main' }));
const seed = makeSeed({ role: 'general_manager', clients, cases, sessions: [] });
const dir = `/tmp/boot-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 4870 + Math.floor(Math.random() * 20), dataDir: dir });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
const page = await ctx.newPage();
const requests = [];
page.on('request', (r) => requests.push({ url: r.url().replace(office.base, ''), t: Date.now() }));
const t0 = Date.now();
await page.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => document.querySelectorAll('tbody tr, [data-row]').length > 0 || document.body.innerText.includes('الموكلون'), { timeout: 30000 }).catch(() => {});
const tDom = Date.now() - t0;
await page.waitForTimeout(4000);
const m = await page.evaluate(() => {
  const nav = performance.getEntriesByType('navigation')[0] || {};
  const paints = performance.getEntriesByType('paint').map((p) => ({ n: p.name, t: Math.round(p.startTime) }));
  const res = performance.getEntriesByType('resource');
  const biggest = res.map((r) => ({ n: r.name.split('/').pop().slice(0, 40), kb: Math.round((r.transferSize || 0) / 1024), ms: Math.round(r.duration) })).sort((a, b) => b.ms - a.ms).slice(0, 5);
  return {
    domContentLoaded: Math.round(nav.domContentLoadedEventEnd || 0),
    loadEvent: Math.round(nav.loadEventEnd || 0),
    paints,
    resources: res.length,
    totalKb: Math.round(res.reduce((s, r) => s + (r.transferSize || 0), 0) / 1024),
    biggest,
    rows: document.querySelectorAll('tbody tr').length,
  };
});
console.log(JSON.stringify({ big, firstRowMs: tDom, requestsBeforeFirstRow: requests.length, ...m }, null, 1));
await browser.close(); office.stop(); process.exit(0);
