/** بوابة «طلباتي»: الشاشة بتشتغل ببيانات حقيقية من مكتبة الصيغ + الصلاحيات.
 *
 * الواجهة الحالية (٢٨ ديسمبر): شاشة واحدة جوه «الذكاء القضائي» —
 * أربع جهات (الأسرة · النيابة · المحاكم · الشرطة) بدل شرائح التصنيف،
 * وقايمة القوالب، وسجل «طلباتي»، والمحرر في نفس الصفحة.
 *
 * بتقيس: تحميل القوالب من المكتبة الحقيقية، عدّادات الجهات، تصفية الجهة،
 * الوصول لكل قوالب الجهة بـ«المزيد»، البحث (في الجهة وفي كل الجهات)، فتح
 * قالب، تعبئة حقل، الحفظ وسجل الإصدارات، معاينة الطباعة، الشريط السفلي،
 * ومنع حساب من غير صلاحية «الذكاء القضائي» (اللي جوّاه «طلباتي»).
 * وأي فشل بيطلع بكود خروج 1.
 */
import { makeSeed, openApp, startSeededOffice } from './harness.mjs';
import fs from 'node:fs';

const SHOTS = process.env.MR_SHOTS_DIR || process.cwd();
/** مكتبة الصيغ ٤٧١ + ٢٦ قالب بشكل المكتب = ٤٩٧ (من ملفات المصدر). */
const TOTAL_EXPECTED = 497;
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
  await page.waitForTimeout(4000);
}
const listReady = await page.evaluate(() => Boolean(document.querySelector('[data-rq-list="1"]')));
check('شاشة «طلباتي» اترسمت (قايمة القوالب)', listReady);
const cards = await page.$$('[data-rq-template]');
check('القوالب اتحمّلت من المكتبة الحقيقية', cards.length >= 40, `cards=${cards.length}`);

// ── ٢) عدّادات الجهات = المكتبة كلها ───────────────────────────────────
const counterOf = async () => page.evaluate(() => {
  const text = (document.querySelector('[data-rq-count="1"]')?.textContent || '').replace(/\s+/g, ' ').trim();
  const m = /بيبان\s*(\d+)\s*من\s*(\d+)/.exec(text);
  return { text, shown: m ? Number(m[1]) : null, total: m ? Number(m[2]) : null };
});
const chips = async () => page.$$eval('[data-rq-authority]', (els) => els.map((el) => {
  const text = (el.innerText || '').replace(/\s+/g, ' ').trim();
  const m = /(\d+)\s*$/.exec(text);
  return { id: el.getAttribute('data-rq-authority'), label: text.replace(/\d+\s*$/, '').trim(), count: m ? Number(m[1]) : null };
}));
const headerTotal = async () => page.evaluate(() => {
  const pageEl = document.querySelector('[data-requests-page="1"]');
  const m = /(\d+)\s*قالب/.exec(pageEl?.innerText || '');
  return m ? Number(m[1]) : null;
});
const total = await headerTotal();
check('عدّاد المكتبة بيقول ٤٩٧ قالب', total === TOTAL_EXPECTED, `total=${total}`);
const chipList = await chips();
check('شرائح الجهات الأربع موجودة', chipList.length === 4 && chipList.every((c) => c.count !== null), JSON.stringify(chipList));
const chipsSum = chipList.reduce((sum, c) => sum + (c.count || 0), 0);
check('مجموع عدّادات الجهات = المكتبة كلها', chipsSum === TOTAL_EXPECTED, `sum=${chipsSum}`);
const family = chipList.find((c) => c.id === 'family');
const firstCounter = await counterOf();
check(
  'الجهة الافتراضية «الأسرة» وعدّادها مطابق لشريحتها',
  firstCounter.total === family?.count && firstCounter.shown === Math.min(60, family?.count ?? 0),
  `${firstCounter.text} — الشريحة=${family?.count}`,
);

