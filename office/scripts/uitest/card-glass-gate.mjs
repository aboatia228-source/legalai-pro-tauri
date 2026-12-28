/**
 * بوابة زجاج البطاقات: السلايدران في الإعدادات لازم يتحكموا في البطاقات فعلًا.
 *
 * اللي اتكسر قبل كده (شكوى المستخدم ٢٨ ديسمبر): الشفافية كانت مثبّتة ٧٢٪ في CSS
 * والبلور مفروض عليه حد أدنى ١٢px بـ`max(var(--card-blur, 4px), 12px)`، فالسلايدران
 * كانوا ميتين. البوابة دي بتحرّك السلايدرين من الواجهة نفسها وتقرا
 * `getComputedStyle` للبطاقة في كل حالة، وتتأكد إن القيمة بتتحفظ بعد إعادة التحميل.
 *
 * السطر الختامي: CARD_GLASS_OK
 */
import fs from 'node:fs';
import { makeSeed, startSeededOffice, makeChecker } from './harness.mjs';
import { chromium } from 'playwright';

const clients = Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, name: `موكل ${i + 1}`, phone: `0100000${1000 + i}`, status: 'active', branchId: 'main' }));
const cases = Array.from({ length: 6 }, (_, i) => ({ id: `k${i}`, no: `قضية ${i + 1}`, client: `موكل ${i + 1}`, court: 'محكمة أسيوط', status: 'متداولة', branchId: 'main' }));
const seed = makeSeed({ role: 'general_manager', clients, cases, sessions: [] });
const dir = `/tmp/cardglass-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
const PORT = 4741;
const office = await startSeededOffice({ seed, port: PORT, dataDir: dir });
const browser = await chromium.launch();
const { check, state } = makeChecker();

const alphaOf = (bg) => {
  const nums = (String(bg).match(/[\d.]+/g) || []).map(Number);
  if (/^color\(/.test(String(bg))) {
    // color(srgb r g b / a) — القنوات 0..1
    return nums.length >= 4 ? nums[3] : 1;
  }
  return nums.length >= 4 ? nums[3] : 1;
};
const blurOf = (bf) => {
  const m = String(bf || '').match(/blur\(([\d.]+)px\)/);
  return m ? Number(m[1]) : 0;
};

const MEASURE = () => {
  const sel = '#app-main .app-card, #app-main .liquid-glass-card, #app-main .dash-kpi, #app-main .dash-card, #app-main .dash-panel';
  const card = Array.from(document.querySelectorAll(sel)).find((n) => n.getClientRects().length > 0);
  const root = getComputedStyle(document.documentElement);
  return {
    cards: document.querySelectorAll(sel).length,
    bg: card ? getComputedStyle(card).backgroundColor : '',
    bf: card ? (getComputedStyle(card).backdropFilter || '') : '',
    wbf: card ? (getComputedStyle(card).webkitBackdropFilter || '') : '',
    tokenAlpha: root.getPropertyValue('--card-alpha').trim(),
    tokenBlur: root.getPropertyValue('--card-blur').trim(),
    cls: card ? String(card.className).slice(0, 60) : '(none)',
  };
};

const clickLabel = async (page, label) => {
  const ok = await page.evaluate((name) => {
    const norm = (s) => String(s || '').replace(/\s+/g, '');
    const nodes = Array.from(document.querySelectorAll('button, a, .app-bottombar__item, .mobile-bottomnav .nav-item, [role="button"]'));
    const hit = nodes.find((n) => norm(n.textContent) === norm(name) && n.getBoundingClientRect().width > 0);
    if (!hit) return false;
    hit.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    return true;
  }, label);
  await page.waitForTimeout(1400);
  return ok;
};

const openSettings = async (page) => {
  await clickLabel(page, 'المزيد');
  await clickLabel(page, 'إعدادات المستخدم');
  await page.waitForTimeout(1200);
};

const goScreen = async (page, name) => {
  await page.evaluate((label) => {
    const norm = (s) => String(s || '').replace(/\s+/g, '');
    const items = Array.from(document.querySelectorAll('.app-bottombar__item, .mobile-bottomnav .nav-item'));
    const hit = items.find((n) => norm(n.textContent).startsWith(norm(label)) && n.getBoundingClientRect().width > 0);
    if (hit) hit.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  }, name);
  await page.waitForTimeout(1600);
};

const setRange = async (locator, value) => {
  await locator.evaluate((el, val) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, String(val));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
  await new Promise((r) => setTimeout(r, 700));
};

try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
  const page = await ctx.newPage();
  await page.goto(`${office.base}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(7000);

  const def = await page.evaluate(MEASURE);
  check('٠ الافتراضي: --card-alpha = 0.10 (المرجع c3446f3)', Math.abs(Number(def.tokenAlpha) - 0.1) <= 0.005, `token=${def.tokenAlpha}`);
  check('٠ب الافتراضي: --card-blur = 4px (خفيف، مش 12)', Math.abs(Number(parseFloat(def.tokenBlur)) - 4) <= 0.01, `token=${def.tokenBlur}`);
  check('٠ج الافتراضي: البطاقة ٠٫١ والبلور ٤px', Math.abs(alphaOf(def.bg) - 0.1) <= 0.01 && blurOf(def.bf) === 4, `bg=${def.bg} bf=${def.bf}`);

  await openSettings(page);
  const alphaSlider = page.locator('input[type="range"][aria-label="شفافية البطاقات"]');
  const blurSlider = page.locator('input[type="range"][aria-label="بلور البطاقات والقوايم"]');
  check('١ السلايدران موجودين في الإعدادات', (await alphaSlider.count()) === 1 && (await blurSlider.count()) === 1,
    `alpha=${await alphaSlider.count()} blur=${await blurSlider.count()}`);

  const STATES = [
    { alpha: 0.05, blur: 0, tag: 'أخف' },
    { alpha: 0.1, blur: 4, tag: 'افتراضي' },
    { alpha: 0.7, blur: 12, tag: 'أقصى' },
  ];
  for (const s of STATES) {
    await setRange(alphaSlider, s.alpha);
    await setRange(blurSlider, s.blur);
    const m = await page.evaluate(MEASURE);
    check(`٢ (${s.tag}) سلايدر ${Math.round(s.alpha * 100)}٪: البطاقة خلفيتها ${s.alpha}`,
      Math.abs(alphaOf(m.bg) - s.alpha) <= 0.01 && Math.abs(Number(m.tokenAlpha) - s.alpha) <= 0.005,
      `card_alpha=${alphaOf(m.bg)} token=${m.tokenAlpha} bg=${m.bg} cls=${m.cls}`);
    check(`٣ (${s.tag}) سلايدر ${s.blur}px: بلور البطاقة ${s.blur}px`,
      blurOf(m.bf) === s.blur && Math.abs(parseFloat(m.tokenBlur) - s.blur) <= 0.01,
      `card_blur=${blurOf(m.bf)} token=${m.tokenBlur} bf=${m.bf} wbf=${m.wbf}`);

    // نفس القيمة على شاشة القضايا — مش على شاشة الإعدادات بس
    await goScreen(page, 'القضايا');
    const onCases = await page.evaluate(MEASURE);
    check(`٤ (${s.tag}) القضايا: نفس الشفافية والبلور`, Math.abs(alphaOf(onCases.bg) - s.alpha) <= 0.01 && blurOf(onCases.bf) === s.blur,
      `cards=${onCases.cards} bg=${onCases.bg} bf=${onCases.bf}`);
    await goScreen(page, 'الرئيسية');
    const onHome = await page.evaluate(MEASURE);
    check(`٥ (${s.tag}) الرئيسية: نفس الشفافية والبلور`, Math.abs(alphaOf(onHome.bg) - s.alpha) <= 0.01 && blurOf(onHome.bf) === s.blur,
      `cards=${onHome.cards} bg=${onHome.bg} bf=${onHome.bf}`);
    await openSettings(page);
  }

  // الحفظ: القيمة الأخيرة (100٪ / 12px) لازم تفضل بعد إعادة تحميل الصفحة
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(8000);
  const afterReload = await page.evaluate(MEASURE);
  check('٦ بعد إعادة التحميل: الشفافية والبلور محفوظين (٧٠٪ / 12px)',
    Math.abs(alphaOf(afterReload.bg) - 0.7) <= 0.01 && blurOf(afterReload.bf) === 12,
    `bg=${afterReload.bg} bf=${afterReload.bf} token=${afterReload.tokenAlpha}/${afterReload.tokenBlur}`);

  // التليفون: نفس التوكنز، والبلور مش مفروض عليه ١٢px لما السلايدر على ٠
  try {
  const phoneCtx = await browser.newContext({ viewport: { width: 430, height: 932 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
  const phone = await phoneCtx.newPage();
  await phone.goto(`${office.base}/`, { waitUntil: 'domcontentloaded' });
  await phone.waitForTimeout(7000);
  await openSettings(phone);
  const pAlpha = phone.locator('input[type="range"][aria-label="شفافية البطاقات"]');
  const pBlur = phone.locator('input[type="range"][aria-label="بلور البطاقات والقوايم"]');
  await setRange(pAlpha, 0.1);
  await setRange(pBlur, 0);
  await goScreen(phone, 'القضايا');
  const onPhone = await phone.evaluate(MEASURE);
  check('٧ التليفون 430×932: سلايدر البلور على ٠ = مفيش بلور خالص (مفيش حد أدنى ١٢px)',
    blurOf(onPhone.bf) === 0 && Math.abs(alphaOf(onPhone.bg) - 0.1) <= 0.01,
    `cards=${onPhone.cards} bg=${onPhone.bg} bf=${onPhone.bf}`);
  await phoneCtx.close().catch(() => {});
  } catch (err) {
    check('٧ التليفون 430×932: الفحص نفسه اشتغل', false, String(err && err.message ? err.message : err).slice(0, 200));
  }
} finally {
  await browser.close().catch(() => {});
  try { office.stop?.(); } catch { /* ignore */ }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  console.log(state.failures === 0 ? 'CARD_GLASS_OK sliders=live persist=yes' : `CARD_GLASS_FAILED ${state.failures}`);
  process.exit(state.failures === 0 ? 0 : 1);
}
