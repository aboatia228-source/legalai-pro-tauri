/**
 * بوابة شفافية البطاقة: سلايدر «شفافية البطاقات» في الإعدادات لازم يتحكم في
 * البطاقة فعلًا، والبطاقة بتعكس القيمة في `backgroundColor`.
 *
 * العقد الحالي (المرجع c3446f3، ٢٦ ديسمبر): خلفية البطاقة
 * `rgba(15, 23, 42, var(--card-alpha, 0.1))` — أساس اللون هو سطح الكارت المعتمد
 * (#0f172a) مش أبيض ثابت ومش `--app-surface` (ده لون بلِت الثيم #1b2d47).
 * السلايدر بيقف على ٠٫٠٥ (مش صفر)، فالفحص بياخد حدود السلايدر نفسه من الواجهة
 * بدل ما يفترض إنه يوصل لصفر. الحلقة الداخلية `inset 0 0 0 1px` جزء من مادة
 * الكارت المعتمدة، مش ظل بيتشال عند الشفافية.
 *
 * ليه backgroundColor مش backgroundImage: الصورة المتدرّجة قيمتها بتضيع في
 * getComputedStyle، فالقراءة ترجع rgb(0 0 0 / 0) دايمًا وتبقى البوابة بتعدّي
 * على الفاضي.
 *
 * السطر الختامي: CARD_ALPHA_OK
 */
import fs from 'node:fs';
import { makeSeed, startSeededOffice, makeChecker } from './harness.mjs';
import { chromium } from 'playwright';

const CARD_RGB = [15, 23, 42]; // سطح الكارت المعتمد في c3446f3

const seed = makeSeed({ role: 'general_manager', clients: [{ id: 'c1', name: 'موكل الشفافية', phone: '0100', branchId: 'main' }], cases: [], sessions: [] });
const dir = `/tmp/cardalpha-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 4823, dataDir: dir });
const browser = await chromium.launch();
const { check, state } = makeChecker();

const numsOf = (v) => (String(v || '').match(/[\d.]+/g) || []).map(Number);
const alphaOf = (bg) => {
  const n = numsOf(bg);
  return n.length >= 4 ? n[3] : 1;
};
const rgbOf = (bg) => {
  const n = numsOf(bg);
  return n.slice(0, 3).map((v) => (v <= 1.0001 ? Math.round(v * 255) : Math.round(v)));
};

try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
  const page = await ctx.newPage();
  await page.goto(`${office.base}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(8000);

  const clickLabel = async (label) => {
    await page.evaluate((name) => {
      const norm = (s) => String(s || '').replace(/\s+/g, '');
      const nodes = Array.from(document.querySelectorAll('button, a, .app-bottombar__item, .mobile-bottomnav .nav-item, [role="button"]'));
      const hit = nodes.find((n) => norm(n.textContent) === norm(name) && n.getBoundingClientRect().width > 0);
      if (hit) hit.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    }, label);
    await page.waitForTimeout(1400);
  };
  await clickLabel('المزيد');
  await clickLabel('إعدادات المستخدم');
  await page.waitForTimeout(1500);

  const slider = page.locator('input[type="range"][aria-label="شفافية البطاقات"]');
  const count = await slider.count().catch(() => 0);
  check('٠ سلايدر الشفافية موجود في الإعدادات', count === 1, `count=${count}`);
  check('٠ب فيه بطاقة .app-card على الشاشة', (await page.locator('.app-card').count()) > 0, `count=${await page.locator('.app-card').count()}`);

  const range = await slider.evaluate((el) => ({ min: Number(el.min), max: Number(el.max), step: Number(el.step) })).catch(() => ({ min: 0.05, max: 1, step: 0.05 }));
  const points = [range.min, Math.round(((range.min + range.max) / 2) * 100) / 100, range.max];

  // السلايدر بيتقرّب لأقرب خطوة (٠٫٠٥)، فبنقرا القيمة اللي وقف عليها فعلًا
  // ونقارن بيها — مش بالقيمة اللي طلبناها.
  const setSlider = async (v) => {
    const landed = await slider.evaluate((el, val) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, String(val));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return Number(el.value);
    }, v);
    await page.waitForTimeout(700);
    return landed;
  };

  const read = () => page.evaluate(() => {
    const card = document.querySelector('.app-card');
    const cs = card ? getComputedStyle(card) : null;
    return {
      rootAlpha: Number(getComputedStyle(document.documentElement).getPropertyValue('--card-alpha').trim()),
      bg: cs ? cs.backgroundColor : '',
      img: cs ? cs.backgroundImage : '',
      shadow: cs ? cs.boxShadow : '',
      inline: card ? (card.getAttribute('style') || '') : '',
    };
  });

  for (const requested of points) {
    const point = await setSlider(requested);
    const m = await read();
    check(`١ عند ${Math.round(point * 100)}٪: --card-alpha والبطاقة الاتنين = ${point}`,
      Math.abs(m.rootAlpha - point) <= 0.011 && Math.abs(alphaOf(m.bg) - point) <= 0.011,
      `root=${m.rootAlpha} card=${alphaOf(m.bg)} bg=${m.bg}`);
    check(`٢ عند ${Math.round(point * 100)}٪: مفيش inline style شفافية على البطاقة`,
      !/background|opacity|--card-alpha/i.test(m.inline), `inline=${JSON.stringify(m.inline.slice(0, 80))}`);
    check(`٣ عند ${Math.round(point * 100)}٪: مفيش background-image على البطاقة (الشفافية من backgroundColor)`,
      m.img === 'none', `img=${m.img.slice(0, 40)}`);
    const rgb = rgbOf(m.bg);
    const rgbOk = alphaOf(m.bg) <= 0.001 || (rgb.length === 3 && rgb.every((v, i) => Math.abs(v - CARD_RGB[i]) <= 3));
    check(`٤ عند ${Math.round(point * 100)}٪: أساس اللون #0f172a (مش أبيض ثابت ومش سطح البلِت)`, rgbOk,
      `card_rgb=${JSON.stringify(rgb)} expected=${JSON.stringify(CARD_RGB)}`);
    check(`٥ عند ${Math.round(point * 100)}٪: حلقة الكارت المعتمدة موجودة (inset 1px)`,
      /inset/.test(m.shadow), `shadow=${m.shadow.slice(0, 60)}`);
  }
} finally {
  await browser.close().catch(() => {});
  try { office.stop?.(); } catch { /* ignore */ }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  console.log(state.failures === 0 ? 'CARD_ALPHA_OK slider=live base=0f172a' : `CARD_ALPHA_FAILED ${state.failures}`);
  process.exit(state.failures === 0 ? 0 : 1);
}