// ── ٣) تصفية الجهة (بدل شرائح التصنيف القديمة) ─────────────────────────
const idsOf = async () => page.$$eval('[data-rq-template]', (els) => els.map((e) => e.getAttribute('data-rq-template')));
const firstLineOf = async (selector) => page.$eval(selector, (el) => {
  const lines = el.innerText.split('\n').map((t) => t.trim()).filter(Boolean);
  // السطر الأول تصنيف القالب، والتاني عنوانه.
  return lines.length > 1 ? lines[1] : lines[0] || '';
});
const familyIds = await idsOf();
await page.click('[data-rq-authority="courts"]');
await page.waitForTimeout(1500);
const courtsChip = (await chips()).find((c) => c.id === 'courts');
const courtsCounter = await counterOf();
const courtsIds = await idsOf();
check(
  'اختيار «المحاكم» بيغيّر العدّاد والقايمة',
  courtsCounter.total === courtsChip?.count && courtsIds.length > 0 && courtsIds[0] !== familyIds[0],
  `${courtsCounter.text} — أول قالب: ${courtsIds[0]}`,
);
const courtsFirstTitle = await firstLineOf('[data-rq-template]');
const courtsFirstId = courtsIds[0];

// كل قوالب الجهة قابلة للوصول بـ«المزيد» (مش أول ٦٠ بس)
let moreClicks = 0;
const reachable = new Set(courtsIds);
while (moreClicks < 20) {
  const more = await page.$('[data-rq-more="1"]');
  if (!more) break;
  await more.click();
  await page.waitForTimeout(700);
  moreClicks += 1;
  for (const id of await idsOf()) reachable.add(id);
}
check(
  `كل قوالب «المحاكم» (${courtsChip?.count}) قابلة للوصول بـ«المزيد»`,
  reachable.size === courtsChip?.count,
  `reachable=${reachable.size} pages=${moreClicks + 1}`,
);
await page.screenshot({ path: `${SHOTS}/mr-courts-all.png` });

// ── ٤) البحث: في الجهة، وكمان في كل الجهات ─────────────────────────────
await page.click('[data-rq-authority="family"]');
await page.waitForTimeout(1500);
const familyFirstTitle = await firstLineOf('[data-rq-template]');
const familyProbe = familyFirstTitle.replace(/\s+/g, ' ').trim().slice(0, 14);
await page.fill('[data-rq-search="1"]', familyProbe);
await page.waitForTimeout(1200);
const narrowed = await counterOf();
check(
  'البحث بيقلّل النتائج',
  narrowed.shown !== null && narrowed.shown > 0 && narrowed.shown < (family?.count ?? 0),
  `probe="${familyProbe}" ${narrowed.text}`,
);

// البحث بيدوّر في كل المكتبة، مش في الجهة المختارة بس: قالب من «المحاكم»
// و«الأسرة» مختارة.
const courtsProbe = courtsFirstTitle.replace(/\s+/g, ' ').trim().slice(0, 18);
await page.fill('[data-rq-search="1"]', courtsProbe);
await page.waitForTimeout(1200);
const crossIds = await idsOf();
check(
  'البحث بيوصل لقالب برّه الجهة المختارة',
  crossIds.includes(courtsFirstId),
  `probe="${courtsProbe}" hits=${crossIds.length}`,
);
await page.fill('[data-rq-search="1"]', '');
await page.waitForTimeout(1200);

// ── ٥) فتح قالب وتعبئة حقل ─────────────────────────────────────────────
await page.click('[data-rq-template]');
await page.waitForTimeout(2000);
const editorOpen = Boolean(await page.$('[data-rq-editor="1"]'));
// بانل الخانات مقفول افتراضيًا عشان الورقة تكبر على 1366×768.
await page.click('[data-rq-toggle-fields="1"]');
await page.waitForTimeout(900);
const fieldInputs = await page.$$('[data-rq-field]');
check('القالب فتح في المحرر وفيه خانات', editorOpen && fieldInputs.length > 0, `fields=${fieldInputs.length}`);
const paperText = async () => page.evaluate(() => (document.querySelector('[data-rq-preview="1"]')?.innerText || '').replace(/\s+/g, ' ').trim());
if (fieldInputs.length > 0) {
  await fieldInputs[0].fill('محمد عطية');
  await page.waitForTimeout(1200);
  const paper = await paperText();
  check('القيمة ظهرت في ورقة الطلب', paper.includes('محمد عطية'));
  check('الورقة فيها ترويسة المكتب', paper.includes('مكتب') || paper.includes('المحامي'));
}
await page.screenshot({ path: `${SHOTS}/mr-editor.png` });

