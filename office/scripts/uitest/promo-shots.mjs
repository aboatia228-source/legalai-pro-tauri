/**
 * لقطات الدعاية من نسخة 1.1.21 نفسها:
 *   1) الرئيسية على الكمبيوتر — 1600×1000
 *   2) الرئيسية على التليفون — 1080×2400 (٣٦٠×٨٠٠ بـDPR ٣، زي تليفون حقيقي)
 *
 * البيانات عربية حقيقية (موكلين وقضايا وجلسات بترول الغد)، والاسم الجديد
 * «Mohamoun» واللوجو ظاهرين في كارت الترحيب وسطر المصمم.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { makeSeed, startSeededOffice, pairDevice, sleep } from './harness.mjs';

const OUT = process.env.PROMO_OUT || path.resolve('promo-shots');
fs.mkdirSync(OUT, { recursive: true });

const PROFILE = {
  officeName: 'مكتب المحامي محمد عطية',
  name: 'محمد عطية',
  title: 'المحامي',
  union: '41258',
  national: '29005081201573',
  phone: '01003341936',
  address: 'شارع الجمهورية، المنصورة، الدقهلية',
  officeSubtitleAr: 'للمحاماة والاستشارات القانونية',
  officeSubtitleEn: 'Law Office of Mohamed Atia',
};

const seedLocalPrefs = async (page) => page.evaluate((prof) => {
  window.localStorage.setItem('app_lawyer_profile', JSON.stringify(prof));
  window.localStorage.setItem('app_welcome_user', 'محمد');
  window.localStorage.setItem('app_welcome_role', 'المحامي المسؤول');
}, PROFILE);

const iso = (d) => d.toISOString().slice(0, 10);
const tomorrow = iso(new Date(Date.now() + 86400000));
const inTwoDays = iso(new Date(Date.now() + 2 * 86400000));

const clients = [
  { id: 'c1', name: 'أحمد سيد عبد الرحمن', phone: '01001234567', national: '29001122334455', poa: '1247 لسنة 2025 — توثيق المنصورة', address: 'شارع الجيش، المنصورة', status: 'active', branchId: 'main' },
  { id: 'c2', name: 'شركة النيل للمقاولات', phone: '01098765432', national: '512345678', poa: '0883 لسنة 2024 — توثيق القاهرة', address: 'برج النيل، كورنيش النيل', status: 'active', branchId: 'main' },
  { id: 'c3', name: 'منى إبراهيم حسن', phone: '01122334455', national: '29887766554433', poa: '0631 لسنة 2026 — توثيق طلخا', address: 'مدينة طلخا، الدقهلية', status: 'active', branchId: 'main' },
  { id: 'c4', name: 'خالد فتحي محمود', phone: '01233445566', national: '28776655443322', poa: '1594 لسنة 2023 — توثيق ميت غمر', address: 'ميت غمر، الدقهلية', status: 'active', branchId: 'main' },
  { id: 'c5', name: 'ورثة الحاج علي صابر', phone: '01066554433', national: '—', poa: '0772 لسنة 2022 — توثيق المنصورة', address: 'شارع الترعة، المنصورة', status: 'active', branchId: 'main' },
  { id: 'c6', name: 'محمد عبد الحميد الشرقاوي', phone: '01555667788', national: '29554433221100', poa: '0345 لسنة 2026 — توثيق بلقاس', address: 'بلقاس، الدقهلية', status: 'active', branchId: 'main' },
];

const cases = [
  { id: 'k1', no: '1847 لسنة 2026 مدني كلي', client: 'أحمد سيد عبد الرحمن', opp: 'ورثة سامي عبد الله', sub: 'تعويض عن أضرار حادث مروري', court: 'محكمة المنصورة الابتدائية', dir: '', status: 'متداولة', caseSection: 'مدني', caseKind: 'تعويض', next_session_date: tomorrow, branchId: 'main', updatedAt: Date.now() },
  { id: 'k2', no: '962 لسنة 2026 جنائي', client: 'منى إبراهيم حسن', opp: 'النيابة العامة', sub: 'تبديد أموال', court: 'محكمة جنح المنصورة', dir: '', status: 'متداولة', caseSection: 'جنائي', caseKind: 'جنح', next_session_date: tomorrow, branchId: 'main', updatedAt: Date.now() },
  { id: 'k3', no: '310 لسنة 2026 أسرة', client: 'خالد فتحي محمود', opp: 'زوجته', sub: 'طلاق للضرر وحقوق مالية', court: 'محكمة الأسرة بالمنصورة', dir: '', status: 'متداولة', caseSection: 'أسرة', caseKind: 'طلاق', next_session_date: inTwoDays, branchId: 'main', updatedAt: Date.now() },
  { id: 'k4', no: '2214 لسنة 2025 مدني كلي', client: 'شركة النيل للمقاولات', opp: 'هيئة الطرق والكباري', sub: 'مطالبة بمستحقات عقد مقاولة', court: 'محكمة المنصورة الابتدائية', dir: '', status: 'متداولة', caseSection: 'مدني', caseKind: 'عقود', next_session_date: inTwoDays, branchId: 'main', updatedAt: Date.now() },
  { id: 'k5', no: '517 لسنة 2026 مجلس دولة', client: 'محمد عبد الحميد الشرقاوي', opp: 'مديرية التربية والتعليم', sub: 'إلغاء قرار إداري بإنهاء خدمة', court: 'مجلس الدولة — المنصورة', dir: '', status: 'متداولة', caseSection: 'مجلس الدولة', caseKind: 'إلغاء قرار', next_session_date: tomorrow, branchId: 'main', updatedAt: Date.now() },
];

const sessions = [
  { id: 's1', date: tomorrow, no: '1847 لسنة 2026', client: 'أحمد سيد عبد الرحمن', caseId: 'k1', court: 'محكمة المنصورة الابتدائية', action: 'مرافعة', caseType: 'مدني', status: 'مؤكدة', branchId: 'main' },
  { id: 's2', date: tomorrow, no: '962 لسنة 2026', client: 'منى إبراهيم حسن', caseId: 'k2', court: 'محكمة جنح المنصورة', action: 'شهادة شهود', caseType: 'جنائي', status: 'بانتظار مذكرة', branchId: 'main' },
  { id: 's3', date: tomorrow, no: '517 لسنة 2026', client: 'محمد عبد الحميد الشرقاوي', caseId: 'k5', court: 'مجلس الدولة — المنصورة', action: 'تقديم مذكرة', caseType: 'مجلس الدولة', status: 'مؤكدة', branchId: 'main' },
  { id: 's4', date: inTwoDays, no: '310 لسنة 2026', client: 'خالد فتحي محمود', caseId: 'k3', court: 'محكمة الأسرة بالمنصورة', action: 'مرافعة', caseType: 'أسرة', status: 'مؤكدة', branchId: 'main' },
];

const TOKEN_KEY = crypto.randomBytes(32).toString('hex');
const mint = (device) => {
  const payload = { v: 1, d: device.deviceId, u: device.uid, r: device.role, b: 'main', c: 1, iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_KEY).update(body).digest('base64url');
  return `lai1.${body}.${sig}`;
};

const seed = makeSeed({ role: 'general_manager', clients, cases, sessions });
seed.deviceTokenKey = TOKEN_KEY;
seed.users = [
  ...seed.users,
  { uid: 'u_promo', email: 'promo@office.example', displayName: 'محمد', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: ['ph_promo'] },
];
seed.lawyerDevices = [
  ...seed.lawyerDevices,
  { deviceId: 'ph_promo', uid: 'u_promo', role: 'general_manager', branchId: 'main', lawyerId: 'u_promo', lawyerName: 'محمد', deviceName: 'تليفون المكتب', isActive: true, status: 'active' },
];

const office = await startSeededOffice({ seed, port: 4831 });
const browser = await chromium.launch();
let failures = 0;
const check = (ok, label, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + extra : ''}`); if (!ok) failures += 1; };

try {
  // ── ١) الكمبيوتر: 1600×1000 ───────────────────────────────────
  const deskCtx = await browser.newContext({
    viewport: { width: 1600, height: 1000 },
    deviceScaleFactor: 1,
    extraHTTPHeaders: { 'x-legalai-office-ui': office.officeUiSecret },
    locale: 'ar-EG',
  });
  const desk = await deskCtx.newPage();
  await desk.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
  await sleep(2500);
  await seedLocalPrefs(desk);
  await desk.reload({ waitUntil: 'domcontentloaded' });
  await sleep(7000);
  const deskText = (await desk.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
  check(/Mohamoun/.test(deskText), 'الاسم الجديد ظاهر على شاشة الكمبيوتر');
  check(/محمد عطية|Mohamed Atia/.test(deskText), 'سطر المصمم ظاهر');
  check(!/إعداد المكتب|دخول الأجهزة/.test(deskText), 'مش شاشة إعداد ولا دخول', deskText.slice(0, 80));
  const deskPath = path.join(OUT, 'promo-desktop-home.png');
  await desk.screenshot({ path: deskPath });
  console.log('SHOT', deskPath, fs.statSync(deskPath).size);

  // ── ٢) التليفون: ١٠٨٠×٢٤٠٠ ────────────────────────────────────
  // نفس مسار اختبارات التليفون: التوكن بيتحط في addInitScript قبل أي سكربت،
  // والصفحة بتفتح بـ?phone=1 عشان تاخد واجهة التليفون.
  // الربط الحقيقي: المكتب بيولّد رمز، والجهاز بيتحوّل لتوكن مربوط — نفس مسار
  // التليفون الحقيقي، مش توكن مصنوع بإيدنا.
  const paired = await pairDevice(office, { uid: 'u_promo', role: 'general_manager', deviceId: 'ph_promo' });
  console.log('PAIR', paired.pairStatus, paired.pairError || 'ok');
  const token = paired.token;
  const phoneCtx = await browser.newContext({
    viewport: { width: 360, height: 800 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    locale: 'ar-EG',
  });
  await phoneCtx.addInitScript(({ id, tok, hub, prof }) => {
    window.localStorage.setItem('legalai_device_id', id);
    window.localStorage.setItem('legalai_device_token', tok);
    window.localStorage.setItem('legalai_auth_token', tok);
    window.localStorage.setItem('legalai_hub_url', hub);
    window.localStorage.setItem('app_lawyer_profile', JSON.stringify(prof));
    window.localStorage.setItem('app_welcome_user', '\u0645\u062d\u0645\u062f');
    window.localStorage.setItem('app_welcome_role', '\u0627\u0644\u0645\u062d\u0627\u0645\u064a \u0627\u0644\u0645\u0633\u0626\u0648\u0644');
  }, { id: 'ph_promo', tok: token, hub: office.base, prof: PROFILE });
  const phone = await phoneCtx.newPage();
  await phone.goto(`${office.base}/?phone=1&test_role=general_manager`, { waitUntil: 'domcontentloaded' });
  await sleep(9000);
  const phoneText = (await phone.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
  check(/Mohamoun/.test(phoneText), '\u0627\u0644\u0627\u0633\u0645 \u0627\u0644\u062c\u062f\u064a\u062f \u0638\u0627\u0647\u0631 \u0639\u0644\u0649 \u0627\u0644\u062a\u0644\u064a\u0641\u0648\u0646');
  check(!/\u062f\u062e\u0648\u0644 \u0627\u0644\u0623\u062c\u0647\u0632\u0629|\u0627\u0645\u0633\u062d \u0631\u0645\u0632 \u0627\u0644\u0631\u0628\u0637|apiVersion=/.test(phoneText), 'phone-is-office');
  check(/\u0627\u0644\u0645\u0648\u0643\u0644\u0648\u0646|\u0627\u0644\u0645\u0632\u064a\u062f/.test(phoneText), 'phone-home-visible');
  const phonePath = path.join(OUT, 'promo-phone-home.png');
  await phone.screenshot({ path: phonePath });
  console.log('SHOT', phonePath, fs.statSync(phonePath).size);
} finally {
  await browser.close();
  office.stop();
}

console.log(failures ? `FAILURES=${failures}` : 'PROMO_SHOTS_OK');
process.exit(failures ? 1 : 0);
