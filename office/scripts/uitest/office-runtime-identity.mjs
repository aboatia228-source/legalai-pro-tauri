/**
 * بوابة هوية نسخة المكتب والجهاز — ثلاث حالات إلزامية على خادم حقيقي وبيانات اختبار مؤقتة:
 *  1) مكتب موثّق: appRuntime.kind = 'office' + سر واجهة المكتب (x-legalai-office-ui)
 *     -> مصادقة تنجح، whoami يعيد هوية المكتب، الواجهة الرئيسية تفتح، وحالة سيرفر المكتب الفعلية = «شغال».
 *  2) مكتب بلا سر: appRuntime.kind = 'office' بلا سر (ومع كاش قديم مزيّف في localStorage)
 *     -> whoami يرفض، /api/sync يرفض، الواجهة الرئيسية لا تفتح، تشخيص واضح يظهر، والكاش يُمسح.
 *  3) جهاز غير مربوط: appRuntime.kind = 'device' بلا ربط ولا توكن ولا سر
 *     -> يظهر نموذج الربط/الدخول ولا يُصنَّف خطأً كجهاز المكتب.
 */
import fs from 'node:fs';
import { chromium } from 'playwright';
import { startOffice, screenText } from './harness.mjs';

const office = await startOffice({ role: 'general_manager', port: 4261 });
let failures = 0;
const check = (name, ok, extra = '') => {
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
};

/** يفتح شاشة «المستخدمون والمزامنة» للتحقق من كارت «سيرفر المكتب» الفعلي. */
async function openSyncTab(page) {
  const candidates = [
    page.locator('aside button, nav button, .app-bottombar button').filter({ hasText: 'المستخدمون والمزامنة', exact: true }),
    page.locator('button').filter({ hasText: 'المستخدمون والمزامنة', exact: true }),
  ];
  for (const loc of candidates) {
    const count = await loc.count().catch(() => 0);
    for (let i = 0; i < count; i += 1) {
      const btn = loc.nth(i);
      if (await btn.isVisible().catch(() => false)) {
        await btn.click();
        await page.waitForTimeout(150);
        if (await page.locator('[role="tab"]').filter({ hasText: 'الربط والمزامنة', exact: true }).count().catch(() => 0)) {
          return true;
        }
      }
    }
  }
  const more = page.locator('.app-bottombar button').filter({ hasText: /^المزيد$/, exact: true });
  if (await more.count().catch(() => 0)) {
    await more.first().click();
    await page.waitForTimeout(250);
    const inSheet = page.locator('[role="dialog"] button').filter({ hasText: 'المستخدمون والمزامنة', exact: true }).first();
    if (await inSheet.isVisible().catch(() => false)) {
      await inSheet.click();
      await page.waitForTimeout(300);
      return Boolean(await page.locator('[role="tab"]').filter({ hasText: 'الربط والمزامنة', exact: true }).count().catch(() => 0));
    }
  }
  return false;
}

/** ينتظر قراءة كارت «سيرفر المكتب» الفعلي من الـ DOM بعد استجابة /api/health. */
async function waitForOfficeServerCard(page, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const card = await page.evaluate(() => {
      const nodes = [...document.querySelectorAll('div, section')];
      const match = nodes.find((el) => {
        const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
        return text.startsWith('سيرفر المكتب:') || (text.includes('سيرفر المكتب:') && text.includes('إعادة المحاولة') && text.length < 300);
      });
      if (!match) return null;
      const text = (match.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 140);
      return { text, ready: text.includes('شغال'), problem: text.includes('فيه مشكلة') };
    });
    if (card && (card.ready || card.problem)) return card;
    await page.waitForTimeout(300);
  }
  const bodySnippet = await page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 240));
  return { text: '', ready: false, problem: false, bodySnippet };
}

