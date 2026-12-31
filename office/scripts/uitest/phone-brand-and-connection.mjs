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

// مكتب فيه بيانات فعلاً: من غيره الصفر مش بيثبت إن المزامنة شغالة — التليفون
// المتصل بمكتب فاضي بيوريك صفر برضه. الدرس ده دفع تمنه مرة: أول نسخة من
// الاختبار ده كانت بتقيس صفر مقابل صفر وتعدّي.
const clients = [
  { id: 'c1', name: 'أحمد سيد عبد الرحمن', phone: '01001234567', status: 'active', branchId: 'main' },
  { id: 'c2', name: 'شركة النيل للمقاولات', phone: '01098765432', status: 'active', branchId: 'main' },
  { id: 'c3', name: 'منى إبراهيم حسن', phone: '01122334455', status: 'active', branchId: 'main' },
];
const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
const cases = [
  { id: 'k1', no: '1847 لسنة 2026 مدني كلي', client: 'أحمد سيد عبد الرحمن', opp: 'ورثة سامي عبد الله', sub: 'تعويض', court: 'محكمة المنصورة الابتدائية', status: 'متداولة', caseSection: 'مدني', caseKind: 'تعويض', next_session_date: tomorrow, branchId: 'main', updatedAt: Date.now() },
  { id: 'k2', no: '962 لسنة 2026 جنائي', client: 'منى إبراهيم حسن', opp: 'النيابة العامة', sub: 'تبديد', court: 'محكمة جنح المنصورة', status: 'متداولة', caseSection: 'جنائي', caseKind: 'جنح', next_session_date: tomorrow, branchId: 'main', updatedAt: Date.now() },
];
const office = await startSeededOffice({
  seed: makeSeed({ role: 'general_manager', clients, cases }),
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
  // الرقم نفسه، مش وجود كلمة «موكل»: التليفون لازم يقول ٣ موكلين مش ٠.
  const clientsShown = (text.match(/الموكلون\s*(\d+)/) || [])[1];
  check(clientsShown === '3', 'عدد الموكلين اللي وصل للتليفون = ٣', String(clientsShown));
  const casesShown = (text.match(/إجمالي القضايا\s*(\d+)/) || [])[1];
  check(casesShown === '2', 'عدد القضايا اللي وصل للتليفون = ٢', String(casesShown));
  await page.screenshot({ path: `${OUT}/phone-home.png` });
  await page.screenshot({ path: `${OUT}/phone-bottom.png`, clip: { x: 0, y: 700, width: 390, height: 144 } });
} finally {
  await browser.close();
  office.stop();
}
console.log(failures ? `FAILURES=${failures}` : 'PHONE_BRAND_AND_CONNECTION_OK');
process.exit(failures ? 1 : 0);
