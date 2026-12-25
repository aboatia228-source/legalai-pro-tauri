/**
 * بوابة «الأرضية مش تحت البار السفلي».
 *
 * ملاحظة على الأسماء: الطلب جا بأسماء .data-surface و.bottom-bar، والاتنين
 * مش موجودين في الـDOM بتاعنا. المقابل الحقيقي:
 *   .data-surface  → #app-main (حاوية التمرير)
 *   .bottom-bar    → .app-bottombar
 * البوابة بتقيس على المكافئ الحقيقي، وبترفض لو مش لاقية أي واحد فيهم (عشان
 * ما تعدّيش على الفاضي لو الأسماء اتغيّرت تاني).
 *
 * القياس: بنمرّر الحاوية لآخرها ٣ مرات (التمرير بيولّد صفوف جديدة)، وبعدين
 * بناخد أعمق عنصر ظاهر جوّاها ونقارن قاعه بقمّة البار.
 */
import fs from 'node:fs';
import { makeSeed, startSeededOffice, makeChecker } from './harness.mjs';
import { chromium } from 'playwright';

const clients = Array.from({ length: 40 }, (_, i) => ({ id: `c${i}`, name: `موكل ${i + 1}`, phone: `0100000${1000 + i}`, branchId: 'main', status: 'active' }));
const cases = Array.from({ length: 40 }, (_, i) => ({ id: `k${i}`, no: `${2000 + i}`, client: `موكل ${i + 1}`, court: 'أسيوط', caseType: 'مدني', status: 'متداولة', branchId: 'main', opponents: [{ name: `خصم ${i + 1}` }], version: 1 }));
const sessions = Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, caseId: `k${i}`, caseNo: `${2000 + i}`, client: `موكل ${i + 1}`, court: 'أسيوط', date: '2026-12-28', action: 'مرافعة', decision: 'حجز للحكم', branchId: 'main' }));
const seed = makeSeed({ role: 'general_manager', clients, cases, sessions });
const dir = `/tmp/surfacebar-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 4831, dataDir: dir });
const browser = await chromium.launch();
const { check, state } = makeChecker();
const SCREENS = ['الموكلون', 'القضايا', 'المالية', 'الرول'];
const SIZES = [[390, 844], [1280, 800]];

try {
  for (const [w, h] of SIZES) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      window.electronAPI = { isElectron: true, platform: 'win32', edition: 'main', openGovWindow: async () => {}, getOfficeUiSecret: async () => '', getAppVersion: async () => ({ version: '1.0.2T' }), getPorts: async () => ({ hub: 0, ui: 0 }), p2p: { getDevices: async () => [] } };
    });
    await page.goto(`${office.base}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(8000);
    for (const screen of SCREENS) {
      const nav = page.getByRole('button', { name: screen, exact: true }).first();
      const navOk = await nav.count().catch(() => 0) ? await nav.click({ timeout: 5000 }).then(() => true).catch(() => false) : false;
      await page.waitForTimeout(3000);
      const m = await page.evaluate(async () => {
        const surface = document.querySelector('#app-main');
        const bar = document.querySelector('.app-bottombar');
        if (!surface || !bar) return { missing: !surface ? '#app-main' : '.app-bottombar' };
        // كل السكرولرز، مش الأرضية بس: قايمة الموكلين والقضايا والرول جوّا
        // بطاقات ليها سكرولها الخاص، وآخر صف فيها بيتقص جوّاها مش في الأرضية.
        const scrollers = [surface, ...Array.from(surface.querySelectorAll('*')).filter((e) => {
          const s = getComputedStyle(e);
          return /(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 20;
        })];
        for (let round = 0; round < 3; round += 1) {
          for (const el of scrollers) el.scrollTop = el.scrollHeight;
          await new Promise((r) => setTimeout(r, 350));
        }
        const barRect = bar.getBoundingClientRect();
        let deepest = null;
        for (const el of surface.querySelectorAll('*')) {
          const r = el.getBoundingClientRect();
          if (r.height <= 0 || r.width <= 0) continue;
          if (el === bar || bar.contains(el)) continue;
          if (!deepest || r.bottom > deepest.bottom) deepest = { bottom: r.bottom, tag: el.tagName, cls: (el.className || '').toString().slice(0, 60) };
        }
        const surfaceRect = surface.getBoundingClientRect();
        const cs = getComputedStyle(bar);
        return {
          barTop: Math.round(barRect.top), barBottom: Math.round(barRect.bottom), barH: Math.round(barRect.height),
          surfaceBottom: Math.round(surfaceRect.bottom),
          deepest: deepest ? { bottom: Math.round(deepest.bottom), tag: deepest.tag, cls: deepest.cls } : null,
          padBottom: getComputedStyle(surface).paddingBottom,
          scrollerCount: scrollers.length,
          barBg: cs.backgroundColor, barBackdrop: cs.backdropFilter, barOpacity: cs.opacity,
          barCardAlpha: cs.getPropertyValue('--card-alpha').trim(),
          vh: window.innerHeight,
        };
      });
      const over = m.deepest ? Math.round(m.deepest.bottom - m.barTop) : 0;
      const barAlpha = (() => { const p = (m.barBg || '').match(/[\d.]+/g)?.map(Number) ?? []; return p.length >= 4 ? p[3] : 1; })();
      check(`[${w}x${h}] ${screen}: البار زجاجي بقيمة مستقلة (مش وارث --card-alpha)`,
        Math.abs(barAlpha - 0.72) <= 0.05 && m.barCardAlpha === '0.000',
        `barBg=${m.barBg} alpha=${barAlpha} cardAlpha_on_bar=${m.barCardAlpha}`);
      check(`[${w}x${h}] ${screen}: الحاوية بتنتهي عند البار (main.bottom <= bar.top+1)`,
        m.surfaceBottom <= m.barTop + 1, `surface.bottom=${m.surfaceBottom} bar.top=${m.barTop}`);
      check(`[${w}x${h}] ${screen}: آخر محتوى فوق البار`, !m.missing && over <= 0,
        m.missing ? `missing=${m.missing}` : `deepest.bottom=${m.deepest?.bottom} bar.top=${m.barTop} overlap=${over}px barH=${m.barH} pad=${m.padBottom} scrollers=${m.scrollerCount} barBg=${m.barBg} cardAlpha_on_bar=${m.barCardAlpha}`);
    }
    await ctx.close();
  }
} finally {
  await browser.close().catch(() => {});
  office.stop();
  console.log(state.failures === 0 ? 'SURFACE_BAR_OK' : `SURFACE_BAR_FAILED ${state.failures}`);
  process.exit(state.failures === 0 ? 0 : 1);
}
