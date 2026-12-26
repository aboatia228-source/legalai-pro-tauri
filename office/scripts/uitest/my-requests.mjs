/** بوابة «طلباتي»: الشاشة بتشتغل ببيانات حقيقية من مكتبة الصيغ + الصلاحيات.
 *
 * بتقيس: التحميل، البحث، تصفية التصنيف، فتح قالب، تعبئة حقل، الحفظ،
 * سجل الإصدارات، ومنع الدور غير المصرح. وأي فشل بيطلع بكود خروج 1.
 */
import { makeSeed, openApp, startSeededOffice } from './harness.mjs';
import fs from 'node:fs';

const SHOTS = process.env.MR_SHOTS_DIR || process.cwd();
const dir = `/tmp/mr-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed: makeSeed({ role: 'general_manager' }), port: 4700 + Math.floor(Math.random() * 90), dataDir: dir });
// جهاز المكتب بيعرّف نفسه بالسر المحلي، وإلا التطبيق بيفتح شاشة دخول الأجهزة.
process.env.__LEGALAI_UI_SECRET = office.officeUiSecret;

let failures = 0;
const check = (name, ok, extra = '') => {
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
};

// ── ١) الشاشة والدور المصرح ─────────────────────────────────────────────
const { browser, page } = await openApp(office.base, { viewport: { width: 1366, height: 768 } });
await page.waitForTimeout(4500);
const aiTab = page.getByRole('button', { name: 'الذكاء القضائي', exact: true }).first();
if (await aiTab.count()) await aiTab.click().catch(() => {});
await page.waitForTimeout(2500);
const modeBtn = await page.$('[data-workspace-mode="requests"]');
check('زرار «طلباتي» موجود جوه الذكاء القضائي', Boolean(modeBtn));
if (modeBtn) {
  await modeBtn.click();
  await page.waitForTimeout(3500);
}
const cards = await page.$$('[data-mr-template]');
check('القوالب اتحمّلت من المكتبة الحقيقية', cards.length >= 40, `cards=${cards.length}`);

// ── ٢) البحث ───────────────────────────────────────────────────────────
await page.fill('[data-mr-search="1"]', 'إيجار');
await page.waitForTimeout(800);
const afterSearch = await page.$$('[data-mr-template]');
check('البحث بيقلّل النتائج', afterSearch.length > 0 && afterSearch.length < cards.length, `before=${cards.length} after=${afterSearch.length}`);

await page.fill('[data-mr-search="1"]', '');
await page.waitForTimeout(600);

// ── ٣) تصفية التصنيف ───────────────────────────────────────────────────
const catBtn = await page.$('[data-mr-cat="مدني"]');
check('شرائح التصنيف موجودة', Boolean(catBtn));
if (catBtn) {
  await catBtn.click();
  await page.waitForTimeout(900);
  const filtered = await page.$$('[data-mr-template]');
  check('تصفية «مدني» بترجّع نتائج', filtered.length > 0, `count=${filtered.length}`);
  await catBtn.click();
  await page.waitForTimeout(700);
}

// ── ٤) فتح قالب وتعبئة حقل ─────────────────────────────────────────────
const first = await page.$('[data-mr-template]');
await first.click();
await page.waitForTimeout(1500);
const fieldInputs = await page.$$('[data-mr-field]');
check('القالب فتح وفيه حقول', fieldInputs.length > 0, `fields=${fieldInputs.length}`);
if (fieldInputs.length > 0) {
  await fieldInputs[0].fill('محمد عطية');
  await page.waitForTimeout(900);
  const preview = await page.textContent('[data-mr-preview="1"]');
  check('القيمة ظهرت في المعاينة', (preview || '').includes('محمد عطية'));
  check('المعاينة فيها ترويسة المكتب', (preview || '').includes('مكتب') || (preview || '').includes('المحامي'));
}

// ── ٥) الحفظ وسجل الإصدارات ────────────────────────────────────────────
await page.click('[data-mr-save="1"]');
await page.waitForTimeout(1200);
await page.click('[data-mr-tab="drafts"]');
await page.waitForTimeout(1000);
const drafts = await page.$$('[data-mr-draft]');
check('المسودة اتحفظت وظهرت في «مسوداتي»', drafts.length === 1, `drafts=${drafts.length}`);
if (drafts.length === 1) {
  await drafts[0].click();
  await page.waitForTimeout(1200);
  await page.click('[data-mr-save="1"]');
  await page.waitForTimeout(1000);
  const versionsBtn = await page.$('[data-mr-versions="1"]');
  check('زرار الإصدارات موجود بعد الحفظ التاني', Boolean(versionsBtn));
  if (versionsBtn) {
    await versionsBtn.click();
    await page.waitForTimeout(700);
    const rows = await page.$$('[data-mr-versionlist="1"] button');
    check('سجل الإصدارات فيه نسختين', rows.length === 2, `versions=${rows.length}`);
  }
}

await page.evaluate(() => { document.getElementById('app-main')?.scrollTo({ top: 0 }); window.scrollTo(0, 0); });
await page.waitForTimeout(600);
await page.screenshot({ path: `${SHOTS}/mr-editor.png` });
await page.click('[data-mr-tab="templates"]');
await page.waitForTimeout(900);
await page.screenshot({ path: `${SHOTS}/mr-templates.png` });
await page.click('[data-mr-tab="drafts"]');
await page.waitForTimeout(700);
await page.screenshot({ path: `${SHOTS}/mr-drafts.png` });


// ── ٧) آخر كارت بيعلى الشريط السفلي (نفس قياس bar-clear) ────────────────
await page.click('[data-mr-tab="templates"]');
await page.waitForTimeout(800);
await page.evaluate(() => {
  const main = document.getElementById('app-main');
  if (main) main.scrollTop = main.scrollHeight;
  window.scrollTo(0, document.body.scrollHeight);
});
await page.waitForTimeout(1200);
const clearance = await page.evaluate(() => {
  const bar = document.querySelector('.app-bottombar');
  const cards = [...document.querySelectorAll('[data-mr-template]')].map((el) => el.getBoundingClientRect());
  const last = cards.filter((r) => r.height > 0).sort((a, b) => b.bottom - a.bottom)[0];
  return { barTop: bar ? Math.round(bar.getBoundingClientRect().top) : null, lastBottom: last ? Math.round(last.bottom) : null };
});
check(
  'آخر كارت فوق الشريط السفلي',
  clearance.lastBottom !== null && clearance.barTop !== null && clearance.lastBottom <= clearance.barTop,
  JSON.stringify(clearance),
);
await page.screenshot({ path: `${SHOTS}/mr-templates-bottom.png` });

// ── ٨) المعاينة: الصفحة كاملة بسكرول داخلي ──────────────────────────────
const firstCard = await page.$('[data-mr-template]');
if (firstCard) {
  await firstCard.click();
  await page.waitForTimeout(1500);
  const previewInfo = await page.evaluate(() => {
    const scroll = document.querySelector('[data-mr-preview-scroll="1"]');
    const pageEl = document.querySelector('[data-mr-preview="1"]');
    if (!scroll || !pageEl) return null;
    // المقاس المرسوم بيتأثر بـ--ui-zoom، فبنقيس الطول المنطقي (computed) مش الـrect.
    return {
      scrollH: scroll.scrollHeight,
      clientH: scroll.clientHeight,
      pageMinH: getComputedStyle(pageEl).minHeight,
      canScroll: scroll.scrollHeight > scroll.clientHeight + 4,
    };
  });
  check(
    'المعاينة صفحة A4 كاملة بسكرول داخلي',
    Boolean(previewInfo) && previewInfo.pageMinH === '1123px' && previewInfo.canScroll,
    JSON.stringify(previewInfo),
  );
  await page.evaluate(() => { const s = document.querySelector('[data-mr-preview-scroll="1"]'); if (s) s.scrollTop = 0; });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/mr-preview-top.png` });
  await page.evaluate(() => { const s = document.querySelector('[data-mr-preview-scroll="1"]'); if (s) s.scrollTop = s.scrollHeight; });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/mr-preview-bottom.png` });
}

// ── ٩) المحرر: شريط الأدوات والحقول فوق الشريط السفلي بعد السكرول لآخر الشاشة ──
await page.evaluate(() => { const m = document.getElementById('app-main'); if (m) m.scrollTop = m.scrollHeight; });
await page.waitForTimeout(1000);
const editorClear = await page.evaluate(() => {
  const bar = document.querySelector('.app-bottombar');
  const save = document.querySelector('[data-mr-save="1"]');
  const toolbar = save ? save.parentElement : null;
  const fields = document.querySelector('[data-mr-fields="1"]');
  return {
    barTop: bar ? Math.round(bar.getBoundingClientRect().top) : null,
    toolbarBottom: toolbar ? Math.round(toolbar.getBoundingClientRect().bottom) : null,
    fieldsBottom: fields ? Math.round(fields.getBoundingClientRect().bottom) : null,
  };
});
check(
  'شريط أدوات المحرر فوق الشريط السفلي',
  editorClear.toolbarBottom !== null && editorClear.barTop !== null && editorClear.toolbarBottom <= editorClear.barTop,
  JSON.stringify(editorClear),
);
await page.screenshot({ path: `${SHOTS}/mr-editor-bottom.png` });

// ── ١٠) عنصر الشريط «طلباتي» بيفتح الشاشة + المكتبة كلها (٤٨١) قابلة للوصول ──
const TOTAL_EXPECTED = 481; // ٤٧١ مكتبة الصيغ + ١٠ قوالب بشكل المكتب
const CIVIL_EXPECTED = 178; // تصنيف «مدني» في المكتبة (١٧٧) + قالب مكتب واحد

async function clickNavRequests(p) {
  const direct = await p.$('.app-bottombar button:has-text("طلباتي")');
  if (direct) { await direct.click(); return 'bar'; }
  const more = await p.$('.app-bottombar button:has-text("المزيد")');
  if (more) {
    await more.click();
    await p.waitForTimeout(900);
    const inSheet = p.locator('[role="dialog"] button', { hasText: 'طلباتي', exact: true }).first();
    if (await inSheet.count()) {
      await inSheet.click();
      await p.waitForTimeout(1200);
      return 'more-sheet';
    }
  }
  return 'none';
}

const navPath = await clickNavRequests(page);
await page.waitForTimeout(2000);
const navOpened = await page.evaluate(() => Boolean(document.querySelector('[data-my-requests="1"]')));
check('عنصر «طلباتي» في الشريط بيفتح الشاشة', navOpened, `via=${navPath}`);
// الرجوع للشاشة بيرجّع آخر حالة كانت مفتوحة (محرر/مسودات)، مش قايمة القوالب.
// عشان الفحوصات الجاية عن المكتبة نفسها، بنفتح تبويب «القوالب» صراحةً.
if (!(await page.$('[data-mr-count="1"]'))) {
  const templatesTab = page.getByRole('button', { name: 'القوالب', exact: true }).first();
  if (await templatesTab.count()) { await templatesTab.click().catch(() => {}); }
  for (let i = 0; i < 40; i += 1) {
    if (await page.$('[data-mr-count="1"]')) break;
    await page.waitForTimeout(250);
  }
}
const backOnTemplates = Boolean(await page.$('[data-mr-count="1"]'));
check('الرجوع للشاشة بيفتح قايمة القوالب بالعدّاد', backOnTemplates, backOnTemplates ? '' : 'مفيش عدّاد بعد ١٠ ثواني');

const counterText = async () =>
  page.evaluate(() => (document.querySelector('[data-mr-count="1"]')?.textContent || '').replace(/\s+/g, ' ').trim());
const firstCounter = await counterText();
check(
  'العدّاد بيقول ٦٠ من ٤٨١',
  /بيبان\s*60\s*من\s*481/.test(firstCounter),
  firstCounter || '(مفيش عدّاد)',
);

const idsOf = async () => page.$$eval('[data-mr-template]', (els) => els.map((e) => e.getAttribute('data-mr-template')));
const pageOne = await idsOf();
let clicks = 0;
let allIds = new Set(pageOne);
while (clicks < 20) {
  const more = await page.$('[data-mr-more="1"]');
  if (!more) break;
  await more.click();
  await page.waitForTimeout(700);
  clicks += 1;
  for (const id of await idsOf()) allIds.add(id);
}
const afterMore = await idsOf();
const newOnMore = afterMore.filter((id) => !pageOne.includes(id));
check('«المزيد» بيكشف عناصر مش في الصفحة الأولى', newOnMore.length > 0, `new=${newOnMore.length}`);
check(
  `كل المكتبة قابلة للوصول (${TOTAL_EXPECTED})`,
  allIds.size === TOTAL_EXPECTED,
  `reachable=${allIds.size} pages=${clicks + 1}`,
);
const lastCounter = await counterText();
check('العدّاد بعد «المزيد» بيقول ٤٨١ من ٤٨١', /بيبان\s*481\s*من\s*481/.test(lastCounter), lastCounter);

// البحث لازم يشتغل على المكتبة كلها، مش على أول ٦٠: ندوّر على عنوان آخر قالب
const lastId = afterMore[afterMore.length - 1];
const lastTitle = await page.$eval(`[data-mr-template="${lastId}"]`, (el) => {
  const lines = el.innerText.split('\n').map((t) => t.trim()).filter(Boolean);
  // السطر الأول شرِيحة التصنيف، والتاني عنوان القالب.
  return lines.length > 1 ? lines[1] : lines[0] || '';
});
const probe = lastTitle.replace(/\s+/g, ' ').trim().slice(0, 18);
await page.fill('[data-mr-search="1"]', probe);
await page.waitForTimeout(1000);
const foundLast = await idsOf();
check(
  'البحث بيوصل لقالب برّه أول ٦٠',
  foundLast.includes(lastId),
  `probe="${probe}" hits=${foundLast.length}`,
);

// تصنيف «مدني»: العدد الكلي صح، وكل نتايجه قابلة للوصول
await page.fill('[data-mr-search="1"]', '');
await page.waitForTimeout(700);
const civilBtn = await page.$('[data-mr-cat="مدني"]');
if (civilBtn) {
  await civilBtn.click();
  await page.waitForTimeout(1200);
  const civilCounter = await counterText();
  check(
    `تصنيف «مدني» بيعدّ ${CIVIL_EXPECTED}`,
    new RegExp(`بيبان\\s*60\\s*من\\s*${CIVIL_EXPECTED}`).test(civilCounter),
    civilCounter,
  );
  const civilIds = new Set(await idsOf());
  let civilClicks = 0;
  while (civilClicks < 10) {
    const more = await page.$('[data-mr-more="1"]');
    if (!more) break;
    await more.click();
    await page.waitForTimeout(600);
    civilClicks += 1;
    for (const id of await idsOf()) civilIds.add(id);
  }
  check(
    `كل نتايج «مدني» (${CIVIL_EXPECTED}) قابلة للوصول`,
    civilIds.size === CIVIL_EXPECTED,
    `reachable=${civilIds.size}`,
  );
  await civilBtn.click();
  await page.waitForTimeout(600);
}
await page.screenshot({ path: `${SHOTS}/mr-more.png` });

// ── ٦) الدور الممنوع: branch_manager ───────────────────────────────────
await browser.close();
const dir2 = `${dir}-bm`;
fs.mkdirSync(dir2, { recursive: true });
const office2 = await startSeededOffice({ seed: makeSeed({ role: 'branch_manager' }), port: 4800 + Math.floor(Math.random() * 90), dataDir: dir2 });
process.env.__LEGALAI_UI_SECRET = office2.officeUiSecret;
const second = await openApp(office2.base, { viewport: { width: 1366, height: 768 } });
await second.page.waitForTimeout(4500);
const blocked = await second.page.evaluate(() => {
  const text = document.body.innerText || '';
  return { hasRequests: text.includes('طلباتي'), hasAiTab: Boolean(document.querySelector('[data-tab="ai-assistant"], button[data-nav-id="ai-assistant"]')) };
});
check('مدير الفرع مش شايف «طلباتي»', blocked.hasRequests === false, JSON.stringify(blocked));
await second.browser.close();
office2.stop?.();

office.stop?.();
console.log(`MY_REQUESTS_TOTAL failures=${failures}`);
process.exit(failures === 0 ? 0 : 1);
