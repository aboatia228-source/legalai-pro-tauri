/** بوابة شاملة: كل تاب في الشريط السفلي + كل تاب فرعي جواه — نقيس آخر عنصر
 *  في الصفحة بعد السكرول لآخرها مقابل حد الشريط السفلي.
 *  SCREEN name=... lastBottom=... barTop=... OK/OVERLAP  ثم الإجمالي. */
import { makeSeed, startSeededOffice } from './harness.mjs';
import fs from 'node:fs';
import { chromium } from 'playwright';

const seed = makeSeed({ role: 'general_manager', clients: [], cases: [] });
const dir = `/tmp/barcall-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 4900 + Math.floor(Math.random() * 80), dataDir: dir });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
const page = await ctx.newPage();
await page.addInitScript(() => { localStorage.setItem('app_system_palette', 'rgold'); localStorage.setItem('app_active_theme', 'dark'); });
await page.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(5000);

const scrollToEnd = () => page.evaluate(async () => {
  const raf = () => new Promise((r) => requestAnimationFrame(() => r()));
  for (let round = 0; round < 4; round++) {
    const scrollers = [...document.querySelectorAll('#app-main, #app-main *')].filter((el) => {
      const cs = getComputedStyle(el);
      return /(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 2;
    });
    for (const el of scrollers) el.scrollTop = el.scrollHeight;
    window.scrollTo(0, document.documentElement.scrollHeight);
    await raf(); await raf();
  }
});
const measure = async () => {
  await scrollToEnd();
  await page.waitForTimeout(400);
  await scrollToEnd();
  await page.waitForTimeout(200);
  return page.evaluate(() => {
  const bar = document.querySelector('.app-bottombar');
  const barTop = bar ? Math.round(bar.getBoundingClientRect().top) : null;
  // آخر عنصر مرئي فعليًا في شجرة المحتوى (أعمق عنصر بيلمس القاع).
  const all = [...document.querySelectorAll('#app-main *')].filter((el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.height > 4 && r.width > 4 && cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.05;
  });
  const last = all.map((el) => ({ el, r: el.getBoundingClientRect() })).sort((a, b) => b.r.bottom - a.r.bottom)[0];
  return {
    barTop,
    lastBottom: last ? Math.round(last.r.bottom) : null,
    lastTag: last ? (last.el.tagName.toLowerCase() + '.' + String(last.el.className).split(' ').slice(0, 2).join('.')) : null,
    lastText: last ? String(last.el.innerText || '').trim().slice(0, 40) : null,
  };
  });
};

const results = [];
const record = (name, m) => {
  const ok = m.barTop != null && m.lastBottom != null && m.lastBottom <= m.barTop - 2;
  results.push({ name, ...m, ok });
  console.log(`SCREEN name=${name} lastBottom=${m.lastBottom} barTop=${m.barTop} ${ok ? 'OK' : 'OVERLAP'} last=${m.lastTag} "${m.lastText || ''}"`);
};

const tabs = await page.$$eval('.app-bottombar button, .app-bottombar a', (els) => els.map((el, i) => ({ i, label: String(el.innerText || el.getAttribute('aria-label') || '').trim() })));
for (const tab of tabs) {
  if (!tab.label || tab.label.includes('المزيد')) continue;
  try {
    await page.locator('.app-bottombar button, .app-bottombar a').nth(tab.i).click({ timeout: 4000 });
    await page.waitForTimeout(1500);
  } catch { continue; }
  record(tab.label, await measure());
  // التابات الفرعية جوه القسم
  const subs = await page.$$eval('#app-main [role="tab"], #app-main .tab-btn, #app-main button[data-tab]', (els) => els.map((el, i) => ({ i, label: String(el.innerText || '').trim().slice(0, 30) })));
  for (const sub of subs) {
    if (!sub.label) continue;
    try {
      await page.locator('#app-main [role="tab"], #app-main .tab-btn, #app-main button[data-tab]').nth(sub.i).click({ timeout: 3000 });
      await page.waitForTimeout(1200);
    } catch { continue; }
    record(`${tab.label} › ${sub.label}`, await measure());
  }
}
const failures = results.filter((r) => !r.ok).length;
console.log(`BAR_CLEAR_ALL screens=${results.length} failures=${failures}`);
await browser.close();
if (office.stop) await office.stop();
process.exit(failures === 0 ? 0 : 1);