// ── ٦) الحفظ وسجل الإصدارات ────────────────────────────────────────────
await page.click('[data-rq-save="1"]');
await page.waitForTimeout(1500);
await page.click('[data-rq-back="1"]');
await page.waitForTimeout(1500);
const records = await page.$$('[data-rq-record]');
const recordText = records.length === 1
  ? (await page.$eval('[data-rq-record]', (el) => el.innerText.replace(/\s+/g, ' ').trim()))
  : '';
check('المسودة اتحفظت وظهرت في سجل «طلباتي»', records.length === 1 && recordText.includes('مسودة'), `records=${records.length} ${recordText.slice(0, 80)}`);
await page.screenshot({ path: `${SHOTS}/mr-log.png` });

if (records.length === 1) {
  await page.click('[data-rq-record]');
  await page.waitForTimeout(1800);
  await page.click('[data-rq-save="1"]');
  await page.waitForTimeout(1200);
  const versionsBtn = await page.$('[data-rq-versions="1"]');
  const versionsLabel = versionsBtn ? (await versionsBtn.innerText()).replace(/\s+/g, ' ').trim() : '';
  check('زرار الإصدارات بيقول نسختين بعد الحفظ التاني', /\(2\)/.test(versionsLabel), versionsLabel || '(مفيش زرار)');
  if (versionsBtn) {
    await versionsBtn.click();
    await page.waitForTimeout(800);
    const rows = await page.$$('[data-rq-versionlist="1"] button');
    check('سجل الإصدارات فيه نسختين', rows.length === 2, `versions=${rows.length}`);
  }
  await page.screenshot({ path: `${SHOTS}/mr-versions.png` });
}

// ── ٧) معاينة الطباعة ──────────────────────────────────────────────────
await page.click('[data-rq-print="1"]');
await page.waitForTimeout(2500);
const overlay = Boolean(await page.$('[data-rq-preview-overlay="1"]'));
const pageCount = await page.evaluate(() => (document.querySelector('[data-rq-pagecount="1"]')?.textContent || '').replace(/\s+/g, ' ').trim());
const slices = (await page.$$('[data-rq-slice]')).length;
const printBtn = Boolean(await page.$('[data-rq-preview-print="1"]'));
check(
  'معاينة الطباعة بتفتح بعدد صفحات وشرائح الورقة',
  overlay && Boolean(pageCount) && slices > 0 && printBtn,
  `overlay=${overlay} pages="${pageCount}" slices=${slices}`,
);
await page.screenshot({ path: `${SHOTS}/mr-preview.png` });
await page.click('[data-rq-preview-close="1"]').catch(() => {});
await page.waitForTimeout(900);
check('المعاينة بتتقفل وترجّع للمحرر', !(await page.$('[data-rq-preview-overlay="1"]')) && Boolean(await page.$('[data-rq-editor="1"]')));

// ── ٨) آخر كارت في القايمة فوق الشريط السفلي ────────────────────────────
await page.click('[data-rq-back="1"]');
await page.waitForTimeout(1500);
await page.evaluate(() => {
  const main = document.getElementById('app-main');
  if (main) main.scrollTop = main.scrollHeight;
  window.scrollTo(0, document.body.scrollHeight);
});
await page.waitForTimeout(1200);
const clearance = await page.evaluate(() => {
  const bar = document.querySelector('.app-bottombar');
  const cards = [...document.querySelectorAll('[data-rq-template]')].map((el) => el.getBoundingClientRect());
  const last = cards.filter((r) => r.height > 0).sort((a, b) => b.bottom - a.bottom)[0];
  return { barTop: bar ? Math.round(bar.getBoundingClientRect().top) : null, lastBottom: last ? Math.round(last.bottom) : null };
});
check(
  'آخر كارت فوق الشريط السفلي',
  clearance.lastBottom !== null && clearance.barTop !== null && clearance.lastBottom <= clearance.barTop,
  JSON.stringify(clearance),
);
await page.screenshot({ path: `${SHOTS}/mr-list-bottom.png` });

