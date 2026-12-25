/**
 * بوابة شفافية البطاقة: قيمة واحدة اسمها --card-alpha بنطاق 0..1، والبطاقة
 * (.app-card) بتعكسها في backgroundColor. بتتقاس ٣ نقاط: ٠ و٥٠ و١٠٠.
 *
 * ليه backgroundColor مش backgroundImage: الصورة المتدرّجة قيمتها بتضيع في
 * getComputedStyle، فالقراءة بترجع rgb(0 0 0 / 0) دايمًا وتبقى البوابة بتعدّي
 * على الفاضي. عشان كده التعبئة بقت background-color من نفس المتغيّر.
 *
 * وليه هامش ٠٫٠١ مش مقارنة نصية: المتصفح بيرجّع rgba(r, g, b, a) أو
 * rgb(r g b / a) حسب الصيغة، فمقارنة النص بتفشل من غير سبب.
 */
import fs from 'node:fs';
import { makeSeed, startSeededOffice, makeChecker } from './harness.mjs';
import { chromium } from 'playwright';

const seed = makeSeed({ role: 'general_manager', clients: [{ id: 'c1', name: 'موكل الشفافية', phone: '0100', branchId: 'main' }], cases: [], sessions: [] });
const dir = `/tmp/cardalpha-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 4823, dataDir: dir });
const browser = await chromium.launch();
const { check, state } = makeChecker();

const readAlpha = (bg) => {
  const parts = bg.match(/[\d.]+/g)?.map(Number) ?? [];
  return parts.length >= 4 ? parts[3] : 1;
};

try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    window.electronAPI = { isElectron: true, platform: 'win32', edition: 'main', openGovWindow: async () => {}, getOfficeUiSecret: async () => '', getAppVersion: async () => ({ version: '1.0.2T' }), getPorts: async () => ({ hub: 0, ui: 0 }), p2p: { getDevices: async () => [] } };
  });
  await page.goto(`${office.base}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(9000);

  const more = page.getByRole('button', { name: 'المزيد', exact: true }).first();
  if (await more.count().catch(() => 0)) { await more.click({ timeout: 5000 }).catch(() => {}); await page.waitForTimeout(1200); }
  const settings = page.getByRole('button', { name: 'إعدادات المستخدم', exact: true }).first();
  if (await settings.count().catch(() => 0)) { await settings.click({ timeout: 5000 }).catch(() => {}); await page.waitForTimeout(2500); }

  const slider = page.locator('input[type="range"]').first();
  const sliderCount = await slider.count().catch(() => 0);
  check('٠ السلايدر موجود في الإعدادات', sliderCount > 0, `count=${sliderCount}`);
  check('٠ب فيه بطاقة .app-card على الشاشة', (await page.locator('.app-card').count()) > 0, `count=${await page.locator('.app-card').count()}`);

  const setSlider = async (v) => {
    await slider.evaluate((el, val) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, String(val));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, v);
    await page.waitForTimeout(600);
  };

  for (const [level, expected] of [[0, 0], [0.5, 0.5], [1, 1]]) {
    await setSlider(level);
    const m = await page.evaluate(() => {
      const card = document.querySelector('.app-card');
      const glass = document.querySelector('.liquid-glass-card');
      const bg = card ? getComputedStyle(card).backgroundColor : '';
      const inline = card ? (card.getAttribute('style') || '') : '';
      return {
        rootAlpha: Number(getComputedStyle(document.documentElement).getPropertyValue('--card-alpha').trim()),
        bg,
        cardAlpha: (() => { const p = bg.match(/[\d.]+/g)?.map(Number) ?? []; return p.length >= 4 ? p[3] : 1; })(),
        inline,
        cls: card ? (card.className || '').toString().slice(0, 160) : '(no .app-card)',
        glassCls: glass ? (glass.className || '').toString().slice(0, 120) : '(no glass)',
        glassBg: glass ? getComputedStyle(glass).backgroundColor : '',
        ancestors: (() => {
          const out = [];
          let el = card ? card.parentElement : null;
          // الوقوف عند أرضية التطبيق (.app-zoom-root): دي الخلفية نفسها اللي
          // المفروض تبان من ورا البطاقة، مش حاوية وسيطة واخدة لون مصمت.
          while (el && el !== document.body && !el.classList.contains('app-zoom-root')) {
            const cs = getComputedStyle(el);
            const a = (() => { const p = (cs.backgroundColor || '').match(/[\d.]+/g)?.map(Number) ?? []; return p.length >= 4 ? p[3] : 1; })();
            if (a > 0.001 || (cs.backgroundImage && cs.backgroundImage !== 'none')) out.push({ cls: (el.className || '').toString().slice(0, 40), bg: cs.backgroundColor, img: cs.backgroundImage.slice(0, 30) });
            el = el.parentElement;
          }
          return out;
        })(),
        shadow: card ? getComputedStyle(card).boxShadow : '',
        bgImage: card ? getComputedStyle(card).backgroundImage : '',
        surfaceRgb: (() => { const d = document.createElement('div'); d.style.backgroundColor = 'var(--app-surface, #ffffff)'; document.body.appendChild(d); const c = getComputedStyle(d).backgroundColor; d.remove(); const p = c.match(/[\d.]+/g)?.map(Number) ?? []; return p.slice(0, 3); })(),
      };
    });
    const okValue = Math.abs(m.rootAlpha - expected) <= 0.01;
    const okCard = Math.abs(m.cardAlpha - m.rootAlpha) <= 0.01;
    check(`١ عند ${Math.round(level * 100)}٪: --card-alpha=${expected} والبطاقة بتعكسها`, okValue && okCard,
      `root=${m.rootAlpha} card=${m.cardAlpha} bg=${m.bg} cls=${m.cls} glassBg=${m.glassBg}`);
    // المتصفح بيرجّع أحيانًا color(srgb 0..1) وأحيانًا rgb(0..255) — بنوحّد
    // للمقياس 0..255 قبل المقارنة، وإلا البوابة تفشل على اختلاف صيغة.
    const norm = (arr) => (arr.length === 3 && arr.every((v) => v <= 1.0001) ? arr.map((v) => Math.round(v * 255)) : arr.map((v) => Math.round(v)));
    const cardRgb = norm((m.bg.match(/[\d.]+/g)?.map(Number) ?? []).slice(0, 3));
    const surf = norm(m.surfaceRgb);
    // عند alpha = 0 المتصفح بيرجّع أسود شفاف (0,0,0,0) والقناة RGB بتضيع —
    // مفيش لون يتقارن، والبند بيتخطى هناك بس.
    const rgbMatch = m.cardAlpha <= 0.001 || (cardRgb.length === 3 && surf.length === 3 && cardRgb.every((v, i) => Math.abs(v - surf[i]) <= 3));
    if (level === 0) {
      check('٤ عند 0٪: مفيش ظل ولا تدرّج على البطاقة', m.shadow === 'none' && m.bgImage === 'none', `shadow=${m.shadow.slice(0, 40)} img=${m.bgImage.slice(0, 40)}`);
      check('٥ عند 0٪: كل الحاويات الوسيطة شفافة', m.ancestors.length === 0, `opaque_ancestors=${JSON.stringify(m.ancestors).slice(0, 260)}`);
    }
    check(`٣ عند ${Math.round(level * 100)}٪: أساس لون البطاقة = سطح الثيم (مش أبيض ثابت)`, rgbMatch,
      `card_rgb=${JSON.stringify(cardRgb)} surface_rgb=${JSON.stringify(surf)}`);
    check(`٢ عند ${Math.round(level * 100)}٪: مفيش inline style شفافية على البطاقة`, !/background|opacity|--card-alpha/i.test(m.inline),
      `inline=${JSON.stringify(m.inline.slice(0, 80))}`);
  }
} finally {
  await browser.close().catch(() => {});
  office.stop();
  console.log(state.failures === 0 ? 'CARD_ALPHA_OK' : `CARD_ALPHA_FAILED ${state.failures}`);
  process.exit(state.failures === 0 ? 0 : 1);
}
