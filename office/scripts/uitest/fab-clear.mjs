/** هل زر المساعد العائم فوق الشريط السفلي بمسافة واضحة، وما بيغطيش أي زر فيه،
 *  وما بيتقطعش عند حدود الشاشة؟ قياس مستطيلات فعلي على مقاسين. */
import { makeSeed, startSeededOffice } from './harness.mjs';
import fs from 'node:fs';
import { chromium } from 'playwright';

const seed = makeSeed({ role: 'general_manager', clients: [], cases: [] });
const dir = `/tmp/fabclear-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 4700 + Math.floor(Math.random() * 90), dataDir: dir });
const browser = await chromium.launch();
let failures = 0;
const sizes = [[1366, 768], [1024, 738]];
for (const [w, h] of sizes) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
  const page = await ctx.newPage();
  await page.addInitScript(() => { localStorage.setItem('app_system_palette', 'rgold'); localStorage.setItem('app_active_theme', 'dark'); });
  await page.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(4500);
  const m = await page.evaluate(() => {
    const fab = document.querySelector('[aria-label="فتح المستشار القضائي الذكي"]');
    const bar = document.querySelector('.app-bottombar');
    const strip = document.querySelector('.app-status-strip');
    const r = fab ? fab.getBoundingClientRect() : null;
    const b = bar ? bar.getBoundingClientRect() : null;
    const s = strip ? strip.getBoundingClientRect() : null;
    const barButtons = bar ? [...bar.querySelectorAll('button, a')].map((el) => el.getBoundingClientRect()) : [];
    const overlap = r ? barButtons.filter((bb) => !(r.right <= bb.left || r.left >= bb.right || r.bottom <= bb.top || r.top >= bb.bottom)).length : -1;
    return {
      fab: r ? { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) } : null,
      barTop: b ? Math.round(b.top) : null,
      stripTop: s ? Math.round(s.top) : null,
      overlapButtons: overlap,
      vw: window.innerWidth, vh: window.innerHeight,
    };
  });
  const gap = m.fab && m.barTop != null ? m.barTop - m.fab.bottom : null;
  const inside = m.fab ? (m.fab.left >= 0 && m.fab.right <= m.vw && m.fab.top >= 0 && m.fab.bottom <= m.vh) : false;
  const ok = Boolean(m.fab) && gap !== null && gap >= 8 && m.overlapButtons === 0 && inside;
  if (!ok) failures++;
  console.log(`FAB ${w}x${h} | fab=${JSON.stringify(m.fab)} barTop=${m.barTop} stripTop=${m.stripTop} gap=${gap} overlapButtons=${m.overlapButtons} inside=${inside} => ${ok ? 'OK' : 'FAIL'}`);
  await ctx.close();
}
console.log(`FAB_CLEAR_TOTAL failures=${failures}`);
await browser.close();
if (office.stop) await office.stop();
process.exit(failures === 0 ? 0 : 1);
