import { chromium } from 'playwright';
import { makeSeed, startSeededOffice } from './harness.mjs';

// شاشة الخبراء: تفتح من التنقل، تضيف خبير حقيقي من الفورم، وتصوّر
// الديسكتوب والتليفون. الهدف إثبات إن الشاشة مركّبة ومربوطة بالمخزن،
// وإن الحفظ بيعدّي على نفس مسار المزامنة.
const office = await startSeededOffice({ seed: makeSeed({}), port: 4896, captureLog: true });
const browser = await chromium.launch();
const OUT = '/tmp/ui-fix';

async function shoot({ width, height, tag, mobile }) {
  const ctx = await browser.newContext({
    viewport: { width, height },
    isMobile: Boolean(mobile),
    hasTouch: Boolean(mobile),
    deviceScaleFactor: mobile ? 2 : 1,
    extraHTTPHeaders: { 'x-legalai-office-ui': office.officeUiSecret },
  });
  const p = await ctx.newPage();
  await p.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(5000);

  // القائمة الجانبية على الديسكتوب، وشريط «المزيد» على التليفون.
  const nav = p.locator('aside button, nav button, .app-bottombar button').filter({ hasText: /الخبراء/ , exact: false }).first();
  if (await nav.count()) {
    await nav.click({ timeout: 8000 }).catch(() => {});
  } else {
    const more = p.locator('.app-bottombar button').filter({ hasText: /المزيد/ , exact: false }).first();
    if (await more.count()) await more.click({ timeout: 8000 }).catch(() => {});
    await p.waitForTimeout(700);
    const item = p.locator('.more-groups button, [role="dialog"] button').filter({ hasText: /الخبراء/ , exact: false }).first();
    if (await item.count()) await item.click({ timeout: 8000 }).catch(() => {});
  }
  await p.waitForTimeout(2000);

  const addBtn = p.locator('button').filter({ hasText: /خبير جديد/ , exact: false }).first();
  const found = await addBtn.count();
  console.log(tag, 'expertsTabFound', found);
  if (!found) {
    await p.screenshot({ path: `${OUT}/x-${tag}-missing.png` });
    await ctx.close();
    return;
  }

  await p.screenshot({ path: `${OUT}/x-${tag}-empty.png` });
  await addBtn.click({ timeout: 8000 }).catch(() => {});
  await p.waitForTimeout(600);

  // الفورم لوحة جوه الصفحة، مش نافذة منفصلة: الحقول بتتحدد بالليبل بتاعها.
  // المحدّد القديم (div فيه «حفظ الخبير» ثم .last()) كان بيلقط صف الأزرار —
  // صفر حقول — فكل fill كان بيستنى 30 ثانية والسكربت يموت على المهلة.
  const field = (label) => p.locator('label').filter({ hasText: label , exact: false }).locator('input').first();
  await field('الاسم').fill('د. أحمد عبد الرحمن', { timeout: 4000 }).catch(() => {});
  await field('التخصص').fill('محاسبة وخبرة مالية', { timeout: 4000 }).catch(() => {});
  await field('التليفون').fill('01003341936', { timeout: 4000 }).catch(() => {});
  await field('المحكمة').fill('محكمة استئناف أسيوط', { timeout: 4000 }).catch(() => {});
  await p.waitForTimeout(400);
  await p.screenshot({ path: `${OUT}/x-${tag}-form.png` });

  await p.locator('button').filter({ hasText: /حفظ الخبير/ , exact: false }).first().click({ timeout: 8000 }).catch(() => {});
  await p.waitForTimeout(1500);

  const rows = await p.locator('table tbody tr, [role="row"]').count().catch(() => 0);
  const bodyText = await p.locator('body').innerText().catch(() => '');
  const hasRow = bodyText.includes('أحمد عبد الرحمن');
  console.log(tag, 'rowVisible', hasRow, 'rows', rows);
  await p.screenshot({ path: `${OUT}/x-${tag}-saved.png` });

  // إعادة تحميل: هل الخبير فضل في المخزن المحلي؟
  await p.reload({ waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(5000);
  const nav2 = p.locator('aside button, nav button, .app-bottombar button').filter({ hasText: /الخبراء/ , exact: false }).first();
  if (await nav2.count()) await nav2.click({ timeout: 8000 }).catch(() => {});
  else {
    const more = p.locator('.app-bottombar button').filter({ hasText: /المزيد/ , exact: false }).first();
    if (await more.count()) await more.click({ timeout: 8000 }).catch(() => {});
    await p.waitForTimeout(700);
    const item = p.locator('.more-groups button, [role="dialog"] button').filter({ hasText: /الخبراء/ , exact: false }).first();
    if (await item.count()) await item.click({ timeout: 8000 }).catch(() => {});
  }
  await p.waitForTimeout(2000);
  const afterReload = (await p.locator('body').innerText().catch(() => '')).includes('أحمد عبد الرحمن');
  console.log(tag, 'survivesReload', afterReload);
  await p.screenshot({ path: `${OUT}/x-${tag}-reload.png` });
  await ctx.close();
}

await shoot({ width: 1440, height: 900, tag: 'desktop' });
await shoot({ width: 412, height: 860, tag: 'phone', mobile: true });
await browser.close();
console.log('DONE');
process.exit(0);
