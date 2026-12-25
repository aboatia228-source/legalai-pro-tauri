/** بوابة هوية نسخة المكتب:
 *  ١) appRuntime.kind = 'office' على مخزن فاضي يفتح الرئيسية بلا شاشة دخول/ربط.
 *  ٢) appRuntime.kind = 'device' بلا ربط يفضل على شاشة الدخول.
 */
import { chromium } from 'playwright';
import { startOffice, screenText } from './harness.mjs';

const office = await startOffice({ role: 'general_manager', port: 4261 });

/** يفتح شاشة «المستخدمون والمزامنة» من الشريط السفلي أو من لوحة «المزيد». */
async function openSyncTab(page) {
  const direct = await page.$('.app-bottombar button:has-text("المستخدمون والمزامنة")');
  if (direct) {
    await direct.click();
    await page.waitForTimeout(1500);
    return;
  }
  const more = await page.$('.app-bottombar button:has-text("المزيد")');
  if (more) {
    await more.click();
    await page.waitForTimeout(900);
    const inSheet = page.locator('[role="dialog"] button', { hasText: 'المستخدمون والمزامنة', exact: true }).first();
    if (await inSheet.count()) {
      await inSheet.click();
      await page.waitForTimeout(1500);
    }
  }
}

/** يقرا حالة كارت «سيرفر المكتب» من النص اللي على الشاشة. */
async function waitForOfficeServerState(page, tries = 24) {
  const labels = ['شغال', 'فيه مشكلة', 'بيجهّز'];
  for (let i = 0; i < tries; i += 1) {
    const found = await page.evaluate((cands) => {
      const nodes = [...document.querySelectorAll('div,section,span')];
      const card = nodes.find((el) => (el.textContent || '').includes('سيرفر المكتب:'));
      if (!card) return null;
      const text = (card.textContent || '').replace(/\s+/g, ' ').trim();
      const label = cands.find((c) => text.includes(c)) || '';
      return { text: text.slice(0, 120), label };
    }, labels);
    if (found && found.label && found.label !== 'بيجهّز') return found;
    await page.waitForTimeout(500);
  }
  const last = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll('div,section,span')];
    const card = nodes.find((el) => (el.textContent || '').includes('سيرفر المكتب:'));
    return card ? (card.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120) : '';
  });
  return { text: last, label: '' };
}
let failures = 0;
const check = (name, ok, extra = '') => {
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
};

try {
  const browser = await chromium.launch();

  // ١) نسخة المكتب: هوية صريحة، مفيش دخول ولا اقتران
  // هوية واجهة المكتب بتتحقق بهيدر سر المكتب (server.ts:726-729)، والسكربتات
  // التانية بتعمله بنفس الطريقة. من غير الهيدر النداء بيبقى «جهاز مجهول».
  const uiHeaders = office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {};
  const officeCtx = await browser.newContext({ viewport: { width: 1366, height: 768 }, extraHTTPHeaders: uiHeaders });
  await officeCtx.addInitScript(() => { window.appRuntime = { kind: 'office' }; });
  const officePage = await officeCtx.newPage();
  await officePage.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
  await officePage.waitForTimeout(6000);
  const officeText = await screenText(officePage);
  check('نسخة المكتب مفيهاش شاشة تسجيل الدخول', !officeText.includes('تسجيل الدخول'));
  check('نسخة المكتب مش واقفة على «دخول الأجهزة»', !officeText.includes('دخول الأجهزة'));
  check('نسخة المكتب مفيهاش فورم ربط الجهاز', !officeText.includes('ربط الجهاز بالمكتب'));
  check('نسخة المكتب بتفتح الرئيسية', officeText.includes('الرئيسية') || officeText.includes('الرول'));

  // حالة سيرفر المكتب: البوابة القديمة كانت بتدوّر على [data-office-store-state]
  // وده مش موجود في التطبيق، فكانت بتفشل على كل run. بنقيس اللي المستخدم بيشوفه:
  // كارت «سيرفر المكتب» في شاشة «المستخدمون والمزامنة» لازم يوصل لحالة مفهومة
  // (شغال / فيه مشكلة) بدل ما يفضل «بيجهّز».
  await openSyncTab(officePage);
  const status = await waitForOfficeServerState(officePage);
  check(
    'كارت «سيرفر المكتب» بيقول حالة حقيقية',
    status.label === 'شغال' || status.label === 'فيه مشكلة',
    JSON.stringify(status),
  );
  await officeCtx.close();

  // ٢) نسخة جهاز بلا ربط: لازم تفضل على شاشة الدخول
  // الجهاز العادي مالوش سر واجهة المكتب — لو بعتنا الهيدر هنا بنبقى بنختبر
  // المكتب متنكّر في جهاز، مش جهاز حقيقي.
  const deviceCtx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  await deviceCtx.addInitScript(() => { window.appRuntime = { kind: 'device' }; });
  const devicePage = await deviceCtx.newPage();
  await devicePage.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
  await devicePage.waitForTimeout(6000);
  const deviceText = await screenText(devicePage);
  // شاشة دخول الجهاز في التطبيق عنوانها «دخول الأجهزة» (مش «تسجيل الدخول»)،
  // والفحص القديم كان بيدوّر على النص الغلط.
  check('جهاز بلا ربط بيقف على شاشة «دخول الأجهزة»', deviceText.includes('دخول الأجهزة'));
  check('جهاز بلا ربط مش شايف الشاشة الرئيسية', !deviceText.includes('الرئيسية'));
  await deviceCtx.close();
  await browser.close();
} finally {
  try { office.child.kill('SIGKILL'); } catch { /* ignore */ }
}

console.log(failures === 0 ? 'OFFICE_RUNTIME_IDENTITY_OK' : `OFFICE_RUNTIME_IDENTITY_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
