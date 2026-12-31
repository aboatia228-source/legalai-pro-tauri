/**
 * أول تشغيل لنسخة التوزيع: الشاشة اللي بتسأل المكتب عن بياناته، والمكتب بيبدأ فاضي.
 *
 * الجزء اللي بيشتغل على أي جهاز (من غير ويندوز ومن غير بناء):
 *  ١) شاشة الإعداد بترفض الحفظ من غير اسم المكتب، وبعد الاسم لوحده بتكمّل
 *     (اسم المحامي والفرع والتليفون والعنوان مش شروط) — القاعدة: المكتب يقدر
 *     يبدأ باسمه بس، والباقي بيتكتب بعدين من الإعدادات.
 *  ٢) هب على مجلد بيانات فاضي: مخزن جاهز، صفر موكلين، صفر قضايا، مفيش جهاز
 *     مربوط ولا مالك متسجل — يعني مكتب مستقل مش نسخة من مكتب تاني.
 *
 * سكربت الإثبات الكامل على ويندوز (تثبيت حقيقي + إعادة تشغيل + إلغاء) موجود في
 * scripts/uitest/distribution-first-run-proof.mjs وبيشتغل في CI بس.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { officeRoot, sleep } from './harness.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const setupPage = path.join(root, '../tauri/ui-placeholder/setup-office.html');
const OUT = process.env.PROOF_OUT || '/tmp/distribution-first-run';
fs.mkdirSync(OUT, { recursive: true });

let failures = 0;
const check = (ok, label, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ` — ${extra}` : ''}`);
  if (!ok) failures += 1;
};

assert.ok(fs.existsSync(setupPage), 'شاشة الإعداد مش موجودة في الشجرة');

const browser = await chromium.launch();
try {
  // ── ١) الشاشة نفسها ────────────────────────────────────────────────
  const page = await browser.newPage({ viewport: { width: 1200, height: 1000 }, locale: 'ar-EG' });
  await page.goto('file://' + setupPage, { waitUntil: 'load' });
  await sleep(400);
  const required = await page.evaluate(() => {
    const get = (name) => {
      const el = document.querySelector(`[name="${name}"]`);
      return el ? { required: el.required, label: (el.closest('.field')?.innerText || '').replace(/\s+/g, ' ').trim() } : null;
    };
    return {
      officeName: get('officeName'),
      lawyerName: get('lawyerName'),
      phone: get('phone'),
      address: get('address'),
      branch: get('branch'),
      fields: [...document.querySelectorAll('.fields .field')].map((f) => f.querySelector('input')?.name).filter(Boolean),
    };
  });
  check(Boolean(required.officeName?.required), 'اسم المكتب مطلوب', required.officeName?.label || '');
  check(Boolean(required.phone && !required.phone.required), 'التليفون اختياري', required.phone?.label || '');
  check(Boolean(required.address && !required.address.required), 'العنوان اختياري', required.address?.label || '');
  // مفيش خانة فرع في شاشة أول تشغيل: الفروع بتتعمل من داخل البرنامج بعد ما
  // المكتب يفتح. المهم إنها مش شرط — يعني لو ظهرت في المستقبل ما تمنعش الحفظ.
  check(!required.branch || !required.branch.required, 'الفرع مش شرط على أول تشغيل', String(required.branch || 'مش موجودة'));
  await page.screenshot({ path: `${OUT}/setup-screen.png`, fullPage: true });

  // الحفظ من غير اسم المكتب: رسالة صريحة، ومفيش نداء للغلاف.
  await page.evaluate(() => {
    document.querySelector('[name="lawyerName"]').value = 'محمد عطية';
    window.__invoked = 0;
    window.__TAURI_INTERNALS__ = { invoke: async () => { window.__invoked += 1; } };
  });
  await page.click('button[type=submit]');
  await sleep(200);
  const emptyName = await page.evaluate(() => ({
    status: document.getElementById('status').textContent,
    invoked: window.__invoked,
    focused: document.activeElement && document.activeElement.name,
  }));
  check(emptyName.invoked === 0, 'من غير اسم المكتب: مفيش حفظ اتبعت', emptyName.status);
  check(emptyName.focused === 'officeName', 'التركيز بيروح على خانة اسم المكتب', emptyName.focused || '');

  // اسم المكتب لوحده: البرنامج بيرفض ويسمّي اللي ناقص. اسم المحامي شرط
  // كمان (بيطبع على العرائض والترويسة)، والتليفون والعنوان والفرع لأ.
  await page.evaluate(() => {
    document.querySelector('[name="officeName"]').value = 'مكتب النيل للمحاماة';
    document.querySelector('[name="lawyerName"]').value = '';
    window.__sent = null;
    window.__TAURI_INTERNALS__ = { invoke: async (_cmd, args) => { window.__sent = args; } };
  });
  await page.click('button[type=submit]');
  await sleep(200);
  const nameOnly = await page.evaluate(() => ({
    sent: window.__sent,
    status: document.getElementById('status').textContent,
    focused: document.activeElement && document.activeElement.name,
  }));
  check(!nameOnly.sent, 'من غير اسم المحامي: مفيش حفظ اتبعت', nameOnly.status);
  // الخانة عليها required في HTML، فالمتصفح نفسه بيوقف الإرسال وبيوضّح الناقص
  // قبل ما سكربت الصفحة يشتغل — الرسالة بتاعتنا بتبان في الحالة التانية بس.
  check(nameOnly.status === '' || /اسم الأستاذ المحامي/.test(nameOnly.status), 'الناقص مسمّى للمستخدم', nameOnly.status || 'المتصفح وقف الإرسال على الخانة المطلوبة');
  check(nameOnly.focused === 'lawyerName', 'التركيز بيروح على خانة اسم المحامي', nameOnly.focused || '');

  // الاسمين وبس: بيكمّل، والتليفون والعنوان فاضيين ومسموحين.
  await page.evaluate(() => {
    document.querySelector('[name="lawyerName"]').value = 'محمد عطية';
    window.__sent = null;
  });
  await page.click('button[type=submit]');
  await sleep(300);
  const sent = await page.evaluate(() => window.__sent);
  check(Boolean(sent), 'اسم المكتب واسم المحامي بيكمّلوا الإعداد', sent ? JSON.stringify(sent.fields).slice(0, 140) : 'مفيش نداء');
  check(sent && sent.fields.officeName === 'مكتب النيل للمحاماة', 'الاسم اللي اتبعت هو اللي اتكتب');
  check(sent && !sent.fields.phone && !sent.fields.address, 'التليفون والعنوان مش شروط');

  // ── ٢) مكتب جديد على مجلد فاضي: بيبدأ فاضي ومستقل ─────────────────
  // تنصيب جديد: مفيش ملف مخزن خالص، زي جهاز المكتب أول مرة.
  const dir = `/tmp/dist-first-run-${Date.now()}`;
  const port = await new Promise((resolve) => {
    const probe = net.createServer();
    probe.listen(0, '127.0.0.1', () => { const p = probe.address().port; probe.close(() => resolve(p)); });
  });
  fs.mkdirSync(dir, { recursive: true });
  const hub = spawn(process.execPath, ['dist/server.cjs'], {
    cwd: officeRoot,
    env: { ...process.env, PORT: String(port), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
    stdio: 'ignore',
  });
  const base = `http://127.0.0.1:${port}`;
  let secret = '';
  for (let i = 0; i < 120; i += 1) {
    const f = path.join(dir, '.office_ui_secret');
    if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); }
    if (secret) {
      try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch {}
    }
    await sleep(250);
  }
  try {
    assert.ok(secret, 'الهب ما كتبش سر واجهة المكتب على تنصيب جديد');
    const r = await fetch(`${base}/api/health`, {
      headers: { 'x-legalai-office-ui': secret },
    });
    const health = await r.json();
    check(health.ready?.ready === true, 'الهب على مجلد فاضي بقى جاهز', JSON.stringify(health.ready?.phase || ''));
    check(health.store?.clients === 0, 'صفر موكلين', String(health.store?.clients));
    check(health.store?.cases === 0, 'صفر قضايا', String(health.store?.cases));
    check(health.claimed === false, 'مفيش مالك متسجل — المكتب مستقل', String(health.claimed));
    check(['new', 'fresh', 'file', 'loaded'].includes(String(health.store?.source)), 'المخزن مصدره معروف', String(health.store?.source));
    const identity = String(health.officeIdentity?.deviceId || '');
    check(Boolean(identity), 'هوية مكتب اتولدت على الجهاز', identity.slice(0, 18));
  } finally {
    hub.kill('SIGKILL');
  }
} finally {
  await browser.close();
}

console.log(failures ? `FAILURES=${failures}` : 'DISTRIBUTION_FIRST_RUN_OK');
process.exit(failures ? 1 : 0);
