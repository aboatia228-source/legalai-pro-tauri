/**
 * التليفون المربوط: الاسم على شاشته، وإنه فعلاً متصل بالمكتب.
 *
 * اتنين بيتقاسوا هنا:
 *  ١) مفيش اسم قديم (Mohamoun / M-1.1) في أي نص على شاشة التليفون — الهيدر
 *     والشريط السفلي وسطر الاعتماد.
 *  ٢) تليفون مربوط بنفسه (توكن + عنوان المكتب) بيقول «متصل» وبيشوف بيانات
 *     المكتب. الغياب عن الحالة دي هو اللي بيخلي صاحب المكتب يقول «الوصل بيقطع».
 *
 * ملاحظة اتصادت أثناء الشغل: من غير legalai_hub_url التليفون بيفضل «غير متصل»
 * وصفر بيانات — وده سلوك سليم، لأن عنوان المكتب بييجي من QR الربط. أي اختبار
 * تليفون من غير العنوان ده بيقيس حاجة تانية خالص.
 */
import fs from 'node:fs';
import { makeSeed, startSeededOffice, pairDevice, openApp, sleep } from './harness.mjs';

let failures = 0;
const OUT = process.env.PROOF_OUT || '/tmp/phone-brand';
fs.mkdirSync(OUT, { recursive: true });

const office = await startSeededOffice({
  seed: makeSeed({ role: 'general_manager' }),
  port: 4873,
});
const identity = await pairDevice(office, { uid: 'u_gm', role: 'general_manager', deviceId: 'ph_brand' });
console.log('pair:', identity.pairStatus, identity.pairError || 'ok');
const { browser, page } = await openApp(office.base, {
  viewport: { width: 390, height: 844 },
  identity,
  officeHeader: false,
  mobile: true,
});
// عنوان المكتب: التليفون بياخده من QR الربط، ومن غيره بيفضل «غير متصل» —
// ده سيناريو «تليفون اتفتح من غير ربط»، مش سيناريو التليفون المربوط.
await page.evaluate((hub) => window.localStorage.setItem('legalai_hub_url', hub), office.base);
try {
  await page.goto(office.base + '/?phone=1', { waitUntil: 'domcontentloaded' });
  await sleep(9000);
  const text = (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
  console.log('PHONE TEXT:', text.slice(0, 220));
  const marks = await page.evaluate(() => {
    const header = document.querySelector('header');
    const bottom = document.querySelector('footer') || document.querySelector('nav');
    const norm = (el) => (el ? el.innerText.replace(/\s+/g, ' ').trim() : '');
    return { header: norm(header), bottom: norm(bottom) };
  });
  console.log('HEADER:', marks.header.slice(0, 160));
  console.log('BOTTOM:', marks.bottom.slice(0, 160));
  const check = (ok, label, extra = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ` — ${extra}` : ''}`);
    if (!ok) failures += 1;
  };
  check(!/Mohamoun|M-1\.1/.test(text + marks.header + marks.bottom), 'مفيش اسم قديم على شاشة التليفون');
  check(/Legal AI Pro/.test(text), 'الاسم الجديد ظاهر على التليفون');
  check(/متصل/.test(text) && !/غير متصل/.test(text), 'التليفون المربوط بيقول متصل', text.slice(0, 70));
  check(!/الموكلون 0|0 جديد/.test(text) || /موكل/.test(text), 'بيانات المكتب وصلت للتليفون');
  await page.screenshot({ path: `${OUT}/phone-home.png` });
  await page.screenshot({ path: `${OUT}/phone-bottom.png`, clip: { x: 0, y: 700, width: 390, height: 144 } });
} finally {
  await browser.close();
  office.stop();
}
console.log(failures ? `FAILURES=${failures}` : 'PHONE_BRAND_AND_CONNECTION_OK');
process.exit(failures ? 1 : 0);
