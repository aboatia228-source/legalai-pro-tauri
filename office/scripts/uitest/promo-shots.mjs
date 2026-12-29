/**
 * لقطات الموقع (كاروسيل): خمس شاشات على الكمبيوتر وخمس على التليفون من 1.1.21.
 *
 *  01-desktop-home … 05-desktop-finance   (1600×1000)
 *  06-phone-home  … 10-phone-finance      (1080×2400 = 360×800 بـDPR 3)
 *
 * بيانات عربية حقيقية الشكل، والاسم Mohamoun واللوجو ظاهرين.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { makeSeed, startSeededOffice, pairDevice, openScreen, sleep } from './harness.mjs';

const OUT = process.env.PROMO_OUT || path.resolve('promo-shots');
fs.mkdirSync(OUT, { recursive: true });

const iso = (d) => d.toISOString().slice(0, 10);
const tomorrow = iso(new Date(Date.now() + 86400000));
const inTwoDays = iso(new Date(Date.now() + 2 * 86400000));
const today = iso(new Date(Date.now()));
const lastWeek = iso(new Date(Date.now() - 6 * 86400000));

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

const clients = [
  { id: 'c1', name: 'أحمد سيد عبد الرحمن', phone: '01001234567', national: '29001122334455', poa: '1247 لسنة 2025 — توثيق المنصورة', address: 'شارع الجيش، المنصورة', status: 'active', branchId: 'main', fileNo: 1 },
  { id: 'c2', name: 'شركة النيل للمقاولات', phone: '01098765432', national: '512345678', poa: '0883 لسنة 2024 — توثيق القاهرة', address: 'برج النيل، كورنيش النيل', status: 'active', branchId: 'main', fileNo: 2 },
  { id: 'c3', name: 'منى إبراهيم حسن', phone: '01122334455', national: '29887766554433', poa: '0631 لسنة 2026 — توثيق طلخا', address: 'مدينة طلخا، الدقهلية', status: 'active', branchId: 'main', fileNo: 3 },
  { id: 'c4', name: 'خالد فتحي محمود', phone: '01233445566', national: '28776655443322', poa: '1594 لسنة 2023 — توثيق ميت غمر', address: 'ميت غمر، الدقهلية', status: 'active', branchId: 'main', fileNo: 4 },
  { id: 'c5', name: 'ورثة الحاج علي صابر', phone: '01066554433', national: '—', poa: '0772 لسنة 2022 — توثيق المنصورة', address: 'شارع الترعة، المنصورة', status: 'active', branchId: 'main', fileNo: 5 },
  { id: 'c6', name: 'محمد عبد الحميد الشرقاوي', phone: '01555667788', national: '29554433221100', poa: '0345 لسنة 2026 — توثيق بلقاس', address: 'بلقاس، الدقهلية', status: 'active', branchId: 'main', fileNo: 6 },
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

const financeTransactions = [
  { id: 'f1', type: 'income', amount: 45000, date: today, client: 'أحمد سيد عبد الرحمن', description: 'أتعاب دفاع في القضية 1847', category: 'أتعاب', branchId: 'main' },
  { id: 'f2', type: 'income', amount: 30000, date: today, client: 'شركة النيل للمقاولات', description: 'دفعة أولى من عقد المقاولة', category: 'أتعاب', branchId: 'main' },
  { id: 'f3', type: 'expense', amount: 3200, date: today, description: 'رسوم قيد دعوى ودمغات', category: 'رسوم قضائية', branchId: 'main' },
  { id: 'f4', type: 'expense', amount: 1500, date: lastWeek, description: 'أتعاب محضر إعلان', category: 'إعلانات', branchId: 'main' },
  { id: 'f5', type: 'income', amount: 12000, date: lastWeek, client: 'منى إبراهيم حسن', description: 'أتعاب استشارة ومذكرة دفاع', category: 'أتعاب', branchId: 'main' },
  { id: 'f6', type: 'expense', amount: 900, date: lastWeek, description: 'تصوير مستندات وملف القضية', category: 'مصروفات مكتب', branchId: 'main' },
];

const TOKEN_KEY = crypto.randomBytes(32).toString('hex');
const seed = makeSeed({ role: 'general_manager', clients, cases, sessions });
seed.deviceTokenKey = TOKEN_KEY;
seed.financeTransactions = financeTransactions;
seed.users = [
  ...seed.users,
  { uid: 'u_promo', email: 'promo@office.example', displayName: 'محمد', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: ['ph_promo'] },
];
seed.lawyerDevices = [
  ...seed.lawyerDevices,
  { deviceId: 'ph_promo', uid: 'u_promo', role: 'general_manager', branchId: 'main', lawyerId: 'u_promo', lawyerName: 'محمد', deviceName: 'تليفون المكتب', isActive: true, status: 'active' },
];

const office = await startSeededOffice({ seed, port: 4837 });
const browser = await chromium.launch();
let failures = 0;
const check = (ok, label, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + extra : ''}`);
  if (!ok) failures += 1;
};

const SCREENS = [
  ['home', 'الرئيسية'],
  ['clients', 'الموكلون'],
  ['cases', 'القضايا'],
  ['roll', 'الرول'],
  ['finance', 'المالية'],
];

async function shootAll(page, prefix, startIndex) {
  let index = startIndex;
  for (const [slug, label] of SCREENS) {
    if (slug !== 'home') {
      // التنقل: نقر مباشر في الـDOM على أي زرار في الشريط السفلي نصه يبدأ
      // باسم الشاشة (رقم الإشعار ممكن يكون ملزوق في النص). لو ملقيناش،
      // بنطبع أسماء كل أزرار الشريط عشان السبب يبان في اللوج.
      const clicked = await page.evaluate((text) => {
        const nodes = Array.from(document.querySelectorAll('button, a'));
        const clean = (v) => (v || '').replace(/\s+/g, '');
        const wanted = clean(text);
        const inBar = nodes.filter((el) => el.closest('.app-bottombar, nav, [role="navigation"]'));
        const pool = inBar.length ? inBar : nodes;
        // رقم الإشعار بيطلع قبل الاسم في RTL («3الرول»)، فبنقارن بالاحتواء.
        const matches = pool.filter((el) => clean(el.textContent).includes(wanted));
        const target = matches.sort((a, b) => clean(a.textContent).length - clean(b.textContent).length)[0];
        if (target) { target.click(); return { ok: true }; }
        return { ok: false, labels: pool.map((el) => (el.textContent || '').trim()).filter(Boolean).slice(0, 20) };
      }, label);
      if (!clicked.ok) {
        console.log('BAR_LABELS', JSON.stringify(clicked.labels));
        await openScreen(page, label);
      }
      await sleep(2400);
    }
    const name = `${String(index).padStart(2, '0')}-${prefix}-${slug}.png`;
    const file = path.join(OUT, name);
    await page.screenshot({ path: file });
    const text = (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
    check(text.length > 200 && !/apiVersion=|أقدم من نسخة المكتب/.test(text), `${name}`, text.slice(0, 60));
    index += 1;
  }
  return index;
}

try {
  // ── الكمبيوتر 1600×1000 ───────────────────────────────────────
  const deskCtx = await browser.newContext({
    viewport: { width: 1600, height: 1000 },
    deviceScaleFactor: 1,
    extraHTTPHeaders: { 'x-legalai-office-ui': office.officeUiSecret },
    locale: 'ar-EG',
  });
  await deskCtx.addInitScript((prof) => {
    window.localStorage.setItem('app_lawyer_profile', JSON.stringify(prof));
    window.localStorage.setItem('app_welcome_user', 'محمد');
    window.localStorage.setItem('app_welcome_role', 'المحامي المسؤول');
  }, PROFILE);
  const desk = await deskCtx.newPage();
  await desk.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
  await sleep(7000);
  await shootAll(desk, 'desktop', 1);

  // ── التليفون 1080×2400 ───────────────────────────────────────
  const paired = await pairDevice(office, { uid: 'u_promo', role: 'general_manager', deviceId: 'ph_promo' });
  console.log('PAIR', paired.pairStatus, paired.pairError || 'ok');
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
    window.localStorage.setItem('app_welcome_user', 'محمد');
    window.localStorage.setItem('app_welcome_role', 'المحامي المسؤول');
  }, { id: 'ph_promo', tok: paired.token, hub: office.base, prof: PROFILE });
  const phone = await phoneCtx.newPage();
  await phone.goto(`${office.base}/?phone=1&test_role=general_manager`, { waitUntil: 'domcontentloaded' });
  await sleep(9000);
  await shootAll(phone, 'phone', 6);
} finally {
  await browser.close();
  office.stop();
}

console.log(failures ? `FAILURES=${failures}` : 'SITE_SHOTS_OK');
process.exit(failures ? 1 : 0);
