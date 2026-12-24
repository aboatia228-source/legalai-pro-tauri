/** بوابة «طلباتي»: الشاشة بتشتغل ببيانات حقيقية من مكتبة الصيغ + الصلاحيات.
 *
 * بتقيس: التحميل، البحث، تصفية التصنيف، فتح قالب، تعبئة حقل، الحفظ،
 * سجل الإصدارات، ومنع الدور غير المصرح. وأي فشل بيطلع بكود خروج 1.
 */
import { makeSeed, openApp, startSeededOffice } from './harness.mjs';
import fs from 'node:fs';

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
await page.screenshot({ path: '/downloads/mr-editor.png' });
await page.click('[data-mr-tab="templates"]');
await page.waitForTimeout(900);
await page.screenshot({ path: '/downloads/mr-templates.png' });
await page.click('[data-mr-tab="drafts"]');
await page.waitForTimeout(700);
await page.screenshot({ path: '/downloads/mr-drafts.png' });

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
