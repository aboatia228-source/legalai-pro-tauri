/** بوابة هوية نسخة المكتب:
 *  ١) appRuntime.kind = 'office' على مخزن فاضي يفتح الرئيسية بلا شاشة دخول/ربط.
 *  ٢) appRuntime.kind = 'device' بلا ربط يفضل على شاشة الدخول.
 */
import { chromium } from 'playwright';
import { startOffice, screenText } from './harness.mjs';

const office = await startOffice({ role: 'general_manager', port: 4261 });
let failures = 0;
const check = (name, ok, extra = '') => {
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
};

try {
  const browser = await chromium.launch();

  // ١) نسخة المكتب: هوية صريحة، مفيش دخول ولا اقتران
  const officeCtx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  await officeCtx.addInitScript(() => { window.appRuntime = { kind: 'office' }; });
  const officePage = await officeCtx.newPage();
  await officePage.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
  await officePage.waitForTimeout(6000);
  const officeText = await screenText(officePage);
  check('نسخة المكتب مفيهاش شاشة تسجيل الدخول', !officeText.includes('تسجيل الدخول'));
  check('نسخة المكتب مفيهاش فورم ربط الجهاز', !officeText.includes('ربط الجهاز بالمكتب'));
  check('نسخة المكتب بتفتح الرئيسية', officeText.includes('الرئيسية') || officeText.includes('الرول'));
  check('شارة حالة المكتب موجودة', (await officePage.locator('[data-office-store-state]').count()) > 0);
  await officeCtx.close();

  // ٢) نسخة جهاز بلا ربط: لازم تفضل على شاشة الدخول
  const deviceCtx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  await deviceCtx.addInitScript(() => { window.appRuntime = { kind: 'device' }; });
  const devicePage = await deviceCtx.newPage();
  await devicePage.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
  await devicePage.waitForTimeout(6000);
  const deviceText = await screenText(devicePage);
  check('جهاز بلا ربط بيشوف شاشة تسجيل الدخول', deviceText.includes('تسجيل الدخول'));
  await deviceCtx.close();
  await browser.close();
} finally {
  try { office.child.kill('SIGKILL'); } catch { /* ignore */ }
}

console.log(failures === 0 ? 'OFFICE_RUNTIME_IDENTITY_OK' : `OFFICE_RUNTIME_IDENTITY_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