// ── ٩) حساب من غير صلاحية «الذكاء القضائي» (اللي جوّاه «طلباتي») ────────
// الحساب بيتقفل من قايمة وحدات المكتب (modules) — الآلية الحالية للصلاحيات،
// بدل دور «مدير الفرع» اللي اتشال خلاص من البرنامج.
await browser.close();
const dir2 = `${dir}-limited`;
fs.mkdirSync(dir2, { recursive: true });
const limitedUser = { uid: 'u_lim', email: 'lim@office.example', displayName: 'حساب محدود', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: ['pc_lim'], modules: ['dashboard'], modulesCustom: true };
const office2 = await startSeededOffice({ seed: makeSeed({ role: 'general_manager', extraUsers: [limitedUser] }), port: 4800 + Math.floor(Math.random() * 90), dataDir: dir2 });
process.env.__LEGALAI_UI_SECRET = office2.officeUiSecret;
const pairToken = await fetch(`${office2.base}/api/access/pairing-token`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-legalai-office-ui': office2.officeUiSecret },
  body: JSON.stringify({ uid: 'u_lim', role: 'assistant_lawyer', branchId: 'main', displayName: 'حساب محدود' }),
});
const pairBody = await pairToken.json().catch(() => ({}));
const paired = await fetch(`${office2.base}/api/access/pair-device`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': 'pc_lim' },
  body: JSON.stringify({ deviceId: 'pc_lim', code: pairBody.pairing?.code || pairBody.code, token: pairBody.payload?.token, deviceName: 'حساب محدود' }),
});
const limitedToken = (await paired.json().catch(() => ({})))?.deviceToken || '';
// الهوية اللي المكتب بيرجّعها للجهاز نفسه: لازم تكون حساب حقيقي موثّق
// بوحدة «الرئيسية» بس — مش جهاز غير مربوط (ده كان هيعدّي الفحص على الفاضي).
const limitedWho = await fetch(`${office2.base}/api/access/whoami`, {
  headers: { 'x-legalai-device-id': 'pc_lim', Authorization: `Bearer ${limitedToken}` },
}).then((r) => r.json()).catch(() => ({}));
const second = await openApp(office2.base, { viewport: { width: 1366, height: 768 }, officeHeader: false, identity: { deviceId: 'pc_lim', token: limitedToken } });
await second.page.waitForTimeout(4500);
const blocked = await second.page.evaluate(async () => {
  const barButtons = [...document.querySelectorAll('.app-bottombar button')].map((el) => el.innerText.replace(/\s+/g, ' ').trim());
  const textBefore = (document.body.innerText || '').replace(/\s+/g, ' ');
  // الدرج كمان: الشاشات المقلوبة بتقعد جوه «المزيد».
  const moreBtn = [...document.querySelectorAll('.app-bottombar button')].find((el) => el.innerText.replace(/\s+/g, ' ').trim() === 'المزيد');
  if (moreBtn) { moreBtn.click(); await new Promise((r) => setTimeout(r, 1200)); }
  const drawerText = [...document.querySelectorAll('[role="dialog"] button, [role="dialog"] a, [role="dialog"] li')].map((el) => el.innerText.replace(/\s+/g, ' ').trim()).filter(Boolean);
  // النص بعد فتح الدرج: أي عنصر مخفي جواه بيبان هنا.
  const text = `${textBefore} ${(document.body.innerText || '').replace(/\s+/g, ' ')}`;
  return {
    barButtons,
    drawerText,
    dashboardLoaded: text.includes('مرحباً بك') || barButtons.some((label) => label === 'الرئيسية'),
    hasAiTab: barButtons.some((label) => label.includes('الذكاء')) || drawerText.some((label) => label.includes('الذكاء')),
    hasRequests: Boolean(document.querySelector('[data-workspace-mode="requests"]')) || text.includes('طلباتي') || drawerText.some((label) => label.includes('طلباتي')),
  };
});
check(
  'حساب من غير «الذكاء القضائي» مش شايف «طلباتي»',
  limitedWho.authenticated === true &&
    limitedWho.role === 'assistant_lawyer' &&
    Array.isArray(limitedWho.modules) &&
    limitedWho.modules.includes('dashboard') &&
    !limitedWho.modules.includes('ai-assistant') &&
    blocked.dashboardLoaded &&
    !blocked.hasAiTab &&
    !blocked.hasRequests,
  `whoami=${JSON.stringify({ authenticated: limitedWho.authenticated, role: limitedWho.role, modules: limitedWho.modules })} page=${JSON.stringify(blocked)}`,
);
await second.page.screenshot({ path: `${SHOTS}/mr-limited-account.png` });
await second.browser.close();
office2.stop?.();

office.stop?.();
console.log(`MY_REQUESTS_TOTAL failures=${failures}`);
process.exit(failures === 0 ? 0 : 1);
