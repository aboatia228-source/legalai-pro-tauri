import path from 'node:path';
import os from 'node:os';
/** هل آخر كارت في الرئيسية بيقف فوق الشريط السفلي لما نسكرول لتحت خالص؟
 *  بيقيس المستطيلات الفعلية في 1366×768 ويثبت باللقطة. */
import { makeSeed, startSeededOffice } from './harness.mjs';
import fs from 'node:fs';
import { chromium } from 'playwright';
// مجلد اللقطات: /downloads على جهاز التطوير، ومجلد مؤقت على runner الـCI
// (المجلد مش موجود هناك، والسكربت كان بيقع ENOENT في مصفوفة القواعد).
const SHOTS = (() => {
  const wanted = process.env.LEGALAI_SHOTS_DIR || '/downloads';
  try { fs.mkdirSync(wanted, { recursive: true }); return wanted; } catch { return fs.mkdtempSync(path.join(os.tmpdir(), 'shots-')); }
})();


const clients = Array.from({ length: 8 }, (_, i) => ({ id: `c${i}`, name: `موكل ${i + 1}`, phone: `0100000${1000 + i}`, status: 'active', branchId: 'main' }));
const cases = Array.from({ length: 8 }, (_, i) => ({ id: `k${i}`, no: `قضية ${i + 1}`, client: `موكل ${i + 1}`, court: 'محكمة أسيوط', status: 'متداولة', branchId: 'main' }));
const seed = makeSeed({ role: 'general_manager', clients, cases });
const dir = `/tmp/barclear-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 4600 + Math.floor(Math.random() * 90), dataDir: dir });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
const page = await ctx.newPage();
await page.addInitScript(() => { localStorage.setItem('app_system_palette', 'rgold'); localStorage.setItem('app_active_theme', 'dark'); });
await page.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(5000);
const probe = async (label) => {
  const info = await page.evaluate(() => {
    const main = document.getElementById('app-main');
    const bar = document.querySelector('.app-bottombar');
    const strip = document.querySelector('.app-status-strip');
    const cards = [...document.querySelectorAll('#app-main [class*="card"], #app-main section, #app-main .dash-dates')];
    const last = cards.map((el) => el.getBoundingClientRect()).filter((r) => r.height > 0).sort((a, b) => b.bottom - a.bottom)[0];
    const mb = main ? getComputedStyle(main).paddingBottom : null;
    const scroller = (() => {
      let el = main;
      while (el && el !== document.body) {
        const cs = getComputedStyle(el);
        if (/(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 2) return { id: el.id || el.className, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, top: el.getBoundingClientRect().top };
        el = el.parentElement;
      }
      return null;
    })();
    return {
      barTop: bar ? Math.round(bar.getBoundingClientRect().top) : null,
      barH: bar ? Math.round(bar.getBoundingClientRect().height) : null,
      stripTop: strip ? Math.round(strip.getBoundingClientRect().top) : null,
      lastCardBottom: last ? Math.round(last.bottom) : null,
      mainPadBottom: mb, docScrollH: document.documentElement.scrollHeight, winH: window.innerHeight,
      scroller,
    };
  });
  console.log(label, JSON.stringify(info));
  return info;
};
const before = await probe('TOP');
await page.screenshot({ path: `${SHOTS}/bar-clear-top.png` });
// نسكرول لآخر الشاشة بالطريقة اللي المستخدم بيسكرول بيها (عجلة الماوس جوّا المحتوى).
for (let i = 0; i < 12; i += 1) { await page.mouse.move(683, 400); await page.mouse.wheel(0, 600); await page.waitForTimeout(250); }
await page.waitForTimeout(1200);
const after = await probe('BOTTOM');
await page.screenshot({ path: `${SHOTS}/bar-clear-bottom.png` });
const ok = after.lastCardBottom !== null && after.barTop !== null && after.lastCardBottom <= after.barTop;
console.log(`BAR_CLEAR ${ok ? 'OK' : 'OVERLAP'} lastCardBottom=${after.lastCardBottom} barTop=${after.barTop} delta=${after.barTop - after.lastCardBottom}`);
await ctx.close(); await browser.close(); office.stop?.(); process.exit(ok ? 0 : 2);
