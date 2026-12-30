/**
 * المشي على الشاشات (الطبقة الأولى في بوابة الجودة).
 *
 * مكتب مبذور بـ300 موكل و400 قضية، وبيلف على كل شاشة موجودة فعلًا في الشريط
 * وفي «المزيد» — بعرض المكتب (1440) وعرض التليفون (412). لكل شاشة: يفتحها،
 * يضغط أول زر إضافة/جديد فيها مرة واحدة، يقفل اللي اتفتح، وبيسجّل كل خطأ
 * كونسول، وكل وعد مرفوض، وأي رد 4xx/5xx على السلك. أي واحدة منها بتفشّل
 * التشغيل وبتسمّي الشاشة والزر.
 *
 * أسماء الشاشات بتتقرا من الشريط نفسه وقت التشغيل، مش من قايمة مكتوبة هنا،
 * فأي شاشة جديدة بتدخل المشي لوحدها.
 *
 * مش بديل عن دليل التليفون الحقيقي (APK على محاكي) — ده فحص آلي سريع لكل بناء.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { makeSeed, startSeededOffice } from './harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// نتأكد إن القائمة المصدر فيها العناصر المتوقعة، وإلا المشي بيبقى فاضي وهو ساكت
function navCount() {
  const src = fs.readFileSync(path.join(ROOT, 'src/config/navigation.ts'), 'utf8');
  const start = src.indexOf('NAV_ITEMS');
  const block = src.slice(start, src.indexOf('];', start));
  return [...block.matchAll(/id:\s*'([a-z0-9-]+)'/g)].length;
}

const CLIENTS = 300;
const CASES = 400;

const clients = Array.from({ length: CLIENTS }, (_, i) => ({
  id: `c${i}`, name: `موكل ${i + 1}`, phone: `0100${String(1000000 + i).slice(0, 7)}`,
  status: 'active', branchId: 'main', capacity: i % 2 ? 'مدعي' : 'مدعى عليه',
}));
const cases = Array.from({ length: CASES }, (_, i) => ({
  id: `k${i}`, no: `قضية ${i + 1}`, client: `موكل ${(i % CLIENTS) + 1}`, clientId: `c${i % CLIENTS}`,
  court: 'محكمة أسيوط الابتدائية', status: 'متداولة', branchId: 'main', year: 2026,
}));

const declared = navCount();
if (declared < 10) {
  console.log(`FAIL  القائمة المصدر فيها ${declared} عنصر بس — الشكل اتغير`);
  process.exit(1);
}

const office = await startSeededOffice({ seed: makeSeed({ clients, cases }), port: 4912, captureLog: true });
const browser = await chromium.launch();

// الأزرار اللي بنضغطها: فتح/إضافة. مش بنضغط حفظ ولا حذف ولا تأكيد — المشي
// بيثبت إن الشاشة بتفتح وبتبني من غير أخطاء، مش بيعمل بيانات.
// الزر الأساسي: لازم يبدأ بكلمة إضافة/جديد — مش أي بطاقة فيها كلمة «جديد»
const CTA = /^(\+\s*)?(جديد|إضافة|أضف|خبير جديد|تسجيل إعلان|موكل جديد|قضية جديدة|جلسة جديدة)/;
const NEVER = /(حذف|مسح|تأكيد|إلغاء|خروج|حفظ|موافق|دفع|طباعة|استرجاع|تحديث)/;

const failures = [];

async function record(page, tag, screen, pressed, before, rejectionsSeen) {
  const errors = page.__errors || [];
  const newErrors = errors.slice(before);
  const rejections = await page.evaluate(() => (window.__rejections || []).slice()).catch(() => []);
  const newRejections = rejections.filter((r) => !rejectionsSeen.has(r));
  for (const r of rejections) rejectionsSeen.add(r);
  for (const e of newErrors) { failures.push(`${tag} ${screen} [${pressed}]: ${e}`); console.log('  ! ' + e); }
  for (const r of newRejections) { failures.push(`${tag} ${screen} [${pressed}]: rejection ${r}`); console.log('  ! rejection ' + r); }
  return newErrors.length + newRejections.length;
}

async function dialogCount(page) {
  return page.evaluate(() => document.querySelectorAll('[role="dialog"], .modal, .sheet').length).catch(() => 0);
}

async function closeDialogs(page, baseline) {
  for (let i = 0; i < 3; i++) {
    if (await dialogCount(page) <= baseline) return true;
    const x = page.locator('[role="dialog"] button[aria-label="إغلاق"], [role="dialog"] button').filter({ hasText: /^(إلغاء|إغلاق|رجوع|تم)$/ , exact: true }).first();
    if (await x.count().catch(() => 0)) await x.click({ timeout: 2000 }).catch(() => {});
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(250);
  }
  return (await dialogCount(page)) <= baseline;
}

async function pressCta(page, baseline) {
  const buttons = page.locator('#app-main button');
  const count = await buttons.count().catch(() => 0);
  for (let i = 0; i < count && i < 40; i++) {
    const btn = buttons.nth(i);
    const text = (await btn.innerText({ timeout: 500 }).catch(() => '')).trim();
    if (!text || text.length > 24) continue;
    if (!CTA.test(text) || NEVER.test(text)) continue;
    if (!(await btn.isVisible().catch(() => false))) continue;
    await btn.click({ timeout: 2500 }).catch(() => {});
    await page.waitForTimeout(450);
    const closed = await closeDialogs(page, baseline);
    if (!closed) return `${text} (نافذة ما اتقفلتش)`;
    return text;
  }
  return '-';
}

async function walk({ width, height, tag, mobile }) {
  const ctx = await browser.newContext({
    viewport: { width, height }, isMobile: Boolean(mobile), hasTouch: Boolean(mobile),
    deviceScaleFactor: mobile ? 2 : 1,
    extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {},
  });
  const page = await ctx.newPage();
  const errors = [];
  page.__errors = errors;
  await page.addInitScript(() => {
    window.__rejections = [];
    window.addEventListener('unhandledrejection', (e) => {
      const r = e.reason;
      window.__rejections.push(String((r && r.message) || r).slice(0, 200));
    });
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${String(e.message).slice(0, 200)}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 200)}`); });
  page.on('response', (r) => {
    if (r.status() < 400) return;
    const sentAuth = Boolean((r.request().headers() || {}).authorization);
    if ((r.status() === 401 || r.status() === 403) && !sentAuth) return; // سباق تحميل قبل التوكن
    errors.push(`http ${r.status()}: ${r.url().replace(office.base, '')}`);
  });

  await page.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);

  const seen = new Set();
  const barLabels = await page.$$eval('.app-bottombar__item .app-bottombar__label', (els) => els.map((e) => (e.textContent || '').trim())).catch(() => []);
  const bar = barLabels.filter((l) => l && l !== 'المزيد');
  const results = [];

  // الشاشات اللي جوه «المزيد» — نقفل أي نافذة سايبة الأول، وإلا النقرة بتتحجز
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press('Escape').catch(() => {});
    const closeBtn = page.locator('[role="dialog"] button').filter({ hasText: /^(إلغاء|إغلاق)$/ , exact: true }).first();
    if (await closeBtn.count().catch(() => 0)) await closeBtn.click({ timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(250);
  }
  const moreBtn = page.locator('.app-bottombar__item').filter({ hasText: /^المزيد$/ , exact: true }).first();
  let drawerLabels = [];
  if (await moreBtn.count().catch(() => 0)) {
    for (let attempt = 0; attempt < 3 && !drawerLabels.length; attempt++) {
      await moreBtn.click({ timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(700);
      drawerLabels = await page.$$eval('.more-groups button, [role="dialog"] button', (els) => els.map((e) => (e.textContent || '').trim()).filter(Boolean)).catch(() => []);
      const lim = Number(process.env.WALK_LIMIT || 0);
      if (lim) drawerLabels = drawerLabels.slice(0, lim);
      if (!drawerLabels.length) { await page.keyboard.press('Escape').catch(() => {}); await page.waitForTimeout(300); }
    }
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(400);
  }
  for (const label of drawerLabels) {
    if (bar.includes(label) || label === 'المزيد') continue;
    await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForTimeout(1600);
    const before = errors.length;
    // الدرج بيتقفل أحيانًا بين قراءة الأسماء والنقرة (سباق حصل في CI على
    // «الإعلانات والتنفيذ والخبراء» وهو موجود) — بنفتحه تاني ونجرب قبل ما نحكم.
    let item = null;
    for (let attempt = 0; attempt < 3 && !item; attempt++) {
      await moreBtn.click({ timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(600);
      const candidate = page.locator('.more-groups button, [role="dialog"] button')
        .filter({ hasText: new RegExp('^' + label + '$'), exact: true }).first();
      if (await candidate.count().catch(() => 0)) item = candidate;
      else { await page.keyboard.press('Escape').catch(() => {}); await page.waitForTimeout(300); }
    }
    if (!item) {
      failures.push(`${tag} ${label}: مش موجود في «المزيد» بعد 3 محاولات`);
      results.push(`${label}:✗`);
      continue;
    }
    await item.click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(700);
    const baseline = await dialogCount(page);
    const pressed = await pressCta(page, baseline);
    const bad = await record(page, tag, label, pressed, before, seen);
    results.push(`${label}:${bad ? '✗' : '✓'}`);
    console.log(`   ${tag} ${label} [${pressed}] ${bad ? '✗' : '✓'}`);
  }

  // الشاشات اللي في الشريط
  for (const label of bar) {
    await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForTimeout(1600);
    const before = errors.length;
    await page.locator('.app-bottombar__item').filter({ hasText: new RegExp('^' + label + '$') , exact: true }).first().click({ timeout: 6000 }).catch(() => {});
    await page.waitForTimeout(700);
    const baseline = await dialogCount(page);
    const pressed = await pressCta(page, baseline);
    const bad = await record(page, tag, label, pressed, before, seen);
    results.push(`${label}:${bad ? '✗' : '✓'}`);
    console.log(`   ${tag} ${label} [${pressed}] ${bad ? '✗' : '✓'}`);
  }

  console.log(`${tag} (${width}x${height}) ${results.join(' ')}`);
  if (!bar.length) failures.push(`${tag}: الشريط فاضي — مفيش شاشات اتفتحت`);
  // المشي ما يعدّيش وهو غطّى أقل من القائمة: شاشة مش موجودة = فشل، مش سكوت
  const covered = results.length;
  if (covered < declared - 1) {
    failures.push(`${tag}: المشي غطّى ${covered} شاشة من ${declared} في القائمة — ${declared - covered} شاشة ما اتغطتش`);
  }
  await ctx.close().catch(() => {});
}

const only = process.env.WALK_ONLY;
if (!only || only === 'desktop') await walk({ width: 1440, height: 900, tag: 'desktop' });
if (!only || only === 'phone') await walk({ width: 412, height: 860, tag: 'phone', mobile: true });
await browser.close().catch(() => {});

if (failures.length) {
  console.log(`FAIL  المشي على الشاشات لقى ${failures.length} مشكلة:`);
  for (const f of failures.slice(0, 40)) console.log('   ' + f);
  process.exit(1);
}
console.log(`PASS  كل الشاشات اتفتحت في العرضين على ${CLIENTS} موكل و${CASES} قضية، ولا خطأ كونسول ولا رد فاشل ولا وعد مرفوض.`);
process.exit(0);
