/**
 * بوابة منع رجوع البلور: كل عنصر فيه .app-card لازم يطلع backdropFilter
 * و-webkitBackdropFilter = 'none'. أي قيمة تانية = فشل البناء.
 *
 * السبب: المستخدم طلب إزالة البلور نهائيًا (24 ديسمبر). أي كلاس أو توحيد
 * أسطح مستقبلي (زي liquid-glass) ممكن يرجّعه من غير ما حد ياخد باله،
 * فالبوابة بتقيس الـcomputed style مش الكلاس نفسه.
 *
 * وشرط إضافي: لازم نلاقي بطاقات فعلًا — بوابة بتعدّي على صفر عناصر أسوأ
 * من مفيش بوابة (حصلت قبل كده في بوابة المجلدات).
 */
import fs from 'node:fs';
import { makeSeed, startSeededOffice, makeChecker } from './harness.mjs';
import { chromium } from 'playwright';

const seed = makeSeed({ role: 'general_manager', clients: [{ id: 'c1', name: 'موكل البلور', phone: '0100', branchId: 'main' }], cases: [], sessions: [] });
const dir = `/tmp/blurgate-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
const PORT = 4831;
const office = await startSeededOffice({ seed, port: PORT, dataDir: dir });
const browser = await chromium.launch();
const { check, state } = makeChecker();

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    window.electronAPI = { isElectron: true, platform: 'win32', edition: 'main', openGovWindow: async () => {}, getOfficeUiSecret: async () => '', getAppVersion: async () => ({ version: '1.0.2T' }), getPorts: async () => ({ hub: 0, ui: 0 }), p2p: { getDevices: async () => [] } };
  });
  await page.goto(`${office.base}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(9000);

  const read = () => page.evaluate(() => {
    const out = [];
    document.querySelectorAll('.app-card').forEach((el, i) => {
      const cs = getComputedStyle(el);
      out.push({
        i,
        cls: String(el.className).slice(0, 70),
        bf: cs.backdropFilter || '',
        wbf: cs.webkitBackdropFilter || '',
      });
    });
    return out;
  });

  // الرئيسية
  let cards = await read();
  check('٠ فيه بطاقات .app-card على الشاشة', cards.length > 0, `count=${cards.length}`);
  // ملاحظة مقاسة: كروم بيرجّع webkitBackdropFilter كسلسلة فاضية '' (الخاصية
  // موجودة لكن مش متعبّية). اعتبار '' مخالفة كان بيخلي البوابة تفشل على بطاقات
  // مفيهاش بلور أصلًا. المخالفة = قيمة غير فاضية وغير 'none'.
  const isBlur = (v) => Boolean(v) && v !== 'none';
  const bad = cards.filter((c) => isBlur(c.bf) || isBlur(c.wbf));
  check('١ الرئيسية: مفيش backdrop-filter على أي بطاقة', bad.length === 0,
    bad.length ? bad.slice(0, 5).map((c) => `${c.cls} bf=${c.bf} wbf=${c.wbf}`).join(' | ') : `checked=${cards.length}`);

  // شاشة الربط والمزامنة — فيها أكبر تجمّع بطاقات
  await page.locator('.app-bottombar button, .app-bottombar a').filter({ hasText: /^المزيد$/, exact: true }).first().click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(1200);
  await page.getByText('المستخدمون والمزامنة', { exact: true }).first().click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(2500);
  await page.locator('button, [role="tab"], a, div').filter({ hasText: /^الربط والمزامنة$/, exact: true }).last().click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(3000);
  cards = await read();
  check('٢ فيه بطاقات على شاشة الربط', cards.length > 0, `count=${cards.length}`);
  const bad2 = cards.filter((c) => isBlur(c.bf) || isBlur(c.wbf));
  check('٣ الربط والمزامنة: مفيش backdrop-filter على أي بطاقة', bad2.length === 0,
    bad2.length ? bad2.slice(0, 5).map((c) => `${c.cls} bf=${c.bf} wbf=${c.wbf}`).join(' | ') : `checked=${cards.length}`);

  // البار السفلي والشريط: مش .app-card بس برضه مطلوب منهم نفس الحاجة
  const bars = await page.evaluate(() => ['.app-bottombar', '.app-status-strip'].map((sel) => {
    const el = document.querySelector(sel);
    if (!el) return { sel, missing: true };
    const cs = getComputedStyle(el);
    return { sel, bf: cs.backdropFilter || '', wbf: cs.webkitBackdropFilter || '' };
  }));
  const barsMissing = bars.filter((b) => b.missing).map((b) => b.sel);
  check('٤ البار السفلي والشريط موجودين', barsMissing.length === 0, `missing=${barsMissing.join(',') || 'none'}`);
  const barsBad = bars.filter((b) => !b.missing && (isBlur(b.bf) || isBlur(b.wbf)));
  check('٥ البار السفلي والشريط: مفيش backdrop-filter', barsBad.length === 0,
    barsBad.length ? barsBad.map((b) => `${b.sel} bf=${b.bf} wbf=${b.wbf}`).join(' | ') : bars.map((b) => `${b.sel}=${b.bf}`).join(' '));
} finally {
  await browser.close();
  try { office.stop?.(); } catch { /* ignore */ }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(state.failures === 0 ? 'BLUR_GATE_OK cards=none-blur bars=none-blur' : `BLUR_GATE_FAILED ${state.failures}`);
process.exit(state.failures === 0 ? 0 : 1);
