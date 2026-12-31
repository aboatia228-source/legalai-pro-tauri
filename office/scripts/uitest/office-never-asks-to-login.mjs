/**
 * جهاز المكتب ما بيسألش نفسه «دخول الأجهزة» أبدًا.
 *
 * المكتب جهاز، مش مستخدم: هو اللي بيخدم الواجهة، فمفيش بوابة أجهزة على شاشته.
 * الاختبار بيغطي تلات حالات على نفس المكتب المزروع:
 *
 *   A) القشرة حقنت الهوية زي ما بتعمل (window.appRuntime = office).
 *   B) الحقن وقع في نصه: مفيش appRuntime، بس المكتب سلّم الواجهة سرّه (كوكي).
 *      ده اللي كان بيرجّع المكتب «جهاز عميل» ويسأله يدخل.
 *   C) جهاز تاني (تليفون): مفيش هوية مكتب ولا سر، والواجهة واجهة تليفون — لازم
 *      يشوف بوابة الأجهزة. (المتصفح العادي على جهاز المكتب بيفضل «مكتب» بقاعدة
 *      SessionGate: مش شل أصلي ومفيش عنوان هب متخزّن = إحنا المكتب.)
 */
import fs from 'node:fs';
import { chromium } from 'playwright';
import { makeSeed, startSeededOffice, sleep } from './harness.mjs';

const OUT = process.env.PROOF_OUT || '/tmp/office-login-proof';
fs.mkdirSync(OUT, { recursive: true });

const office = await startSeededOffice({ seed: makeSeed({ role: 'general_manager' }), port: 4851 });
const secret = office.officeUiSecret;
if (!secret) {
  console.log('FAIL: الهب ما كتبش سر واجهة المكتب — مفيش طريقة نميّز المكتب عن جهاز');
  process.exit(1);
}

const GATE = /دخول الأجهزة|امسح رمز الربط/;
const HOME = /مرحب|الموكلون|رول الجلسات/;
let failures = 0;
const check = (ok, label, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ` — ${extra}` : ''}`);
  if (!ok) failures += 1;
};

const browser = await chromium.launch();
const open = async ({ name, runtime, cookie, header, phone }) => {
  const ctx = await browser.newContext({
    viewport: { width: 1400, height: 900 },
    locale: 'ar-EG',
    extraHTTPHeaders: header ? { 'x-legalai-office-ui': secret } : {},
  });
  if (cookie) {
    await ctx.addCookies([{ name: 'legalai_office_ui', value: secret, domain: '127.0.0.1', path: '/' }]);
  }
  if (runtime) {
    await ctx.addInitScript(() => {
      window.appRuntime = { kind: 'office', platform: 'win32', edition: 'main' };
    });
  }
  const page = await ctx.newPage();
  await page.goto(office.base + (phone ? '/?phone=1' : '/'), { waitUntil: 'domcontentloaded' });
  await sleep(9000);
  const text = (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
  await page.screenshot({ path: `${OUT}/${name}.png` });
  await ctx.close();
  return text;
};

try {
  const a = await open({ name: 'a-office-with-runtime', runtime: true, cookie: false, header: true });
  check(!GATE.test(a), 'A: المكتب بهوية القشرة — مفيش بوابة أجهزة', a.slice(0, 90));
  check(HOME.test(a), 'A: المكتب فتح على شاشته', a.slice(0, 90));

  const b = await open({ name: 'b-office-cookie-only', runtime: false, cookie: true, header: false });
  check(!GATE.test(b), 'B: الحقن وقع بس السر وصل — المكتب لسه مكتب', b.slice(0, 90));
  check(HOME.test(b), 'B: وفتح على شاشته بالكوكي وحده', b.slice(0, 90));

  const c = await open({ name: 'c-device', runtime: false, cookie: false, header: false, phone: true });
  check(GATE.test(c), 'C: جهاز تاني بيشوف بوابة الأجهزة', c.slice(0, 90));
} finally {
  await browser.close();
  office.stop();
}

console.log(failures ? `FAILURES=${failures}` : 'OFFICE_NEVER_ASKS_OK');
process.exit(failures ? 1 : 0);
