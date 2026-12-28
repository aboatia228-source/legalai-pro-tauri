/**
 * بوابة البلور: بلور البطاقة لازم يساوي `--card-blur` اللي السلايدر بيكتبه على
 * `:root` — من غير أي حد أدنى مفروض.
 *
 * التاريخ: ٢٤ ديسمبر المستخدم طلب إزالة البلور خالص، فالبوابة كانت بتشترط
 * `backdrop-filter: none` على كل `.app-card`. القرار اتغيّر ٢٦ ديسمبر (المرجع
 * c3446f3: شفافية ٠٫١٠ + بلور ٤px من السلايدر)، وبعدها e407d21 فرض
 * `blur(max(var(--card-blur, 4px), 12px))` فقتل السلايدر وخلّى صورة الميزان
 * تطلع لطشة رمادية. البوابة اتحدّثت على العقد الحالي: البلور = التوكن بالظبط،
 * والافتراضي ٤px، والتوكن بيتحكم من ٠ لـ١٢px.
 *
 * السطر الختامي: BLUR_GATE_OK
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

const blurOf = (v) => {
  const m = String(v || '').match(/blur\(([\d.]+)px\)/);
  return m ? Number(m[1]) : 0;
};
// التوكن على :root قيمته «4px» مش «blur(4px)» — قراءة مختلفة عن computed style.
const pxOf = (v) => {
  const m = String(v || '').match(/([\d.]+)px/);
  return m ? Number(m[1]) : 0;
};

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
  const page = await ctx.newPage();
  await page.goto(`${office.base}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(8000);

  const read = () => page.evaluate(() => {
    const sel = '#app-main .app-card, #app-main .liquid-glass-card, #app-main .dash-kpi, #app-main .dash-card, #app-main .dash-panel';
    const cards = Array.from(document.querySelectorAll(sel)).filter((n) => n.getClientRects().length > 0);
    return {
      token: getComputedStyle(document.documentElement).getPropertyValue('--card-blur').trim(),
      cards: cards.map((el) => {
        const cs = getComputedStyle(el);
        return { cls: String(el.className).slice(0, 50), bf: cs.backdropFilter || '', wbf: cs.webkitBackdropFilter || '' };
      }),
    };
  });
  const setToken = async (v) => {
    await page.evaluate((val) => document.documentElement.style.setProperty('--card-blur', val), v);
    await page.waitForTimeout(400);
  };

  const first = await read();
  check('٠ فيه بطاقات على الشاشة', first.cards.length > 0, `count=${first.cards.length}`);
  check('١ الافتراضي ٤px (خفيف، مش ١٢)', pxOf(first.token) === 4, `token=${first.token}`);
  const offDefault = first.cards.filter((c) => blurOf(c.bf) !== pxOf(first.token) || (c.wbf && blurOf(c.wbf) !== pxOf(first.token)));
  check('٢ كل بطاقة بلورها = --card-blur (مفيش حد أدنى مفروض)', offDefault.length === 0,
    offDefault.length ? offDefault.slice(0, 4).map((c) => `${c.cls} bf=${c.bf} wbf=${c.wbf}`).join(' | ') : `checked=${first.cards.length}`);

  for (const v of ['0px', '12px', '4px']) {
    await setToken(v);
    const m = await read();
    const bad = m.cards.filter((c) => blurOf(c.bf) !== pxOf(v));
    check(`٣ السلايدر على ${v}: كل البطاقات ${pxOf(v)}px`, bad.length === 0 && pxOf(m.token) === pxOf(v),
      `token=${m.token} bad=${bad.length}${bad.length ? ' ' + bad.slice(0, 3).map((c) => c.bf).join(',') : ''}`);
  }

  // شاشة القضايا: نفس العقد مش على الرئيسية بس
  await page.evaluate(() => {
    const norm = (s) => String(s || '').replace(/\s+/g, '');
    const items = Array.from(document.querySelectorAll('.app-bottombar__item'));
    const hit = items.find((n) => norm(n.textContent).startsWith('القضايا') && n.getBoundingClientRect().width > 0);
    if (hit) hit.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await page.waitForTimeout(2000);
  const cases = await read();
  const badCases = cases.cards.filter((c) => blurOf(c.bf) !== pxOf(cases.token));
  check('٤ القضايا: البلور = التوكن على كل بطاقة', cases.cards.length > 0 && badCases.length === 0,
    `cards=${cases.cards.length} token=${cases.token} bad=${badCases.length}`);
} finally {
  await browser.close().catch(() => {});
  try { office.stop?.(); } catch { /* ignore */ }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  console.log(state.failures === 0 ? 'BLUR_GATE_OK cards=token-blur default=4px' : `BLUR_GATE_FAILED ${state.failures}`);
  process.exit(state.failures === 0 ? 0 : 1);
}