try {
  if (!office.officeUiSecret) {
    throw new Error('لم يُولَّد سر اختباري لواجهة المكتب في المجلد المؤقت');
  }
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}),
  });

  // ------------------------------------------------------------------
  // الحالة 1: مكتب موثّق (appRuntime.kind = 'office' + سر اختباري)
  // ------------------------------------------------------------------
  console.log('\n=== الحالة 1: المكتب الموثق ===');
  let officeWhoami = null;
  let officeHealthStatus = 0;
  const officeCtx = await browser.newContext({
    viewport: { width: 1366, height: 768 },
    extraHTTPHeaders: { 'x-legalai-office-ui': office.officeUiSecret },
  });
  await officeCtx.addInitScript(() => { window.appRuntime = { kind: 'office' }; });
  const officePage = await officeCtx.newPage();
  officePage.on('response', async (res) => {
    const url = res.url();
    if (url.includes('/api/access/whoami')) {
      officeWhoami = await res.json().catch(() => null);
    } else if (url.includes('/api/health')) {
      officeHealthStatus = res.status();
    }
  });
  await officePage.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
  await officePage.waitForFunction(
    () => {
      const txt = (document.body.innerText || '').replace(/\s+/g, ' ');
      return (txt.includes('الرئيسية') || txt.includes('الرول')) && !txt.includes('جارٍ التحقق من صلاحيات هذا الجهاز');
    },
    { timeout: 5000 },
  ).catch(() => {});
  const officeText = await screenText(officePage);
  // العقد الحالي: المكتب هوية من سجل officeDevice، مش دور مستخدم.
  // (كان الاختبار بيطلب role/uid = 'office' — الدور ده اتشال من النظام.)
  check(
    '1.1 مصادقة whoami تنجح وتعيد هوية المكتب الصحيحة',
    Boolean(
      officeWhoami &&
      officeWhoami.success === true &&
      officeWhoami.kind === 'office' &&
      officeWhoami.deviceId === 'office_main' &&
      officeWhoami.role === null &&
      Array.isArray(officeWhoami.capabilities) &&
      officeWhoami.capabilities.length > 0,
    ),
    JSON.stringify({
      kind: officeWhoami?.kind,
      deviceId: officeWhoami?.deviceId,
      role: officeWhoami?.role,
      capabilities: Array.isArray(officeWhoami?.capabilities) ? officeWhoami.capabilities.length : null,
    }),
  );
  check('1.2 الواجهة الرئيسية مفتوحة بلا شاشة دخول الأجهزة', !officeText.includes('دخول الأجهزة') && (officeText.includes('الرئيسية') || officeText.includes('الرول')), officeText.slice(0, 120));
  check('1.3 لا يوجد فورم ربط الجهاز في نسخة المكتب', !officeText.includes('اربط الجهاز بالمكتب'));
  const openedSync = await openSyncTab(officePage);
  check('1.4 فتح شاشة المستخدمين والمزامنة للوصول لحالة سيرفر المكتب', openedSync);
  const serverCard = await waitForOfficeServerCard(officePage);
  check('1.5 حالة خادم المكتب الفعلية من /api/health = «شغال»', officeHealthStatus === 200 && serverCard.ready, JSON.stringify({ healthStatus: officeHealthStatus, card: serverCard.text, ...(serverCard.bodySnippet ? { bodySnippet: serverCard.bodySnippet } : {}) }));
  await officeCtx.close();

  // ------------------------------------------------------------------
  // الحالة 2: مكتب بلا سر (appRuntime.kind = 'office' بدون x-legalai-office-ui + كاش قديم)
  // ------------------------------------------------------------------
  console.log('\n=== الحالة 2: المكتب بلا سر ===');
  let unauthWhoami = null;
  const unauthCtx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  await unauthCtx.addInitScript(() => {
    window.appRuntime = { kind: 'office' };
    try {
      localStorage.setItem(
        'app_role_profile_cache',
        JSON.stringify({
          uid: 'office_local',
          profile: { uid: 'office_local', email: '', role: 'office', branchId: 'main', displayName: 'المكتب' },
        }),
      );
    } catch { /* ignore */ }
  });
  const unauthPage = await unauthCtx.newPage();
  unauthPage.on('response', async (res) => {
    if (res.url().includes('/api/access/whoami')) {
      unauthWhoami = await res.json().catch(() => null);
    }
  });
  await unauthPage.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
  await unauthPage.waitForFunction(
    () => (document.body.innerText || '').includes('x-legalai-office-ui'),
    { timeout: 5000 },
  ).catch(() => {});
  const unauthText = await screenText(unauthPage);
  const cachedAfterRefusal = await unauthPage.evaluate(() => localStorage.getItem('app_role_profile_cache'));
  const syncNoSecret = await fetch(`${office.base}/api/sync`);
  // القياس من المتصفح نفسه (مش من اعتراض الشبكة): whoami بلا سر لازم يرفض
  // بكود مسمّى، مش يرجّع هوية ناقصة.
  const unauthProbe = await unauthPage.evaluate(async () => {
    const res = await fetch('/api/access/whoami', { headers: { 'Cache-Control': 'no-store' } });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, error: String(body.error || ''), kind: String(body.kind || '') };
  }).catch(() => ({ status: 0, error: '', kind: '' }));
  check(
    '2.1 whoami يرفض منح هوية المكتب بلا سر',
    unauthProbe.status === 401 && ['office_secret_missing', 'office_identity_mismatch', 'office_not_initialized'].includes(unauthProbe.error),
    JSON.stringify({ ...unauthProbe, network: unauthWhoami ? 'whoami رجع' : 'whoami ما جاش' }),
  );
  check('2.2 الخادم يرفض قراءة /api/sync بلا سر (401/403)', syncNoSecret.status === 401 || syncNoSecret.status === 403, `status=${syncNoSecret.status}`);
  // بوابة المكتب بقت «جهاز المكتب» مش «دخول الأجهزة»: جهاز المكتب ممنوع
  // يشوف بوابة أجهزة، لكن العيب النهائي (سر الواجهة ناقص) لازم يقف ويشرح نفسه.
  check(
    '2.3 الواجهة الرئيسية لا تفتح وتظهر بوابة حجب جهاز المكتب',
    (unauthText.includes('جهاز المكتب') || unauthText.includes('دخول الأجهزة')) && !unauthText.includes('الرول'),
    unauthText.slice(0, 140),
  );
  check('2.4 يظهر تشخيص واضح لمشكلة مصادقة سر واجهة المكتب', unauthText.includes('سر واجهة المكتب') && unauthText.includes('x-legalai-office-ui'), unauthText.slice(0, 220));
  check('2.5 لا تبقى جلسة وهمية أو كاش قديم في localStorage', cachedAfterRefusal === null, `cache=${cachedAfterRefusal}`);
  await unauthCtx.close();

  // ------------------------------------------------------------------
  // الحالة 3: جهاز غير مربوط (appRuntime.kind = 'device' بلا ربط ولا توكن)
  // ------------------------------------------------------------------
  console.log('\n=== الحالة 3: الجهاز غير المربوط ===');
  let deviceWhoami = null;
  const deviceCtx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  await deviceCtx.addInitScript(() => { window.appRuntime = { kind: 'device' }; });
  const devicePage = await deviceCtx.newPage();
  const deviceWhoamiPromise = devicePage
    .waitForResponse((res) => res.url().includes('/api/access/whoami'), { timeout: 15000 })
    .then((res) => res.json().catch(() => null))
    .catch(() => null);
  await devicePage.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
  deviceWhoami = await deviceWhoamiPromise;
  await devicePage.waitForFunction(
    () => (document.body.innerText || '').includes('اربط الجهاز بالمكتب'),
    { timeout: 5000 },
  ).catch(() => {});
  const deviceText = await screenText(devicePage);
  // القياس المباشر من المتصفح: جهاز غير مربوط ما بياخدش هوية المكتب ولا
  // هوية موثّقة — الرد إما رفض مسمّى (401) أو بروفايل غير موثّق، ومفيش
  // kind='office' ولا دور.
  const deviceProbe = await devicePage.evaluate(async () => {
    const res = await fetch('/api/access/whoami', { headers: { 'Cache-Control': 'no-store' } });
    const body = await res.json().catch(() => ({}));
    return {
      status: res.status,
      error: String(body.error || ''),
      kind: String(body.kind || ''),
      role: body.role ?? null,
      deviceId: String(body.deviceId || ''),
      authenticated: body.authenticated === true,
    };
  }).catch(() => ({ status: 0, error: '', kind: '', role: null, authenticated: false }));
  check(
    '3.1 whoami للجهاز غير المربوط يعيد غير موثّق',
    // الطلب ده محلي بلا سر، فالسيرفر بيرد رفض مسمّى (401) — والمهم إن الرفض
    // ما بيديش هوية: مفيش deviceId، مفيش دور، ومش authenticated. (المكتب
    // الحقيقي بياخد deviceId='office_main' — الحالة ١ بتقيس ده.)
    deviceProbe.status === 401 && deviceProbe.authenticated === false && !deviceProbe.role && !deviceProbe.deviceId,
    JSON.stringify(deviceProbe),
  );
  check('3.2 يظهر نموذج ربط/دخول الجهاز الصحيح', deviceText.includes('اربط الجهاز بالمكتب') && deviceText.includes('الدخول بمسح رمز الربط من جهاز المكتب'), deviceText.slice(0, 180));
  check(
    '3.3 لا يُصنَّف الجهاز خطأً كجهاز المكتب',
    !deviceText.includes('جهاز المكتب — سلطة الصلاحيات') &&
      !deviceText.includes('مش قادر يقرا نفسه من المكتب') &&
      !deviceText.includes('سر واجهة المكتب'),
    deviceText.slice(0, 180),
  );
  await deviceCtx.close();

  await browser.close();
} finally {
  try { office.child.kill('SIGKILL'); } catch { /* ignore */ }
  try { fs.rmSync(office.dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(failures === 0 ? 'OFFICE_RUNTIME_IDENTITY_OK' : `OFFICE_RUNTIME_IDENTITY_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
